import { Show, createMemo, createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { QueryClientProvider } from '@tanstack/solid-query'
import { clientRequetes } from '../../../src/lib/requetes'
import { brancherRouteur } from '../../../src/etat'
import { db, type EntreeCatalogue } from '../../../src/lib/db'
import Lecture from '../../../src/screens/Lecture'
import Guide from '../../../src/screens/Guide'
import { noter } from '../../../src/lib/diagnostic'
import { demarrerCollecte } from '../../../src/lib/fluidite'
import '../../../src/styles/tokens.css'
import '../../../src/styles/base.css'

// Monte UN ecran reel selon `?ecran=lecture|guide`, sans coque ni session. La
// page de test pilote le reste par `window.harnais`.

const ecranDemande = new URLSearchParams(location.search).get('ecran') ?? 'lecture'
// Comme dans l'application (index.tsx) : la collecte des lectures (US-39 CA2).
demarrerCollecte()
const [chemin, poserChemin] = createSignal(ecranDemande === 'guide' ? '/guide' : '/lecture/x')
brancherRouteur(chemin, (h) => poserChemin(h))

const [entree, poserEntree] = createSignal<EntreeCatalogue | null>(null)
const [urlForcee, poserUrlForcee] = createSignal<string | undefined>(undefined)
/** US-43 CA4 : l'episode suivant annonce au lecteur (decompte de fin). */
const [suivant, poserSuivant] = createSignal<{ titre: string; pret?: boolean; entree: Record<string, unknown>; url?: string } | undefined>(undefined)
const ouvertures: string[] = []
// Derniere entree non nulle : le lecteur lit encore son entree pendant qu'il se demonte.
const derniere = createMemo<EntreeCatalogue | null>((prec) => entree() ?? prec, null)

declare global {
  interface Window {
    harnais: {
      /** `suivant` : episode d'apres (entree + adresse), que le decompte de fin lance (US-43 CA4). */
      ouvrir: (e: Record<string, unknown>, urlForcee?: string, suivant?: { titre: string; pret?: boolean; entree: Record<string, unknown>; url?: string }) => void
      fermer: () => void
      semer: (entrees: Array<Record<string, unknown>>) => Promise<void>
      /** Position memorisee d'un film, comme si on s'y etait arrete. */
      semerReprise: (cle: string, position: number, duree: number) => Promise<void>
      /** Position memorisee d'un contenu (Reprendre), telle que le lecteur l'a notee (US-50 CA5). */
      reprise: (cle: string) => Promise<{ position: number; duree: number } | undefined>
      /** Injecte un evenement de telemetrie, comme le lecteur le noterait (US-38 CA4, US-39 CA2). */
      noter: (type: string, details: Record<string, string | number | boolean>) => void
      /** Lectures mesurees enregistrees (table `lectures`). */
      lectures: () => Promise<unknown[]>
      ouvertures: string[]
    }
  }
}

window.harnais = {
  ouvrir: (e, forcee, apres) => {
    ouvertures.push(String(e['cle']))
    poserSuivant(apres)
    poserUrlForcee(forcee)
    poserEntree(e as unknown as EntreeCatalogue)
  },
  fermer: () => poserEntree(null),
  // Le Guide lit le catalogue local : on y depose des chaines factices.
  semer: async (entrees) => {
    await db.catalogue.clear()
    await db.catalogue.bulkPut(entrees as unknown as EntreeCatalogue[])
  },
  semerReprise: async (cle, position, duree) => {
    await db.reprises.put({ cle, position, duree, vuLe: Date.now() })
  },
  reprise: (cle) => db.reprises.get(cle),
  noter,
  lectures: () => db.lectures.toArray(),
  ouvertures,
}

render(
  () => (
    <QueryClientProvider client={clientRequetes}>
      <Show when={ecranDemande === 'guide'}>
        <div style={{ height: '100vh' }}>
          <Guide surOuvrir={(e) => ouvertures.push(e.cle)} surLire={(e) => ouvertures.push(e.cle)} />
        </div>
      </Show>
      <Show when={ecranDemande === 'lecture' && entree()}>
        <div style={{ height: '100vh' }}>
          <Lecture
            entree={derniere()!}
            urlForcee={urlForcee()}
            suivant={
              suivant()
                ? { titre: suivant()!.titre, pret: suivant()!.pret, lire: () => window.harnais.ouvrir(suivant()!.entree, suivant()!.url) }
                : undefined
            }
            surChanger={(n) => poserEntree(n)}
            surFermer={() => poserEntree(null)}
            surRetour={() => {}}
          />
        </div>
      </Show>
    </QueryClientProvider>
  ),
  document.getElementById('root')!,
)
