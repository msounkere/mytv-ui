package com.msocasa.mytv.diffusion

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// US-49 CA2/CA3 : de bout en bout cote DLNA (SSDP -> description -> GetProtocolInfo -> lire -> etats).
class GestionnaireDlnaTest {
    private val tv1 = FauxTeleviseur(nom = "Salon", udn = "uuid:salon")
    private val tv2 = FauxTeleviseur(nom = "Chambre", udn = "uuid:chambre", embarque = true)
    private var annonces = listOf(tv1.location, tv2.location)
    private val ssdp = FauxSsdp { annonces }
    private val etats = CopyOnWriteArrayList<EtatAppareil>()
    private var notifications = 0
    private val g = GestionnaireDlna(
        surAppareils = { notifications++ },
        surEtat = { etats.add(it) },
        fabriqueChercheur = { ChercheurSsdp(cible = ssdp.adresse) },
        periodeMs = 3_600_000,
    )

    @After
    fun fin() {
        g.fermer()
        ssdp.close()
        tv1.close()
        tv2.close()
    }

    private fun chercher(dureeMs: Long = 600) {
        val fin = CountDownLatch(1)
        g.chercher(dureeMs, listOf(0, 200)) { fin.countDown() }
        assertTrue(fin.await(5, TimeUnit.SECONDS))
        // Les descriptions sont lues en parallele : attendre qu'elles soient traitees.
        val limite = System.currentTimeMillis() + 3000
        while (g.appareils.size < annonces.size && System.currentTimeMillis() < limite) Thread.sleep(20)
    }

    @Test
    fun `CA2 CA3 chercher - appareils DLNA avec id, nom, protocole, modele et formats`() {
        chercher()
        val a = g.appareils
        assertEquals(listOf("Chambre", "Salon"), a.map { it.nom })
        val salon = a.single { it.nom == "Salon" }
        assertEquals("dlna:uuid:salon", salon.id)
        assertEquals(Protocole.DLNA, salon.protocole)
        assertEquals("dlna", salon.protocole.js)
        assertEquals("LG Electronics OLED55C3", salon.modele)
        assertEquals(listOf("video/mp2t", "video/x-matroska", "video/mp4"), salon.formats)
        assertTrue(notifications >= 2)
        // Une annonce repetee (plusieurs M-SEARCH) ne relit la description qu'une fois par recherche.
        assertEquals(1, tv1.descriptionRequetes)
    }

    @Test
    fun `CA3 une recherche complete retire les televiseurs eteints`() {
        chercher()
        assertEquals(2, g.appareils.size)
        annonces = listOf(tv1.location)
        chercher()
        assertEquals(listOf("Salon"), g.appareils.map { it.nom })
    }

    @Test
    fun `CA2 lire sur un appareil inconnu - appareil_introuvable`() {
        try {
            g.lire("dlna:uuid:inconnu", "https://x/y.ts", "video/mp2t", "TF1", true, null)
            fail()
        } catch (e: ErreurDiffusion) {
            assertEquals(Codes.APPAREIL_INTROUVABLE, e.code)
        }
    }

    @Test
    fun `CA2 CA3 lire, zapper sur le meme televiseur, passer a un autre`() {
        chercher()
        tv1.appels.clear()
        tv2.appels.clear()
        val s = g.lire("dlna:uuid:salon", "https://m/api/v1/cast/j/live/tf1.ts", "video/mp2t", "TF1", true, null)
        assertEquals(listOf("SetAVTransportURI", "Play"), tv1.actions())
        s.sonder()
        assertEquals(Etat.LECTURE, etats.last().etat)
        assertEquals("dlna:uuid:salon", etats.last().appareil)

        // Zapping : nouveau lien, meme televiseur.
        g.lire("dlna:uuid:salon", "https://m/api/v1/cast/k/live/fr2.ts", "video/mp2t", "France 2", true, null)
        assertTrue(s.estFermee)
        assertEquals("https://m/api/v1/cast/k/live/fr2.ts", tv1.appelsDe("SetAVTransportURI").last().argument("CurrentURI"))

        // Autre televiseur : le premier est arrete.
        g.lire("dlna:uuid:chambre", "https://m/api/v1/cast/l/vod/9?client=natif", "video/x-matroska", "Film", false, 30.0)
        assertEquals("Stop", tv1.actions().last())
        assertEquals(listOf("SetAVTransportURI", "Play"), tv2.actions())
        assertEquals("dlna:uuid:chambre", g.session!!.appareil)
    }

    @Test
    fun `CA2 lire refuse par le televiseur - format_refuse, aucune session`() {
        chercher()
        tv1.fautes["SetAVTransportURI"] = 714
        try {
            g.lire("dlna:uuid:salon", "https://m/x.avi", "video/x-msvideo", "Film", false, null)
            fail()
        } catch (e: ErreurDiffusion) {
            assertEquals(Codes.FORMAT_REFUSE, e.code)
        }
        assertEquals(null, g.session)
    }

    @Test
    fun `CA2 televiseur injoignable apres decouverte - reseau`() {
        chercher()
        tv1.close()
        try {
            g.lire("dlna:uuid:salon", "https://m/x.ts", "video/mp2t", "TF1", true, null)
            fail()
        } catch (e: ErreurDiffusion) {
            assertEquals(Codes.RESEAU, e.code)
        }
    }
}
