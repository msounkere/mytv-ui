package com.msocasa.mytv.diffusion

import org.junit.Assert.assertEquals
import org.junit.Test

// US-49 CA2 : forme des objets du contrat partage avec US-50 (src/lib/natif.ts).
class ContratTest {
    @Test
    fun `CA2 Appareil - champs du contrat, facultatifs omis`() {
        assertEquals(
            mapOf("id" to "dlna:uuid:1", "nom" to "Salon", "protocole" to "dlna", "modele" to "LG OLED", "formats" to listOf("video/mp2t")),
            Contrat.appareil(Appareil("dlna:uuid:1", "Salon", Protocole.DLNA, "LG OLED", listOf("video/mp2t"))),
        )
        assertEquals(
            mapOf("id" to "cast:r1", "nom" to "Chromecast", "protocole" to "cast"),
            Contrat.appareil(Appareil("cast:r1", "Chromecast", Protocole.CAST)),
        )
        assertEquals(setOf("appareils"), Contrat.appareils(emptyList()).keys)
    }

    @Test
    fun `CA2 EtatAppareil - etats et unites du contrat`() {
        assertEquals(
            mapOf("appareil" to "dlna:uuid:1", "etat" to "lecture", "position" to 12.5, "duree" to 5400.0, "volume" to 100, "message" to "x"),
            Contrat.etat(EtatAppareil("dlna:uuid:1", Etat.LECTURE, 12.5, 5400.0, 140, "x")),
        )
        assertEquals(mapOf("appareil" to "a", "etat" to "connexion"), Contrat.etat(EtatAppareil("a", Etat.CONNEXION)))
        assertEquals(
            listOf("connexion", "lecture", "pause", "chargement", "arret", "erreur"),
            Etat.entries.map { it.js },
        )
        assertEquals(listOf("dlna", "cast"), Protocole.entries.map { it.js })
        assertEquals(setOf("lecture", "pause", "stop", "aller"), Actions.TOUTES)
        assertEquals(
            listOf("permission_refusee", "appareil_introuvable", "format_refuse", "reseau"),
            listOf(Codes.PERMISSION_REFUSEE, Codes.APPAREIL_INTROUVABLE, Codes.FORMAT_REFUSE, Codes.RESEAU),
        )
    }
}
