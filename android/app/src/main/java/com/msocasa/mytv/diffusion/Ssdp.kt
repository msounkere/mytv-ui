package com.msocasa.mytv.diffusion

import java.io.Closeable
import java.net.DatagramPacket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.SocketException
import java.net.SocketTimeoutException
import java.nio.charset.StandardCharsets

/** SSDP (UPnP 1.1, section 1.3) : requete M-SEARCH et analyse des reponses. */
object Ssdp {
    const val ADRESSE = "239.255.255.250"
    const val PORT = 1900
    const val ST_RENDERER = "urn:schemas-upnp-org:device:MediaRenderer:1"

    fun requete(st: String = ST_RENDERER, mx: Int = 2): String =
        "M-SEARCH * HTTP/1.1\r\n" +
            "HOST: $ADRESSE:$PORT\r\n" +
            "MAN: \"ssdp:discover\"\r\n" +
            "MX: $mx\r\n" +
            "ST: $st\r\n" +
            "USER-AGENT: Android UPnP/1.1 mytv/1.0\r\n" +
            "\r\n"

    data class Reponse(val location: String, val usn: String?, val st: String?, val serveur: String?)

    /** En-tetes d'un message HTTPU, noms en majuscules. */
    fun entetes(texte: String): Map<String, String> {
        val res = HashMap<String, String>()
        for (ligne in texte.split("\r\n", "\n").drop(1)) {
            val i = ligne.indexOf(':')
            if (i <= 0) continue
            res[ligne.substring(0, i).trim().uppercase()] = ligne.substring(i + 1).trim()
        }
        return res
    }

    /**
     * Reponse a un M-SEARCH (« HTTP/1.1 200 OK ») ou annonce NOTIFY ssdp:alive, pour le type cherche.
     * null si le message est autre chose (M-SEARCH d'un autre appareil, byebye, autre type, sans LOCATION).
     */
    fun analyser(texte: String, st: String = ST_RENDERER): Reponse? {
        val premiere = texte.lineSequence().firstOrNull()?.trim()?.uppercase() ?: return null
        val h = entetes(texte)
        val type = when {
            premiere.startsWith("HTTP/") && premiere.contains(" 200") -> h["ST"]
            premiere.startsWith("NOTIFY") && h["NTS"].equals("ssdp:alive", true) -> h["NT"]
            else -> return null
        }
        if (type == null || !type.equals(st, ignoreCase = true)) return null
        val location = h["LOCATION"]?.takeIf { it.startsWith("http://") || it.startsWith("https://") } ?: return null
        return Reponse(location, h["USN"], type, h["SERVER"])
    }
}

/**
 * Recherche SSDP : envoie M-SEARCH a la cible (multicast 239.255.255.250:1900 en vrai, une adresse
 * locale dans les tests) a plusieurs reprises et transmet chaque reponse valide jusqu'a la fin de la
 * duree ou fermer(). Sur Android, l'appelant tient un WifiManager.MulticastLock pendant la recherche.
 */
class ChercheurSsdp(
    private val cible: InetSocketAddress = InetSocketAddress(Ssdp.ADRESSE, Ssdp.PORT),
    private val st: String = Ssdp.ST_RENDERER,
    /** Interface Wi-Fi (evite que le M-SEARCH parte dans un VPN) ; null = choix du systeme. */
    private val interfaceReseau: NetworkInterface? = null,
    private val adresseLocale: InetAddress? = null,
) : Closeable {
    @Volatile private var socket: MulticastSocket? = null
    @Volatile private var ferme = false

    /** Bloquant : rend la main a la fin de la duree, ou des fermer(). */
    fun rechercher(dureeMs: Long, envoisMs: List<Long> = listOf(0, 1000, 3000), surReponse: (Ssdp.Reponse) -> Unit) {
        val s = MulticastSocket(InetSocketAddress(adresseLocale, 0))
        socket = s
        try {
            if (ferme) return
            s.timeToLive = 4
            interfaceReseau?.let { runCatching { s.networkInterface = it } }
            val donnees = Ssdp.requete(st).toByteArray(StandardCharsets.US_ASCII)
            val debut = System.currentTimeMillis()
            val envois = envoisMs.sorted().toMutableList()
            val tampon = ByteArray(4096)
            while (!ferme) {
                val ecoule = System.currentTimeMillis() - debut
                if (ecoule >= dureeMs) break
                while (envois.isNotEmpty() && envois.first() <= ecoule) {
                    envois.removeAt(0)
                    s.send(DatagramPacket(donnees, donnees.size, cible))
                }
                val prochain = minOf(dureeMs, envois.firstOrNull() ?: dureeMs) - ecoule
                s.soTimeout = prochain.coerceIn(1, 1000).toInt()
                val p = DatagramPacket(tampon, tampon.size)
                try {
                    s.receive(p)
                } catch (_: SocketTimeoutException) {
                    continue
                }
                val texte = String(p.data, p.offset, p.length, StandardCharsets.UTF_8)
                Ssdp.analyser(texte, st)?.let(surReponse)
            }
        } catch (e: SocketException) {
            if (!ferme) throw e
        } finally {
            s.close()
            socket = null
        }
    }

    override fun close() {
        ferme = true
        socket?.close()
    }
}
