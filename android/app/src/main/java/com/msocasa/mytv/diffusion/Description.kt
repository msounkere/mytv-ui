package com.msocasa.mytv.diffusion

import org.w3c.dom.Element
import java.net.URL

/** Service UPnP utile : type exact annonce (ex. urn:schemas-upnp-org:service:AVTransport:1) et URL de controle absolue. */
data class ServiceUpnp(val type: String, val controle: String)

data class DescriptionRenderer(
    val udn: String,
    val nom: String,
    val modele: String?,
    val avTransport: ServiceUpnp,
    val renderingControl: ServiceUpnp?,
    val connectionManager: ServiceUpnp?,
)

/** Description d'appareil UPnP (UPnP Device Architecture 1.1, section 2.3). */
object Description {
    private const val MEDIA_RENDERER = "urn:schemas-upnp-org:device:MediaRenderer:"

    /**
     * Analyse la description lue a `location`. Le MediaRenderer peut etre l'appareil racine ou un
     * appareil embarque (deviceList). Leve IllegalArgumentException si aucun AVTransport.
     */
    fun analyser(xml: String, location: String): DescriptionRenderer {
        val racine = Xml.analyser(xml).documentElement
        val base = Xml.texte(racine, "URLBase") ?: location
        val appareilRacine = Xml.enfant(racine, "device") ?: throw IllegalArgumentException("description sans <device>")
        val appareil = chercherRenderer(appareilRacine) ?: appareilRacine
        val services = HashMap<String, ServiceUpnp>()
        collecterServices(appareil, base, services)
        val av = services["AVTransport"] ?: throw IllegalArgumentException("pas de service AVTransport")
        val udn = Xml.texte(appareil, "UDN") ?: Xml.texte(appareilRacine, "UDN") ?: location
        val nom = Xml.texte(appareil, "friendlyName") ?: Xml.texte(appareilRacine, "friendlyName") ?: "Televiseur"
        return DescriptionRenderer(
            udn = udn,
            nom = nom,
            modele = modele(Xml.texte(appareil, "manufacturer"), Xml.texte(appareil, "modelName")),
            avTransport = av,
            renderingControl = services["RenderingControl"],
            connectionManager = services["ConnectionManager"],
        )
    }

    /** « LG Electronics OLED55C3 » ; le fabricant n'est pas repete s'il figure deja dans le modele. */
    fun modele(fabricant: String?, modele: String?): String? = when {
        modele == null -> fabricant
        fabricant == null -> modele
        modele.contains(fabricant.substringBefore(' '), ignoreCase = true) -> modele
        else -> "$fabricant $modele"
    }

    private fun chercherRenderer(appareil: Element): Element? {
        if (Xml.texte(appareil, "deviceType")?.startsWith(MEDIA_RENDERER) == true) return appareil
        val liste = Xml.enfant(appareil, "deviceList") ?: return null
        for (d in Xml.enfants(liste, "device")) chercherRenderer(d)?.let { return it }
        return null
    }

    /** Services de l'appareil puis de ses appareils embarques (le premier trouve l'emporte). */
    private fun collecterServices(appareil: Element, base: String, res: MutableMap<String, ServiceUpnp>) {
        Xml.enfant(appareil, "serviceList")?.let { liste ->
            for (s in Xml.enfants(liste, "service")) {
                val type = Xml.texte(s, "serviceType") ?: continue
                val controle = Xml.texte(s, "controlURL") ?: continue
                val court = type.removePrefix("urn:schemas-upnp-org:service:").substringBefore(':')
                if (court !in res) res[court] = ServiceUpnp(type, resoudre(base, controle))
            }
        }
        Xml.enfant(appareil, "deviceList")?.let { liste ->
            for (d in Xml.enfants(liste, "device")) collecterServices(d, base, res)
        }
    }

    fun resoudre(base: String, relatif: String): String = URL(URL(base), relatif).toString()
}
