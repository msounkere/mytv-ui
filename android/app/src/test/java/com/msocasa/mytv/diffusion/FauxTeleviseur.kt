package com.msocasa.mytv.diffusion

import com.sun.net.httpserver.HttpServer
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets
import java.util.concurrent.CopyOnWriteArrayList

/** Requete SOAP recue par le faux televiseur. */
data class AppelSoap(val chemin: String, val soapAction: String?, val contentType: String?, val corps: String) {
    val action: String get() = soapAction.orEmpty().trim('"').substringAfter('#')
    /** Valeur d'un argument, desechappee par un vrai analyseur XML (comme le ferait le televiseur). */
    fun argument(nom: String): String? {
        val doc = Xml.analyser(corps).documentElement
        val a = Xml.descendant(doc, action) ?: return null
        return Xml.texte(a, nom) ?: Xml.enfant(a, nom)?.textContent
    }
}

/**
 * Faux MediaRenderer DLNA (HTTP/SOAP, com.sun.net.httpserver) : description, ConnectionManager,
 * AVTransport et RenderingControl, avec etat de transport et fautes programmables.
 */
class FauxTeleviseur(
    val nom: String = "Salon & Cuisine <LG>",
    val udn: String = "uuid:faux-tv-1",
    /** Le MediaRenderer est un appareil embarque d'une racine (cas Samsung). */
    private val embarque: Boolean = false,
    /** Chemins de controle relatifs, resolus avec URLBase. */
    private val urlBase: Boolean = false,
) : AutoCloseable {
    val appels = CopyOnWriteArrayList<AppelSoap>()
    @Volatile var sink = "http-get:*:video/mp2t:DLNA.ORG_PN=MPEG_TS_HD_EU,http-get:*:video/x-matroska:*,http-get:*:video/mp4:*,http-get:*:video/mp4:DLNA.ORG_PN=AVC_MP4,http-get:*:*:*"
    @Volatile var etatTransport = "STOPPED"
    @Volatile var statutTransport = "OK"
    @Volatile var relTime = "0:00:00"
    @Volatile var duree = "1:30:00"
    @Volatile var volume = 12
    /** action -> code UPnP renvoye en faute (HTTP 500). */
    val fautes = HashMap<String, Int>()
    /** action -> nombre de fautes avant succes (le reste du temps : succes). */
    val fautesTemporaires = HashMap<String, Int>()
    /** action -> statut HTTP brut renvoye sans corps UPnP. */
    val statutsBruts = HashMap<String, Int>()
    @Volatile var descriptionRequetes = 0

    private val serveur: HttpServer = HttpServer.create(InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0)
    val port get() = serveur.address.port
    val location get() = "http://127.0.0.1:$port/dmr/description.xml"

    init {
        serveur.createContext("/dmr/description.xml") { ex ->
            descriptionRequetes++
            repondre(ex, 200, description(), "text/xml; charset=\"utf-8\"")
        }
        serveur.createContext("/ctl/") { ex ->
            val corps = String(ex.requestBody.readBytes(), StandardCharsets.UTF_8)
            val appel = AppelSoap(ex.requestURI.path, ex.requestHeaders.getFirst("SOAPACTION"), ex.requestHeaders.getFirst("Content-Type"), corps)
            appels.add(appel)
            val action = appel.action
            statutsBruts[action]?.let { repondre(ex, it, "", "text/plain"); return@createContext }
            val temporaire = fautesTemporaires[action] ?: 0
            val code = fautes[action] ?: if (temporaire > 0) { fautesTemporaires[action] = temporaire - 1; 705 } else null
            if (code != null) {
                repondre(ex, 500, faute(code), "text/xml; charset=\"utf-8\"")
                return@createContext
            }
            val sorties: List<Pair<String, String>> = when (action) {
                "GetProtocolInfo" -> listOf("Source" to "", "Sink" to sink)
                "GetTransportInfo" -> listOf("CurrentTransportState" to etatTransport, "CurrentTransportStatus" to statutTransport, "CurrentSpeed" to "1")
                "GetPositionInfo" -> listOf("Track" to "1", "TrackDuration" to duree, "RelTime" to relTime, "AbsTime" to "NOT_IMPLEMENTED")
                "GetVolume" -> listOf("CurrentVolume" to volume.toString())
                "SetVolume" -> { volume = appel.argument("DesiredVolume")!!.toInt(); emptyList() }
                "Play" -> { etatTransport = "PLAYING"; emptyList() }
                "Pause" -> { etatTransport = "PAUSED_PLAYBACK"; emptyList() }
                "Stop" -> { etatTransport = "STOPPED"; emptyList() }
                else -> emptyList()
            }
            val type = appel.soapAction!!.trim('"').substringBefore('#')
            repondre(ex, 200, reponse(type, action, sorties), "text/xml; charset=\"utf-8\"")
        }
        serveur.start()
    }

    fun appelsDe(action: String) = appels.filter { it.action == action }
    fun actions() = appels.map { it.action }

    private fun repondre(ex: com.sun.net.httpserver.HttpExchange, statut: Int, corps: String, type: String) {
        val b = corps.toByteArray(StandardCharsets.UTF_8)
        ex.responseHeaders.add("Content-Type", type)
        ex.sendResponseHeaders(statut, if (b.isEmpty()) -1 else b.size.toLong())
        if (b.isNotEmpty()) ex.responseBody.use { it.write(b) } else ex.close()
    }

    private fun services(prefixe: String) = """
        <serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><serviceId>urn:upnp-org:serviceId:RenderingControl</serviceId><SCPDURL>/rc.xml</SCPDURL><controlURL>${prefixe}ctl/rc</controlURL><eventSubURL>/evt/rc</eventSubURL></service>
          <service><serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType><serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId><SCPDURL>/cm.xml</SCPDURL><controlURL>${prefixe}ctl/cm</controlURL><eventSubURL>/evt/cm</eventSubURL></service>
          <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><serviceId>urn:upnp-org:serviceId:AVTransport</serviceId><SCPDURL>/av.xml</SCPDURL><controlURL>${prefixe}ctl/av</controlURL><eventSubURL>/evt/av</eventSubURL></service>
        </serviceList>"""

    private fun description(): String {
        val prefixe = if (urlBase) "" else "/"
        val base = if (urlBase) "<URLBase>http://127.0.0.1:$port/</URLBase>" else ""
        val renderer = """
            <device>
              <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
              <friendlyName>${Xml.echapper(nom)}</friendlyName>
              <manufacturer>LG Electronics</manufacturer>
              <modelName>OLED55C3</modelName>
              <UDN>$udn</UDN>
              ${services(prefixe)}
            </device>"""
        val device = if (embarque) {
            """<device><deviceType>urn:samsung.com:device:RemoteControlReceiver:1</deviceType><friendlyName>Racine</friendlyName><UDN>uuid:racine</UDN>
               <deviceList>$renderer</deviceList></device>"""
        } else renderer
        return "﻿<?xml version=\"1.0\"?>\n<root xmlns=\"urn:schemas-upnp-org:device-1-0\"><specVersion><major>1</major><minor>0</minor></specVersion>$base$device</root>"
    }

    private fun reponse(type: String, action: String, sorties: List<Pair<String, String>>): String =
        "<?xml version=\"1.0\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body>" +
            "<u:${action}Response xmlns:u=\"$type\">" +
            sorties.joinToString("") { (n, v) -> "<$n>${Xml.echapper(v)}</$n>" } +
            "</u:${action}Response></s:Body></s:Envelope>"

    private fun faute(code: Int) =
        "<?xml version=\"1.0\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\"><s:Body><s:Fault>" +
            "<faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail>" +
            "<UPnPError xmlns=\"urn:schemas-upnp-org:control-1-0\"><errorCode>$code</errorCode><errorDescription>Erreur $code</errorDescription></UPnPError>" +
            "</detail></s:Fault></s:Body></s:Envelope>"

    private var ferme = false
    @Synchronized override fun close() { if (!ferme) { ferme = true; serveur.stop(0) } }
}

/** Faux repondeur SSDP en UDP local : repond a un M-SEARCH MediaRenderer par les LOCATION donnees. */
class FauxSsdp(private val locations: () -> List<String>) : AutoCloseable {
    private val socket = DatagramSocket(InetSocketAddress(InetAddress.getLoopbackAddress(), 0))
    val requetes = CopyOnWriteArrayList<String>()
    val adresse get() = InetSocketAddress(InetAddress.getLoopbackAddress(), socket.localPort)

    private val fil = Thread {
        val tampon = ByteArray(2048)
        while (!socket.isClosed) {
            val p = DatagramPacket(tampon, tampon.size)
            try { socket.receive(p) } catch (_: Exception) { break }
            val texte = String(p.data, 0, p.length, StandardCharsets.US_ASCII)
            requetes.add(texte)
            if (!texte.startsWith("M-SEARCH")) continue
            // Bruit : un autre type d'appareil, puis un message sans LOCATION, ignores par le client.
            envoyer(p, "HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:MediaServer:1\r\nLOCATION: http://127.0.0.1:1/x.xml\r\n\r\n")
            envoyer(p, "HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n")
            for (l in locations()) {
                envoyer(p, "HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nEXT:\r\nLOCATION: $l\r\n" +
                    "SERVER: Linux/4.4 UPnP/1.0 webOS/1.0\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n" +
                    "USN: uuid:x::urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n")
            }
        }
    }.apply { isDaemon = true; start() }

    private fun envoyer(p: DatagramPacket, texte: String) {
        val b = texte.toByteArray(StandardCharsets.US_ASCII)
        socket.send(DatagramPacket(b, b.size, p.socketAddress))
    }

    override fun close() = socket.close()
}
