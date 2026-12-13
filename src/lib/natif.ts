// Pont vers le module natif « MytvDiffusion » de l'app Android (lot 12, US-49 CA2).
//
// La page web ne sait ni chercher les televiseurs du Wi-Fi ni leur parler : dans
// l'app, c'est le module natif (DLNA, Google Cast) qui le fait. Ce fichier ne
// porte que le CONTRAT partage avec US-49, a la lettre, et la seule question
// « sommes-nous dans l'app ? ».
//
// HORS DE L'APP, RIEN NE CHANGE (US-50 CA1) : `natifDisponible()` est faux dans
// un navigateur, et le lecteur garde le chemin du lot 8 (Remote Playback,
// AirPlay, lien a copier). Le module n'est enregistre qu'au premier usage, dans
// l'app seulement.

import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export type Protocole = 'dlna' | 'cast'

export interface Appareil {
  id: string
  nom: string
  protocole: Protocole
  modele?: string
  /** DLNA : types MIME annonces (GetProtocolInfo, Sink). */
  formats?: string[]
}

export type EtatNatif = 'connexion' | 'lecture' | 'pause' | 'chargement' | 'arret' | 'erreur'

export interface EtatAppareil {
  appareil: string
  etat: EtatNatif
  /** Secondes. */
  position?: number
  /** Secondes. */
  duree?: number
  /** 0..100. */
  volume?: number
  message?: string
}

export interface OptionsLire {
  appareil: string
  /** Adresse ABSOLUE (lien signe). */
  url: string
  /** Champ `type` du lien (type MIME). */
  type: string
  titre: string
  direct: boolean
  position?: number
}

export type ActionCommande = 'lecture' | 'pause' | 'stop' | 'aller'

export interface MytvDiffusionPlugin {
  /** Lance ou relance la recherche ; la permission reseau local est demandee ici. */
  chercher(): Promise<{ appareils: Appareil[] }>
  arreterRecherche(): Promise<void>
  lire(o: OptionsLire): Promise<void>
  commande(o: { action: ActionCommande; position?: number }): Promise<void>
  volume(o: { niveau: number }): Promise<void>
  addListener(evenement: 'appareils', f: (e: { appareils: Appareil[] }) => void): Promise<PluginListenerHandle>
  addListener(evenement: 'etat', f: (e: EtatAppareil) => void): Promise<PluginListenerHandle>
}

/** Refus explicites du module (rejets portant `code`). */
export type CodeRefus = 'permission_refusee' | 'appareil_introuvable' | 'format_refuse' | 'reseau'

const NOM = 'MytvDiffusion'

/**
 * Vrai seulement dans l'app (plateforme native Capacitor) ET si le module y est
 * present : une app plus ancienne, sans lui, garde le chemin du navigateur.
 */
export function natifDisponible(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(NOM)
  } catch {
    return false
  }
}

let module: MytvDiffusionPlugin | undefined

/** Le module natif, enregistre au premier appel (jamais hors de l'app). */
export function diffusionNative(): MytvDiffusionPlugin {
  if (!natifDisponible()) throw new Error('module de diffusion natif absent')
  module ??= registerPlugin<MytvDiffusionPlugin>(NOM)
  return module
}

/** Code d'un rejet du module (`code` du contrat), ou rien s'il n'en porte pas. */
export function codeRefus(e: unknown): CodeRefus | undefined {
  const code = (e as { code?: unknown } | null)?.code
  return code === 'permission_refusee' || code === 'appareil_introuvable' || code === 'format_refuse' || code === 'reseau'
    ? code
    : undefined
}
