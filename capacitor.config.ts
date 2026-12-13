import type { CapacitorConfig } from '@capacitor/cli'

// App Android mytv (lot 12, docs/lot12.md du depot mytv). L'app CHARGE l'interface servie par
// mytv (server.url) : elle est a jour a chaque version de l'interface, sans republier l'APK, et
// reste sur la meme origine que l'API (cookie de session, aucun CORS). Capacitor presente
// server.url comme un outil de developpement ; on l'assume pour une app privee installee a la
// main (pas de boutique). `natif-web/` ne contient que la page d'erreur hors ligne.
const config: CapacitorConfig = {
  appId: 'com.msocasa.mytv',
  appName: 'mytv',
  webDir: 'natif-web',
  server: {
    url: 'https://mytv.msocasa.com',
    errorPath: 'erreur.html',
    allowNavigation: ['mytv.msocasa.com'],
  },
  android: {
    appendUserAgent: 'mytv-android',
  },
}

export default config
