/** Unified 690x460 SVG flat-art character stage with 3 rotating compositions. */
import { useEffect, useId, useState } from 'react'
import badgeSourceUrl from '../assets/xingyao/badge-source.webp'
import hoshiyoCardsUrl from '../assets/xingyao/hoshiyo-cards.webp'
import hoshiyoCuffUrl from '../assets/xingyao/hoshiyo-cuff.webp'
import hoshiyoPalmUrl from '../assets/xingyao/hoshiyo-palm.webp'
import ribbonUrl from '../assets/xingyao/ribbon.webp'
import type { HoshioriKey } from '../locales.ts'
import css from './XingyaoSpace.module.css'

/** Flat-art home composition identifier. */
export type PortraitVariant = 'cards' | 'palm' | 'cuff'

const VARIANTS: readonly { readonly id: PortraitVariant; readonly code: string; readonly label: HoshioriKey }[] = [
  { id: 'cards', code: '01', label: 'space.portraitVariantCards' },
  { id: 'palm', code: '02', label: 'space.portraitVariantPalm' },
  { id: 'cuff', code: '03', label: 'space.portraitVariantCuff' },
]

/** Default auto-rotation cadence matching the visual handoff contract (12 seconds). */
export const PORTRAIT_ROTATION_MS = 12_000

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface PortraitStageProps {
  /** Localized translator for portrait labels and switcher controls. */
  readonly t: (key: HoshioriKey) => string
  /** Rotation runs only while the home overview is active. */
  readonly active?: boolean
}

/**
 * Render Xingyao's three flat-art compositions inside a single 690x460 SVG coordinate frame.
 * Auto-rotates A -> B -> C -> A every 12s unless reduced motion is preferred, paused, or hidden.
 */
export function PortraitStage({ t, active = true }: PortraitStageProps) {
  const uid = useId().replace(/:/g, '')
  const [variant, setVariant] = useState<PortraitVariant>('cards')
  const [hasSwitched, setHasSwitched] = useState(false)
  const [autoRotate, setAutoRotate] = useState<boolean>(() => !prefersReducedMotion())
  const [pageHidden, setPageHidden] = useState<boolean>(() => typeof document !== 'undefined' && document.hidden)
  const [timerEpoch, setTimerEpoch] = useState(0)

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisibility = () => { setPageHidden(document.hidden) }
    document.addEventListener('visibilitychange', onVisibility)
    return () => { document.removeEventListener('visibilitychange', onVisibility) }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setAutoRotate(false)
    }
    media.addEventListener('change', onChange)
    return () => { media.removeEventListener('change', onChange) }
  }, [])

  useEffect(() => {
    if (!active || !autoRotate || pageHidden) return
    const timer = window.setInterval(() => {
      setHasSwitched(true)
      setVariant((current) => {
        const index = VARIANTS.findIndex(item => item.id === current)
        return VARIANTS[(index + 1) % VARIANTS.length]?.id ?? 'cards'
      })
    }, PORTRAIT_ROTATION_MS)
    return () => { window.clearInterval(timer) }
  }, [active, autoRotate, pageHidden, timerEpoch])

  const selectVariant = (next: PortraitVariant) => {
    if (next !== variant) setHasSwitched(true)
    setVariant(next)
    setTimerEpoch(epoch => epoch + 1)
  }

  const layerClass = hasSwitched ? css.artLayerAnimated : css.artLayer

  const faceFilterId = `${uid}-flat-face-alpha`
  const badgeFilterId = `${uid}-flat-badge-alpha`
  const baseTrimGradId = `${uid}-flat-base-trim`
  const portraitTrimMaskId = `${uid}-flat-portrait-trim`
  const printDotsId = `${uid}-flat-print-dots`

  return (
    <figure className={css.character} data-portrait-variant={variant}>
      <span className={css.artIndex} aria-hidden="true" lang="en">HOSHIORI / PORTRAIT</span>
      <svg
        className={css.portrait}
        viewBox="0 0 690 460"
        fill="none"
        role="img"
        aria-label={t('space.portraitAria')}
      >
        <defs>
          <filter id={faceFilterId} colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncA type="linear" slope="1.12" intercept="-0.09" />
            </feComponentTransfer>
          </filter>
          <filter id={badgeFilterId} colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncA type="linear" slope="1.24" intercept="-0.24" />
            </feComponentTransfer>
          </filter>
          <linearGradient id={baseTrimGradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0.92" stopColor="white" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </linearGradient>
          <mask id={portraitTrimMaskId} x="0" y="0" width="690" height="460" maskUnits="userSpaceOnUse">
            <rect width="690" height="444" fill={`url(#${baseTrimGradId})`} />
          </mask>
          <pattern id={printDotsId} width="16" height="16" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="currentColor" />
          </pattern>
        </defs>

        {variant === 'cards' && (
          <g className={layerClass} data-art-layer="cards">
            <path d="M100 46H632V410H100Z" fill="var(--ho-flat-paper)" stroke="var(--ho-flat-rule)" strokeOpacity="0.33" />
            <path d="M464 31H641V214H464Z" fill="var(--ho-flat-lilac)" opacity="0.76" />
            <path d="M454 207H637V271H454Z" fill="var(--ho-flat-cream)" opacity="0.85" />
            <path d="M92 325H271V428H92Z" fill="var(--ho-flat-lilac)" opacity="0.65" />
            <path d="M104 263H224V367H104Z" fill={`url(#${printDotsId})`} opacity="0.21" />
            <g transform="rotate(9 564 301)">
              <path d="M503 257H620V342H503Z" fill="var(--ho-flat-cream)" stroke="var(--ho-flat-rule)" strokeOpacity="0.40" />
              <path d="M522 278H602M522 291H588M522 304H565" stroke="var(--ho-flat-rule)" strokeOpacity="0.49" />
            </g>
            <image
              href={badgeSourceUrl}
              x="478"
              y="38"
              width="160"
              height="107"
              filter={`url(#${badgeFilterId})`}
              opacity="0.84"
            />
            <image
              href={hoshiyoCardsUrl}
              x="40"
              y="5"
              width="616"
              height="450"
              preserveAspectRatio="xMidYMid meet"
              filter={`url(#${faceFilterId})`}
              mask={`url(#${portraitTrimMaskId})`}
            />
            <path d="M83 442H649M98 436V442M125 437V442M650 432V442" stroke="var(--ho-flat-rule)" strokeOpacity="0.53" />
            <path d="M97 433H152V437H97Z" fill="var(--ho-flat-gold)" />
          </g>
        )}

        {variant === 'palm' && (
          <g className={layerClass} data-art-layer="palm">
            <path d="M103 43H642V441H103Z" fill="var(--ho-flat-teal)" />
            <path d="M385 69H604V382H385Z" fill="var(--ho-flat-teal-light)" opacity="0.75" />
            <circle cx="243" cy="238" r="103" stroke="var(--ho-flat-teal-note)" strokeOpacity="0.55" />
            <path d="M105 146H370M150 111V277M443 146H640" stroke="var(--ho-flat-teal-note)" strokeOpacity="0.4" />
            <path
              d="M101 309H203V406H101Z"
              fill={`url(#${printDotsId})`}
              opacity="0.3"
              color="var(--ho-flat-teal-note)"
            />
            <path d="M562 76L615 98L592 154L539 133Z" fill="var(--ho-flat-paper)" opacity="0.83" />
            <path d="M578 108L603 118M575 117L592 124" stroke="var(--ho-flat-rule)" strokeOpacity="0.67" />
            <image
              href={ribbonUrl}
              x="424"
              y="296"
              width="229"
              height="76"
              opacity="0.64"
              filter={`url(#${faceFilterId})`}
            />
            <image
              href={hoshiyoPalmUrl}
              x="54"
              y="8"
              width="582"
              height="437"
              preserveAspectRatio="xMidYMid meet"
              filter={`url(#${faceFilterId})`}
              mask={`url(#${portraitTrimMaskId})`}
            />
            <path d="M89 441H656M103 425V443M642 428V443" stroke="var(--ho-flat-rule)" strokeOpacity="0.52" />
            <path d="M581 431H630V436H581Z" fill="var(--ho-flat-gold)" />
          </g>
        )}

        {variant === 'cuff' && (
          <g className={layerClass} data-art-layer="cuff">
            <path d="M112 65H610V418H112Z" fill="var(--ho-flat-cream)" />
            <path d="M292 38H651V402H292Z" fill="var(--ho-flat-lilac)" />
            <path
              d="M519 62H649V399H519Z"
              fill="var(--ho-flat-cream)"
              opacity="0.41"
              stroke="var(--ho-flat-rule)"
              strokeOpacity="0.58"
            />
            <path d="M519 181L649 112V141L519 210Z" fill="var(--ho-flat-paper)" opacity="0.71" />
            <path d="M519 212L649 143V155L519 224Z" fill="var(--ho-flat-lilac)" opacity="0.78" />
            <path d="M519 210L649 141" stroke="var(--ho-flat-rule)" strokeOpacity="0.28" />
            <path d="M520 63H649V142H520Z" fill={`url(#${printDotsId})`} opacity="0.21" />
            <path
              d="M110 270H171V349H110Z"
              fill="var(--ho-flat-paper)"
              stroke="var(--ho-flat-rule)"
              strokeOpacity="0.30"
            />
            <path d="M118 277H160M118 282H153" stroke="var(--ho-flat-rule)" strokeOpacity="0.48" />
            <image
              href={ribbonUrl}
              x="369"
              y="330"
              width="298"
              height="99"
              filter={`url(#${faceFilterId})`}
              opacity="0.82"
            />
            <image
              href={hoshiyoCuffUrl}
              x="57"
              y="5"
              width="605"
              height="445"
              preserveAspectRatio="xMidYMid meet"
              filter={`url(#${faceFilterId})`}
              mask={`url(#${portraitTrimMaskId})`}
            />
            <path d="M98 442H657M110 434V443M648 423V443" stroke="var(--ho-flat-rule)" strokeOpacity="0.55" />
            <path d="M541 432H611V435H541Z" fill="var(--ho-flat-gold)" />
          </g>
        )}
      </svg>

      <div className={css.portraitControls} role="group" aria-label={t('space.portraitSwitcherAria')}>
        {VARIANTS.map((item) => {
          const isCurrent = variant === item.id
          const running = isCurrent && active && autoRotate && !pageHidden
          return (
            <button
              key={item.id}
              type="button"
              className={css.portraitControlBtn}
              aria-pressed={isCurrent}
              aria-label={t(item.label)}
              title={t(item.label)}
              onClick={() => { selectVariant(item.id) }}
            >
              {isCurrent && (
                <span
                  key={`${item.id}-${timerEpoch}-${autoRotate ? 'play' : 'pause'}`}
                  className={running ? css.portraitProgressFill : css.portraitProgressStatic}
                  style={running ? { animationDuration: `${PORTRAIT_ROTATION_MS}ms` } : undefined}
                  aria-hidden="true"
                />
              )}
            </button>
          )
        })}
        <button
          type="button"
          className={css.portraitToggleBtn}
          aria-pressed={autoRotate}
          aria-label={t(autoRotate ? 'space.portraitPause' : 'space.portraitResume')}
          title={t(autoRotate ? 'space.portraitPause' : 'space.portraitResume')}
          onClick={() => { setAutoRotate(prev => !prev) }}
        >
          <span aria-hidden="true">{autoRotate ? '❚❚' : '▶'}</span>
        </button>
      </div>
    </figure>
  )
}
