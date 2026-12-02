import type { IconProps } from './icons/props.ts'

/** Display options for the Hoshiori brand wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading geometric star-weave mark; defaults to true. */
  includeMark?: boolean | undefined
}

/**
 * Render the Hoshiori (星織り) brand wordmark.
 * @param props.size - height in px (default 24; width scales proportionally).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading geometric mark.
 * @returns the wordmark svg (aria-hidden decorative brand art).
 */
export function BrandWordmark({ size = 24, className, includeMark = true }: BrandWordmarkProps) {
  const width = includeMark ? 182 : 156
  return (
    <svg
      width={(size * width) / 24}
      height={size}
      className={className}
      viewBox={includeMark ? '0 0 182 24' : '26 0 156 24'}
      fill="none"
      aria-hidden="true"
    >
      {includeMark && (
        <g>
          <ellipse cx="12" cy="12" rx="9.2" ry="4" transform="rotate(-32 12 12)" stroke="currentColor" strokeWidth="1.35" strokeOpacity="0.65" />
          <ellipse cx="12" cy="12" rx="9.2" ry="4" transform="rotate(32 12 12)" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.36" />
          <path d="M12 4L13.6 10.4L20 12L13.6 13.6L12 20L10.4 13.6L4 12L10.4 10.4L12 4Z" fill="currentColor" />
        </g>
      )}
      <text
        x="32"
        y="16.5"
        fill="currentColor"
        fontFamily="var(--ho-font-display, 'Montserrat', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif)"
        fontSize="15.5"
        fontWeight="600"
        letterSpacing="-0.02em"
      >
        Hoshiori
      </text>
      <text
        x="105"
        y="16"
        fill="currentColor"
        fillOpacity="0.62"
        fontFamily="var(--dsw-font-family, -apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif)"
        fontSize="11.5"
        fontWeight="500"
        letterSpacing="0.04em"
      >
        星織り
      </text>
    </svg>
  )
}
