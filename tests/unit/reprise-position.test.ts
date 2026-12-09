import test from 'node:test'
import assert from 'node:assert/strict'
import { pointDeReprise, MARGE_REPRISE } from '../../src/lib/politique-reprise'

// Regression (recette reelle) : une coupure apres 6 min de lecture reprenait au depart demande.
test('apres une coupure, on reprend a la position atteinte (moins une marge)', () => {
  assert.equal(pointDeReprise(1242, 878), 1242 - MARGE_REPRISE)
})

test('sans position valide, on garde le dernier point demande', () => {
  assert.equal(pointDeReprise(0, 878), 878)
  assert.equal(pointDeReprise(NaN, 878), 878)
  assert.equal(pointDeReprise(-5, 878), 878)
})

test('jamais de position negative', () => {
  assert.equal(pointDeReprise(1, 0), 0)
})

// --- Fin prematuree (constat : le serveur tronque la reponse quand le remux casse) ---
import { finPrematuree, MARGE_FIN, departDeLecture } from '../../src/lib/politique-reprise'

test('un ended a 42 min d un film de 1 h 37 est une coupure, pas une fin', () => {
  assert.equal(finPrematuree(42 * 60, 97 * 60), true)
})

test('un ended dans les dernieres secondes est une vraie fin', () => {
  const d = 97 * 60
  assert.equal(finPrematuree(d, d), false)
  assert.equal(finPrematuree(d - MARGE_FIN, d), false)
  assert.equal(finPrematuree(d - MARGE_FIN - 1, d), true)
})

test('sans duree connue, un ended n est jamais une coupure', () => {
  assert.equal(finPrematuree(100, 0), false)
  assert.equal(finPrematuree(100, NaN), false)
  assert.equal(finPrematuree(NaN, 5000), false)
})

// --- Fin incoherente (09/12 : MobLand S01E08 marque vu apres une coupure a 31 min sur 45) ---
import { finIncoherente, MARGE_INCOHERENCE } from '../../src/lib/politique-reprise'

test('une position au-dela de la duree n est pas une fin : calcul faux', () => {
  const d = 45 * 60
  assert.equal(finIncoherente(d + MARGE_INCOHERENCE + 1, d, 1884, 1884, true), true)
  assert.equal(finIncoherente(d, d, 1884, d - 1884, true), false)
})

test('un flux fabrique relance au milieu qui s arrete sans rien lire n a pas atteint la fin', () => {
  const d = 45 * 60
  assert.equal(finIncoherente(1884, d, 1884, 0, true), true)
  assert.equal(finIncoherente(1884, d, 1884, 0.5, true), true)
  // Un fichier relaye tel quel (pas de ?t=) : la regle ne s applique pas.
  assert.equal(finIncoherente(1884, d, 0, 0, false), false)
  // Relance tout pres de la fin : une fin reelle reste possible.
  assert.equal(finIncoherente(d - 1, d, d - 1, 0, true), false)
})

test('sans duree connue, finIncoherente ne conclut rien', () => {
  assert.equal(finIncoherente(5000, 0, 0, 0, true), false)
})

// --- Depart de lecture et dialogue « Reprendre / Recommencer » ---
const SEUIL = 60

test('premiere ouverture avec une position sauvegardee : on ouvre directement la, et on propose', () => {
  assert.deepEqual(departDeLecture({ premierPassage: true, pointAtteint: 0, sauvegardee: 1500, seuil: SEUIL }), { depart: 1500, proposer: 1500 })
})

test('sous le seuil : depuis le debut, sans question', () => {
  assert.deepEqual(departDeLecture({ premierPassage: true, pointAtteint: 0, sauvegardee: 30, seuil: SEUIL }), { depart: 0, proposer: null })
  assert.deepEqual(departDeLecture({ premierPassage: true, pointAtteint: 0, sauvegardee: undefined, seuil: SEUIL }), { depart: 0, proposer: null })
})

test('reouverture automatique (coupure, forcage) : le point atteint, JAMAIS le dialogue', () => {
  // Regression : la position memorisee toutes les 5 s rejouait le dialogue apres chaque reprise,
  // et « Reprendre » rouvrait un ffmpeg et une place de plus chez le fournisseur.
  assert.deepEqual(departDeLecture({ premierPassage: false, pointAtteint: 1240, sauvegardee: 1238, seuil: SEUIL }), { depart: 1240, proposer: null })
  // Meme contenu rouvert alors qu'un point a deja ete atteint : pas de dialogue non plus.
  assert.deepEqual(departDeLecture({ premierPassage: true, pointAtteint: 500, sauvegardee: 1238, seuil: SEUIL }), { depart: 500, proposer: null })
  // Reouverture apres une coupure avant toute image (point atteint 0) : toujours pas de dialogue.
  assert.deepEqual(departDeLecture({ premierPassage: false, pointAtteint: 0, sauvegardee: 1238, seuil: SEUIL }), { depart: 0, proposer: null })
})
