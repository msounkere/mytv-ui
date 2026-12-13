package com.msocasa.mytv.diffusion

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/** Faute UPnP (HTTP 500 + <UPnPError>) ou reponse HTTP inattendue du televiseur. */
class ErreurUpnp(val code: Int?, val description: String?, val statutHttp: Int) :
    IOException("UPnP ${code ?: "-"} (HTTP $statutHttp)${description?.let { " : $it" } ?: ""}")

/** Ouvre une connexion HTTP ; sur Android, ouverte sur le reseau Wi-Fi (Network.openConnection). */
fun interface OuvreurHttp {
    fun ouvrir(url: URL): HttpURLConnection
}

/** Client HTTP/SOAP minimal des televiseurs (UPnP Device Architecture 1.1, section 3). */
class ClientSoap(
    private val ouvreur: OuvreurHttp = OuvreurHttp { it.openConnection() as HttpURLConnection },
    private val connexionMs: Int = 3000,
    private val lectureMs: Int = 6000,
) {
    /** GET d'une description. */
    fun lire(url: String): String {
        val c = ouvreur.ouvrir(URL(url))
        try {
            c.connectTimeout = connexionMs
            c.readTimeout = lectureMs
            c.instanceFollowRedirects = false
            val statut = c.responseCode
            if (statut != 200) throw ErreurUpnp(null, "description : HTTP $statut", statut)
            return lireTout(c.inputStream)
        } finally {
            c.disconnect()
        }
    }

    /** Appelle `action` ; rend les arguments de sortie (nom -> valeur texte). */
    fun appeler(service: ServiceUpnp, action: String, args: List<Pair<String, String>> = emptyList()): Map<String, String> {
        val corps = enveloppe(service.type, action, args).toByteArray(StandardCharsets.UTF_8)
        val c = ouvreur.ouvrir(URL(service.controle))
        try {
            c.connectTimeout = connexionMs
            c.readTimeout = lectureMs
            c.instanceFollowRedirects = false
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"")
            c.setRequestProperty("SOAPACTION", "\"${service.type}#$action\"")
            c.setRequestProperty("User-Agent", "Android UPnP/1.1 mytv/1.0")
            c.setFixedLengthStreamingMode(corps.size)
            c.outputStream.use { it.write(corps) }
            val statut = c.responseCode
            val flux = if (statut >= 400) c.errorStream else c.inputStream
            val texte = flux?.let { lireTout(it) } ?: ""
            if (statut != 200) {
                val (code, desc) = faute(texte)
                throw ErreurUpnp(code, desc, statut)
            }
            return reponse(texte, action)
        } finally {
            c.disconnect()
        }
    }

    companion object {
        fun enveloppe(type: String, action: String, args: List<Pair<String, String>>): String {
            val sb = StringBuilder()
            sb.append("<?xml version=\"1.0\" encoding=\"utf-8\"?>")
            sb.append("<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" ")
            sb.append("s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body>")
            sb.append("<u:").append(action).append(" xmlns:u=\"").append(Xml.echapper(type)).append("\">")
            for ((nom, valeur) in args) {
                sb.append('<').append(nom).append('>').append(Xml.echapper(valeur)).append("</").append(nom).append('>')
            }
            sb.append("</u:").append(action).append("></s:Body></s:Envelope>")
            return sb.toString()
        }

        /** Arguments de <actionResponse>. */
        fun reponse(xml: String, action: String): Map<String, String> {
            if (xml.isBlank()) return emptyMap()
            val racine = Xml.analyser(xml).documentElement
            val r = Xml.descendant(racine, action + "Response") ?: return emptyMap()
            return Xml.enfants(r).associate { Xml.nomLocal(it) to it.textContent.orEmpty() }
        }

        /** (errorCode, errorDescription) d'une faute SOAP ; (null, null) si illisible. */
        fun faute(xml: String): Pair<Int?, String?> = try {
            val racine = Xml.analyser(xml).documentElement
            val e = Xml.descendant(racine, "UPnPError")
            if (e == null) {
                null to null
            } else {
                Xml.texte(e, "errorCode")?.toIntOrNull() to Xml.texte(e, "errorDescription")
            }
        } catch (_: Exception) {
            null to null
        }

        private fun lireTout(f: InputStream): String = f.use { String(it.readBytes(), StandardCharsets.UTF_8) }
    }
}
