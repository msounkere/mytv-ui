package com.msocasa.mytv.diffusion

// Modele partage du module MytvDiffusion (US-49 CA2) : reflet exact du contrat TypeScript
// (src/lib/natif.ts, US-50). Aucune dependance Android : teste sur la JVM.

enum class Protocole(val js: String) { DLNA("dlna"), CAST("cast") }

data class Appareil(
    val id: String,
    val nom: String,
    val protocole: Protocole,
    val modele: String? = null,
    /** DLNA : types MIME annonces par GetProtocolInfo (Sink). */
    val formats: List<String>? = null,
)

enum class Etat(val js: String) {
    CONNEXION("connexion"),
    LECTURE("lecture"),
    PAUSE("pause"),
    CHARGEMENT("chargement"),
    ARRET("arret"),
    ERREUR("erreur"),
}

/** Etat d'une diffusion ; position et duree en secondes, volume 0..100. */
data class EtatAppareil(
    val appareil: String,
    val etat: Etat,
    val position: Double? = null,
    val duree: Double? = null,
    val volume: Int? = null,
    val message: String? = null,
)

/** Codes de rejet du contrat (champ `code` de l'erreur cote JS). */
object Codes {
    const val PERMISSION_REFUSEE = "permission_refusee"
    const val APPAREIL_INTROUVABLE = "appareil_introuvable"
    const val FORMAT_REFUSE = "format_refuse"
    const val RESEAU = "reseau"
}

class ErreurDiffusion(val code: String, message: String, cause: Throwable? = null) : Exception(message, cause)

/** Actions de `commande()`. */
object Actions {
    const val LECTURE = "lecture"
    const val PAUSE = "pause"
    const val STOP = "stop"
    const val ALLER = "aller"
    val TOUTES = setOf(LECTURE, PAUSE, STOP, ALLER)
}

/** Une diffusion en cours (DLNA ou Cast), pilotee par `commande()` et `volume()`. */
interface Diffusion {
    val appareil: String
    fun commande(action: String, position: Double?)
    fun volume(niveau: Int)
    /** Cesse de suivre l'appareil (sondage) sans rien lui envoyer. */
    fun fermer()
}
