import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BADGE_PROTOCOLE, demandeLienNatif, duree, dureeFilm, listeAppareils, messageRefus, planDeplacement, positionFilm, traduireEtat,
  typeALire, typeDuConteneur, volumeSuivant,
} from '../../src/lib/diffusion-natif'
import { codeRefus, natifDisponible } from '../../src/lib/natif'
import { demanderLien, lienValide } from '../../src/lib/cast'

// US-50 : « Lire sur… » dans l'app Android — regles pures (liens, etats, positions).

const TV = { eac3: true, hevc: true }

test('CA1 : hors de l app (navigateur, Node), natifDisponible() est faux : rien ne change', () => {
  assert.equal(natifDisponible(), false)
})

test('CA3 : DLNA, direct -> MPEG-TS continu /api/v1/live/<c>.ts, sans parametre', () => {
  const d = demandeLienNatif({ protocole: 'dlna', lecture: '/api/v1/live/1001.m3u8', direct: true, reglages: TV })
  assert.deepEqual(d, { lecture: '/api/v1/live/1001.ts', parametres: '', decalage: 0, typeParDefaut: 'video/mp2t' })
  // Une position n'a aucun sens en direct ; la requete de l'adresse est ignoree.
  const d2 = demandeLienNatif({ protocole: 'dlna', lecture: '/api/v1/live/1001.m3u8?cap=hevc', direct: true, position: 300, reglages: TV })
  assert.equal(d2?.lecture, '/api/v1/live/1001.ts')
  assert.equal(d2?.parametres, '')
})

test('CA3 : DLNA, film -> /api/v1/vod/<id> avec client=natif, + t= au point atteint', () => {
  assert.deepEqual(
    demandeLienNatif({ protocole: 'dlna', lecture: '/api/v1/vod/iptva:100', direct: false, extension: 'mkv', reglages: TV }),
    { lecture: '/api/v1/vod/iptva:100', parametres: 'client=natif', decalage: 0, typeParDefaut: 'video/x-matroska' },
  )
  assert.deepEqual(
    demandeLienNatif({ protocole: 'dlna', lecture: '/api/v1/vod/iptva:100', direct: false, position: 754.8, extension: 'mp4', reglages: TV }),
    { lecture: '/api/v1/vod/iptva:100', parametres: 'client=natif&t=754', decalage: 754, typeParDefaut: 'video/mp4' },
  )
  // Moins d'une seconde : depart du debut, fichier tel quel (Range).
  assert.equal(demandeLienNatif({ protocole: 'dlna', lecture: '/api/v1/vod/iptva:100', direct: false, position: 0.4, reglages: TV })?.parametres, 'client=natif')
})

test('CA3 : Cast -> comme le lot 8 (HLS, capacites du televiseur, jamais qualite=eco)', () => {
  assert.deepEqual(
    demandeLienNatif({ protocole: 'cast', lecture: '/api/v1/live/1001.m3u8', direct: true, reglages: TV }),
    { lecture: '/api/v1/live/1001.m3u8', parametres: 'cap=hevc,eac3,ac3', decalage: 0, typeParDefaut: 'application/x-mpegURL' },
  )
  assert.deepEqual(
    demandeLienNatif({ protocole: 'cast', lecture: '/api/v1/vod/iptva:100', direct: false, position: 61, reglages: { eac3: true, hevc: false } }),
    { lecture: '/api/v1/vod/iptva:100/hls/index.m3u8', parametres: 'cap=eac3,ac3&t=61', decalage: 61, typeParDefaut: 'application/x-mpegURL' },
  )
})

test('CA3 : contenu non signable (replay, adresse inconnue) -> null, rien n est envoye', () => {
  assert.equal(demandeLienNatif({ protocole: 'dlna', lecture: '/api/v1/replay/1001/123', direct: false, reglages: TV }), null)
  assert.equal(demandeLienNatif({ protocole: 'cast', lecture: '/api/v1/vod/iptva:1', direct: true, reglages: TV }), null)
})

test('CA3 : le type annonce est celui du lien (US-48 CA3), sinon celui de l adresse', () => {
  const d = { typeParDefaut: 'video/mp2t' }
  assert.equal(typeALire('video/x-matroska', d), 'video/x-matroska')
  assert.equal(typeALire(undefined, d), 'video/mp2t')
  assert.equal(typeALire('', d), 'video/mp2t')
  assert.equal(typeDuConteneur('MKV'), 'video/x-matroska')
  assert.equal(typeDuConteneur('m4v'), 'video/mp4')
  assert.equal(typeDuConteneur('avi'), 'video/x-msvideo')
  assert.equal(typeDuConteneur('ts'), 'video/mp2t')
  assert.equal(typeDuConteneur(undefined), 'video/mp4')
})

test('CA3 : le lien signe .ts est accepte, et le champ type repris s il a la forme d un type MIME', async () => {
  assert.equal(lienValide('/api/v1/cast/jeton.abc/live/1001.ts'), true)
  assert.equal(lienValide('/api/v1/cast/jeton.abc/vod/iptva:100?client=natif&t=12'), true)
  assert.equal(lienValide('/api/v1/cast/jeton.abc/live/1001.mp4'), false)
  const faux = (type: unknown) => async <T,>(): Promise<T> => ({ url: '/api/v1/cast/j/live/1001.ts', expire: '2026-12-13T23:00:00Z', type }) as T
  assert.equal((await demanderLien('/api/v1/live/1001.ts', '', faux('video/mp2t'))).type, 'video/mp2t')
  assert.equal((await demanderLien('/api/v1/live/1001.ts', '', faux('<script>'))).type, undefined)
  assert.equal('type' in (await demanderLien('/api/v1/live/1001.ts', '', faux(undefined))), false)
})

test('CA5 : traduction des etats du televiseur', () => {
  assert.deepEqual(traduireEtat({ etat: 'lecture' }), { libelle: 'Lecture sur le téléviseur', enLecture: true, erreur: false, attente: false })
  assert.deepEqual(traduireEtat({ etat: 'pause' }), { libelle: 'En pause', enLecture: false, erreur: false, attente: false })
  assert.equal(traduireEtat({ etat: 'connexion' }).attente, true)
  assert.equal(traduireEtat({ etat: 'chargement' }).enLecture, true)
  assert.equal(traduireEtat({ etat: 'arret' }).libelle, 'Arrêté sur le téléviseur')
  assert.deepEqual(traduireEtat({ etat: 'erreur', message: '714' }), { libelle: 'Le téléviseur signale une erreur : 714', enLecture: false, erreur: true, attente: false })
  // Pas encore d'etat : on se connecte.
  assert.equal(traduireEtat(undefined).libelle, 'Connexion au téléviseur…')
})

test('CA2 : refus du module traduits (permission : ou l activer ; reseau : meme Wi-Fi)', () => {
  assert.equal(codeRefus({ code: 'permission_refusee' }), 'permission_refusee')
  assert.equal(codeRefus({ code: 'autre' }), undefined)
  assert.equal(codeRefus(null), undefined)
  assert.match(messageRefus('permission_refusee'), /Paramètres › Applications › mytv › Autorisations/)
  assert.match(messageRefus('reseau'), /[Mm]ême Wi-Fi/)
  assert.match(messageRefus('appareil_introuvable'), /même Wi-Fi/)
  assert.match(messageRefus('format_refuse'), /format/)
  assert.equal(messageRefus(undefined, 'boum'), 'Diffusion impossible : boum')
})

test('CA2 : liste des appareils (annonce complete, doublons, tri par nom, badge)', () => {
  const l = listeAppareils([
    { id: 'b', nom: 'Salon', protocole: 'cast' as const },
    { id: 'a', nom: 'Chambre', protocole: 'dlna' as const },
    { id: 'b', nom: 'Salon TV', protocole: 'cast' as const },
  ])
  assert.deepEqual(l.map((a) => a.nom), ['Chambre', 'Salon TV'])
  assert.deepEqual(listeAppareils(undefined), [])
  assert.equal(BADGE_PROTOCOLE.dlna, 'DLNA')
  assert.equal(BADGE_PROTOCOLE.cast, 'Cast')
})

test('CA5 : position et duree d un film diffuse (decalage du lien + televiseur, duree connue d abord)', () => {
  assert.equal(positionFilm(600, { position: 12 }), 612)
  assert.equal(positionFilm(600, undefined), 600)
  assert.equal(positionFilm(0, { position: Number.NaN }), 0)
  assert.equal(dureeFilm(600, { duree: 3000 }, 5400), 5400)
  assert.equal(dureeFilm(600, { duree: 4800 }, 0), 5400)
  assert.equal(dureeFilm(0, undefined, 0), 0)
})

test('CA5 : deplacement — sur le televiseur si son flux le permet, sinon nouveau lien', () => {
  // DLNA, fichier tel quel (sans t=) : Seek.
  assert.deepEqual(planDeplacement({ cible: 130.6, decalage: 0, protocole: 'dlna', direct: false, duree: 5400 }), { par: 'commande', position: 130 })
  // DLNA, flux fabrique a partir de t= : il ne saute pas, nouveau lien.
  assert.deepEqual(planDeplacement({ cible: 900, decalage: 600, protocole: 'dlna', direct: false, duree: 5400 }), { par: 'lien', position: 900 })
  // Cast, playlist depuis t=600 : en avant dans le flux, en arriere nouveau lien.
  assert.deepEqual(planDeplacement({ cible: 900, decalage: 600, protocole: 'cast', direct: false, duree: 5400 }), { par: 'commande', position: 300 })
  assert.deepEqual(planDeplacement({ cible: 100, decalage: 600, protocole: 'cast', direct: false, duree: 5400 }), { par: 'lien', position: 100 })
  // Bornes : jamais avant 0 ni sur la derniere seconde.
  assert.deepEqual(planDeplacement({ cible: -30, decalage: 0, protocole: 'dlna', direct: false, duree: 5400 }), { par: 'commande', position: 0 })
  assert.deepEqual(planDeplacement({ cible: 9999, decalage: 0, protocole: 'dlna', direct: false, duree: 5400 }), { par: 'commande', position: 5399 })
  // Direct : rien a deplacer.
  assert.equal(planDeplacement({ cible: 10, decalage: 0, protocole: 'dlna', direct: true, duree: 0 }), null)
})

test('CA5 : volume par pas de 5, borne 0..100, rien tant qu il est inconnu', () => {
  assert.equal(volumeSuivant(20, 1), 25)
  assert.equal(volumeSuivant(2, -1), 0)
  assert.equal(volumeSuivant(98, 1), 100)
  assert.equal(volumeSuivant(undefined, 1), undefined)
  assert.equal(duree(3723), '1:02:03')
  assert.equal(duree(83), '1:23')
})
