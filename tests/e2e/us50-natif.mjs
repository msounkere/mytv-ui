// US-50 : « Lire sur… » et telecommande dans l'app Android, contre le faux serveur
// (jamais le vrai serveur ni le fournisseur). L'app est SIMULEE : `window.androidBridge`
// fait dire a @capacitor/core que la plateforme est native, et `window.Capacitor`
// porte l'en-tete du module « MytvDiffusion » (PluginHeaders) et les deux points
// d'entree du pont natif (`nativePromise`, `nativeCallback`), exactement ce que
// registerPlugin de @capacitor/core 9 utilise. Derriere : un module FACTICE qui
// annonce deux televiseurs (DLNA, Cast), journalise chaque appel et emet des `etat`.
//   NODE_OPTIONS=--tls-max-v1.2 node tests/e2e/us50-natif.mjs
import { construireHarnais, ouvrirBanc, creerVerificateur, jusqua, attendre, chaine, film } from './banc.mjs'

const v = creerVerificateur('US-50 diffusion par l app')
await construireHarnais()

const NB_SEGMENTS = 6

/** Pont natif factice (Capacitor 9) et module MytvDiffusion programme. */
function fauxNatif() {
  const n = (window.__natif = {
    appels: [],
    appareils: [
      { id: 'uuid:lg-salon', nom: 'LG OLED salon', protocole: 'dlna', modele: 'OLED55C3', formats: ['video/mp2t', 'video/x-matroska'] },
      { id: 'cast:chambre', nom: 'Chromecast chambre', protocole: 'cast' },
    ],
    refusRecherche: null,
    appareil: null, etat: 'arret', position: 0, duree: 0, volume: 20,
    /** Secondes de film par tic (250 ms). */
    vitesse: 1,
    ecouteurs: {},
    /** Ce que portait l'element <video> au moment de `lire` (UN SEUL FLUX). */
    videoAuLire: [],
  })
  // @capacitor/core : `androidBridge` => plateforme « android », donc native.
  window.androidBridge = { postMessage() {} }
  const emettre = (nom, donnees) => (n.ecouteurs[nom] ?? []).forEach((e) => e.cb(donnees))
  let minuteur
  const tic = () => {
    if (n.etat === 'lecture') n.position += n.vitesse
    if (n.appareil) emettre('etat', { appareil: n.appareil, etat: n.etat, position: n.position, duree: n.duree, volume: n.volume })
  }
  const refus = (code) => Promise.reject(Object.assign(new Error(code), { code }))
  const methodes = {
    chercher() {
      if (n.refusRecherche) return refus(n.refusRecherche)
      // La recherche continue : les televiseurs arrivent par l'evenement `appareils`.
      setTimeout(() => emettre('appareils', { appareils: n.appareils }), 80)
      return Promise.resolve({ appareils: [] })
    },
    arreterRecherche: () => Promise.resolve(),
    lire(o) {
      const video = document.querySelector('video')
      n.videoAuLire.push({ src: video?.getAttribute('src') ?? null, readyState: video?.readyState ?? -1, paused: video?.paused ?? true })
      n.appareil = o.appareil
      n.etat = 'connexion'
      n.position = 0
      n.duree = o.direct ? 0 : 20
      clearInterval(minuteur)
      minuteur = setInterval(tic, 250)
      setTimeout(() => { if (n.appareil === o.appareil && n.etat === 'connexion') n.etat = 'lecture' }, 300)
      return Promise.resolve()
    },
    commande(o) {
      if (o.action === 'pause') n.etat = 'pause'
      else if (o.action === 'lecture') n.etat = 'lecture'
      else if (o.action === 'aller') n.position = o.position
      else if (o.action === 'stop') {
        // Comme un Chromecast : l'arret est annonce AVANT la reponse, position remise a 0.
        n.etat = 'arret'; n.position = 0; clearInterval(minuteur)
        return new Promise((r) => setTimeout(() => { tic(); n.appareil = null; r() }, 20))
      }
      return Promise.resolve()
    },
    volume(o) { n.volume = o.niveau; return Promise.resolve() },
  }
  window.Capacitor = {
    PluginHeaders: [{
      name: 'MytvDiffusion',
      methods: [
        ...Object.keys(methodes).map((name) => ({ name, rtype: 'promise' })),
        { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'promise' }, { name: 'removeAllListeners', rtype: 'promise' },
      ],
    }],
    nativePromise(plugin, methode, options) {
      n.appels.push({ plugin, methode, options: JSON.parse(JSON.stringify(options ?? {})), t: Date.now() })
      if (plugin !== 'MytvDiffusion') return Promise.reject(new Error('module inconnu'))
      if (methode === 'removeListener') {
        for (const k of Object.keys(n.ecouteurs)) n.ecouteurs[k] = n.ecouteurs[k].filter((e) => e.id !== options.callbackId)
        return Promise.resolve()
      }
      return methodes[methode](options)
    },
    nativeCallback(plugin, methode, options, cb) {
      n.appels.push({ plugin, methode, options: JSON.parse(JSON.stringify(options ?? {})), t: Date.now() })
      const id = 'cb' + n.appels.length
      ;(n.ecouteurs[options.eventName] ??= []).push({ id, cb })
      return id
    },
  }
}

const liste = (page) => page.locator('[role="dialog"][aria-label="Lire sur un téléviseur"]')
const telecommande = (page) => page.locator('[data-role="telecommande"]')
const jetonDe = (url) => /\/api\/v1\/cast\/([^/]+)\//.exec(url ?? '')?.[1]

const banc = await ouvrirBanc({ ecran: 'lecture', scripts: [fauxNatif] })
const { page } = banc
try {
  const ouvrir = (e) => page.evaluate((x) => window.harnais.ouvrir(x), e)
  const fermer = () => page.evaluate(() => window.harnais.fermer())
  const natif = () => page.evaluate(() => window.__natif)
  const appels = async (methode) => (await natif()).appels.filter((a) => a.methode === methode)
  const liens = () => banc.api((r) => r.chemin === '/api/v1/cast/lien' && r.methode === 'POST')
  /** Toute requete de FLUX depuis la page : direct, film, ou lien signe. */
  const flux = (depuis) => banc.api((r) => r.t >= depuis && r.chemin !== '/api/v1/cast/lien' && !r.chemin.endsWith('/disponibilite') &&
    (r.chemin.startsWith('/api/v1/live/') || r.chemin.startsWith('/api/v1/vod/') || r.chemin.startsWith('/api/v1/cast/')))
  const evenements = () => banc.serveur.evenements()
  const texte = async (role) => (await page.locator(`[data-role="${role}"]`).first().innerText().catch(() => '')).trim()
  const ouvrirListe = async () => {
    await page.locator('[tabindex="-1"]').first().focus()
    await page.keyboard.press('c')
    return jusqua(async () => (await liste(page).count()) > 0, 3000)
  }

  // DEBUG_E2E=1 : la console de la page dans la sortie du test.
  page.on('console', (m) => { if (process.env.DEBUG_E2E) console.log('   [page]', m.type(), m.text()) })
  // CA1 : la page se croit dans l'app.
  v.ok(await page.evaluate(() => window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === 'android'), 'CA1 plateforme native simulee (androidBridge) : isNativePlatform()')

  // ==========================================================================
  // A. Direct vers un televiseur DLNA
  // ==========================================================================
  console.log('A. direct, televiseur DLNA (CA2, CA3, CA4, CA5, CA6)')
  await ouvrir(chaine(1001))
  v.ok(await jusqua(() => banc.api((r) => r.chemin.startsWith('/api/v1/live/1001/seg/')).length >= NB_SEGMENTS, 20_000), 'lecture locale en cours (playlist fermee entierement chargee)')
  await attendre(500)
  banc.serveur.reinit()
  // CA2 : « Diffuser » ouvre la liste des televiseurs, et relance la recherche.
  await page.getByRole('button', { name: 'Diffuser vers un téléviseur' }).first().click()
  v.ok(await jusqua(async () => (await liste(page).count()) > 0, 3000), 'CA2 « Diffuser » ouvre la liste « Lire sur… »')
  v.ok((await page.locator('[role="dialog"][aria-label="Diffuser sur un écran"]').count()) === 0, 'CA1 dans l app, pas le panneau du navigateur (Remote Playback)')
  v.ok(await jusqua(async () => (await appels('chercher')).length === 1, 3000), 'CA2 recherche lancee a l ouverture (chercher)')
  v.ok(/Recherche des téléviseurs…/.test(await texte('recherche-etat')), `CA2 etat « Recherche des téléviseurs… » (${await texte('recherche-etat')})`)
  v.ok(await jusqua(async () => (await liste(page).locator('[data-role="appareil"]').count()) === 2, 3000), 'CA2 deux televiseurs listes')
  const lignes = await liste(page).locator('[data-role="appareil"]').allInnerTexts()
  v.ok(/Chromecast chambre[\s\S]*Cast/.test(lignes[0] ?? '') && /LG OLED salon[\s\S]*OLED55C3[\s\S]*DLNA/.test(lignes[1] ?? ''), `CA2 nom, modele et badge DLNA/Cast (${lignes.map((l) => l.replace(/\s+/g, ' ')).join(' | ')})`)
  const tClic = Date.now()
  await liste(page).locator('[data-role="appareil"][data-protocole="dlna"]').click()
  v.ok(await jusqua(async () => (await appels('lire')).length >= 1, 5000), 'CA3 lire() appele')
  const lien1 = liens()[0]
  v.ok(liens().length === 1 && lien1?.corps?.lecture === '/api/v1/live/1001.ts' && lien1?.corps?.parametres === '', `CA3 UNE demande de lien, MPEG-TS continu (${lien1?.corps?.lecture} « ${lien1?.corps?.parametres} »)`)
  const lire1 = (await appels('lire'))[0]?.options
  const jeton1 = jetonDe(lire1?.url)
  v.ok(new RegExp(`^${banc.serveur.origine}/api/v1/cast/[^/]+/live/1001\\.ts$`).test(lire1?.url ?? ''), `CA3 url ABSOLUE du lien signe (${lire1?.url})`)
  v.ok(lire1?.type === 'video/mp2t' && lire1?.direct === true && lire1?.titre === 'Chaine 1001' && lire1?.appareil === 'uuid:lg-salon' && lire1?.position === undefined,
    `CA3 lire({ type ${lire1?.type}, direct ${lire1?.direct}, titre ${lire1?.titre}, appareil ${lire1?.appareil} })`)
  // CA4 : la lecture locale etait coupee AVANT lire.
  const auLire = (await natif()).videoAuLire[0]
  v.ok(auLire && !auLire.src && auLire.readyState === 0, `CA4 au moment de lire(), la video locale est detachee (src ${auLire?.src}, readyState ${auLire?.readyState})`)
  v.ok(await jusqua(async () => (await telecommande(page).count()) === 1, 3000), 'CA5 la telecommande remplace l image')
  v.ok(await jusqua(async () => (await texte('telecommande-etat')) === 'Lecture sur le téléviseur', 3000), `CA5 etat du televiseur (${await texte('telecommande-etat')})`)
  v.ok((await texte('telecommande-titre')) === 'Chaine 1001' && (await texte('telecommande-appareil')) === 'LG OLED salon', 'CA5 titre et televiseur affiches')
  v.ok((await liste(page).count()) === 0, 'la liste se ferme au choix')
  await attendre(2000)
  v.ok(liens().length === 1, `CA4 UNE demande de lien (${liens().length})`)
  v.ok(flux(tClic).length === 0, `CA4 AUCUNE requete de flux depuis la page (${flux(tClic).map((r) => r.chemin).join(' ')})`)
  v.ok(banc.api((r) => r.chemin.endsWith('/fin')).length === 0, 'le bail n est pas rendu : le televiseur reprend la meme place')

  // CA6 : telemetrie avec protocole, sans lien ni jeton.
  v.ok(await jusqua(() => evenements().some((e) => e.type === 'diffusion:debut'), 8000, 250), 'CA6 telemetrie diffusion:debut')
  const debut = evenements().find((e) => e.type === 'diffusion:debut')
  v.ok(debut?.protocole === 'dlna' && debut?.ressource === '/api/v1/live/1001.m3u8', `CA6 debut : protocole ${debut?.protocole}, ressource ${debut?.ressource}`)
  v.ok(!!jeton1 && !evenements().some((e) => JSON.stringify(e).includes(jeton1) || /\/cast\/|127\.0\.0\.1/.test(JSON.stringify(e))), 'CA6 ni lien ni jeton dans la telemetrie')

  // CA5 : commandes transmises au module.
  await telecommande(page).locator('[data-role="telecommande-lecture"]').click()
  v.ok(await jusqua(async () => (await appels('commande')).some((a) => a.options.action === 'pause'), 2000), 'CA5 lecture/pause -> commande({ action: pause })')
  v.ok(await jusqua(async () => (await texte('telecommande-etat')) === 'En pause', 2000), 'CA5 etat « En pause »')
  await telecommande(page).locator('[data-role="telecommande-lecture"]').click()
  v.ok(await jusqua(async () => (await appels('commande')).some((a) => a.options.action === 'lecture'), 2000), 'CA5 lecture -> commande({ action: lecture })')
  await telecommande(page).locator('[data-role="volume-plus"]').click()
  v.ok(await jusqua(async () => (await appels('volume')).some((a) => a.options.niveau === 25), 2000), 'CA5 volume + -> volume({ niveau: 25 })')
  await telecommande(page).locator('[data-role="volume-moins"]').click()
  v.ok(await jusqua(async () => (await appels('volume')).some((a) => a.options.niveau === 20), 2000), 'CA5 volume - -> volume({ niveau: 20 })')

  // CA5 : zapping = nouveau lien + lire sur le MEME televiseur, rien dans la page.
  const tZap = Date.now()
  await ouvrir(chaine(1301))
  v.ok(await jusqua(async () => (await appels('lire')).length >= 2, 5000), 'CA5 zapping : lire() de nouveau')
  const lire2 = (await appels('lire'))[1]?.options
  v.ok(liens().length === 2 && liens()[1]?.corps?.lecture === '/api/v1/live/1301.ts', `CA5 zapping : nouveau lien (${liens()[1]?.corps?.lecture})`)
  v.ok(lire2?.appareil === 'uuid:lg-salon' && /\/live\/1301\.ts$/.test(lire2?.url ?? '') && lire2?.titre === 'Chaine 1301', `CA5 zapping : meme televiseur (${lire2?.appareil}, ${lire2?.titre})`)
  v.ok(await jusqua(async () => (await texte('telecommande-titre')) === 'Chaine 1301', 3000), 'CA5 la telecommande suit la chaine')
  await attendre(1500)
  v.ok(flux(tZap).length === 0, `CA4 aucun flux depuis la page au zapping (${flux(tZap).map((r) => r.chemin).join(' ')})`)
  v.ok(await jusqua(() => evenements().filter((e) => e.type === 'diffusion:debut').length >= 2, 8000, 250), 'CA6 zapping : diffusion:fin + diffusion:debut de la nouvelle chaine')

  // Autre televiseur pendant la diffusion : l'ancien s'arrete AVANT que le nouveau ne lise.
  const tAutre = Date.now()
  const nLireAvant = (await appels('lire')).length
  await telecommande(page).locator('[data-role="autre-televiseur"]').click()
  v.ok(await jusqua(async () => (await liste(page).locator('[data-role="appareil"]').count()) === 2, 3000), 'CA2 « Autre téléviseur… » rouvre la liste par-dessus la telecommande')
  await liste(page).locator('[data-role="appareil"][data-protocole="cast"]').click()
  v.ok(await jusqua(async () => (await appels('lire')).length > nLireAvant, 5000), 'changement de televiseur : lire() sur le nouveau')
  const lireAutre = (await appels('lire'))[nLireAvant]
  const stopAutre = (await appels('commande')).find((a) => a.options.action === 'stop' && a.t >= tAutre)
  v.ok(lireAutre?.options.appareil === 'cast:chambre' && /\/live\/1301\.m3u8\?cap=hevc,eac3,ac3$/.test(lireAutre?.options.url ?? ''), `changement : Cast, lien HLS (${lireAutre?.options.url})`)
  v.ok(stopAutre && stopAutre.t <= lireAutre.t, 'CA4 changement : stop de l ancien televiseur AVANT lire() sur le nouveau')
  v.ok(flux(tAutre).length === 0, `CA4 changement : aucun flux depuis la page (${flux(tAutre).map((r) => r.chemin).join(' ')})`)
  v.ok(await jusqua(async () => (await texte('telecommande-appareil')) === 'Chromecast chambre', 3000), 'la telecommande nomme le nouveau televiseur')
  v.ok(await jusqua(async () => (await liste(page).count()) === 0, 3000), 'changement de televiseur : la liste se ferme')

  // CA5 : Arreter = stop, puis reprise locale.
  const tStop = Date.now()
  await telecommande(page).locator('[data-role="arreter-televiseur"]').click()
  v.ok(await jusqua(async () => (await appels('commande')).some((a) => a.options.action === 'stop' && a.t >= tStop), 3000), 'CA5 Arreter -> commande({ action: stop })')
  v.ok(await jusqua(() => banc.api((r) => r.chemin === '/api/v1/live/1301.m3u8' && r.t >= tStop).length >= 1, 8000), 'CA5 puis la lecture locale reprend (playlist par l adresse normale)')
  const stop = (await appels('commande')).find((a) => a.options.action === 'stop' && a.t >= tStop)
  const reprise = banc.api((r) => r.chemin === '/api/v1/live/1301.m3u8' && r.t >= tStop)[0]
  v.ok(stop && reprise && stop.t <= reprise.t, 'CA4 le televiseur est arrete AVANT que la page ne rouvre le flux')
  v.ok(await jusqua(async () => (await telecommande(page).count()) === 0, 3000), 'la telecommande disparait')
  v.ok(await jusqua(() => evenements().some((e) => e.type === 'diffusion:fin' && e.ressource === '/api/v1/live/1301.m3u8'), 8000, 250), 'CA6 diffusion:fin')
  const fin = evenements().find((e) => e.type === 'diffusion:fin' && e.ressource === '/api/v1/live/1301.m3u8')
  v.ok(fin?.protocole === 'dlna' && typeof fin?.duree === 'number', `CA6 fin : protocole ${fin?.protocole}, duree ${fin?.duree} s`)
  v.ok(await jusqua(() => evenements().some((e) => e.type === 'diffusion:fin' && e.ressource === '/api/v1/live/1301.m3u8' && e.protocole === 'cast'), 8000, 250), 'CA6 fin sur le second televiseur : protocole cast')

  // Changement de televiseur dont le lien est refuse : l'ancien est arrete, la lecture reprend ici
  // (pas de telecommande figee sur un televiseur eteint).
  v.ok(await ouvrirListe(), 'liste ouverte (changement refuse)')
  await jusqua(async () => (await liste(page).locator('[data-role="appareil"]').count()) === 2, 3000)
  await liste(page).locator('[data-role="appareil"][data-protocole="cast"]').click()
  v.ok(await jusqua(async () => (await texte('telecommande-appareil')) === 'Chromecast chambre', 5000), 'diffusion Cast en cours')
  await page.route('**/api/v1/cast/lien', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"code":"occupe","message":"occupe"}' }))
  const tRefus = Date.now()
  await telecommande(page).locator('[data-role="autre-televiseur"]').click()
  await jusqua(async () => (await liste(page).locator('[data-role="appareil"]').count()) === 2, 3000)
  await liste(page).locator('[data-role="appareil"][data-protocole="dlna"]').click()
  v.ok(await jusqua(async () => (await telecommande(page).count()) === 0, 8000), 'changement refuse : plus de telecommande')
  v.ok(await jusqua(() => banc.api((r) => r.chemin === '/api/v1/live/1301.m3u8' && r.t >= tRefus).length >= 1, 8000), 'changement refuse : la lecture locale reprend')
  v.ok((await appels('commande')).some((a) => a.options.action === 'stop' && a.t >= tRefus), 'changement refuse : l ancien televiseur est arrete')
  await page.unroute('**/api/v1/cast/lien')

  // ==========================================================================
  // B. Film vers le televiseur DLNA : client=natif, t=, deplacements, historique, reprise
  // ==========================================================================
  console.log('B. film, televiseur DLNA (CA3, CA4, CA5)')
  await fermer()
  await attendre(1500)
  banc.serveur.reinit()
  await ouvrir(film(100))
  v.ok(await jusqua(() => banc.api((r) => r.chemin === '/api/v1/vod/iptva:100' && r.methode === 'GET').length >= 1, 10_000), 'film ouvert localement')
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 1, null, { timeout: 10_000 }).catch(() => {})
  await page.evaluate(() => { document.querySelector('video').currentTime = 10 })
  v.ok(await jusqua(() => page.evaluate(() => document.querySelector('video').currentTime >= 10), 5000), 'position locale a 10 s')
  await attendre(300)
  // Duree du film telle que le lecteur la connait (≈ 20 s) : la telecommande la reprend.
  const dureeFilm = await page.evaluate(() => document.querySelector('video').duration)
  /** Derniere seconde atteignable par un deplacement (jamais la toute fin). */
  const borne = Math.floor(Math.max(0, dureeFilm - 1))
  await page.evaluate(() => { window.__natif.vitesse = 0 })
  banc.serveur.reinit()
  const tFilm = Date.now()
  const nB = (await appels('lire')).length
  v.ok(await ouvrirListe(), 'liste ouverte (touche C)')
  v.ok(await jusqua(async () => (await liste(page).locator('[data-role="appareil"]').count()) === 2, 3000), 'televiseurs listes')
  await liste(page).locator('[data-role="appareil"][data-protocole="dlna"]').click()
  v.ok(await jusqua(async () => (await appels('lire')).length > nB, 5000), 'lire() appele pour le film')
  const t = Number(/^client=natif&t=(\d+)$/.exec(liens()[0]?.corps?.parametres ?? '')?.[1])
  v.ok(liens()[0]?.corps?.lecture === '/api/v1/vod/iptva:100' && t >= 5 && t <= 12, `CA3 film DLNA : /api/v1/vod/iptva:100, « ${liens()[0]?.corps?.parametres} » (fichier tel quel, depart au point atteint)`)
  const lire3 = (await appels('lire'))[nB]?.options
  v.ok(lire3?.type === 'video/x-matroska' && lire3?.direct === false && new RegExp(`/vod/iptva:100\\?client=natif&t=${t}$`).test(lire3?.url ?? ''), `CA3 type du lien (${lire3?.type}), url ${lire3?.url}`)
  // Le televiseur annonce 3 s lues dans SON flux, qui part de t : la telecommande montre t + 3.
  await page.evaluate(() => { window.__natif.position = 3 })
  const attendu = `0:${String(t + 3).padStart(2, '0')}`
  v.ok(await jusqua(async () => (await texte('telecommande-position')) === attendu, 3000), `CA5 position dans le film (${await texte('telecommande-position')}, attendu ${attendu})`)
  v.ok((await texte('telecommande-duree')) === `0:${String(Math.floor(dureeFilm)).padStart(2, '0')}`, `CA5 duree du film (${await texte('telecommande-duree')})`)
  v.ok((await telecommande(page).locator('input[type="range"][aria-label="Position sur le téléviseur"]').count()) === 1, 'CA5 barre de deplacement')
  // +30 s depuis un flux decale (t=) : un nouveau lien a partir de la cible (bornee a la fin).
  await telecommande(page).locator('[data-role="plus-30"]').click()
  v.ok(await jusqua(() => liens().length >= 2, 3000), 'CA5 +30 s sur un flux decale : nouveau lien')
  v.ok(liens()[1]?.corps?.parametres === `client=natif&t=${borne}`, `CA5 depart a la cible bornee (${liens()[1]?.corps?.parametres}, attendu t=${borne})`)
  v.ok(await jusqua(async () => (await appels('lire')).length > nB + 1 && (await appels('lire'))[nB + 1].options.appareil === 'uuid:lg-salon', 3000), 'CA5 lire() sur le meme televiseur')
  await attendre(400)
  // -30 s : retour au debut, fichier tel quel.
  await telecommande(page).locator('[data-role="moins-30"]').click()
  v.ok(await jusqua(() => liens().length >= 3, 3000) && liens()[2]?.corps?.parametres === 'client=natif', `CA5 -30 s : lien depuis le debut (${liens()[2]?.corps?.parametres})`)
  await attendre(400)
  // Fichier tel quel : le televiseur se deplace lui-meme (Seek), sans nouveau lien.
  await telecommande(page).locator('[data-role="plus-30"]').click()
  v.ok(await jusqua(async () => (await appels('commande')).some((a) => a.options.action === 'aller' && a.options.position === borne), 3000), `CA5 +30 s sur le fichier tel quel -> commande({ action: aller, position: ${borne} })`)
  v.ok(liens().length === 3, `CA5 pas de lien de plus pour un deplacement sur le televiseur (${liens().length})`)
  // Historique : la position lue sur le televiseur est notee (Reprendre).
  await page.evaluate(() => { window.__natif.position = 6 })
  await telecommande(page).locator('[data-role="telecommande-lecture"]').click()
  v.ok(await jusqua(async () => (await texte('telecommande-etat')) === 'En pause', 2000), 'pause sur le televiseur')
  v.ok(await jusqua(async () => (await page.evaluate(() => window.harnais.reprise('vod:100')))?.position === 6, 3000), `CA5 position notee dans l historique (${JSON.stringify(await page.evaluate(() => window.harnais.reprise('vod:100')))})`)
  v.ok(flux(tFilm).length === 0, `CA4 aucun flux depuis la page pendant la diffusion du film (${flux(tFilm).map((r) => r.chemin).join(' ')})`)
  // Arreter : reprise locale au point atteint sur le televiseur.
  const tStop2 = Date.now()
  await telecommande(page).locator('[data-role="arreter-televiseur"]').click()
  v.ok(await jusqua(() => banc.api((r) => r.chemin === '/api/v1/vod/iptva:100' && r.methode === 'GET' && r.t >= tStop2).length >= 1, 8000), 'CA5 Arreter : le film est rouvert localement')
  // Le televiseur annonce 0 en s'arretant : la position notee reste celle atteinte.
  v.ok((await page.evaluate(() => window.harnais.reprise('vod:100')))?.position >= 5.5, `arret a 0 : la position notee reste (${JSON.stringify(await page.evaluate(() => window.harnais.reprise('vod:100')))})`)
  v.ok(await jusqua(() => page.evaluate(() => document.querySelector('video').currentTime >= 5.5), 10_000), `CA5 reprise locale a la position atteinte sur le televiseur (${await page.evaluate(() => document.querySelector('video').currentTime.toFixed(1))} s, attendu 6)`)

  // ==========================================================================
  // C. Film vers Cast : HLS comme le lot 8, deplacement dans le flux
  // ==========================================================================
  console.log('C. film, Cast (CA3, CA5, CA6)')
  await page.evaluate(() => { document.querySelector('video').currentTime = 10 })
  await jusqua(() => page.evaluate(() => document.querySelector('video').currentTime >= 10), 5000)
  await attendre(300)
  banc.serveur.reinit()
  const nLire = (await appels('lire')).length
  v.ok(await ouvrirListe(), 'liste ouverte')
  await jusqua(async () => (await liste(page).locator('[data-role="appareil"]').count()) === 2, 3000)
  await liste(page).locator('[data-role="appareil"][data-protocole="cast"]').click()
  v.ok(await jusqua(async () => (await appels('lire')).length > nLire, 5000), 'lire() appele (Cast)')
  const tc = Number(/^cap=hevc,eac3,ac3&t=(\d+)$/.exec(liens()[0]?.corps?.parametres ?? '')?.[1])
  v.ok(liens()[0]?.corps?.lecture === '/api/v1/vod/iptva:100/hls/index.m3u8' && tc >= 5 && tc <= 12, `CA3 Cast : playlist HLS, capacites du televiseur (${liens()[0]?.corps?.lecture} « ${liens()[0]?.corps?.parametres} »)`)
  const lireC = (await appels('lire'))[nLire]?.options
  v.ok(lireC?.type === 'application/x-mpegURL' && lireC?.appareil === 'cast:chambre', `CA3 type ${lireC?.type}, appareil ${lireC?.appareil}`)
  await telecommande(page).locator('[data-role="plus-30"]').click()
  v.ok(await jusqua(async () => (await appels('commande')).some((a) => a.options.action === 'aller' && a.options.position === borne - tc), 3000), `CA5 Cast : +30 s dans la playlist -> aller ${borne - tc} (position dans SON flux)`)
  v.ok(liens().length === 1, 'CA5 Cast : pas de nouveau lien')
  v.ok(await jusqua(() => evenements().some((e) => e.type === 'diffusion:debut' && e.protocole === 'cast'), 8000, 250), 'CA6 diffusion:debut protocole cast')
  await telecommande(page).locator('[data-role="arreter-televiseur"]').click()
  v.ok(await jusqua(async () => (await telecommande(page).count()) === 0, 5000), 'Arreter : retour local')
  v.ok(await jusqua(() => evenements().some((e) => e.type === 'diffusion:fin' && e.protocole === 'cast'), 8000, 250), 'CA6 diffusion:fin protocole cast')

  // ==========================================================================
  // D. Permission refusee, rien trouve (CA2)
  // ==========================================================================
  console.log('D. permission refusee, aucun televiseur (CA2)')
  // Sur une chaine : le film local, fini, afficherait son calque de fin par-dessus.
  await ouvrir(chaine(1001))
  await attendre(1000)
  await page.evaluate(() => { window.__natif.refusRecherche = 'permission_refusee' })
  v.ok(await ouvrirListe(), 'liste ouverte')
  v.ok(await jusqua(async () => /Paramètres › Applications › mytv › Autorisations/.test(await texte('recherche-etat')), 3000), `CA2 permission refusee : ou l activer (${await texte('recherche-etat')})`)
  v.ok((await liste(page).locator('[data-role="relancer-recherche"]').count()) === 1, 'CA2 « Relancer la recherche » propose')
  await page.evaluate(() => { window.__natif.refusRecherche = null; window.__natif.appareils = [] })
  await liste(page).locator('[data-role="relancer-recherche"]').click()
  v.ok(await jusqua(async () => /Recherche des téléviseurs…/.test(await texte('recherche-etat')), 2000), 'CA2 la recherche repart')
  v.ok(await jusqua(async () => /même Wi-Fi que le téléviseur/.test(await texte('recherche-etat')), 9000), `CA2 rien trouve : « même Wi-Fi que le téléviseur ? » (${await texte('recherche-etat')})`)

  v.ok(banc.externes.length === 0, `aucune requete hors 127.0.0.1 (${banc.externes.length})`)
  v.ok(banc.erreursPage.length === 0, `aucune erreur de page (${banc.erreursPage.join(' | ')})`)
} finally {
  await banc.fermer()
}

v.termine()
