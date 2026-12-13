package com.msocasa.mytv.diffusion

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ThreadFactory

/**
 * Cote DLNA du module, sans Android : recherche SSDP -> description -> GetProtocolInfo -> liste
 * d'appareils, et diffusion en cours. Le plugin y ajoute le MulticastLock, le reseau Wi-Fi et le pont JS.
 */
class GestionnaireDlna(
    private val surAppareils: () -> Unit,
    private val surEtat: (EtatAppareil) -> Unit,
    private val soap: ClientSoap = ClientSoap(),
    private val fabriqueChercheur: () -> ChercheurSsdp = { ChercheurSsdp() },
    private val periodeMs: Long = 1000,
) {
    private class Connu(val renderer: RendererDlna, val appareil: Appareil, val location: String)

    private val connus = ConcurrentHashMap<String, Connu>()
    private val locationsEnCours = ConcurrentHashMap.newKeySet<String>()
    private val travail: ExecutorService = Executors.newCachedThreadPool(demon("mytv-dlna"))
    private val planif: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor(demon("mytv-dlna-sondage"))
    private val verrou = Any()
    @Volatile private var chercheur: ChercheurSsdp? = null
    @Volatile var session: SessionDlna? = null
        private set

    val appareils: List<Appareil>
        get() = connus.values.map { it.appareil }.sortedBy { it.nom.lowercase() }

    fun connait(id: String) = connus.containsKey(id)

    /**
     * Lance (ou relance) une recherche de `dureeMs`. Non bloquant ; `fin` est appele a la fin.
     * Une recherche menee a son terme retire les appareils qui n'ont plus repondu.
     */
    fun chercher(dureeMs: Long = 10_000, envoisMs: List<Long> = listOf(0, 1000, 3000, 6000), fin: () -> Unit = {}) {
        val c = fabriqueChercheur()
        synchronized(verrou) {
            chercheur?.close()
            chercheur = c
        }
        val vus = ConcurrentHashMap.newKeySet<String>()
        travail.execute {
            var complete = false
            try {
                c.rechercher(dureeMs, envoisMs) { r ->
                    if (vus.add(r.location)) {
                        travail.execute { ajouter(r.location) }
                    }
                }
                complete = chercheur === c
            } catch (_: Exception) {
                // reseau indisponible : la liste reste celle connue
            } finally {
                synchronized(verrou) { if (chercheur === c) chercheur = null }
                if (complete) {
                    val actif = session?.appareil
                    val partis = connus.filterValues { it.location !in vus && it.appareil.id != actif }.keys
                    if (partis.isNotEmpty()) {
                        partis.forEach { connus.remove(it) }
                        surAppareils()
                    }
                }
                fin()
            }
        }
    }

    fun arreterRecherche() {
        synchronized(verrou) {
            chercheur?.close()
            chercheur = null
        }
    }

    /** Lit la description et les formats d'un televiseur annonce ; ignore s'il n'est pas un MediaRenderer valide. */
    fun ajouter(location: String) {
        if (!locationsEnCours.add(location)) return
        try {
            val d = Description.analyser(soap.lire(location), location)
            val r = RendererDlna(d, soap)
            val formats = try { r.formats() } catch (_: Exception) { null }
            val a = Appareil("dlna:${d.udn}", d.nom, Protocole.DLNA, d.modele, formats)
            val avant = connus.put(a.id, Connu(r, a, location))
            if (avant?.appareil != a) surAppareils()
        } catch (_: Exception) {
            // televiseur muet ou description invalide
        } finally {
            locationsEnCours.remove(location)
        }
    }

    /** Bloquant. Leve ErreurDiffusion (appareil_introuvable, format_refuse, reseau). */
    fun lire(id: String, url: String, type: String, titre: String, direct: Boolean, position: Double?): SessionDlna {
        val connu = connus[id] ?: throw ErreurDiffusion(Codes.APPAREIL_INTROUVABLE, "Televiseur introuvable : $id")
        val precedente = session
        val memeAppareil = precedente != null && !precedente.estFermee && precedente.appareil == id
        if (precedente != null) {
            if (precedente.appareil == id) precedente.fermer() else precedente.arreterAppareil()
        }
        val s = SessionDlna(id, connu.renderer, direct, surEtat, planif, periodeMs)
        session = s
        try {
            s.demarrer(url, type, titre, position, remplacer = memeAppareil)
        } catch (e: Exception) {
            s.fermer()
            if (session === s) session = null
            throw Dlna.traduire(e, "lecture")
        }
        return s
    }

    /** Arrete le televiseur en cours (passage a un appareil Cast, par exemple). */
    fun arreterDiffusion() {
        session?.let { s -> session = null; travail.execute { s.arreterAppareil() } }
    }

    fun fermer() {
        arreterRecherche()
        session?.fermer()
        planif.shutdownNow()
        travail.shutdownNow()
    }

    private fun demon(nom: String) = ThreadFactory { r -> Thread(r, nom).apply { isDaemon = true } }
}
