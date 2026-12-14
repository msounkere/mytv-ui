import { createEffect, createSignal, on, onCleanup, untrack } from 'solid-js'
import type { EntreeCatalogue } from '../../lib/db'
import type { NotificationLecteur } from '../../components/Notification'
import { demanderLien, detailsDiffusion, lienAbsolu, reglagesTeleviseur } from '../../lib/cast'
import { versErreurLecteur } from '../../lib/api'
import { noter } from '../../lib/diagnostic'
import { noterPosition } from '../../lib/preferences'
import { PART_VUE } from '../../lib/ui7-contrat'
import {
  codeRefus, diffusionNative, type Appareil, type EtatAppareil, type MytvDiffusionPlugin,
} from '../../lib/natif'
import {
  demandeLienNatif, dureeFilm, listeAppareils, messageRefus, planDeplacement, positionFilm, typeALire, volumeSuivant,
  type DemandeLienNatif, type EtatRecherche,
} from '../../lib/diffusion-natif'
import { envoyerPosition } from './position'

// Diffusion par l'app Android (US-50) : la liste des televiseurs, la demande de
// lien, la telecommande. Le lecteur ne fait que brancher ses trois gestes
// (couper la lecture locale, la reprendre, son point atteint) : tout le reste
// vit ici, hors de Lecture.tsx.
//
// UN SEUL FLUX (CA4) : le lien est demande pendant que la lecture locale tourne
// encore (une requete JSON, pas un flux), puis la lecture locale est COUPEE et
// detachee, et seulement alors le televiseur recoit le lien (`lire`). Pendant
// la diffusion, la page n'ouvre aucun flux : le zapping redemande un lien, et
// « Arreter » arrete le televiseur AVANT de rouvrir ici.

/** Sans televiseur annonce apres ce delai, on dit « rien trouve ». */
export const DELAI_RECHERCHE_MS = 6000
/** Les deplacements (±30 s, barre) sont regroupes : un lien de plus coute une connexion. */
const DELAI_DEPLACEMENT_MS = 600
/** Memorisation de la position d'un film, comme la lecture locale. */
const INTERVALLE_POSITION_MS = 5000
/** « Arreter » n'attend pas un televiseur muet plus longtemps. */
const DELAI_STOP_MS = 3000


export interface DiffusionActive {
  appareil: Appareil
  cle: string
  serie?: string
  titre: string
  direct: boolean
  /** Adresse de lecture de l'entree (telemetrie : jamais le lien). */
  lecture: string
  demande: DemandeLienNatif
  /** Duree du film connue avant la diffusion (0 : inconnue). */
  dureeConnue: number
  debutMs: number
}

export interface DiffusionNatif {
  appareils: () => Appareil[]
  recherche: () => EtatRecherche
  lancerRecherche: () => void
  arreterRecherche: () => void
  actif: () => DiffusionActive | null
  etat: () => EtatAppareil | undefined
  /** Position et duree du film (secondes, dans le film entier). */
  position: () => number
  duree: () => number
  volume: () => number | undefined
  choisir: (a: Appareil) => Promise<void>
  basculerLecture: () => void
  deplacer: (secondes: number) => void
  allerA: (cible: number) => void
  changerVolume: (sens: 1 | -1) => void
  /** Arret du televiseur puis reprise locale au point atteint (films). */
  arreter: () => Promise<void>
}

export function creerDiffusionNatif(o: {
  entree: () => EntreeCatalogue
  /** Adresse de lecture de l'entree (`lectureEntree`). */
  lecture: () => string
  direct: () => boolean
  /** Point atteint du film en local (secondes), releve au moment du choix. */
  pointAtteint: () => number
  dureeLocale: () => number
  /** Coupe et detache la lecture locale ; rien ne rouvre tant que la diffusion dure. */
  couperLocal: () => void
  /** Rend la main a la lecture locale, au point donne (films). */
  reprendreLocal: (position: number | undefined) => void
  /** Le lecteur est arrete (croix, mini-lecteur) : le televiseur s'arrete aussi. */
  arret: () => boolean
  notifier: (message: string, ton?: NotificationLecteur['ton']) => void
  /** Injectable pour les tests ; le module natif sinon. */
  module?: () => MytvDiffusionPlugin
}): DiffusionNatif {
  const module = o.module ?? diffusionNative
  const [appareils, poserAppareils] = createSignal<Appareil[]>([])
  const [recherche, poserRecherche] = createSignal<EtatRecherche>({ etat: 'terminee' })
  const [actif, poserActif] = createSignal<DiffusionActive | null>(null)
  const [etat, poserEtat] = createSignal<EtatAppareil | undefined>(undefined)
  const [visee, poserVisee] = createSignal<number | null>(null)
  const [volumeVise, poserVolumeVise] = createSignal<number | undefined>(undefined)

  /** Generation : une demande depassee (zapping rapide, arret) ne pose plus rien. */
  let tour = 0
  let tourRecherche = 0
  let minuteurRecherche: ReturnType<typeof setTimeout> | undefined
  let minuteurDeplacement: ReturnType<typeof setTimeout> | undefined
  /** Fin de validite de la position visee apres un Seek (le televiseur la confirme par `etat`). */
  let minuteurVisee: ReturnType<typeof setTimeout> | undefined
  let derniereNotePosition = 0
  let aAvance = false

  // --- Ecouteurs du module, branches une fois -------------------------------------
  let branche: Promise<void> | undefined
  const poignees: Array<{ remove: () => Promise<void> }> = []
  function brancher(): Promise<void> {
    branche ??= (async () => {
      const m = module()
      poignees.push(await m.addListener('appareils', (e) => poserAppareils(listeAppareils(e?.appareils))))
      poignees.push(await m.addListener('etat', surEtat))
    })().catch(() => {
      branche = undefined
    })
    return branche
  }

  function surEtat(e: EtatAppareil) {
    const a = untrack(actif)
    if (!a || !e || e.appareil !== a.appareil.id) return
    // Un televiseur qui s'arrete (Cast IDLE) annonce souvent la position 0, ou rien : la derniere
    // position connue reste, sinon le point de reprise retomberait au debut du lien.
    const avant = untrack(etat)
    if ((e.etat === 'arret' || e.position === undefined) && !((e.position ?? 0) > 0) && (avant?.position ?? 0) > 0)
      e = { ...e, position: avant!.position }
    poserEtat(e)
    if (e.volume !== undefined) poserVolumeVise(undefined)
    if (a.direct) return
    if ((e.position ?? 0) > 0) aAvance = true
    // Position des films dans l'historique (Reprendre), comme la lecture locale.
    const maintenant = Date.now()
    const immediat = e.etat === 'pause' || e.etat === 'arret'
    if (immediat || maintenant - derniereNotePosition >= INTERVALLE_POSITION_MS) {
      derniereNotePosition = maintenant
      enregistrerPosition(immediat)
    }
  }

  const positionCourante = () => {
    const a = actif()
    if (!a || a.direct) return 0
    return visee() ?? positionFilm(a.demande.decalage, etat())
  }
  const dureeCourante = () => {
    const a = actif()
    return !a || a.direct ? 0 : dureeFilm(a.demande.decalage, etat(), a.dureeConnue)
  }

  function enregistrerPosition(immediat: boolean) {
    const a = untrack(actif)
    if (!a || a.direct || !aAvance) return
    const d = untrack(dureeCourante)
    const p = positionFilm(a.demande.decalage, untrack(etat))
    if (!(d > 0) || !Number.isFinite(p)) return
    const pos = p / d >= PART_VUE ? d : p
    void noterPosition(a.cle, pos, d)
    if (immediat) envoyerPosition(a.cle, pos, d, a.serie)
  }

  // --- Recherche (CA2) ---------------------------------------------------------------
  function lancerRecherche() {
    const n = ++tourRecherche
    clearTimeout(minuteurRecherche)
    poserAppareils([])
    poserRecherche({ etat: 'en-cours' })
    void (async () => {
      try {
        await brancher()
        const r = await module().chercher()
        if (n !== tourRecherche) return
        poserAppareils(listeAppareils(r?.appareils))
        // Le module continue de chercher et annonce par `appareils` : on laisse le temps aux televiseurs.
        minuteurRecherche = setTimeout(() => {
          if (n === tourRecherche) poserRecherche({ etat: 'terminee' })
        }, DELAI_RECHERCHE_MS)
      } catch (e) {
        if (n !== tourRecherche) return
        const code = codeRefus(e)
        noter('diffusion:recherche-echec', { code: code ?? 'inconnu' })
        poserRecherche(code === 'permission_refusee'
          ? { etat: 'refus', message: messageRefus(code) }
          : { etat: 'erreur', message: messageRefus(code, (e as Error)?.message) })
      }
    })()
  }

  function arreterRecherche() {
    tourRecherche++
    clearTimeout(minuteurRecherche)
    if (untrack(recherche).etat === 'en-cours') poserRecherche({ etat: 'terminee' })
    void Promise.resolve().then(() => module().arreterRecherche()).catch(() => {})
  }

  // --- Telemetrie (CA6) : la ressource et le protocole, jamais le lien ni le jeton ----
  const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  function noterDebut(a: DiffusionActive) {
    noter('diffusion:debut', { ...detailsDiffusion(a.lecture, ua()), protocole: a.appareil.protocole })
  }
  function noterFin(a: DiffusionActive) {
    noter('diffusion:fin', { ...detailsDiffusion(a.lecture, ua(), (Date.now() - a.debutMs) / 1000), protocole: a.appareil.protocole })
  }

  // --- Envoi au televiseur (CA3, CA4) ------------------------------------------------
  /**
   * Demande le lien de l'entree COURANTE pour `appareil` puis `lire`. `position` :
   * point de depart d'un film. La lecture locale est coupee entre les deux.
   */
  async function envoyer(appareil: Appareil, position: number | undefined, motif: 'choix' | 'zapping' | 'deplacement'): Promise<boolean> {
    const entree = untrack(o.entree)
    const direct = untrack(o.direct)
    const lecture = untrack(o.lecture)
    const demande = demandeLienNatif({
      protocole: appareil.protocole, lecture, direct, position, extension: entree.extension, reglages: reglagesTeleviseur(),
    })
    const precedent = untrack(actif)
    if (!demande) {
      o.notifier('Ce programme ne se diffuse pas sur un téléviseur', 'limite')
      if (precedent) await arreter()
      return false
    }
    const n = ++tour
    let lien
    try {
      lien = await demanderLien(demande.lecture, demande.parametres)
    } catch (e) {
      if (n !== tour) return true
      o.notifier(`Lien de diffusion refusé : ${versErreurLecteur(e).message}`, 'erreur')
      return false
    }
    if (n !== tour) return true
    await brancher()
    if (n !== tour) return true

    // Un SEUL flux : la lecture locale est coupee et detachee AVANT que le televiseur ne lise.
    if (!precedent) o.couperLocal()
    if (precedent && motif === 'zapping') {
      // L'ancien contenu est fini pour ce televiseur : sa position et sa duree.
      enregistrerPosition(true)
      noterFin(precedent)
    }
    const suivant: DiffusionActive = {
      appareil, cle: entree.cle, serie: entree.serie, titre: entree.nom, direct, lecture, demande,
      dureeConnue: motif === 'choix' ? (direct ? 0 : untrack(o.dureeLocale)) : precedent?.cle === entree.cle ? precedent.dureeConnue : 0,
      debutMs: motif === 'deplacement' && precedent ? precedent.debutMs : Date.now(),
    }
    if (motif !== 'deplacement') aAvance = false
    poserActif(suivant)
    poserVisee(motif === 'deplacement' ? (position ?? null) : null)
    poserEtat((e) => ({ appareil: appareil.id, etat: 'connexion', volume: e?.volume }))
    try {
      await module().lire({
        appareil: appareil.id,
        url: lienAbsolu(lien.url),
        type: typeALire(lien.type, demande),
        titre: entree.nom,
        direct,
        // Le point de depart d'un film est deja dans le lien (`t=`) : le redonner ici le doublerait.
      })
    } catch (e) {
      if (n !== tour) return true
      const code = codeRefus(e)
      noter('diffusion:echec', { protocole: appareil.protocole, code: code ?? 'inconnu' })
      o.notifier(messageRefus(code, (e as Error)?.message), 'erreur')
      // Un deplacement rate clot la diffusion commencee (son debut est note).
      if (motif === 'deplacement') noterFin(suivant)
      // Le televiseur peut encore lire l'ancien lien (deplacement, zapping) : il le lache avant
      // que la page ne reprenne la place chez le fournisseur.
      if (precedent) await stopper()
      if (n !== tour) return true
      // Retour a la lecture locale, la ou l'on en etait.
      finir(direct ? undefined : position)
      return true
    }
    if (n !== tour) return true
    poserVisee(null)
    if (motif !== 'deplacement') noterDebut(suivant)
    return true
  }

  /** Le televiseur lache le flux ; un televiseur muet n'est pas attendu plus de DELAI_STOP_MS. */
  async function stopper(): Promise<void> {
    await Promise.race([
      Promise.resolve().then(() => module().commande({ action: 'stop' })).catch(() => {}),
      new Promise((r) => setTimeout(r, DELAI_STOP_MS)),
    ])
  }

  async function choisir(a: Appareil) {
    arreterRecherche()
    const courant = untrack(actif)
    if (courant) {
      // Autre televiseur pendant une diffusion : l'ancien s'arrete AVANT que le nouveau ne lise
      // (une seule connexion), la page n'ouvre toujours rien.
      if (courant.appareil.id === a.id) return
      const position = courant.direct ? undefined : untrack(positionCourante)
      tour++
      await stopper()
      // Lien refuse : l'ancien televiseur est deja arrete, la telecommande ne pilote plus
      // rien ; la lecture reprend ici plutot que de rester figee.
      if (!(await envoyer(a, position, 'zapping')) && untrack(actif) === courant) {
        enregistrerPosition(true)
        noterFin(courant)
        finir(position)
      }
      return
    }
    const position = untrack(o.direct) ? undefined : untrack(o.pointAtteint)
    await envoyer(a, position, 'choix')
  }

  /** Fin de la diffusion cote page : plus de telecommande, la lecture locale reprend. */
  function finir(reprise: number | undefined) {
    tour++
    clearTimeout(minuteurDeplacement)
    clearTimeout(minuteurVisee)
    poserActif(null)
    poserEtat(undefined)
    poserVisee(null)
    poserVolumeVise(undefined)
    o.reprendreLocal(reprise)
  }

  async function arreter() {
    const a = untrack(actif)
    if (!a) return
    tour++
    clearTimeout(minuteurDeplacement)
    // Le televiseur d'abord : la place chez le fournisseur se libere avant que la page ne la reprenne.
    await stopper()
    // Le point atteint SUR LE TELEVISEUR ; s'il n'a rien lu, celui d'ou il devait partir.
    const reprise = a.direct ? undefined : positionFilm(a.demande.decalage, untrack(etat))
    enregistrerPosition(true)
    noterFin(a)
    finir(reprise)
  }

  // --- Telecommande (CA5) --------------------------------------------------------------
  function commander(action: 'lecture' | 'pause' | 'aller', position?: number) {
    const c = action === 'aller' ? { action, position } : { action }
    void Promise.resolve().then(() => module().commande(c)).catch((e) => {
      o.notifier(messageRefus(codeRefus(e), (e as Error)?.message), 'erreur')
    })
  }

  function basculerLecture() {
    const e = untrack(etat)
    if (!untrack(actif)) return
    const lit = e?.etat === 'lecture' || e?.etat === 'chargement'
    commander(lit ? 'pause' : 'lecture')
    if (e) poserEtat({ ...e, etat: lit ? 'pause' : 'chargement' })
  }

  function allerA(cible: number) {
    const a = untrack(actif)
    if (!a || a.direct) return
    clearTimeout(minuteurVisee)
    poserVisee(Math.max(0, Math.min(cible, untrack(dureeCourante) || cible)))
    clearTimeout(minuteurDeplacement)
    minuteurDeplacement = setTimeout(() => {
      const b = untrack(actif)
      const v = untrack(visee)
      if (!b || v === null) return
      const plan = planDeplacement({ cible: v, decalage: b.demande.decalage, protocole: b.appareil.protocole, direct: b.direct, duree: untrack(dureeCourante) })
      if (!plan) return
      if (plan.par === 'commande') {
        commander('aller', plan.position)
        // La position visee tient le temps que le televiseur l'annonce.
        minuteurVisee = setTimeout(() => poserVisee(null), 1500)
      } else void envoyer(b.appareil, plan.position, 'deplacement')
    }, DELAI_DEPLACEMENT_MS)
  }

  function deplacer(secondes: number) {
    allerA(untrack(positionCourante) + secondes)
  }

  const volume = () => volumeVise() ?? etat()?.volume
  function changerVolume(sens: 1 | -1) {
    const v = volumeSuivant(untrack(volume), sens)
    if (v === undefined) return
    poserVolumeVise(v)
    void Promise.resolve().then(() => module().volume({ niveau: v })).catch(() => poserVolumeVise(undefined))
  }

  // --- Zapping et arret du lecteur ----------------------------------------------------
  // Nouvelle entree pendant la diffusion (zapping, episode suivant) : nouveau lien et
  // `lire` sur le MEME televiseur ; la page n'ouvre rien (l'effet de source attend).
  const cleEntree = () => {
    try {
      return o.entree().cle
    } catch {
      return undefined // selection oubliee par la coque pendant le demontage
    }
  }
  createEffect(on(cleEntree, (cle) => {
    const a = untrack(actif)
    if (!a || !cle || a.cle === cle) return
    void envoyer(a.appareil, undefined, 'zapping')
  }, { defer: true }))

  // Lecteur arrete (croix, mini-lecteur) : le televiseur s'arrete, rien ne reprend ici.
  function abandonner() {
    const a = untrack(actif)
    if (!a) return
    tour++
    void Promise.resolve().then(() => module().commande({ action: 'stop' })).catch(() => {})
    enregistrerPosition(true)
    noterFin(a)
    poserActif(null)
    poserEtat(undefined)
  }
  createEffect(() => {
    if (o.arret()) abandonner()
  })

  onCleanup(() => {
    clearTimeout(minuteurRecherche)
    clearTimeout(minuteurDeplacement)
    clearTimeout(minuteurVisee)
    abandonner()
    for (const p of poignees) void p.remove().catch(() => {})
  })

  return {
    appareils, recherche, lancerRecherche, arreterRecherche, actif, etat,
    position: positionCourante, duree: dureeCourante, volume,
    choisir, basculerLecture, deplacer, allerA, changerVolume, arreter,
  }
}
