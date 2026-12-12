import test from 'node:test'
import assert from 'node:assert/strict'
import { planVod, urlHlsVod, urlSourceVod } from '../../src/lib/flux'
import { capacitesHlsNatif } from '../../src/lib/capacites'
import { lecteurApple } from '../../src/lib/lecteur'
import { creerDiffusion, lectureADiffuser, lienValide, preparerDiffusion } from '../../src/lib/cast'

const reponse = (statut: number, entetes: Record<string, string> = {}) =>
  new Response(null, { status: statut, headers: entetes })
const fetchFixe = (r: Response) => (async () => r) as unknown as typeof fetch

test('playlist HLS d\'un film : chemin /hls/index.m3u8, parametres et ?t= conserves', () => {
  assert.equal(urlHlsVod('/api/v1/vod/iptva:1.mkv'), '/api/v1/vod/iptva:1.mkv/hls/index.m3u8')
  assert.equal(urlHlsVod('/api/v1/vod/iptva:1.mkv?cap=&qualite=eco', 258), '/api/v1/vod/iptva:1.mkv/hls/index.m3u8?cap=&qualite=eco&t=258.000')
  // Les capacites du lecteur Apple remplacent celles du navigateur.
  assert.equal(urlHlsVod('/api/v1/vod/iptva:1.mkv?cap=', 0, ['eac3', 'ac3']), '/api/v1/vod/iptva:1.mkv/hls/index.m3u8?cap=eac3,ac3')
})

test('adresse de la source : tel quel, MP4 fabrique, ou HLS', () => {
  assert.equal(urlSourceVod({ lecture: '/api/v1/vod/iptva:1', viaService: false }, 90), '/api/v1/vod/iptva:1')
  assert.equal(urlSourceVod({ lecture: '/api/v1/vod/iptva:1', viaService: true }, 90), '/api/v1/vod/iptva:1?t=90.000')
  assert.equal(urlSourceVod({ lecture: '/api/v1/vod/iptva:1?cap=', viaService: true, hls: true, capacitesHls: ['hevc'] }, 90),
    '/api/v1/vod/iptva:1/hls/index.m3u8?cap=hevc&t=90.000')
})

test('lecteur Apple : film fabrique en HLS, fichier tel quel inchange', async () => {
  const remux = await planVod({ lecture: '/api/v1/vod/iptva:1.mkv', capacites: [], capacitesHls: ['ac3'], decalage: 258,
    fetchImpl: fetchFixe(reponse(200, { 'X-Mytv-Mode': 'audio', 'X-Mytv-Duree': '2700' })) })
  assert.equal(remux.hls, true)
  assert.equal(remux.url, '/api/v1/vod/iptva:1.mkv/hls/index.m3u8?cap=ac3&t=258.000')
  assert.equal(remux.dureeSecondes, 2700)
  const direct = await planVod({ lecture: '/api/v1/vod/iptva:2', capacites: [], capacitesHls: [], decalage: 30,
    fetchImpl: fetchFixe(reponse(200, { 'X-Mytv-Mode': 'direct', 'Accept-Ranges': 'bytes' })) })
  assert.equal(direct.hls, undefined)
  assert.equal(direct.url, '/api/v1/vod/iptva:2?cap=')
  // Hors Apple : le MP4 fabrique, comme avant.
  const chrome = await planVod({ lecture: '/api/v1/vod/iptva:1.mkv', capacites: [], decalage: 10,
    fetchImpl: fetchFixe(reponse(200, { 'X-Mytv-Mode': 'remux' })) })
  assert.equal(chrome.hls, undefined)
  assert.equal(chrome.url, '/api/v1/vod/iptva:1.mkv?cap=&t=10.000')
})

test('HEVC refuse en progressif : lu en HLS par un lecteur Apple qui l\'annonce, refuse sinon', async () => {
  const refus = () => fetchFixe(reponse(415, { 'X-Mytv-Erreur': 'format_hevc_non_lisible' }))
  const p = await planVod({ lecture: '/api/v1/vod/iptva:3.mkv', capacites: [], capacitesHls: ['hevc', 'eac3'], fetchImpl: refus() })
  assert.equal(p.hls, true)
  assert.equal(p.url, '/api/v1/vod/iptva:3.mkv/hls/index.m3u8?cap=hevc,eac3')
  await assert.rejects(planVod({ lecture: '/api/v1/vod/iptva:3.mkv', capacites: [], capacitesHls: ['eac3'], fetchImpl: refus() }))
  await assert.rejects(planVod({ lecture: '/api/v1/vod/iptva:3.mkv', capacites: [], fetchImpl: refus() }))
})

test('capacites du lecteur HLS natif : reponse franche seulement', () => {
  const lecteur = (oui: string[]) => ({ canPlayType: (t: string) => (oui.some((o) => t.includes(o)) ? 'probably' : 'maybe') })
  assert.deepEqual(capacitesHlsNatif(lecteur(['hvc1', 'ec-3', 'ac-3']), []), ['hevc', 'eac3', 'ac3'])
  assert.deepEqual(capacitesHlsNatif(lecteur(['ec-3']), []), ['eac3'])
  assert.deepEqual(capacitesHlsNatif(lecteur([]), ['ac3']), ['ac3'])
  assert.deepEqual(capacitesHlsNatif(lecteur(['hvc1']), [], true), [], 'HEVC retire apres un echec')
})

test('lecteur Apple : WebKit d\'Apple qui connait le HLS ; pas Chrome', () => {
  const hls = (r: string) => ({ canPlayType: (t: string) => (t.includes('mpegurl') ? r : '') })
  assert.equal(lecteurApple(hls('maybe'), 'Apple Computer, Inc.'), true)
  assert.equal(lecteurApple(hls('probably'), 'Apple Computer, Inc.'), true)
  assert.equal(lecteurApple(hls('maybe'), 'Google Inc.'), false)
  assert.equal(lecteurApple(hls(''), 'Apple Computer, Inc.'), false)
})

test('AirPlay : un film fabrique est diffuse en HLS, le reste inchange', () => {
  assert.equal(lectureADiffuser('/api/v1/vod/iptva:1.mkv', { airplay: true, fichierTelQuel: false }), '/api/v1/vod/iptva:1.mkv/hls/index.m3u8')
  assert.equal(lectureADiffuser('/api/v1/vod/iptva:1.mkv?x=1', { airplay: true, fichierTelQuel: false }), '/api/v1/vod/iptva:1.mkv/hls/index.m3u8')
  assert.equal(lectureADiffuser('/api/v1/vod/iptva:2', { airplay: true, fichierTelQuel: true }), '/api/v1/vod/iptva:2')
  assert.equal(lectureADiffuser('/api/v1/vod/iptva:1.mkv', { airplay: false, fichierTelQuel: false }), '/api/v1/vod/iptva:1.mkv')
  assert.equal(lectureADiffuser('/api/v1/live/845410.m3u8', { airplay: true, fichierTelQuel: false }), '/api/v1/live/845410.m3u8')
  assert.ok(lienValide('/api/v1/cast/abc_1-2/vod/iptva:1.mkv/hls/index.m3u8?cap=hevc,eac3,ac3&t=258'))
  assert.ok(!lienValide('/api/v1/cast/abc/vod/iptva:1.mkv/hls/seg00000.m4s'))
})

// Safari sur iPhone a la Remote Playback API, mais watchAvailability y est refuse
// (NotSupportedError) : l'interface concluait « aucun appareil » sans ouvrir le selecteur.
function videoSafariIphone() {
  const appels = { selecteur: 0, prompt: 0 }
  const attributs: Record<string, string> = {}
  const v = {
    preload: 'auto',
    set src(u: string) { attributs.src = u },
    getAttribute: (n: string) => attributs[n] ?? null,
    removeAttribute: (n: string) => { delete attributs[n] },
    load() {},
    addEventListener() {},
    removeEventListener() {},
    webkitShowPlaybackTargetPicker: () => { appels.selecteur++ },
    webkitCurrentPlaybackTargetIsWireless: false,
    remote: {
      state: 'disconnected',
      watchAvailability: () => Promise.reject(new DOMException('non', 'NotSupportedError')),
      cancelWatchAvailability: () => Promise.resolve(),
      prompt: async () => { appels.prompt++ },
      addEventListener() {},
      removeEventListener() {},
    },
  }
  return { video: v as unknown as HTMLVideoElement, appels, attributs }
}

test('AirPlay sur iPhone : le selecteur Apple s ouvre sans attendre une disponibilite refusee', async () => {
  const { video, appels, attributs } = videoSafariIphone()
  const d = creerDiffusion(video)
  assert.equal(d.supportee(), true)
  assert.equal(d.disponible(), true)
  assert.equal(await preparerDiffusion(video, '/api/v1/cast/j/vod/iptva:1/hls/index.m3u8', 50), true)
  assert.equal(attributs.src, '/api/v1/cast/j/vod/iptva:1/hls/index.m3u8')
  assert.equal(video.preload, 'none')
  await d.choisir()
  assert.deepEqual(appels, { selecteur: 1, prompt: 0 })
  d.detacher()
})
