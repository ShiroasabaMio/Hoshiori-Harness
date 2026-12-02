/** Native Hoshiori 4-point star orbit indicator for active agent turns. */
import css from './ChatView.module.css'

const REST_PATH = 'M8 1.5L9.75 6.25L14.5 8L9.75 9.75L8 14.5L6.25 9.75L1.5 8L6.25 6.25Z'

/**
 * Render the decorative running Hoshiori star-orbit pulse emblem.
 * @returns icon container with CSS-animated star SVG fallback and reduced-motion support.
 */
export function OrbitPulse() {
  return (
    <span className={css.runningIcon} aria-hidden="true">
      <span className={css.runningWhaleAnimated} />
      <svg className={css.runningWhaleStill} width="100%" height="100%" viewBox="0 0 16 16" fill="none">
        <path d={REST_PATH} stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" />
      </svg>
    </span>
  )
}
