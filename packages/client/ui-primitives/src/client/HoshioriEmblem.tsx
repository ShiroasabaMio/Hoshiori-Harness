import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link HOSHIORI_EMBLEM_PATH}. */
export const HOSHIORI_EMBLEM_VIEWBOX = { width: 24, height: 24 }

/** Hoshiori (星織り) four-point star silhouette path data. */
export const HOSHIORI_EMBLEM_PATH = 'M12 3.5L13.75 10.25L20.5 12L13.75 13.75L12 20.5L10.25 13.75L3.5 12L10.25 10.25L12 3.5Z'

/**
 * Render the native Hoshiori (星織り) geometric star-weave brand emblem.
 * @param props.size - width/height in px (default 24).
 * @param props.className - extra class for layout placement.
 * @returns the geometric emblem svg (aria-hidden; pair with a wordmark or label for accessibility).
 */
export function HoshioriEmblem({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <ellipse
        cx="12"
        cy="12"
        rx="9.4"
        ry="4.1"
        transform="rotate(-32 12 12)"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeOpacity="0.65"
      />
      <ellipse
        cx="12"
        cy="12"
        rx="9.4"
        ry="4.1"
        transform="rotate(32 12 12)"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeOpacity="0.38"
      />
      <path d={HOSHIORI_EMBLEM_PATH} fill="currentColor" />
    </svg>
  )
}
