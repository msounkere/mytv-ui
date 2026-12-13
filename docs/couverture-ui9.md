# Couverture US-50 — « Lire sur… » et télécommande dans l'app Android (codeur ui-9, lot 12)

Branche `feat/us-50-lire-sur` (depuis le squelette Capacitor 06cee54). Codé contre le contrat US-49 CA2
(module `MytvDiffusion`) et le contrat serveur US-48 (lien `.ts`, `client=natif`, champ `type`), que le
faux serveur `tests/e2e/serveur-fictif.mjs` simule désormais. L'app est simulée dans le navigateur de
test : `window.androidBridge` (plateforme native pour `@capacitor/core` 9) et `window.Capacitor`
(`PluginHeaders`, `nativePromise`, `nativeCallback`, ce que `registerPlugin` utilise réellement), avec un
module FACTICE qui annonce deux téléviseurs, journalise chaque appel et émet des `etat`.

Commandes (préfixe `NODE_OPTIONS=--tls-max-v1.2`, en `nice -n 19`) : `npm run check` · `npm run test:unit`
(dont `tests/unit/diffusion-natif.test.ts`) · `npm run build` · `npm run test:dist` ·
`node tests/e2e/lancer-e2e.mjs us50-natif us41-diffusion` · `npm run test:e2e` (us50-natif y est ajouté).

## Une ligne par CA

| CA | Ce qui est fait | Test (commentaire « CAn ») | Fichiers |
|---|---|---|---|
| CA1 | `registerPlugin('MytvDiffusion')` typé selon le contrat US-49 CA2, enregistré au premier usage et seulement dans l'app ; `natifDisponible()` = `Capacitor.isNativePlatform()` ET module présent. Hors de l'app : panneau du lot 8 inchangé (Remote Playback, AirPlay, lien à copier) ; bundle sans secret | unitaire `diffusion-natif.test.ts` (faux hors de l'app) ; e2e `us50-natif.mjs` (plateforme native simulée, pas de panneau « Diffuser sur un écran ») ; `us41-diffusion.mjs` vert (navigateur inchangé) ; `test:dist` | lib/natif.ts |
| CA2 | « Diffuser » (bouton, touche C, action « Diffuser vers le téléviseur » d'une erreur de codec) ouvre « Lire sur… » : téléviseurs (nom, modèle, badge DLNA/Cast), recherche relancée à chaque ouverture et arrêtée à la fermeture, « Recherche des téléviseurs… », permission refusée (où l'activer), rien trouvé après 6 s (« même Wi-Fi que le téléviseur ? »), « Relancer la recherche » | e2e `us50-natif.mjs` A (ouverture, `chercher`, liste, badges) et D (permission refusée, relance, rien trouvé) ; unitaires (messages de refus, liste triée/dédoublonnée) | components/DialogueTeleviseurs.tsx, screens/lecture/diffusion-natif.ts, lib/diffusion-natif.ts |
| CA3 | Fonction pure `demandeLienNatif` : DLNA direct → `/api/v1/live/<c>.ts` ; DLNA film → `/api/v1/vod/<id>` + `client=natif` (+ `t=` au point atteint) ; Cast → comme le lot 8 (HLS, `cap=` du téléviseur, jamais `qualite=eco`) ; replay → rien. Puis `lire({ url: lienAbsolu(url), type, titre, direct })`, `type` = celui du lien (US-48 CA3) ou déduit de l'adresse. `lienValide` accepte `.ts`, `demanderLien` rend `type` | unitaires `diffusion-natif.test.ts` (liens, types, `lienValide`, `demanderLien`) ; e2e A (`.ts`, `video/mp2t`, url absolue), B (`client=natif&t=`, `video/x-matroska`), C (Cast : playlist HLS, `application/x-mpegURL`) | lib/diffusion-natif.ts, lib/cast.ts |
| CA4 | UN SEUL FLUX : lien demandé, puis lecture locale coupée et détachée (même mécanisme que le lot 8 : l'effet de source se retire, rien ne rouvre), puis seulement `lire()` ; zapping sans flux local ; « Arrêter » arrête le téléviseur AVANT de rouvrir ici | e2e A : UNE demande de lien, AUCUNE requête de flux (direct, film, lien signé) depuis la page, vidéo vide au moment de `lire()`, `stop` avant la playlist locale ; B : aucun flux pendant le film. Mutation : `couperLocal()` déplacé après `lire()` → « CA4 au moment de lire(), la video locale est detachee » KO (src blob, readyState 4), 76/77 ; retour → 77/77 | screens/lecture/diffusion-natif.ts, Lecture.tsx (branchement) |
| CA5 | Télécommande à la place de l'image : titre, téléviseur, état traduit, position/durée et barre (films), lecture/pause, −30/+30 s, volume −/+, chaînes ± en direct, « Arrêter ». Zapping = nouveau lien + `lire` sur le même téléviseur. Déplacements : `commande('aller')` si le flux du téléviseur le permet (fichier tel quel, playlist Cast), sinon nouveau lien `t=`. « Arrêter » : `stop`, puis lecture locale au point atteint (films). « Autre téléviseur… » : la liste par-dessus la télécommande, `stop` de l'ancien avant `lire` sur le nouveau. Position des films notée dans l'historique depuis `etat` (toutes les 5 s, et tout de suite à la pause/l'arrêt). Clavier (Espace, ← →) routé vers le téléviseur | e2e A (pause/lecture, volume, zapping, changement de téléviseur DLNA → Cast, Arrêter) ; B (position t+3, durée, barre, +30 → lien `t=`, −30 → lien sans `t=`, +30 → `aller`, historique, reprise locale à 6 s) ; C (Cast : `aller` dans la playlist) ; unitaires (états, position, durée, plan de déplacement, volume) | components/Telecommande.tsx, screens/lecture/diffusion-natif.ts, lib/diffusion-natif.ts |
| CA6 | `diffusion:debut` / `diffusion:fin` avec `protocole` (`dlna`, `cast` ; `remote` pour le chemin du navigateur), ressource et durée, jamais le lien ni le jeton ; `diffusion:echec` / `diffusion:recherche-echec` avec le seul code. Tests : unitaires, e2e avec module factice ; tsc, test:unit, build, test:dist, e2e verts | e2e A (debut/fin `dlna`, aucun jeton ni `/cast/` ni hôte dans les événements), C (`cast`) ; `us41-diffusion.mjs` | screens/lecture/diffusion-natif.ts, Lecture.tsx |

## Choix

- **Point de départ d'un film** : dans le lien (`t=`, comme la spec et le lot 8), pas dans `lire({ position })`
  — le redonner au téléviseur doublerait le décalage. Les positions du téléviseur sont recalées sur ce
  décalage ; la durée affichée est celle que le lecteur connaissait (un flux décalé n'annonce que le reste).
- **Cast, film** : la playlist `/api/v1/vod/<id>/hls/index.m3u8` (« HLS » de la spec, recepteur par défaut).
- **Volume** : pas de 5, boutons inactifs tant que le téléviseur n'a pas annoncé le sien.
- **Fermer le lecteur** (croix, mini-lecteur) pendant la diffusion : `stop` du téléviseur, rien ne reprend.
