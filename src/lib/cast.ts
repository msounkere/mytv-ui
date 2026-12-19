// Diffusion vers un televiseur. On passe par la Remote Playback API, standard
// et supportee par Chrome (Cast) comme par Safari (AirPlay) : aucun SDK tiers
// n est charge, et les identifiants ne transitent par aucun service externe.
//
// CONTRAT (docs/lot8.md, US-40) : le serveur remet au lecteur un LIEN SIGNE a
// duree limitee (`POST /api/v1/cast/lien` → `{ url, expire }`), que l'appareil
// de diffusion va chercher SANS cookie, par Internet ou par le reseau local —
// un seul chemin, d'ou que la page soit servie. Le jeton porte la session, la
// ressource et l'expiration ; il ne quitte jamais cette page vers la
// telemetrie (`detailsDiffusion` ne note que la ressource).
//
// UN SEUL FLUX (US-41 CA3) : pendant la diffusion, le navigateur ne doit PAS
// ouvrir le flux lui-meme. `preparerDiffusion` pose `preload="none"` AVANT la
// source signee, et aucun `play()` local n'est fait tant que l'appareil n'a
// pas pris la main.

import { createSignal } from 'solid-js'
import { json } from './api'
import { formaterCapacites, nomNavigateur, type Capacite, type Capacites } from './capacites'
import { masquerUrl } from './diagnostic'
import type { ModeQualite } from './qualite'

export type EtatDiffusion = 'indisponible' | 'prete' | 'connexion' | 'diffusion'

export interface Diffusion {
  /** Le navigateur sait diffuser (Remote Playback API ou AirPlay). */
  supportee: () => boolean
  disponible: () => boolean
  etat: () => EtatDiffusion
  /** Ouvre le selecteur d appareils du navigateur. */
  choisir: () => Promise<void>
  /**
   * Demande a l'utilisateur de lacher l'appareil : la Remote Playback API n'a
   * pas de deconnexion programmee, `prompt()` en etat connecte propose
   * « Arreter la diffusion » (idem AirPlay). L'evenement `disconnect` suit.
   */
  arreter: () => Promise<void>
  /** Retire la source signee de l'element, sans rien charger a la place. */
  vider: () => void
  /** Prevenu a chaque changement d etat. */
  surChangement: (cb: (e: EtatDiffusion) => void) => () => void
  detacher: () => void
}

interface VideoAirPlay extends HTMLVideoElement {
  webkitShowPlaybackTargetPicker?: () => void
  webkitCurrentPlaybackTargetIsWireless?: boolean
}

type VideoRemote = HTMLVideoElement & { remote?: RemotePlayback }

export function creerDiffusion(video: HTMLVideoElement): Diffusion {
  const ecouteurs = new Set<(e: EtatDiffusion) => void>()
  let etat: EtatDiffusion = 'indisponible'
  const remote = (video as VideoRemote).remote
  const airplay = video as VideoAirPlay
  const supportee = !!remote || !!airplay.webkitShowPlaybackTargetPicker
  const nettoyages: Array<() => void> = []

  const poser = (e: EtatDiffusion) => {
    if (e === etat) return
    etat = e
    for (const cb of ecouteurs) cb(e)
  }

  // Safari (iOS surtout) a les deux API, mais refuse watchAvailability sur iPhone
  // (NotSupportedError : pas de surveillance continue des appareils) : la Remote Playback
  // API y annoncerait « aucun appareil » quelle que soit la TV allumee. AirPlay d'abord,
  // donc : le selecteur natif d'Apple liste lui-meme les appareils du reseau.
  if (airplay.webkitShowPlaybackTargetPicker) {
    poser('prete')
    const cb = () => poser(airplay.webkitCurrentPlaybackTargetIsWireless ? 'diffusion' : 'prete')
    video.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', cb)
    nettoyages.push(() => video.removeEventListener('webkitcurrentplaybacktargetiswirelesschanged', cb))
    // L'evenement ne vient pas toujours (iPhone vers une TV LG, 13/12) : l'etat est aussi relu.
    const releve = setInterval(cb, 1000)
    nettoyages.push(() => clearInterval(releve))
  } else if (remote) {
    remote.watchAvailability((dispo) => poser(dispo ? 'prete' : 'indisponible')).catch(() => {})
    const surEvenement: Array<[string, () => void]> = [
      ['connecting', () => poser('connexion')],
      ['connect', () => poser('diffusion')],
      ['disconnect', () => poser('prete')],
    ]
    for (const [nom, cb] of surEvenement) {
      remote.addEventListener(nom, cb)
      nettoyages.push(() => remote.removeEventListener(nom, cb))
    }
  }

  return {
    supportee: () => supportee,
    disponible: () => etat !== 'indisponible',
    etat: () => etat,
    async choisir() {
      if (airplay.webkitShowPlaybackTargetPicker) airplay.webkitShowPlaybackTargetPicker()
      else if (remote) await remote.prompt()
    },
    async arreter() {
      if (airplay.webkitShowPlaybackTargetPicker) airplay.webkitShowPlaybackTargetPicker()
      else if (remote && remote.state !== 'disconnected') await remote.prompt()
    },
    vider() {
      if (remote) void remote.cancelWatchAvailability().catch(() => {})
      video.removeAttribute('src')
      video.removeAttribute('preload')
      video.load()
    },
    surChangement(cb) {
      ecouteurs.add(cb)
      return () => ecouteurs.delete(cb)
    },
    detacher() {
      for (const n of nettoyages) n()
      ecouteurs.clear()
    },
  }
}

/**
 * Ce que montre l'ecran de diffusion (navigateur) : `choix` tant qu'aucun appareil n'a la main
 * (selecteur ouvert, ou referme sans choix), `preparation` tant que la lecture distante
 * n'avance pas (le televiseur remplit son tampon), puis ce que fait le televiseur.
 */
export type PhaseDiffusion = 'choix' | 'preparation' | 'lecture' | 'pause'
export function phaseDiffusion(etat: EtatDiffusion, lectureAvance: boolean, enPause: boolean): PhaseDiffusion {
  if (etat === 'connexion') return 'preparation'
  if (etat !== 'diffusion') return 'choix'
  if (!lectureAvance) return 'preparation'
  return enPause ? 'pause' : 'lecture'
}

/**
 * HLS passe partout en diffusion. En revanche un MP4 EAC3, illisible dans le
 * navigateur, est en general parfaitement decode par le televiseur : diffuser
 * est alors la bonne action a proposer dans le message d erreur « codec ».
 */
export function diffusionResoutLeCodec(codecAudio: string | undefined): boolean {
  return !!codecAudio && /^(eac3|ac3|dts)$/i.test(codecAudio.trim())
}

// --- Capacites de l'appareil de diffusion (US-41 CA2) -------------------------
// Distinctes de celles du navigateur : un televiseur decode HEVC, EAC3 et AC3.
// Reglables dans Reglages > Lecture, memorisees PAR APPAREIL comme la qualite
// (ce sont les televiseurs de CE foyer qu'on decrit).

export interface ReglagesTeleviseur {
  /** Le televiseur decode EAC3 / AC3. */
  eac3: boolean
  /** Le televiseur decode HEVC. */
  hevc: boolean
}

const CLE_TV_EAC3 = 'mytv.televiseur.eac3'
const CLE_TV_HEVC = 'mytv.televiseur.hevc'

/** Par defaut vrai : seul « non » ecrit tel quel desactive. */
export function lireReglageTeleviseur(brut: string | null | undefined): boolean {
  return brut !== 'non'
}

function lireReglage(cle: string): boolean {
  try {
    return lireReglageTeleviseur(localStorage.getItem(cle))
  } catch {
    return true
  }
}

const [televiseurEac3, poserEac3Interne] = createSignal(lireReglage(CLE_TV_EAC3))
const [televiseurHevc, poserHevcInterne] = createSignal(lireReglage(CLE_TV_HEVC))
export { televiseurEac3, televiseurHevc }

function ecrireReglage(cle: string, valeur: boolean): void {
  try {
    localStorage.setItem(cle, valeur ? 'oui' : 'non')
  } catch {
    /* mode prive : vaut pour la session */
  }
}

export function choisirTeleviseurEac3(v: boolean): void {
  poserEac3Interne(v)
  ecrireReglage(CLE_TV_EAC3, v)
}

export function choisirTeleviseurHevc(v: boolean): void {
  poserHevcInterne(v)
  ecrireReglage(CLE_TV_HEVC, v)
}

export const reglagesTeleviseur = (): ReglagesTeleviseur => ({ eac3: televiseurEac3(), hevc: televiseurHevc() })

/** Capacites a annoncer pour l'appareil de diffusion : par defaut `hevc,eac3,ac3`. */
export function capacitesTeleviseur(r: ReglagesTeleviseur): Capacites {
  const c: Capacite[] = []
  if (r.hevc) c.push('hevc')
  if (r.eac3) c.push('eac3', 'ac3')
  return c
}

/**
 * Parametres de diffusion (`parametres` de `POST /cast/lien`, recopies dans
 * l'adresse signee) : les capacites du TELEVISEUR, et JAMAIS `qualite=eco` —
 * le televiseur a le debit, et Eco couterait un coeur au serveur. La qualite
 * du navigateur est recue pour etre ignoree sciemment.
 */
export function parametresDiffusion(r: ReglagesTeleviseur, _qualiteNavigateur: ModeQualite = 'auto'): string {
  return 'cap=' + formaterCapacites(capacitesTeleviseur(r))
}

/**
 * Un film diffuse repart de la position atteinte, pas du debut : `t=` (secondes entieres)
 * est un parametre que le serveur accepte dans un lien signe. Rien pour le direct.
 */
export function avecPosition(parametres: string, secondes: number | undefined): string {
  if (secondes === undefined || !Number.isFinite(secondes) || secondes < 1) return parametres
  return parametres + '&t=' + Math.floor(secondes)
}

// --- Lien signe (US-41 CA1) ---------------------------------------------------

export interface LienDiffusion {
  /** Adresse relative, signee : `/api/v1/cast/<jeton>/live/<chaine>.m3u8|.ts`, `/vod/<id>` ou `/vod/<id>/hls/index.m3u8`. */
  url: string
  /** Expiration, RFC 3339. */
  expire: string
  /** Type MIME du flux, quand le serveur le connait (US-48 CA3) : `video/mp2t`, `video/x-matroska`... */
  type?: string
}

export const PREFIXE_CAST = '/api/v1/cast/'

const TYPE_MIME = /^[a-z]+\/[A-Za-z0-9.+-]+$/

/**
 * Adresse de lecture a faire signer pour un film diffuse. AirPlay (Safari, iOS) : le recepteur
 * n'ouvre un MP4 progressif que s'il repond aux plages d'octets, ce qu'un film fabrique ne fait
 * pas ; il recoit donc la playlist HLS. Un fichier servi tel quel (mode direct) garde son
 * adresse, qui repond aux plages. Ailleurs (Chromecast), rien ne change.
 */
export function lectureADiffuser(lecture: string, opts: { airplay: boolean; fichierTelQuel: boolean }): string {
  const chemin = lecture.split('?', 1)[0] ?? lecture
  if (!opts.airplay || opts.fichierTelQuel || !/^\/api\/v1\/vod\/[^/?#]+$/.test(chemin)) return lecture
  return `${chemin}/hls/index.m3u8`
}

/**
 * Adresse de lecture d'un film decoupee pour `demanderLien` : le chemin (`/api/v1/vod/<id>`
 * ou sa playlist HLS) et les seuls parametres qu'un lien signe peut porter (cap, qualite,
 * forcer, t), recopies en clair. `null` si l'adresse n'est pas signable telle quelle : on
 * garde alors l'adresse a cookie.
 */
export function decouperPourLien(url: string): { lecture: string; parametres: string } | null {
  const [chemin = '', requete = ''] = url.split('?', 2)
  if (!/^\/api\/v1\/vod\/[^/?#]+(\/hls\/index\.m3u8)?$/.test(chemin)) return null
  const morceaux: string[] = []
  for (const [cle, valeur] of new URLSearchParams(requete)) {
    if (!['cap', 'qualite', 'forcer', 't'].includes(cle) || !/^[A-Za-z0-9_.,:-]*$/.test(valeur)) return null
    morceaux.push(`${cle}=${valeur}`)
  }
  return { lecture: chemin, parametres: morceaux.join('&') }
}

/**
 * Le chemin signe est bien l'une des formes du contrat (rien d'autre n'est donne a un appareil) :
 * direct en HLS ou, pour un televiseur DLNA, en MPEG-TS continu (US-48 CA1), film ou sa playlist.
 */
export function lienValide(url: unknown): url is string {
  return typeof url === 'string' && /^\/api\/v1\/cast\/[A-Za-z0-9_.~-]+\/(live\/[A-Za-z0-9_-]+\.(?:m3u8|ts)|vod\/[^/?#]+(\/hls\/index\.m3u8)?)(\?[^#]*)?$/.test(url)
}

/**
 * Demande au serveur un lien signe pour `lecture` (adresse de lecture de
 * l'entree, telle que `lectureDe` la donne) avec les parametres de diffusion.
 * `appel` est injectable pour les tests.
 */
export async function demanderLien(
  lecture: string,
  parametres: string,
  appel: <T>(chemin: string, o: { methode: 'POST'; corps: unknown }) => Promise<T> = json,
): Promise<LienDiffusion> {
  const r = await appel<Partial<LienDiffusion>>('/cast/lien', { methode: 'POST', corps: { lecture, parametres } })
  if (!lienValide(r.url) || typeof r.expire !== 'string') throw new Error('lien de diffusion inattendu')
  // `type` (US-48 CA3) : repris seulement s'il a la forme d'un type MIME ; absent sinon.
  return typeof r.type === 'string' && TYPE_MIME.test(r.type) ? { url: r.url, expire: r.expire, type: r.type } : { url: r.url, expire: r.expire }
}

/**
 * Adresse a donner a l'appareil ou a copier : le lien signe rendu absolu sur
 * l'origine de la page. Aucun hote a configurer, aucun secret de plus.
 */
export function lienAbsolu(url: string, origine = location.origin): string {
  return new URL(url, origine).toString()
}

/** « Lien copié — valable jusqu'à 23:15 » : l'heure locale de l'expiration. */
export function libelleExpiration(expire: string, maintenant = Date.now()): string {
  const t = Date.parse(expire)
  if (!Number.isFinite(t)) return 'valable 12 h'
  const memeJour = new Date(t).toDateString() === new Date(maintenant).toDateString()
  const d = new Date(t)
  const heure = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return memeJour ? `valable jusqu’à ${heure}` : `valable jusqu’à demain ${heure}`
}

// --- Telemetrie (US-41 CA4, CA5) ------------------------------------------------

/**
 * Ce que la telemetrie note d'une diffusion : la ressource (adresse de lecture
 * sans requete), le navigateur, la duree. JAMAIS le jeton ni le lien signe :
 * on part de l'adresse de lecture, pas du lien.
 */
export function detailsDiffusion(
  lecture: string,
  ua: string,
  dureeS?: number,
): { ressource: string; navigateur: string; duree?: number } {
  const ressource = (masquerUrl(lecture) ?? '').replace(/^\/api\/v1\/cast\/[^/]+/, '/api/v1')
  const d = { ressource, navigateur: nomNavigateur(ua).nom }
  return dureeS === undefined ? d : { ...d, duree: Math.max(0, Math.round(dureeS)) }
}

// --- Preparation de l'element (US-41 CA3) ---------------------------------------

/**
 * Prepare la video pour la diffusion et attend qu'un appareil se declare.
 *
 * En direct, hls.js attache le flux par MSE : il n'y a alors AUCUNE adresse a
 * envoyer au televiseur, et la Remote Playback API repond « aucun appareil »
 * quels que soient les Chromecast allumes. On pose donc le lien signe comme
 * source simple — que ce navigateur ne doit PAS charger : `preload="none"`
 * est pose avant, et l'appelant ne fait aucun `play()` local. L'appareil va
 * chercher le flux seul, et lui sait demultiplexer le HLS.
 *
 * Renvoie `false` si aucun appareil ne s'annonce dans le delai imparti.
 */
export async function preparerDiffusion(
  video: HTMLVideoElement,
  url: string,
  delaiMs = 4000,
): Promise<boolean> {
  const remote = (video as VideoRemote).remote
  const airplay = video as VideoAirPlay
  if (!remote && !airplay.webkitShowPlaybackTargetPicker) return false

  if (video.getAttribute('src') !== url) {
    // Un tour de boucle d'abord : le flux precedent vient d'etre detache par un
    // `load()` explicite (hls.js vide l'element), et Firefox rattache une source
    // posee dans la meme tache a CE chargement explicite — qui ignore
    // `preload="none"` (mesure : une requete de playlist). Apres le tour, le
    // chargement explicite s'est acheve sur un element vide.
    await new Promise<void>((r) => setTimeout(r, 0))
    // `preload="none"` AVANT la source : le navigateur ne doit rien aller
    // chercher — le flux est pour l'appareil, et l'abonnement n'en admet qu'un.
    video.preload = 'none'
    // Poser `src` suffit a lancer l'algorithme de chargement (le flux MSE est
    // detache, la surveillance voit la nouvelle adresse). SURTOUT PAS `load()` :
    // un appel explicite vaut intention de lire, et Chromium ignore alors
    // `preload="none"` — mesure : playlist et segments charges localement.
    video.src = url
  }
  // AirPlay (Safari) : pas d'attente, le selecteur d'Apple cherche lui-meme les appareils
  // (et watchAvailability est refuse sur iPhone).
  if (!remote || airplay.webkitShowPlaybackTargetPicker) return true

  // La disponibilite est annoncee de maniere asynchrone, et la surveillance
  // installee a l'ouverture du lecteur l'a evaluee quand la source etait encore
  // en MSE : on la redemande ici, sur la nouvelle source.
  return new Promise<boolean>((resoudre) => {
    let fini = false
    const terminer = (v: boolean) => {
      if (fini) return
      fini = true
      resoudre(v)
    }
    remote
      .watchAvailability((dispo) => terminer(dispo))
      .catch(() => terminer(false))
    setTimeout(() => terminer(false), delaiMs)
  })
}
