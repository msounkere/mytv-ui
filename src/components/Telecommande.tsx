import { Show, type JSX } from 'solid-js'
import Icone from './Icone'
import { estMobile } from '../lib/gabarit'
import { ENCRE, ENCRE2 } from './ControlesLecteur'
import { BADGE_PROTOCOLE, duree as hms, traduireEtat } from '../lib/diffusion-natif'
import type { Appareil, EtatAppareil } from '../lib/natif'

// Télécommande (US-50 CA5) : à la place de l'image pendant que le téléviseur lit.
// Le téléphone n'ouvre aucun flux ; chaque bouton est une commande au module natif.

export default function Telecommande(props: {
  titre: string
  appareil: Appareil
  etat: EtatAppareil | undefined
  direct: boolean
  /** Film : position et durée (secondes, dans le film entier). */
  position: number
  duree: number
  volume: number | undefined
  surLecture: () => void
  surDeplacer: (secondes: number) => void
  surAller: (position: number) => void
  surVolume: (sens: 1 | -1) => void
  /** Direct : chaîne précédente / suivante (nouveau lien, même téléviseur). */
  surZapper?: (sens: 1 | -1) => void
  surArreter: () => void
  /** Ouvre la liste « Lire sur… » pour passer sur un autre téléviseur. */
  surChangerAppareil?: () => void
}) {
  const affiche = () => traduireEtat(props.etat)
  const cible = () => (estMobile() ? 44 : 40)

  const bouton = (o: { libelle: string; role: string; surAction: () => void; desactive?: boolean; enfant: JSX.Element; large?: boolean }) => (
    <button
      type="button"
      data-role={o.role}
      aria-label={o.libelle}
      title={o.libelle}
      disabled={o.desactive}
      onClick={o.surAction}
      style={{
        display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center', gap: '4px',
        'min-width': `${o.large ? 56 : cible()}px`, height: `${o.large ? 56 : cible()}px`,
        padding: '0 8px', 'border-radius': o.large ? '50%' : 'var(--r-xs)',
        background: o.large ? 'rgba(255,255,255,.08)' : 'transparent',
        border: o.large ? '1px solid rgba(255,255,255,.22)' : '0',
        color: ENCRE, opacity: o.desactive ? 0.4 : 1, 'font-size': '13px',
      }}
    >
      {o.enfant}
    </button>
  )

  return (
    <section
      data-role="telecommande"
      aria-label={`Télécommande : ${props.titre} sur ${props.appareil.nom}`}
      style={{
        position: 'absolute', inset: 0, 'z-index': 4, overflow: 'auto',
        display: 'grid', 'align-content': 'center', 'justify-items': 'center', gap: estMobile() ? '6px' : '12px',
        padding: estMobile() ? '8px 12px' : '20px',
        background: 'radial-gradient(circle at 50% 30%, rgba(40,60,90,.55), var(--video) 70%)',
        color: ENCRE, 'text-align': 'center',
      }}
    >
      <Show when={!estMobile()}>
        <Icone nom="connected_tv" taille={30} />
      </Show>
      <h2 class="tronque" data-role="telecommande-titre" style={{ 'max-width': '100%', 'font-size': estMobile() ? '15px' : '18px', 'line-height': '22px' }}>
        {props.titre}
      </h2>
      <p style={{ margin: 0, 'font-size': '12px', color: ENCRE2 }}>
        sur <strong data-role="telecommande-appareil" style={{ color: ENCRE }}>{props.appareil.nom}</strong> · {BADGE_PROTOCOLE[props.appareil.protocole] ?? props.appareil.protocole}
      </p>
      <p
        data-role="telecommande-etat"
        role="status"
        aria-live="polite"
        style={{ margin: 0, 'font-size': '13px', color: affiche().erreur ? 'var(--err)' : 'var(--acc-fg)' }}
      >
        {affiche().libelle}
      </p>

      <Show when={!props.direct}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '10px', width: 'min(520px, 100%)' }}>
          <span class="num" data-role="telecommande-position" style={{ width: '64px', 'font-size': '12px', color: ENCRE2, 'text-align': 'right' }}>
            {hms(props.position)}
          </span>
          <input
            type="range"
            min="0"
            max={props.duree > 0 ? props.duree : 0}
            step="1"
            value={props.position}
            disabled={!(props.duree > 0)}
            aria-label="Position sur le téléviseur"
            aria-valuetext={`${hms(props.position)} sur ${hms(props.duree)}`}
            onChange={(e) => props.surAller(e.currentTarget.valueAsNumber)}
            style={{ flex: 1, 'min-width': 0, height: '16px', padding: 0, border: 0, background: 'none' }}
          />
          <span class="num" data-role="telecommande-duree" style={{ width: '64px', 'font-size': '12px', color: ENCRE2, 'text-align': 'left' }}>
            {props.duree > 0 ? hms(props.duree) : '—'}
          </span>
        </div>
      </Show>

      <div style={{ display: 'flex', 'flex-wrap': 'wrap', 'align-items': 'center', 'justify-content': 'center', gap: estMobile() ? '2px' : '6px' }}>
        <Show
          when={props.direct}
          fallback={bouton({ libelle: 'Reculer de 30 secondes', role: 'moins-30', surAction: () => props.surDeplacer(-30), enfant: <span class="num">−30 s</span> })}
        >
          <Show when={props.surZapper}>
            {bouton({ libelle: 'Chaîne précédente', role: 'chaine-precedente', surAction: () => props.surZapper?.(-1), enfant: <Icone nom="skip_previous" taille={22} /> })}
          </Show>
        </Show>
        {bouton({
          libelle: affiche().enLecture ? 'Pause' : 'Lecture',
          role: 'telecommande-lecture',
          large: true,
          surAction: props.surLecture,
          enfant: <Icone nom={affiche().enLecture ? 'pause' : 'play_arrow'} taille={28} plein />,
        })}
        <Show
          when={props.direct}
          fallback={bouton({ libelle: 'Avancer de 30 secondes', role: 'plus-30', surAction: () => props.surDeplacer(30), enfant: <span class="num">+30 s</span> })}
        >
          <Show when={props.surZapper}>
            {bouton({ libelle: 'Chaîne suivante', role: 'chaine-suivante', surAction: () => props.surZapper?.(1), enfant: <Icone nom="skip_next" taille={22} /> })}
          </Show>
        </Show>
        <span aria-hidden="true" style={{ width: '8px' }} />
        {bouton({ libelle: 'Baisser le volume', role: 'volume-moins', desactive: props.volume === undefined, surAction: () => props.surVolume(-1), enfant: <><Icone nom="volume_up" taille={18} /><span>−</span></> })}
        <span class="num" data-role="telecommande-volume" style={{ 'min-width': '28px', 'font-size': '12px', color: ENCRE2 }}>
          {props.volume === undefined ? '' : String(Math.round(props.volume))}
        </span>
        {bouton({ libelle: 'Monter le volume', role: 'volume-plus', desactive: props.volume === undefined, surAction: () => props.surVolume(1), enfant: <><Icone nom="volume_up" taille={18} plein /><span>+</span></> })}
      </div>

      <button
        type="button"
        data-role="arreter-televiseur"
        title="Arrêter le téléviseur et reprendre la lecture ici"
        onClick={props.surArreter}
        style={{
          display: 'inline-flex', 'align-items': 'center', gap: '8px', 'min-height': '44px',
          padding: '0 16px', 'border-radius': 'var(--r-xs)', background: 'var(--vacc)', color: '#000',
          'font-weight': 'var(--w-strong)', 'font-size': '13px',
        }}
      >
        <Icone nom="tv_off" taille={18} />
        Arrêter
      </button>
      <Show when={props.surChangerAppareil}>
        <button
          type="button"
          data-role="autre-televiseur"
          onClick={() => props.surChangerAppareil?.()}
          style={{ 'min-height': '44px', padding: '0 12px', color: ENCRE2, 'font-size': '12px', 'text-decoration': 'underline' }}
        >
          Autre téléviseur…
        </button>
      </Show>
    </section>
  )
}
