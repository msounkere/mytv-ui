import { For, Show, onCleanup, onMount } from 'solid-js'
import Icone from './Icone'
import { estBureau, estMobile } from '../lib/gabarit'
import { ENCRE, ENCRE2, ENCRE3 } from './ControlesLecteur'
import type { Appareil } from '../lib/natif'
import { BADGE_PROTOCOLE, type EtatRecherche } from '../lib/diffusion-natif'

// « Lire sur… » dans l'app Android (US-50 CA2) : les téléviseurs que le module
// natif trouve sur le Wi-Fi (DLNA, Google Cast). Même cadre que le panneau du
// navigateur (DialogueDiffusion) ; la recherche est relancée à chaque ouverture
// et s'arrête à la fermeture.

export default function DialogueTeleviseurs(props: {
  appareils: Appareil[]
  recherche: EtatRecherche
  /** Hauteur à réserver sous le panneau pour ne pas couvrir les contrôles. */
  basPx: number
  surRechercher: () => void
  surArreterRecherche: () => void
  surChoisir: (a: Appareil) => void
  surFermer: () => void
}) {
  onMount(() => props.surRechercher())
  onCleanup(() => props.surArreterRecherche())

  const enCours = () => props.recherche.etat === 'en-cours'
  const rien = () => props.appareils.length === 0 && props.recherche.etat === 'terminee'

  return (
    <div
      role="dialog"
      aria-label="Lire sur un téléviseur"
      style={{
        position: 'absolute', right: estBureau() ? '16px' : '8px',
        bottom: estBureau() ? `${props.basPx}px` : '8px',
        width: estBureau() ? '330px' : 'min(330px, calc(100% - 16px))', padding: '6px',
        // Au-dessus de la télécommande (z 4) : on change de téléviseur pendant une diffusion.
        'z-index': 6,
        ...(estBureau() ? {} : { 'max-height': 'calc(100% - 16px)', overflow: 'auto' }),
        background: 'rgba(13,20,30,.86)',
        'backdrop-filter': 'blur(20px) saturate(1.4)',
        border: '1px solid rgba(160,190,225,.16)',
        'border-radius': 'var(--r-xl)',
        color: ENCRE,
      }}
    >
      <div style={{ display: 'grid', gap: '2px', padding: '10px 10px 8px' }}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
          <h2 style={{ flex: 1, 'font-size': '14px' }}>Lire sur…</h2>
          <button
            type="button"
            onClick={props.surFermer} aria-label="Fermer" title="Fermer (C)"
            style={{ display: 'grid', 'place-items': 'center', color: ENCRE2, ...(estMobile() ? { width: '44px', height: '44px' } : {}) }}
          >
            <Icone nom="close" taille={18} />
          </button>
        </div>
        <p style={{ margin: 0, 'font-size': '12px', 'line-height': '17px', color: ENCRE2 }}>
          Le téléviseur lit lui-même le flux ; ce téléphone devient la télécommande.
        </p>
      </div>

      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '6px 10px 4px' }}>
        <span
          style={{
            flex: 1, 'font-size': '11px', 'font-weight': 'var(--w-strong)',
            'text-transform': 'uppercase', 'letter-spacing': '.06em', color: ENCRE3,
          }}
        >
          Téléviseurs du Wi-Fi
        </span>
        <Show when={enCours()}>
          <span
            aria-hidden="true"
            style={{
              width: '12px', height: '12px', 'border-radius': '50%',
              border: '2px solid rgba(255,255,255,.14)', 'border-top-color': 'var(--vacc)',
              animation: 'spin .8s linear infinite',
            }}
          />
        </Show>
      </div>

      <p
        data-role="recherche-etat"
        role="status"
        aria-live="polite"
        style={{
          margin: 0, padding: '2px 10px 6px', 'font-size': '12px', 'line-height': '17px',
          color: props.recherche.etat === 'refus' || props.recherche.etat === 'erreur' ? 'var(--err)' : ENCRE2,
        }}
      >
        {props.recherche.etat === 'en-cours'
          ? 'Recherche des téléviseurs…'
          : props.recherche.etat === 'refus' || props.recherche.etat === 'erreur'
            ? props.recherche.message
            : rien()
              ? 'Aucun téléviseur trouvé. Le téléphone est-il sur le même Wi-Fi que le téléviseur, et celui-ci allumé ?'
              : `${props.appareils.length} téléviseur${props.appareils.length > 1 ? 's' : ''} trouvé${props.appareils.length > 1 ? 's' : ''}`}
      </p>

      <Show when={props.appareils.length > 0}>
        <ul role="list" style={{ 'list-style': 'none', margin: 0, padding: 0 }}>
          <For each={props.appareils}>
            {(a) => (
              <li>
                <button
                  type="button"
                  data-role="appareil"
                  data-protocole={a.protocole}
                  onClick={() => props.surChoisir(a)}
                  style={{
                    display: 'flex', 'align-items': 'center', gap: '10px',
                    width: '100%', padding: '8px 10px', 'min-height': '44px', 'text-align': 'left',
                    'border-radius': 'var(--r-xs)', color: ENCRE,
                  }}
                >
                  <span style={{ flex: '0 0 auto', display: 'grid', color: ENCRE2 }}>
                    <Icone nom={a.protocole === 'cast' ? 'cast' : 'connected_tv'} taille={20} />
                  </span>
                  <span style={{ flex: 1, 'min-width': 0, display: 'grid' }}>
                    <span class="tronque" style={{ 'font-size': '13px', 'font-weight': 'var(--w-strong)' }}>{a.nom}</span>
                    <Show when={a.modele}>
                      <span class="tronque" style={{ 'font-size': '12px', color: ENCRE2 }}>{a.modele}</span>
                    </Show>
                  </span>
                  <span
                    class="num"
                    data-role="badge-protocole"
                    style={{
                      flex: '0 0 auto', padding: '1px 6px', 'font-size': '11px',
                      'border-radius': 'var(--r-2xs)', background: 'var(--acc-bg)', color: 'var(--acc-fg)',
                    }}
                  >
                    {BADGE_PROTOCOLE[a.protocole] ?? a.protocole}
                  </span>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Show when={!enCours()}>
        <button
          type="button"
          data-role="relancer-recherche"
          onClick={props.surRechercher}
          style={{
            display: 'flex', 'align-items': 'center', gap: '10px',
            width: '100%', padding: '8px 10px', 'min-height': '44px', 'text-align': 'left',
            'border-radius': 'var(--r-xs)', color: ENCRE2, 'font-size': '13px',
          }}
        >
          <Icone nom="refresh" taille={18} />
          Relancer la recherche
        </button>
      </Show>

      <p
        style={{
          margin: 0, padding: '10px', 'font-size': '12px', 'line-height': '17px',
          'border-top': '1px solid rgba(160,190,225,.16)', color: ENCRE2,
        }}
      >
        Une seule connexion : la lecture s’arrête ici quand le téléviseur prend le relais.
      </p>
    </div>
  )
}
