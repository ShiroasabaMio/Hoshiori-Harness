/**
 * Linear icons, rotating constructivist orbital emblem, and telemetry sparkline
 * for the Hoshiori SSS+ Control Center.
 */
import type { ReactElement } from 'react'
import css from './ControlCenter.module.css'

/** Icon names supported across the Control Center navigation and cards. */
export type ControlCenterIconName =
  | 'home'
  | 'palette'
  | 'cpu'
  | 'heart'
  | 'brain'
  | 'chat'
  | 'grid'
  | 'pulse'
  | 'bolt'
  | 'globe'
  | 'spark'
  | 'shield'

/**
 * Render a crisp 14px geometric line icon for the Control Center.
 * @param props - Icon identifier.
 * @returns Inline SVG glyph.
 */
export function ControlCenterIcon({ name }: { readonly name: ControlCenterIconName }): ReactElement {
  switch (name) {
    case 'home':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5z" />
        </svg>
      )
    case 'palette':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <circle cx="9" cy="10" r="1.2" fill="currentColor" />
          <circle cx="14.5" cy="9" r="1.2" fill="currentColor" />
          <circle cx="15.5" cy="14" r="1.2" fill="currentColor" />
        </svg>
      )
    case 'cpu':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <rect x="6" y="6" width="12" height="12" rx="2" />
          <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
        </svg>
      )
    case 'heart':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M12 20.5s-7.5-4.8-9.2-9.1C1.7 8.4 3.6 5.5 6.8 5.5c2 0 3.5 1.1 5.2 2.9 1.7-1.8 3.2-2.9 5.2-2.9 3.2 0 5.1 2.9 4 5.9-1.7 4.3-9.2 9.1-9.2 9.1z" />
        </svg>
      )
    case 'brain':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0 0 6v2a3 3 0 0 0 6 0V4H9zM15 4a3 3 0 0 1 3 3v1a3 3 0 0 1 0 6v2a3 3 0 0 1-6 0V4h3z" />
        </svg>
      )
    case 'chat':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4V6z" />
        </svg>
      )
    case 'grid':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      )
    case 'pulse':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
        </svg>
      )
    case 'bolt':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
        </svg>
      )
    case 'globe':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
        </svg>
      )
    case 'spark':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" />
        </svg>
      )
    case 'shield':
      return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M12 3l7 3v6c0 5-3.5 7.8-7 9-3.5-1.2-7-4-7-9V6l7-3z" />
        </svg>
      )
  }
}

/** Dual-ring rotating constructivist star-chart emblem for the Control Center hero. */
export function OrbitalCoreEmblem(): ReactElement {
  return (
    <div className={`${css.orbitalBox} ${css.well}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" width="56" height="56" style={{ overflow: 'visible' }}>
        <line x1="32" y1="2" x2="32" y2="62" stroke="var(--ho-line-strong)" strokeWidth="0.7" strokeDasharray="2 2" />
        <line x1="2" y1="32" x2="62" y2="32" stroke="var(--ho-line-strong)" strokeWidth="0.7" strokeDasharray="2 2" />
        <g className={css.orbitSlow}>
          <circle cx="32" cy="32" r="22" fill="none" stroke="var(--ho-iris)" strokeWidth="1" strokeDasharray="28 8 6 8" opacity="0.65" />
          <circle cx="54" cy="32" r="2.8" fill="var(--ho-pin)" />
        </g>
        <g className={css.orbitRev}>
          <circle cx="32" cy="32" r="14" fill="none" stroke="var(--ho-teal)" strokeWidth="1" opacity="0.55" />
          <circle cx="18" cy="32" r="2.2" fill="var(--ho-red)" />
        </g>
        <path d="M32 23.5L34.3 29.7L40.5 32L34.3 34.3L32 40.5L29.7 34.3L23.5 32L29.7 29.7L32 23.5Z" fill="var(--ho-iris)" />
      </svg>
    </div>
  )
}

/** Area sparkline SVG for the Home telemetry card. */
export function LatencyAreaSparkline(): ReactElement {
  return (
    <svg viewBox="0 0 130 36" width="128" height="36" style={{ overflow: 'visible' }} aria-hidden="true">
      <defs>
        <linearGradient id="ccSparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--ho-teal)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--ho-teal)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M2,28 L20,20 L38,24 L56,14 L74,17 L92,10 L110,15 L126,8 L126,34 L2,34 Z" fill="url(#ccSparkFill)" />
      <polyline
        fill="none"
        stroke="var(--ho-teal)"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points="2,28 20,20 38,24 56,14 74,17 92,10 110,15 126,8"
      />
      <circle cx="126" cy="8" r="3.2" fill="var(--ho-pin)" />
    </svg>
  )
}

/** Brand starlight mark for the top bar and sidebar card. */
export function StarlightMark({ size = 18 }: { readonly size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z" fill="var(--ho-iris)" />
      <circle cx="18.5" cy="5.5" r="2.1" fill="var(--ho-pin)" />
    </svg>
  )
}
