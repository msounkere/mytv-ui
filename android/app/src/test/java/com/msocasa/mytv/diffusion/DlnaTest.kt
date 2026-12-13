package com.msocasa.mytv.diffusion

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

// US-49 CA3 : enveloppes SOAP, DIDL-Lite, etats et erreurs UPnP, contre un faux televiseur.
class DlnaTest {
    private val tv = FauxTeleviseur()
    private val planif = Executors.newSingleThreadScheduledExecutor()
    private val soap = ClientSoap()
    private val renderer = RendererDlna(Description.analyser(soap.lire(tv.location), tv.location), soap)

    @After
    fun fin() {
        planif.shutdownNow()
        tv.close()
    }

    private val titrePiege = "Tom & Jerry <l'été> \"spécial\" — Noël"
    private val lien = "https://mytv.msocasa.com/api/v1/cast/abc/vod/12?client=natif&t=30"

    @Test
    fun `CA3 enveloppe SOAP - en-tetes, espace de noms du service et arguments echappes`() {
        renderer.definirUri(lien, "video/x-matroska", titrePiege, direct = false)
        val a = tv.appelsDe("SetAVTransportURI").single()
        assertEquals("\"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI\"", a.soapAction)
        assertTrue(a.contentType!!.startsWith("text/xml"))
        assertTrue(a.contentType.orEmpty().contains("utf-8"))
        assertEquals("/ctl/av", a.chemin)
        assertTrue(a.corps.contains("<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\""))
        assertTrue(a.corps.contains("<u:SetAVTransportURI xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\">"))
        assertTrue(a.corps.contains("<InstanceID>0</InstanceID>"))
        // L'URL est echappee (le & de la requete) et relue a l'identique par le televiseur.
        assertTrue(a.corps.contains("<CurrentURI>https://mytv.msocasa.com/api/v1/cast/abc/vod/12?client=natif&amp;t=30</CurrentURI>"))
        assertEquals(lien, a.argument("CurrentURI"))
    }

    @Test
    fun `CA3 DIDL-Lite - titre piege et accents, protocolInfo du film, double echappement dans SOAP`() {
        renderer.definirUri(lien, "video/x-matroska", titrePiege, direct = false)
        val a = tv.appelsDe("SetAVTransportURI").single()
        // Dans l'enveloppe, le DIDL est du texte : aucune balise DIDL brute.
        assertFalse(a.corps.contains("<DIDL-Lite"))
        assertTrue(a.corps.contains("&lt;DIDL-Lite"))
        assertTrue(a.corps.contains("Tom &amp;amp; Jerry &amp;lt;l&amp;apos;été&amp;gt; &amp;quot;spécial&amp;quot; — Noël"))
        // Le televiseur desechappe une fois et analyse le DIDL : on retrouve exactement le titre et l'URL.
        val didl = Xml.analyser(a.argument("CurrentURIMetaData")!!).documentElement
        assertEquals("DIDL-Lite", Xml.nomLocal(didl))
        val item = Xml.enfant(didl, "item")!!
        assertEquals(titrePiege, Xml.texte(item, "title"))
        assertEquals("object.item.videoItem", Xml.texte(item, "class"))
        val res = Xml.enfant(item, "res")!!
        assertEquals(lien, res.textContent)
        assertEquals("http-get:*:video/x-matroska:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000", res.getAttribute("protocolInfo"))
    }

    @Test
    fun `CA3 protocolInfo du direct MPEG-TS sans plages d'octets`() {
        assertEquals(
            "http-get:*:video/mp2t:DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000",
            Dlna.protocolInfo("video/mp2t", direct = true),
        )
        assertEquals("a&amp;b&lt;c&gt;d&quot;e&apos;f é", Xml.echapper("a&b<c>d\"e'f é"))
    }

    @Test
    fun `CA3 GetProtocolInfo - types MIME du Sink sans doublon ni joker`() {
        assertEquals(listOf("video/mp2t", "video/x-matroska", "video/mp4"), renderer.formats())
        assertEquals("urn:schemas-upnp-org:service:ConnectionManager:1#GetProtocolInfo", tv.appelsDe("GetProtocolInfo").single().soapAction!!.trim('"'))
        assertEquals(emptyList<String>(), Dlna.formats(""))
        assertEquals(listOf("audio/mpeg"), Dlna.formats("http-get:*:AUDIO/MPEG:*, bad"))
    }

    @Test
    fun `CA3 Play, Pause, Stop, Seek REL_TIME, volume`() {
        renderer.lecture()
        assertEquals("1", tv.appelsDe("Play").single().argument("Speed"))
        renderer.pause()
        renderer.aller(3723.9)
        val seek = tv.appelsDe("Seek").single()
        assertEquals("REL_TIME", seek.argument("Unit"))
        assertEquals("1:02:03", seek.argument("Target"))
        renderer.stop()
        assertEquals(listOf("Play", "Pause", "Seek", "Stop"), tv.actions())
        renderer.volume(130)
        val sv = tv.appelsDe("SetVolume").single()
        assertEquals("/ctl/rc", sv.chemin)
        assertEquals("Master", sv.argument("Channel"))
        assertEquals("100", sv.argument("DesiredVolume"))
        tv.volume = 37
        assertEquals(37, renderer.volume())
    }

    @Test
    fun `CA3 temps UPnP`() {
        assertEquals(3723.5, Dlna.secondes("1:02:03.500")!!, 0.001)
        assertEquals(59.0, Dlna.secondes("00:00:59")!!, 0.001)
        assertEquals(36000.0, Dlna.secondes("10:00:00")!!, 0.001)
        assertNull(Dlna.secondes("NOT_IMPLEMENTED"))
        assertNull(Dlna.secondes(""))
        assertEquals("0:00:00", Dlna.temps(-5.0))
        assertEquals("2:00:05", Dlna.temps(7205.0))
    }

    @Test
    fun `CA3 traduction des etats UPnP`() {
        assertEquals(Etat.LECTURE, Dlna.etat("PLAYING", "OK"))
        assertEquals(Etat.PAUSE, Dlna.etat("PAUSED_PLAYBACK", "OK"))
        assertEquals(Etat.PAUSE, Dlna.etat("PAUSED_RECORDING", null))
        assertEquals(Etat.CHARGEMENT, Dlna.etat("TRANSITIONING", "OK"))
        assertEquals(Etat.ARRET, Dlna.etat("STOPPED", "OK"))
        assertEquals(Etat.ARRET, Dlna.etat("NO_MEDIA_PRESENT", "OK"))
        assertEquals(Etat.ERREUR, Dlna.etat("STOPPED", "ERROR_OCCURRED"))
        assertEquals(Etat.CHARGEMENT, Dlna.etat("VENDOR_DEFINED", null))
    }

    @Test
    fun `CA3 traduction des erreurs UPnP en codes du contrat`() {
        for (code in listOf(714, 415, 704)) {
            tv.fautes["SetAVTransportURI"] = code
            try {
                renderer.definirUri(lien, "video/x-msvideo", "x", false)
                fail("faute $code attendue")
            } catch (e: ErreurUpnp) {
                assertEquals(code, e.code)
                assertEquals(500, e.statutHttp)
                assertEquals(Codes.FORMAT_REFUSE, Dlna.traduire(e, "lecture").code)
            }
        }
        assertEquals(Codes.FORMAT_REFUSE, Dlna.traduire(ErreurUpnp(null, null, 415), "x").code)
        assertEquals(Codes.RESEAU, Dlna.traduire(ErreurUpnp(701, "Transition not available", 500), "x").code)
        assertEquals(Codes.RESEAU, Dlna.traduire(IOException("connect timed out"), "x").code)
        assertEquals(Codes.APPAREIL_INTROUVABLE, Dlna.traduire(ErreurDiffusion(Codes.APPAREIL_INTROUVABLE, "x"), "x").code)
    }

    @Test
    fun `CA3 faute illisible - code absent, statut HTTP conserve`() {
        tv.statutsBruts["Play"] = 503
        try {
            renderer.lecture()
            fail()
        } catch (e: ErreurUpnp) {
            assertNull(e.code)
            assertEquals(503, e.statutHttp)
            assertEquals(Codes.RESEAU, Dlna.traduire(e, "lecture").code)
        }
    }

    // --- Session : lecture, sondage, commandes -------------------------------------------------

    private val etats = CopyOnWriteArrayList<EtatAppareil>()

    private fun session(direct: Boolean, horloge: () -> Long = System::currentTimeMillis) =
        SessionDlna("dlna:uuid:faux-tv-1", renderer, direct, { etats.add(it) }, planif, periodeMs = 3_600_000, horloge = horloge)

    @Test
    fun `CA3 lire un film - SetAVTransportURI puis Play, reprise par Seek une fois en lecture`() {
        val s = session(direct = false)
        s.demarrer(lien, "video/x-matroska", "Film", position = 600.0)
        assertEquals(listOf("SetAVTransportURI", "Play"), tv.actions())
        assertEquals(listOf(Etat.CONNEXION, Etat.CHARGEMENT), etats.map { it.etat })
        tv.relTime = "0:10:02"
        s.sonder()
        assertEquals("0:10:00", tv.appelsDe("Seek").single().argument("Target"))
        val e = etats.last()
        assertEquals(Etat.LECTURE, e.etat)
        assertEquals(602.0, e.position!!, 0.0)
        assertEquals(5400.0, e.duree!!, 0.0)
        assertEquals(12, e.volume)
        assertEquals("dlna:uuid:faux-tv-1", e.appareil)
        s.sonder()
        assertEquals(1, tv.appelsDe("Seek").size) // une seule fois
    }

    @Test
    fun `CA3 lire le direct - pas de Seek ni de duree`() {
        val s = session(direct = true)
        s.demarrer("https://mytv.msocasa.com/api/v1/cast/j/live/tf1.ts", "video/mp2t", "TF1", position = 50.0)
        val didl = Xml.analyser(tv.appelsDe("SetAVTransportURI").single().argument("CurrentURIMetaData")!!).documentElement
        assertTrue(Xml.descendant(didl, "res")!!.getAttribute("protocolInfo").contains("DLNA.ORG_OP=00"))
        s.sonder()
        assertTrue(tv.appelsDe("Seek").isEmpty())
        assertNull(etats.last().duree)
        assertEquals(Etat.LECTURE, etats.last().etat)
    }

    @Test
    fun `CA3 STOPPED juste apres Play reste chargement, puis arret apres lecture`() {
        var maintenant = 0L
        val s = session(direct = false) { maintenant }
        tv.statutsBruts.clear()
        s.demarrer(lien, "video/mp4", "Film", null)
        tv.etatTransport = "STOPPED"
        s.sonder()
        assertEquals(Etat.CHARGEMENT, etats.last().etat)
        tv.etatTransport = "PLAYING"
        s.sonder()
        assertEquals(Etat.LECTURE, etats.last().etat)
        tv.etatTransport = "PAUSED_PLAYBACK"
        s.sonder()
        assertEquals(Etat.PAUSE, etats.last().etat)
        tv.etatTransport = "STOPPED"
        s.sonder()
        assertEquals(Etat.ARRET, etats.last().etat)
        assertTrue(s.estFermee)
        val n = etats.size
        s.sonder()
        assertEquals(n, etats.size) // plus de sondage apres la fin
    }

    @Test
    fun `CA3 STOPPED longtemps apres le demarrage est un arret`() {
        var maintenant = 0L
        val s = session(direct = false) { maintenant }
        s.demarrer(lien, "video/mp4", "Film", null)
        tv.etatTransport = "STOPPED"
        maintenant = SessionDlna.DELAI_DEMARRAGE_MS + 1
        s.sonder()
        assertEquals(Etat.ARRET, etats.last().etat)
    }

    @Test
    fun `CA3 erreur du televiseur et televiseur muet`() {
        val s = session(direct = false)
        s.demarrer(lien, "video/mp4", "Film", null)
        tv.statutTransport = "ERROR_OCCURRED"
        s.sonder()
        assertEquals(Etat.ERREUR, etats.last().etat)
        assertTrue(etats.last().message!!.isNotEmpty())

        etats.clear()
        val s2 = session(direct = false)
        tv.statutTransport = "OK"
        s2.demarrer(lien, "video/mp4", "Film", null)
        tv.close()
        repeat(SessionDlna.ECHECS_MAX) { s2.sonder() }
        assertEquals(Etat.ERREUR, etats.last().etat)
        assertTrue(etats.last().message!!.contains("injoignable"))
    }

    @Test
    fun `CA3 commandes de la session et rejet format_refuse`() {
        val s = session(direct = false)
        s.demarrer(lien, "video/mp4", "Film", null)
        s.commande(Actions.PAUSE, null)
        s.commande(Actions.LECTURE, null)
        s.commande(Actions.ALLER, 90.0)
        s.volume(40)
        s.commande(Actions.STOP, null)
        assertEquals(listOf("SetAVTransportURI", "Play", "Pause", "Play", "Seek", "SetVolume", "Stop"), tv.actions())
        assertEquals(Etat.ARRET, etats.last().etat)
        assertEquals(40, etats.last().volume)
        assertTrue(s.estFermee)

        tv.fautes["SetAVTransportURI"] = 714
        try {
            session(direct = false).demarrer(lien, "video/x-msvideo", "Film", null)
            fail()
        } catch (e: Exception) {
            assertEquals(Codes.FORMAT_REFUSE, Dlna.traduire(e, "lecture").code)
        }
        tv.fautes.clear()
        tv.fautes["Pause"] = 701
        try {
            s.commande(Actions.PAUSE, null)
            fail()
        } catch (e: ErreurDiffusion) {
            assertEquals(Codes.RESEAU, e.code)
        }
    }

    @Test
    fun `CA3 televiseur occupe - Stop puis nouvel essai de SetAVTransportURI`() {
        tv.fautesTemporaires["SetAVTransportURI"] = 1 // 705 Transport locked
        session(direct = true).demarrer(lien, "video/mp2t", "TF1", null)
        assertEquals(listOf("SetAVTransportURI", "Stop", "SetAVTransportURI", "Play"), tv.actions())
    }

    @Test
    fun `CA3 le sondage planifie tourne environ chaque seconde`() {
        val s = SessionDlna("dlna:x", renderer, false, { etats.add(it) }, planif, periodeMs = 50)
        s.demarrer(lien, "video/mp4", "Film", null)
        Thread.sleep(400)
        s.fermer()
        planif.shutdown()
        planif.awaitTermination(2, TimeUnit.SECONDS)
        assertTrue(tv.appelsDe("GetTransportInfo").size >= 3)
        assertTrue(tv.appelsDe("GetPositionInfo").size >= 3)
    }
}
