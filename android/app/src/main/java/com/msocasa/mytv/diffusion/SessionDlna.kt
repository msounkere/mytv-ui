package com.msocasa.mytv.diffusion

import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Une diffusion DLNA : SetAVTransportURI + Play, puis sondage (~1 s) de GetTransportInfo /
 * GetPositionInfo (/ GetVolume une fois sur trois) traduit en evenements `etat`.
 */
class SessionDlna(
    override val appareil: String,
    private val renderer: RendererDlna,
    private val direct: Boolean,
    private val emettre: (EtatAppareil) -> Unit,
    private val planif: ScheduledExecutorService,
    private val periodeMs: Long = 1000,
    private val horloge: () -> Long = System::currentTimeMillis,
) : Diffusion {
    companion object {
        /** Beaucoup de televiseurs disent STOPPED juste apres Play : ce n'est pas une fin avant ce delai. */
        const val DELAI_DEMARRAGE_MS = 20_000L
        /** Echecs de sondage consecutifs avant d'annoncer une erreur. */
        const val ECHECS_MAX = 3
    }

    private val debut = horloge()
    @Volatile private var tache: ScheduledFuture<*>? = null
    @Volatile private var ferme = false
    @Volatile private var positionInitiale: Double? = null
    @Volatile private var dejaJoue = false
    @Volatile private var dernierePosition: Double? = null
    @Volatile private var derniereDuree: Double? = null
    @Volatile private var dernierVolume: Int? = null
    private var echecs = 0
    private var tours = 0

    /** Bloquant. `remplacer` : le televiseur lit deja un lien de mytv (zapping). */
    fun demarrer(url: String, type: String, titre: String, position: Double?, remplacer: Boolean = false) {
        emettre(EtatAppareil(appareil, Etat.CONNEXION))
        if (remplacer) runCatching { renderer.stop() }
        try {
            renderer.definirUri(url, type, titre, direct)
        } catch (e: ErreurUpnp) {
            // 705 (transport verrouille), 701 (transition impossible)... : certains televiseurs exigent
            // Stop avant un nouveau SetAVTransportURI. Un refus de format, lui, est definitif.
            if (e.code in Dlna.CODES_FORMAT || (e.code == null && e.statutHttp == 415)) throw e
            runCatching { renderer.stop() }
            renderer.definirUri(url, type, titre, direct)
        }
        renderer.lecture()
        positionInitiale = position?.takeIf { !direct && it > 0 }
        emettre(EtatAppareil(appareil, Etat.CHARGEMENT))
        if (!ferme) tache = planif.scheduleWithFixedDelay({ sonder() }, periodeMs, periodeMs, TimeUnit.MILLISECONDS)
    }

    /** Un tour de sondage (public pour les tests). */
    @Synchronized
    fun sonder() {
        if (ferme) return
        try {
            val (etatT, statut) = renderer.transport()
            var etat = Dlna.etat(etatT, statut)
            if (etat != Etat.ARRET) {
                val (pos, duree) = renderer.position()
                pos?.let { dernierePosition = it }
                duree?.let { derniereDuree = it }
            }
            if (tours++ % 3 == 0) runCatching { renderer.volume() }.getOrNull()?.let { dernierVolume = it }
            echecs = 0
            if (etat == Etat.LECTURE || etat == Etat.PAUSE) dejaJoue = true
            if (etat == Etat.ARRET && !dejaJoue && horloge() - debut < DELAI_DEMARRAGE_MS) etat = Etat.CHARGEMENT
            val cible = positionInitiale
            if (etat == Etat.LECTURE && cible != null) {
                // Reprise d'un film : Seek une fois la lecture effective (refuse avant par beaucoup de televiseurs).
                positionInitiale = null
                runCatching { renderer.aller(cible) }
            }
            val message = if (etat == Etat.ERREUR) "Le televiseur signale une erreur de lecture" else null
            emettre(EtatAppareil(appareil, etat, dernierePosition, if (direct) null else derniereDuree, dernierVolume, message))
            if (etat == Etat.ARRET || etat == Etat.ERREUR) fermer()
        } catch (e: Exception) {
            if (++echecs >= ECHECS_MAX) {
                fermer()
                emettre(EtatAppareil(appareil, Etat.ERREUR, dernierePosition, message = Dlna.traduire(e, "suivi").message))
            }
        }
    }

    override fun commande(action: String, position: Double?) {
        try {
            when (action) {
                Actions.LECTURE -> renderer.lecture()
                Actions.PAUSE -> renderer.pause()
                Actions.ALLER -> renderer.aller(position ?: throw IllegalArgumentException("position manquante"))
                Actions.STOP -> {
                    fermer()
                    renderer.stop()
                    emettre(EtatAppareil(appareil, Etat.ARRET, dernierePosition, if (direct) null else derniereDuree, dernierVolume))
                }
                else -> throw IllegalArgumentException("action inconnue : $action")
            }
        } catch (e: IllegalArgumentException) {
            throw e
        } catch (e: Exception) {
            throw Dlna.traduire(e, action)
        }
    }

    override fun volume(niveau: Int) {
        try {
            renderer.volume(niveau)
            dernierVolume = niveau.coerceIn(0, 100)
        } catch (e: Exception) {
            throw Dlna.traduire(e, "volume")
        }
    }

    /** Arret du televiseur sans evenement (on passe a un autre appareil). */
    fun arreterAppareil() {
        fermer()
        runCatching { renderer.stop() }
    }

    override fun fermer() {
        ferme = true
        tache?.cancel(false)
    }

    val estFermee get() = ferme
}
