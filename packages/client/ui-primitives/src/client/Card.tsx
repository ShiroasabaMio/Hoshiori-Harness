import type { HTMLAttributes } from 'react'
import clsx from 'clsx'
import css from './Card.module.css'

/** Surface material variants for the native Hoshiori Card container. */
export type CardVariant = 'surface' | 'glass' | 'subtle' | 'hero'

/** Inner padding scale mapped to `--ho-space-*`. */
export type CardPadding = 'none' | 'sm' | 'md' | 'lg'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Surface visual treatment (default `'surface'`). */
  variant?: CardVariant | undefined
  /** Padding preset (default `'md'`). */
  padding?: CardPadding | undefined
  /** Enables hover elevation feedback for clickable cards. */
  interactive?: boolean | undefined
}

const PADDING_CLASS: Record<CardPadding, string | undefined> = {
  none: css.padNone,
  sm: css.padSm,
  md: css.padMd,
  lg: css.padLg,
}

/**
 * Native Hoshiori Card container primitive.
 * @param props - Card variant, padding, interactivity, and standard div attributes.
 * @returns styled container element.
 */
export function Card({
  variant = 'surface',
  padding = 'md',
  interactive = false,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={clsx(
        css.card,
        css[variant],
        PADDING_CLASS[padding],
        interactive && css.interactive,
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  )
}
