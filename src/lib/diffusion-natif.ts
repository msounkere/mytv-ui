// Regles PURES de la diffusion par l'app (US-50) : quel lien demander selon le
// televiseur, quel type annoncer, comment lire ses etats et ou en est le film.
// Aucune dependance a l'ecran ni au module natif : tout est teste seul
// (tests/unit/diffusion-natif.test.ts).
//
// FORMATS (docs lot 12, decisions) : le HLS par DLNA est peu fiable (LG surtout).
//   - DLNA, direct : MPEG-TS continu `/api/v1/live/<chaine>.ts` (moteur du lot 11) ;
//   - DLNA, film   : le fichier TEL QUEL (`client=natif` : Range, aucune conversion),
//                    `t=` quand on reprend en cours de film ;
//   - Cast         : comme le lot 8 — HLS, capacites du televiseur.

import { avecPosition, parametresDiffusion, type ReglagesTeleviseur } from './cast'
import type { EtatAppareil, EtatNatif, Protocole, CodeRefus } from './natif'

export interface DemandeLienNatif {
  /** Adresse de lecture a faire signer (`lecture` de `POST /cast/lien`). */
  lecture: string
  /** `parametres` de `POST /cast/lien`. */
  parametres: string
  /**
   * Point de depart deja porte par le lien (`t=`) : le televiseur compte ses
   * positions a partir de la. Zero sans `t=`.
   */
  decalage: number
  /** Type MIME a annoncer si la reponse n'en porte pas (serveur anterieur a US-48). */
  typeParDefaut: string
}

const TYPE_HLS = 'application/x-mpegURL'
const TYPE_TS = 'video/mp2t'

/** Type MIME d'un fichier du catalogue d'apres son extension (memes valeurs que le serveur, US-48 CA3). */
export function typeDuConteneur(extension: string | undefined): string {
  switch ((extension ?? '').toLowerCase().replace(/^\./, '')) {
    case 'mkv':
      return 'video/x-matroska'
    case 'avi':
      return 'video/x-msvideo'
    case 'ts':
      return TYPE_TS
    default:
      return 'video/mp4'
  }
}

/**
 * Demande de lien signe pour un televiseur (US-50 CA3). `lecture` est l'adresse
 * de lecture de l'entree (`/api/v1/live/<c>.m3u8` ou `/api/v1/vod/<id>`) ;
 * `position` le point atteint d'un film (ignore en direct). `null` : contenu que
 * le serveur ne sait pas signer (replay...), rien a envoyer.
 */
export function demandeLienNatif(o: {
  protocole: Protocole
  lecture: string
  direct: boolean
  position?: number
  extension?: string
  reglages: ReglagesTeleviseur
}): DemandeLienNatif | null {
  const chemin = o.lecture.split(/[?#]/, 1)[0] ?? ''
  const live = /^\/api\/v1\/live\/([A-Za-z0-9_-]+)\.m3u8$/.exec(chemin)
  if (live) {
    if (o.protocole === 'dlna')
      return { lecture: `/api/v1/live/${live[1]}.ts`, parametres: '', decalage: 0, typeParDefaut: TYPE_TS }
    return { lecture: chemin, parametres: parametresDiffusion(o.reglages), decalage: 0, typeParDefaut: TYPE_HLS }
  }
  const vod = /^\/api\/v1\/vod\/[^/?#]+$/.exec(chemin)
  if (!vod || o.direct) return null
  const t = o.position !== undefined && Number.isFinite(o.position) && o.position >= 1 ? Math.floor(o.position) : 0
  if (o.protocole === 'dlna')
    return { lecture: chemin, parametres: avecPosition('client=natif', t || undefined), decalage: t, typeParDefaut: typeDuConteneur(o.extension) }
  // Cast : la playlist HLS du film (recepteur par defaut de Google), capacites du televiseur.
  return {
    lecture: `${chemin}/hls/index.m3u8`,
    parametres: avecPosition(parametresDiffusion(o.reglages), t || undefined),
    decalage: t,
    typeParDefaut: TYPE_HLS,
  }
}

/** Le type a donner a `lire` : celui du lien (US-48 CA3), sinon celui que l'adresse implique. */
export function typeALire(typeDuLien: string | undefined, demande: Pick<DemandeLienNatif, 'typeParDefaut'>): string {
  return typeDuLien && typeDuLien.length > 0 ? typeDuLien : demande.typeParDefaut
}

/** Libelle court du protocole (badge de la liste). */
export const BADGE_PROTOCOLE: Record<Protocole, string> = { dlna: 'DLNA', cast: 'Cast' }

/** Ou en est la recherche des televiseurs (liste « Lire sur… »). */
export type EtatRecherche =
  | { etat: 'en-cours' }
  | { etat: 'terminee' }
  | { etat: 'refus'; message: string }
  | { etat: 'erreur'; message: string }

// --- Etats du televiseur ----------------------------------------------------------

export interface EtatAffiche {
  libelle: string
  /** Le televiseur lit (le bouton propose « Pause »). */
  enLecture: boolean
  /** Une erreur est a montrer. */
  erreur: boolean
  /** Attente (connexion, chargement) : rien a commander pour l'instant. */
  attente: boolean
}

const LIBELLES: Record<EtatNatif, string> = {
  connexion: 'Connexion au téléviseur…',
  chargement: 'Chargement sur le téléviseur…',
  lecture: 'Lecture sur le téléviseur',
  pause: 'En pause',
  arret: 'Arrêté sur le téléviseur',
  erreur: 'Le téléviseur signale une erreur',
}

/** Traduction d'un etat du module (US-49 CA2) en ce que la telecommande affiche. */
export function traduireEtat(e: Pick<EtatAppareil, 'etat' | 'message'> | undefined): EtatAffiche {
  const etat: EtatNatif = e?.etat ?? 'connexion'
  return {
    libelle: etat === 'erreur' && e?.message ? `${LIBELLES.erreur} : ${e.message}` : (LIBELLES[etat] ?? LIBELLES.connexion),
    enLecture: etat === 'lecture' || etat === 'chargement',
    erreur: etat === 'erreur',
    attente: etat === 'connexion' || etat === 'chargement',
  }
}

/** Message d'un refus du module (US-49 CA2), pour l'utilisateur. */
export function messageRefus(code: CodeRefus | undefined, detail?: string): string {
  switch (code) {
    case 'permission_refusee':
      return 'mytv n’a pas accès au réseau local. Autorisez-le dans Paramètres › Applications › mytv › Autorisations (« Appareils à proximité » ou « Réseau local »), puis relancez la recherche.'
    case 'appareil_introuvable':
      return 'Le téléviseur ne répond plus. Est-il allumé, et sur le même Wi-Fi que le téléphone ?'
    case 'format_refuse':
      return 'Le téléviseur refuse ce format de vidéo.'
    case 'reseau':
      return 'Le téléviseur est injoignable sur le réseau. Même Wi-Fi que le téléphone ?'
    default:
      return detail ? `Diffusion impossible : ${detail}` : 'Diffusion impossible.'
  }
}

// --- Position d'un film diffuse -------------------------------------------------

/** Position dans le film (secondes) : decalage du lien + position annoncee par le televiseur. */
export function positionFilm(decalage: number, e: Pick<EtatAppareil, 'position'> | undefined): number {
  const p = e?.position
  return decalage + (p !== undefined && Number.isFinite(p) && p > 0 ? p : 0)
}

/**
 * Duree du film : celle que le lecteur connaissait avant la diffusion (catalogue,
 * `X-Mytv-Duree`) prime — un flux decale (`t=`) n'annonce au mieux que ce qu'il
 * reste ; a defaut, ce que dit le televiseur, recale sur le decalage.
 */
export function dureeFilm(decalage: number, e: Pick<EtatAppareil, 'duree'> | undefined, dureeConnue: number): number {
  if (Number.isFinite(dureeConnue) && dureeConnue > 0) return dureeConnue
  const d = e?.duree
  return d !== undefined && Number.isFinite(d) && d > 0 ? decalage + d : 0
}

export type Deplacement =
  /** Le televiseur sait aller la ou on veut : `commande({ action: 'aller', position })` (position dans SON flux). */
  | { par: 'commande'; position: number }
  /** Il faut un nouveau lien a partir de `position` (film), puis `lire` sur le meme televiseur. */
  | { par: 'lien'; position: number }

/**
 * Comment aller a `cible` (secondes, dans le film) : un fichier tel quel (DLNA sans
 * `t=`) ou une playlist HLS (Cast) se deplacent sur le televiseur ; un flux
 * fabrique a partir d'un point (`t=` en DLNA, ou avant ce point en Cast) ne sait
 * pas reculer ni sauter : nouveau lien. `null` en direct (rien a deplacer).
 */
export function planDeplacement(o: { cible: number; decalage: number; protocole: Protocole; direct: boolean; duree: number }): Deplacement | null {
  if (o.direct || !Number.isFinite(o.cible)) return null
  let cible = Math.max(0, o.cible)
  if (o.duree > 0) cible = Math.min(cible, Math.max(0, o.duree - 1))
  cible = Math.floor(cible)
  const dansLeFlux = o.protocole === 'cast' ? cible >= o.decalage : o.decalage === 0
  return dansLeFlux ? { par: 'commande', position: cible - o.decalage } : { par: 'lien', position: cible }
}

/** Volume suivant (0..100, pas de 5) ; rien tant que le televiseur n'a pas dit le sien. */
export function volumeSuivant(actuel: number | undefined, sens: 1 | -1, pas = 5): number | undefined {
  if (actuel === undefined || !Number.isFinite(actuel)) return undefined
  return Math.max(0, Math.min(100, Math.round(actuel) + sens * pas))
}

/** « 1:02:03 » ou « 2:03 ». */
export function duree(secondes: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(secondes) ? secondes : 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/**
 * Liste des appareils a montrer : chaque annonce du module (`chercher`, evenement
 * `appareils`) est la liste COMPLETE du moment (Cast et DLNA fusionnes, US-49 CA4) ;
 * un identifiant en double garde sa derniere annonce. Triee par nom.
 */
export function listeAppareils<T extends { id: string; nom: string }>(annonce: readonly T[] | undefined): T[] {
  const m = new Map<string, T>()
  for (const a of annonce ?? []) if (a && typeof a.id === 'string' && typeof a.nom === 'string') m.set(a.id, a)
  return [...m.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
}
