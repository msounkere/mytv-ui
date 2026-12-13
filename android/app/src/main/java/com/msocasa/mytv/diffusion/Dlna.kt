package com.msocasa.mytv.diffusion

import java.io.IOException
import java.util.Locale

/** Regles DLNA pures : DIDL-Lite, protocolInfo, temps, etats, erreurs. */
object Dlna {
    /** Drapeaux DLNA, identiques aux en-tetes servis par mytv sur /cast (US-48 CA4). */
    const val FLAGS = "DLNA.ORG_FLAGS=01700000000000000000000000000000"

    /** Direct (MPEG-TS continu) : ni plages d'octets ni deplacement (OP=00) ; film : plages (OP=01). */
    fun protocolInfo(type: String, direct: Boolean): String =
        "http-get:*:$type:DLNA.ORG_OP=${if (direct) "00" else "01"};DLNA.ORG_CI=0;$FLAGS"

    /** Classe generique object.item.videoItem : la plus largement acceptee (LG, Samsung). */
    fun didl(titre: String, url: String, type: String, direct: Boolean): String {
        return "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" " +
            "xmlns:dc=\"http://purl.org/dc/elements/1.1/\" " +
            "xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\" " +
            "xmlns:dlna=\"urn:schemas-dlna-org:metadata-1-0/\">" +
            "<item id=\"mytv\" parentID=\"0\" restricted=\"1\">" +
            "<dc:title>${Xml.echapper(titre)}</dc:title>" +
            "<upnp:class>object.item.videoItem</upnp:class>" +
            "<res protocolInfo=\"${Xml.echapper(protocolInfo(type, direct))}\">${Xml.echapper(url)}</res>" +
            "</item></DIDL-Lite>"
    }

    /** Types MIME d'une liste protocolInfo (GetProtocolInfo, Sink), sans doublon ni joker. */
    fun formats(sink: String?): List<String> {
        if (sink.isNullOrBlank()) return emptyList()
        val res = LinkedHashSet<String>()
        for (entree in sink.split(',')) {
            val champs = entree.trim().split(':')
            if (champs.size < 3) continue
            val mime = champs[2].trim().lowercase(Locale.ROOT)
            if (mime.isNotEmpty() && mime != "*" && mime.contains('/')) res.add(mime)
        }
        return res.toList()
    }

    /** « H+:MM:SS[.F] » -> secondes ; null si absent ou NOT_IMPLEMENTED. */
    fun secondes(texte: String?): Double? {
        val t = texte?.trim() ?: return null
        val parties = t.split(':')
        if (parties.size != 3) return null
        val h = parties[0].removePrefix("+").toLongOrNull() ?: return null
        val m = parties[1].toLongOrNull() ?: return null
        val s = parties[2].toDoubleOrNull() ?: return null
        return h * 3600.0 + m * 60.0 + s
    }

    /** Secondes -> « H:MM:SS » (cible de Seek REL_TIME). */
    fun temps(secondes: Double): String {
        val total = secondes.coerceAtLeast(0.0).toLong()
        return String.format(Locale.ROOT, "%d:%02d:%02d", total / 3600, (total % 3600) / 60, total % 60)
    }

    /** CurrentTransportState / CurrentTransportStatus -> etat du contrat. */
    fun etat(transportState: String?, transportStatus: String?): Etat {
        if (transportStatus != null && transportStatus.uppercase(Locale.ROOT) == "ERROR_OCCURRED") return Etat.ERREUR
        return when (transportState?.uppercase(Locale.ROOT)) {
            "PLAYING" -> Etat.LECTURE
            "PAUSED_PLAYBACK", "PAUSED_RECORDING" -> Etat.PAUSE
            "STOPPED", "NO_MEDIA_PRESENT" -> Etat.ARRET
            else -> Etat.CHARGEMENT // TRANSITIONING, RECORDING, inconnu
        }
    }

    /**
     * Codes UPnP AVTransport signifiant « ce contenu, le televiseur n'en veut pas » :
     * 704 format non pris en charge, 714 type MIME illegal, 415 (type de media refuse, repris de HTTP).
     */
    val CODES_FORMAT = setOf(704, 714, 415)

    /** Toute erreur d'echange avec un televiseur -> rejet du contrat (format_refuse ou reseau). */
    fun traduire(e: Throwable, action: String): ErreurDiffusion = when {
        e is ErreurDiffusion -> e
        e is ErreurUpnp && (e.code in CODES_FORMAT || (e.code == null && e.statutHttp == 415)) ->
            ErreurDiffusion(Codes.FORMAT_REFUSE, "Le televiseur refuse ce format ($action : ${e.message})", e)
        e is ErreurUpnp -> ErreurDiffusion(Codes.RESEAU, "Le televiseur a refuse $action (${e.message})", e)
        e is IOException -> ErreurDiffusion(Codes.RESEAU, "Televiseur injoignable ($action : ${e.message ?: e.javaClass.simpleName})", e)
        else -> ErreurDiffusion(Codes.RESEAU, "Reponse illisible du televiseur ($action : ${e.message ?: e.javaClass.simpleName})", e)
    }
}

/** Un MediaRenderer DLNA (actions AVTransport, RenderingControl, ConnectionManager). Bloquant. */
class RendererDlna(val description: DescriptionRenderer, private val soap: ClientSoap) {
    private val av get() = description.avTransport
    private val instance = "InstanceID" to "0"

    private fun av(action: String, vararg args: Pair<String, String>): Map<String, String> =
        soap.appeler(av, action, listOf(instance, *args))

    /** Types MIME acceptes (GetProtocolInfo, Sink) ; vide si pas de ConnectionManager. */
    fun formats(): List<String> {
        val cm = description.connectionManager ?: return emptyList()
        return Dlna.formats(soap.appeler(cm, "GetProtocolInfo")["Sink"])
    }

    fun definirUri(url: String, type: String, titre: String, direct: Boolean) {
        av("SetAVTransportURI", "CurrentURI" to url, "CurrentURIMetaData" to Dlna.didl(titre, url, type, direct))
    }

    fun lecture() { av("Play", "Speed" to "1") }
    fun pause() { av("Pause") }
    fun stop() { av("Stop") }
    fun aller(secondes: Double) { av("Seek", "Unit" to "REL_TIME", "Target" to Dlna.temps(secondes)) }

    /** (CurrentTransportState, CurrentTransportStatus). */
    fun transport(): Pair<String?, String?> {
        val r = av("GetTransportInfo")
        return r["CurrentTransportState"] to r["CurrentTransportStatus"]
    }

    /** (position, duree) en secondes. */
    fun position(): Pair<Double?, Double?> {
        val r = av("GetPositionInfo")
        return Dlna.secondes(r["RelTime"]) to Dlna.secondes(r["TrackDuration"])?.takeIf { it > 0 }
    }

    fun volume(): Int? {
        val rc = description.renderingControl ?: return null
        return soap.appeler(rc, "GetVolume", listOf(instance, "Channel" to "Master"))["CurrentVolume"]?.trim()?.toIntOrNull()
    }

    fun volume(niveau: Int) {
        val rc = description.renderingControl ?: throw ErreurUpnp(null, "pas de RenderingControl", 0)
        soap.appeler(rc, "SetVolume", listOf(instance, "Channel" to "Master", "DesiredVolume" to niveau.coerceIn(0, 100).toString()))
    }
}
