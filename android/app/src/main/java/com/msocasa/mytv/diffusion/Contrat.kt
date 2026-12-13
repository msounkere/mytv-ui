package com.msocasa.mytv.diffusion

/**
 * Forme exacte des objets envoyes a JS (contrat US-49 CA2, partage avec src/lib/natif.ts).
 * Pure (cles et valeurs JSON simples) pour etre testee sur la JVM ; le plugin la convertit en JSObject.
 * Les champs facultatifs absents ne sont pas emis (jamais de null).
 */
object Contrat {
    const val EVENEMENT_APPAREILS = "appareils"
    const val EVENEMENT_ETAT = "etat"

    fun appareil(a: Appareil): Map<String, Any> = buildMap {
        put("id", a.id)
        put("nom", a.nom)
        put("protocole", a.protocole.js)
        a.modele?.let { put("modele", it) }
        a.formats?.let { put("formats", it.toList()) }
    }

    fun appareils(liste: List<Appareil>): Map<String, Any> = mapOf("appareils" to liste.map(::appareil))

    fun etat(e: EtatAppareil): Map<String, Any> = buildMap {
        put("appareil", e.appareil)
        put("etat", e.etat.js)
        e.position?.let { put("position", it) }
        e.duree?.let { put("duree", it) }
        e.volume?.let { put("volume", it.coerceIn(0, 100)) }
        e.message?.let { put("message", it) }
    }
}
