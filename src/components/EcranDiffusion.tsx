import { Show } from 'solid-js'
import Icone from './Icone'
import { estMobile } from '../lib/gabarit'
import { ENCRE, ENCRE2 } from './ControlesLecteur'
import type { PhaseDiffusion } from '../lib/cast'

// Diffusion par le navigateur (AirPlay, Remote Playback) : ce que montre la page tant que
// la lecture locale est coupée pour le téléviseur. Avant, un carré noir : rien ne disait
// que la diffusion était en cours, ni que le téléviseur remplissait sa mémoire tampon
// (10 à 20 s sur une télé LG avant la première image), ni que le choix avait été annulé.
//
// Le calque laisse passer les gestes vers la surface et les commandes du lecteur (qui
// pilotent le téléviseur) : seuls ses boutons les captent.


const TEXTE: Record<PhaseDiffusion, string> = {
  choix: 'Choisissez le téléviseur',
  preparation: 'Le téléviseur prépare la lecture…',
  lecture: 'Lecture sur le téléviseur',
  pause: 'En pause sur le téléviseur',
}

export default function EcranDiffusion(props: {
  titre: string
  phase: PhaseDiffusion
  /** Secondes depuis que le téléviseur a la main (affichées pendant la préparation). */
  attente: number
  /** Rouvre le sélecteur d'appareils (phase « choix »). */
  surChoisir: () => void
  /** Phase « choix » : renonce, la lecture reprend ici. */
  surAnnuler: () => void
  /** Le téléviseur lâche la lecture, qui reprend ici au point atteint. */
  surArreter: () => void
}) {
  const bouton = (o: { role: string; libelle: string; action: () => void; principal?: boolean }) => (
    <button
      data-role={o.role}
      onClick={o.action}
      style={{
        'pointer-events': 'auto', height: '40px', padding: '0 14px', 'border-radius': 'var(--r-xs)', 'font-size': '13px',
        background: o.principal ? 'var(--acc-bg)' : 'rgba(255,255,255,.08)',
        border: `1px solid ${o.principal ? 'transparent' : 'rgba(255,255,255,.22)'}`,
        color: o.principal ? 'var(--acc-fg)' : ENCRE,
      }}
    >
      {o.libelle}
    </button>
  )

  return (
    <section
      data-role="ecran-diffusion"
      data-phase={props.phase}
      aria-label={`${props.titre} : diffusion sur un téléviseur`}
      style={{
        position: 'absolute', inset: 0, 'pointer-events': 'none',
        display: 'grid', 'align-content': 'center', 'justify-items': 'center', gap: estMobile() ? '6px' : '10px',
        padding: '12px', 'text-align': 'center', color: ENCRE,
        background: 'radial-gradient(circle at 50% 35%, rgba(40,60,90,.55), var(--video) 70%)',
      }}
    >
      <Icone nom="connected_tv" taille={estMobile() ? 30 : 40} />
      <h2 class="tronque" style={{ 'max-width': '100%', 'font-size': estMobile() ? '15px' : '18px', 'line-height': '22px' }}>
        {props.titre}
      </h2>
      <p
        data-role="diffusion-phase"
        role="status"
        aria-live="polite"
        style={{ margin: 0, 'font-size': '13px', color: 'var(--acc-fg)', display: 'flex', 'align-items': 'center', gap: '8px' }}
      >
        <Show when={props.phase === 'preparation'}>
          <span
            aria-hidden="true"
            style={{
              width: '14px', height: '14px', 'border-radius': '50%',
              border: '2px solid rgba(255,255,255,.14)', 'border-top-color': 'var(--vacc)',
              animation: 'spin .8s linear infinite',
            }}
          />
        </Show>
        {TEXTE[props.phase]}
        <Show when={props.phase === 'preparation' && props.attente >= 3}>
          <span class="num" style={{ color: ENCRE2 }}>{props.attente} s</span>
        </Show>
      </p>
      <Show when={props.phase === 'preparation' && props.attente >= 8}>
        <p style={{ margin: 0, 'font-size': '12px', color: ENCRE2, 'max-width': '320px' }}>
          L’image arrive en général en 10 à 20 secondes.
        </p>
      </Show>
      <div style={{ display: 'flex', gap: '8px', 'margin-top': '6px', 'flex-wrap': 'wrap', 'justify-content': 'center' }}>
        <Show
          when={props.phase === 'choix'}
          fallback={bouton({ role: 'ecran-diffusion-arreter', libelle: 'Arrêter et reprendre ici', action: props.surArreter })}
        >
          {bouton({ role: 'ecran-diffusion-choisir', libelle: 'Choisir le téléviseur', action: props.surChoisir, principal: true })}
          {bouton({ role: 'ecran-diffusion-annuler', libelle: 'Annuler', action: props.surAnnuler })}
        </Show>
      </div>
    </section>
  )
}
