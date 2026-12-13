package com.msocasa.mytv.diffusion

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.mediarouter.media.MediaRouteSelector
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.CastDevice
import com.google.android.gms.cast.CastMediaControlIntent
import com.google.android.gms.cast.MediaInfo
import com.google.android.gms.cast.MediaLoadRequestData
import com.google.android.gms.cast.MediaMetadata
import com.google.android.gms.cast.MediaSeekOptions
import com.google.android.gms.cast.MediaStatus
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManagerListener
import com.google.android.gms.cast.framework.media.RemoteMediaClient
import java.util.concurrent.Executors

/**
 * Google Cast (US-49 CA4) : recepteur par defaut de Google (CC1AD845), decouverte par MediaRouter,
 * lecture et commandes par RemoteMediaClient. Tout se passe sur le fil principal (exigence du SDK).
 */
class DiffusionCast(
    private val contexte: Context,
    private val surAppareils: () -> Unit,
    private val surEtat: (EtatAppareil) -> Unit,
) {
    private val principal = Handler(Looper.getMainLooper())
    private val routeur = MediaRouter.getInstance(contexte)
    private val selecteur = MediaRouteSelector.Builder()
        .addControlCategory(CastMediaControlIntent.categoryForCast(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID))
        .build()
    @Volatile private var castContext: CastContext? = null
    @Volatile var appareils: List<Appareil> = emptyList()
        private set
    private var rechercheActive = false

    private class Attente(val id: String, val routeId: String, val charger: (CastSession) -> Unit, val echec: (ErreurDiffusion) -> Unit)
    private var attente: Attente? = null

    /** Diffusion Cast en cours (null si aucune). */
    @Volatile var session: SessionCast? = null
        private set

    private val rappelRouteur = object : MediaRouter.Callback() {
        override fun onRouteAdded(router: MediaRouter, route: MediaRouter.RouteInfo) = actualiser()
        override fun onRouteRemoved(router: MediaRouter, route: MediaRouter.RouteInfo) = actualiser()
        override fun onRouteChanged(router: MediaRouter, route: MediaRouter.RouteInfo) = actualiser()
    }

    private val rappelSessions = object : SessionManagerListener<CastSession> {
        override fun onSessionStarted(s: CastSession, sessionId: String) = sessionPrete(s)
        override fun onSessionResumed(s: CastSession, wasSuspended: Boolean) = sessionPrete(s)
        override fun onSessionStartFailed(s: CastSession, error: Int) = sessionEchouee("connexion refusee ($error)")
        override fun onSessionResumeFailed(s: CastSession, error: Int) = sessionEchouee("reprise refusee ($error)")
        override fun onSessionEnded(s: CastSession, error: Int) {
            session?.let { it.terminee(); session = null }
        }
        override fun onSessionSuspended(s: CastSession, reason: Int) {}
        override fun onSessionStarting(s: CastSession) {}
        override fun onSessionEnding(s: CastSession) {}
        override fun onSessionResuming(s: CastSession, sessionId: String) {}
    }

    init {
        // Sans services Google Play (ou sans Cast), le reste du module (DLNA) fonctionne quand meme.
        try {
            CastContext.getSharedInstance(contexte, Executors.newSingleThreadExecutor())
                .addOnSuccessListener { ctx ->
                    principal.post {
                        castContext = ctx
                        ctx.sessionManager.addSessionManagerListener(rappelSessions, CastSession::class.java)
                    }
                }
        } catch (_: Exception) {
        }
    }

    private fun routes(): List<MediaRouter.RouteInfo> =
        routeur.routes.filter { !it.isDefault && it.isEnabled && it.matchesSelector(selecteur) }

    private fun actualiser() {
        val nouveaux = routes().map { r ->
            Appareil("cast:${r.id}", r.name, Protocole.CAST, CastDevice.getFromBundle(r.extras)?.modelName)
        }
        if (nouveaux != appareils) {
            appareils = nouveaux
            surAppareils()
        }
    }

    /** Fil principal. Recherche active jusqu'a arreter(). */
    fun demarrer() {
        if (rechercheActive) routeur.removeCallback(rappelRouteur)
        routeur.addCallback(selecteur, rappelRouteur, MediaRouter.CALLBACK_FLAG_PERFORM_ACTIVE_SCAN)
        rechercheActive = true
        actualiser()
    }

    fun arreter() {
        if (rechercheActive) routeur.removeCallback(rappelRouteur)
        rechercheActive = false
    }

    fun connait(id: String) = appareils.any { it.id == id }

    /** Fil principal ; `fin(null)` une fois le media charge par le televiseur. */
    fun lire(id: String, url: String, type: String, titre: String, direct: Boolean, position: Double?, fin: (ErreurDiffusion?) -> Unit) {
        val route = routes().firstOrNull { "cast:${it.id}" == id }
            ?: return fin(ErreurDiffusion(Codes.APPAREIL_INTROUVABLE, "Televiseur Cast introuvable : $id"))
        val ctx = castContext
            ?: return fin(ErreurDiffusion(Codes.RESEAU, "Google Cast indisponible sur ce telephone (services Google Play)"))
        surEtat(EtatAppareil(id, Etat.CONNEXION))
        session?.fermer()
        session = null
        val charger: (CastSession) -> Unit = { cs -> charger(cs, id, url, type, titre, direct, position, fin) }
        val courante = ctx.sessionManager.currentCastSession
        val appareilRoute = CastDevice.getFromBundle(route.extras)
        if (courante != null && courante.isConnected && appareilRoute != null &&
            courante.castDevice?.deviceId == appareilRoute.deviceId
        ) {
            charger(courante)
            return
        }
        attente?.echec?.invoke(ErreurDiffusion(Codes.RESEAU, "Connexion remplacee"))
        val a = Attente(id, route.id, charger, fin)
        attente = a
        routeur.selectRoute(route)
        principal.postDelayed({
            if (attente === a) {
                attente = null
                fin(ErreurDiffusion(Codes.RESEAU, "Le televiseur Cast ne repond pas"))
            }
        }, 20_000)
    }

    private fun sessionPrete(s: CastSession) {
        val a = attente ?: return
        attente = null
        a.charger(s)
    }

    private fun sessionEchouee(raison: String) {
        val a = attente ?: return
        attente = null
        a.echec(ErreurDiffusion(Codes.RESEAU, "Google Cast : $raison"))
    }

    private fun charger(cs: CastSession, id: String, url: String, type: String, titre: String, direct: Boolean, position: Double?, fin: (ErreurDiffusion?) -> Unit) {
        val client = cs.remoteMediaClient ?: return fin(ErreurDiffusion(Codes.RESEAU, "Session Cast sans lecteur"))
        val meta = MediaMetadata(MediaMetadata.MEDIA_TYPE_MOVIE).apply { putString(MediaMetadata.KEY_TITLE, titre) }
        val media = MediaInfo.Builder(url)
            .setContentType(type)
            .setStreamType(if (direct) MediaInfo.STREAM_TYPE_LIVE else MediaInfo.STREAM_TYPE_BUFFERED)
            .setMetadata(meta)
            .build()
        val requete = MediaLoadRequestData.Builder().setMediaInfo(media).setAutoplay(true)
        if (!direct && position != null && position > 0) requete.setCurrentTime((position * 1000).toLong())
        surEtat(EtatAppareil(id, Etat.CHARGEMENT))
        client.load(requete.build()).setResultCallback { r ->
            if (r.status.isSuccess) {
                val s = SessionCast(id, cs, client, direct, surEtat, principal)
                session = s
                s.demarrerSuivi()
                fin(null)
            } else {
                // Le recepteur par defaut a refuse ou n'a pas su lire le flux.
                fin(ErreurDiffusion(Codes.FORMAT_REFUSE, "Le televiseur Cast refuse ce flux (${r.status.statusCode})"))
            }
        }
    }

    /** Arrete la diffusion Cast (passage a un televiseur DLNA, par exemple). */
    fun arreterDiffusion() {
        session?.let { s ->
            session = null
            runCatching { s.commande(Actions.STOP, null) }
        }
    }

    fun fermer() {
        arreter()
        session?.fermer()
        castContext?.sessionManager?.removeSessionManagerListener(rappelSessions, CastSession::class.java)
    }
}

/** Diffusion Cast en cours : commandes et etats (~1 s) par RemoteMediaClient. Fil principal. */
class SessionCast(
    override val appareil: String,
    private val cs: CastSession,
    private val client: RemoteMediaClient,
    private val direct: Boolean,
    private val emettre: (EtatAppareil) -> Unit,
    private val principal: Handler,
) : Diffusion {
    private var actif = true
    private var dejaJoue = false
    private val sondage = object : Runnable {
        override fun run() {
            if (!actif) return
            val e = etat()
            emettre(e)
            if (e.etat == Etat.ARRET || e.etat == Etat.ERREUR) actif = false else principal.postDelayed(this, 1000)
        }
    }

    fun demarrerSuivi() = principal.postDelayed(sondage, 1000)

    private fun etat(): EtatAppareil {
        val etatJoueur = client.playerState
        var etat = when (etatJoueur) {
            MediaStatus.PLAYER_STATE_PLAYING -> Etat.LECTURE
            MediaStatus.PLAYER_STATE_PAUSED -> Etat.PAUSE
            MediaStatus.PLAYER_STATE_BUFFERING, MediaStatus.PLAYER_STATE_LOADING -> Etat.CHARGEMENT
            MediaStatus.PLAYER_STATE_IDLE -> when (client.idleReason) {
                MediaStatus.IDLE_REASON_ERROR -> Etat.ERREUR
                MediaStatus.IDLE_REASON_NONE -> if (dejaJoue) Etat.ARRET else Etat.CHARGEMENT
                else -> Etat.ARRET // FINISHED, CANCELED, INTERRUPTED
            }
            else -> Etat.CHARGEMENT
        }
        if (etat == Etat.LECTURE || etat == Etat.PAUSE) dejaJoue = true
        if (!cs.isConnected) etat = Etat.ARRET
        val position = client.approximateStreamPosition.takeIf { it > 0 }?.let { it / 1000.0 }
        val duree = if (direct) null else client.streamDuration.takeIf { it > 0 }?.let { it / 1000.0 }
        val volume = runCatching { (cs.volume * 100).toInt() }.getOrNull()
        val message = if (etat == Etat.ERREUR) "Le televiseur Cast signale une erreur de lecture" else null
        return EtatAppareil(appareil, etat, position, duree, volume, message)
    }

    override fun commande(action: String, position: Double?) {
        when (action) {
            Actions.LECTURE -> client.play()
            Actions.PAUSE -> client.pause()
            Actions.ALLER -> client.seek(
                MediaSeekOptions.Builder().setPosition(((position ?: throw IllegalArgumentException("position manquante")) * 1000).toLong()).build(),
            )
            Actions.STOP -> {
                val e = etat().copy(etat = Etat.ARRET, message = null)
                fermer()
                client.stop()
                CastContext.getSharedInstance()?.sessionManager?.endCurrentSession(true)
                emettre(e)
            }
            else -> throw IllegalArgumentException("action inconnue : $action")
        }
    }

    override fun volume(niveau: Int) {
        cs.volume = niveau.coerceIn(0, 100) / 100.0
    }

    /** La session Cast s'est terminee cote televiseur ou systeme. */
    fun terminee() {
        if (!actif) return
        fermer()
        emettre(EtatAppareil(appareil, Etat.ARRET))
    }

    override fun fermer() {
        actif = false
        principal.removeCallbacks(sondage)
    }
}
