package com.msocasa.mytv.diffusion

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.URI
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Plugin Capacitor « MytvDiffusion » (US-49 CA2) : contrat partage avec src/lib/natif.ts (US-50).
 *
 *   chercher(): Promise<{ appareils }>       arreterRecherche(): Promise<void>
 *   lire({ appareil, url, type, titre, direct, position? }): Promise<void>
 *   commande({ action: 'lecture'|'pause'|'stop'|'aller', position? }): Promise<void>
 *   volume({ niveau }): Promise<void>
 *   evenements 'appareils' { appareils } et 'etat' EtatAppareil (~1 s pendant une diffusion)
 *   rejets : code permission_refusee | appareil_introuvable | format_refuse | reseau
 */
@CapacitorPlugin(
    name = "MytvDiffusion",
    permissions = [Permission(alias = MytvDiffusionPlugin.RESEAU_LOCAL, strings = [MytvDiffusionPlugin.ACCESS_LOCAL_NETWORK])],
)
class MytvDiffusionPlugin : Plugin() {
    companion object {
        const val RESEAU_LOCAL = "reseauLocal"
        const val ACCESS_LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
        /** Android 17 : la permission d'execution ACCESS_LOCAL_NETWORK conditionne SSDP/mDNS. */
        const val API_RESEAU_LOCAL = 37
        /** Delai avant de rendre la premiere liste a chercher() ; la suite arrive par 'appareils'. */
        const val DELAI_PREMIERE_LISTE_MS = 2000L
        const val DUREE_RECHERCHE_DLNA_MS = 15_000L
    }

    private val principal = Handler(Looper.getMainLooper())
    private val travail: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "mytv-diffusion").apply { isDaemon = true } }
    private lateinit var dlna: GestionnaireDlna
    private var cast: DiffusionCast? = null
    private var verrou: WifiManager.MulticastLock? = null
    @Volatile private var reseauWifi: Network? = null
    @Volatile private var actif: Protocole? = null
    @Volatile private var generation = 0

    override fun load() {
        val ouvreur = OuvreurHttp { url ->
            (reseauWifi?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
        }
        dlna = GestionnaireDlna(
            surAppareils = { publierAppareils() },
            surEtat = { emettreEtat(it) },
            soap = ClientSoap(ouvreur),
            fabriqueChercheur = { chercheurWifi() },
        )
        cast = try {
            DiffusionCast(context, surAppareils = { publierAppareils() }, surEtat = { emettreEtat(it) })
        } catch (_: Throwable) {
            null
        }
    }

    // --- chercher / arreterRecherche ------------------------------------------------------------

    @PluginMethod
    fun chercher(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= API_RESEAU_LOCAL && getPermissionState(RESEAU_LOCAL) != PermissionState.GRANTED) {
            requestPermissionForAlias(RESEAU_LOCAL, call, "apresPermissionReseauLocal")
            return
        }
        lancerRecherche(call)
    }

    @PermissionCallback
    fun apresPermissionReseauLocal(call: PluginCall) {
        if (getPermissionState(RESEAU_LOCAL) == PermissionState.GRANTED) {
            lancerRecherche(call)
        } else {
            call.reject(
                "Acces au reseau local refuse : Parametres > Applications > mytv > Autorisations > Appareils a proximite",
                Codes.PERMISSION_REFUSEE,
            )
        }
    }

    private fun lancerRecherche(call: PluginCall) {
        reseauWifi = trouverWifi()
        prendreVerrou()
        val g = ++generation
        // Une recherche relancee clot la precedente : seule la derniere rend le verrou multicast.
        dlna.chercher(DUREE_RECHERCHE_DLNA_MS) { if (g == generation) libererVerrou() }
        principal.post { cast?.demarrer() }
        principal.postDelayed({ call.resolve(JSObject().put("appareils", appareilsJs())) }, DELAI_PREMIERE_LISTE_MS)
    }

    @PluginMethod
    fun arreterRecherche(call: PluginCall) {
        dlna.arreterRecherche()
        libererVerrou()
        principal.post {
            cast?.arreter()
            call.resolve()
        }
    }

    // --- lire / commande / volume ---------------------------------------------------------------

    @PluginMethod
    fun lire(call: PluginCall) {
        val id = call.getString("appareil")
        val url = call.getString("url")
        val type = call.getString("type")
        val titre = call.getString("titre") ?: ""
        val direct = call.getBoolean("direct", false) ?: false
        val position = call.getDouble("position")
        if (id.isNullOrEmpty() || url.isNullOrEmpty() || type.isNullOrEmpty()) {
            call.reject("lire : appareil, url et type sont obligatoires")
            return
        }
        if (!urlAbsolue(url)) {
            call.reject("lire : url absolue http(s) attendue")
            return
        }
        when {
            id.startsWith("cast:") -> principal.post {
                val c = cast
                if (c == null || !c.connait(id)) {
                    rejeter(call, ErreurDiffusion(Codes.APPAREIL_INTROUVABLE, "Televiseur introuvable : $id"))
                    return@post
                }
                if (actif == Protocole.DLNA) dlna.arreterDiffusion()
                c.lire(id, url, type, titre, direct, position) { err ->
                    if (err == null) {
                        actif = Protocole.CAST
                        call.resolve()
                    } else {
                        rejeter(call, err)
                    }
                }
            }
            dlna.connait(id) -> travail.execute {
                try {
                    if (actif == Protocole.CAST) principal.post { cast?.arreterDiffusion() }
                    dlna.lire(id, url, type, titre, direct, position)
                    actif = Protocole.DLNA
                    call.resolve()
                } catch (e: ErreurDiffusion) {
                    rejeter(call, e)
                }
            }
            else -> rejeter(call, ErreurDiffusion(Codes.APPAREIL_INTROUVABLE, "Televiseur introuvable : $id"))
        }
    }

    @PluginMethod
    fun commande(call: PluginCall) {
        val action = call.getString("action")
        val position = call.getDouble("position")
        if (action == null || action !in Actions.TOUTES) {
            call.reject("commande : action inconnue ($action)")
            return
        }
        if (action == Actions.ALLER && position == null) {
            call.reject("commande aller : position manquante")
            return
        }
        piloter(call) { it.commande(action, position) }
    }

    @PluginMethod
    fun volume(call: PluginCall) {
        val niveau = call.getDouble("niveau")
        if (niveau == null) {
            call.reject("volume : niveau manquant")
            return
        }
        piloter(call) { it.volume(niveau.toInt().coerceIn(0, 100)) }
    }

    private fun piloter(call: PluginCall, action: (Diffusion) -> Unit) {
        val executer: (Diffusion?) -> Unit = { d ->
            if (d == null) {
                rejeter(call, ErreurDiffusion(Codes.APPAREIL_INTROUVABLE, "Aucune diffusion en cours"))
            } else {
                try {
                    action(d)
                    call.resolve()
                } catch (e: ErreurDiffusion) {
                    rejeter(call, e)
                } catch (e: IllegalArgumentException) {
                    call.reject(e.message)
                } catch (e: Exception) {
                    rejeter(call, ErreurDiffusion(Codes.RESEAU, e.message ?: e.javaClass.simpleName))
                }
            }
        }
        when (actif) {
            Protocole.CAST -> principal.post { executer(cast?.session) }
            Protocole.DLNA -> travail.execute { executer(dlna.session) }
            null -> executer(null)
        }
    }

    // --- evenements -----------------------------------------------------------------------------

    private fun appareilsJs(): JSArray {
        val tous = dlna.appareils + (cast?.appareils ?: emptyList())
        val arr = JSArray()
        for (a in tous) {
            val o = JSObject().put("id", a.id).put("nom", a.nom).put("protocole", a.protocole.js)
            a.modele?.let { o.put("modele", it) }
            a.formats?.let { f -> o.put("formats", JSArray().apply { f.forEach { put(it) } }) }
            arr.put(o)
        }
        return arr
    }

    private fun publierAppareils() {
        notifyListeners("appareils", JSObject().put("appareils", appareilsJs()))
    }

    private fun emettreEtat(e: EtatAppareil) {
        val o = JSObject().put("appareil", e.appareil).put("etat", e.etat.js)
        e.position?.let { o.put("position", it) }
        e.duree?.let { o.put("duree", it) }
        e.volume?.let { o.put("volume", it) }
        e.message?.let { o.put("message", it) }
        notifyListeners("etat", o)
    }

    private fun rejeter(call: PluginCall, e: ErreurDiffusion) = call.reject(e.message, e.code)

    // --- reseau Wi-Fi, multicast ----------------------------------------------------------------

    private fun urlAbsolue(url: String) = try {
        val u = URI(url)
        (u.scheme == "http" || u.scheme == "https") && !u.host.isNullOrEmpty()
    } catch (_: Exception) {
        false
    }

    /** Reseau Wi-Fi (ou Ethernet) : les televiseurs y sont, meme si un VPN porte le trafic par defaut. */
    @Suppress("DEPRECATION") // allNetworks : seul moyen synchrone d'enumerer les reseaux
    private fun trouverWifi(): Network? {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        return cm.allNetworks.firstOrNull { n ->
            val caps = cm.getNetworkCapabilities(n) ?: return@firstOrNull false
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) &&
                !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        }
    }

    /** M-SEARCH emis depuis l'interface et l'adresse IPv4 du Wi-Fi. */
    private fun chercheurWifi(): ChercheurSsdp {
        val n = reseauWifi ?: return ChercheurSsdp()
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val lien = cm.getLinkProperties(n) ?: return ChercheurSsdp()
        val interfaceReseau = lien.interfaceName?.let { runCatching { NetworkInterface.getByName(it) }.getOrNull() }
        val adresse = lien.linkAddresses.map { it.address }.firstOrNull { it is Inet4Address }
        return ChercheurSsdp(
            cible = InetSocketAddress(Ssdp.ADRESSE, Ssdp.PORT),
            interfaceReseau = interfaceReseau,
            adresseLocale = adresse,
        )
    }

    @Synchronized
    private fun prendreVerrou() {
        if (verrou?.isHeld == true) return
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        verrou = wifi.createMulticastLock("mytv-ssdp").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    @Synchronized
    private fun libererVerrou() {
        verrou?.let { if (it.isHeld) it.release() }
        verrou = null
    }

    override fun handleOnDestroy() {
        dlna.fermer()
        cast?.fermer()
        libererVerrou()
        travail.shutdownNow()
    }
}
