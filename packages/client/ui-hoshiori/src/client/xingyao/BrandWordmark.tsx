/** Refined "joins + corner star flare" variant of the Hoshiori Chinese SVG wordmark. */
import { useId } from 'react'
import css from './XingyaoSpace.module.css'

export interface BrandWordmarkProps {
  /** Accessible text label rendered inside the visually hidden heading span. */
  readonly label: string
  /** Optional halftone dot overlay inside glyphs (defaults to off per visual baseline). */
  readonly halftone?: boolean
}

/**
 * Render the "星织" brand wordmark with symmetric 12px stems on "日" and a
 * sculpted four-point star forming the open top-right corner of "星".
 */
export function BrandWordmark({ label, halftone = false }: BrandWordmarkProps) {
  const uid = useId().replace(/:/g, '')
  const xingHeadId = `${uid}-xing-head`
  const xingJoinBaseId = `${uid}-xing-join-base`
  const zhiThreadId = `${uid}-zhi-thread`
  const zhiFrameId = `${uid}-zhi-frame`
  const zhiFeetId = `${uid}-zhi-feet`
  const starId = `${uid}-star`
  const starClipId = `${uid}-star-clip`
  const xingHeadClipId = `${uid}-xing-head-clip`
  const xingJoinBaseClipId = `${uid}-xing-join-base-clip`
  const zhiThreadClipId = `${uid}-zhi-thread-clip`
  const zhiFrameClipId = `${uid}-zhi-frame-clip`
  const halftonePatternId = `${uid}-halftone-pattern`
  const halftoneGradId = `${uid}-halftone-grad`
  const halftoneMaskId = `${uid}-halftone-mask`

  return (
    <h1 className={css.wordmark}>
      <span className={css.wordmarkLabel}>{label}</span>
      <svg className={css.wordmarkArt} viewBox="0 -2 258 129" aria-hidden="true">
        <defs>
          {/* Symmetric 12px walls on "日" with concave star-cradle terminals locking cleanly to the star's left & bottom tips */}
          <path
            id={xingHeadId}
            clipRule="evenodd"
            d={
              'M16 0H84.6Q81.4 3.6 76.4 4.8Q81.4 6.0 84.6 10H28V18.8H88V14.0'
              + 'Q91.6 16.8 94.0 21.4Q96.4 16.8 100 14.0V40L94 46H16Z'
              + ' M28 26.8H88V32.4L84.4 36H28Z'
            }
          />
          <path
            id={xingJoinBaseId}
            clipRule="evenodd"
            d={
              'M104.00,61.60L104.00,55.00L64.00,55.00L64.00,43.30L53.00,43.30L53.00,55.00'
              + 'L35.36,55.00L37.00,53.00L26.00,49.00L9.00,69.00L19.00,75.00L25.55,67.00'
              + 'L51.00,67.00L51.00,76.00L27.00,76.00L27.00,88.00L51.00,88.00L51.00,98.00'
              + 'L4.00,98.00L4.00,110.18L106.52,110.18L112.00,104.70L112.00,98.00L65.00,98.00'
              + 'L65.00,88.00L91.90,88.00L97.30,82.60L97.30,76.00L65.00,76.00L65.00,67.00'
              + 'L98.60,67.00Z'
            }
          />
          <path
            id={zhiThreadId}
            fillRule="nonzero"
            clipRule="nonzero"
            d={
              'M22 0L33.6 5.1L16 34.1H29L23.7 44H5.7L1 37Z'
              + ' M36.6 14.8L46.6 20.1L18.2 64.8L41.9 60.6L44.5 71.4L6.1 78.5L1.5 70.4Z'
              + ' M3 97.4L44.5 83.8L48.1 94.7L6.6 109Z'
            }
          />
          <path
            id={zhiFrameId}
            clipRule="evenodd"
            d={
              'M52 0H109L113 4V47L107 53H74.6L56.6 110.18H42.3L61.8 53H52Z'
              + ' M64.2 11H101V38.4L97.8 42H64.2Z'
            }
          />
          <path
            id={zhiFeetId}
            d="M86.2 64.8L98 59.4Q109 85.5 118.4 110.18H103.8Q96.6 87 86.2 64.8Z"
          />
          {/* Sculpted concave four-point star centered at (94, 4.8), locked into the stroke cradles */}
          <path
            id={starId}
            d={
              'M94 -9.2'
              + ' Q95.6 2.8 108.2 4.8'
              + ' Q95.6 6.8 94 18.6'
              + ' Q92.4 6.8 79.8 4.8'
              + ' Q92.4 2.8 94 -9.2Z'
            }
          />

          <clipPath id={xingHeadClipId}><use href={`#${xingHeadId}`} /></clipPath>
          <clipPath id={xingJoinBaseClipId}><use href={`#${xingJoinBaseId}`} /></clipPath>
          <clipPath id={zhiThreadClipId}><use href={`#${zhiThreadId}`} /></clipPath>
          <clipPath id={zhiFrameClipId}><use href={`#${zhiFrameId}`} /></clipPath>
          <clipPath id={starClipId}><use href={`#${starId}`} /></clipPath>

          {halftone && (
            <>
              <pattern id={halftonePatternId} width="4.2" height="4.2" patternUnits="userSpaceOnUse">
                <circle cx="2.1" cy="2.1" r="0.82" className={css.wordmarkDot} />
              </pattern>
              <linearGradient id={halftoneGradId} gradientUnits="userSpaceOnUse" x1="106" y1="6" x2="19" y2="100">
                <stop stopColor="white" />
                <stop offset="0.28" stopColor="white" stopOpacity="0.77" />
                <stop offset="0.64" stopColor="white" stopOpacity="0.21" />
                <stop offset="0.9" stopColor="white" stopOpacity="0" />
              </linearGradient>
              <mask id={halftoneMaskId} x="-2" y="-2" width="125" height="119" maskUnits="userSpaceOnUse">
                <rect x="-2" y="-2" width="125" height="119" fill={`url(#${halftoneGradId})`} />
              </mask>
            </>
          )}
        </defs>

        <g transform="translate(2 9.1)">
          <use className={css.brandSolid} href={`#${xingJoinBaseId}`} />
          <use className={css.brandSolid} href={`#${xingHeadId}`} />
          <path d="M0 80L39 71L27 93L0 100Z" className={css.brandFacet} clipPath={`url(#${xingJoinBaseClipId})`} />
          <path d="M5 -4H106V10L5 34Z" className={css.brandFacet} clipPath={`url(#${xingHeadClipId})`} />
          {halftone && (
            <>
              <use
                href={`#${xingHeadId}`}
                fill={`url(#${halftonePatternId})`}
                fillRule="evenodd"
                mask={`url(#${halftoneMaskId})`}
              />
              <use
                href={`#${xingJoinBaseId}`}
                fill={`url(#${halftonePatternId})`}
                fillRule="evenodd"
                mask={`url(#${halftoneMaskId})`}
              />
            </>
          )}
          <use href={`#${starId}`} className={css.brandFoil} />
          {/* Subtle upper-left specular facet echoing the wordmark's diagonal plane */}
          <path
            d="M78 -11H110V2L78 10Z"
            className={css.brandFoilLight}
            clipPath={`url(#${starClipId})`}
          />
        </g>

        <g transform="translate(125.2 9.1)">
          <use className={css.brandSolid} href={`#${zhiThreadId}`} />
          <use className={css.brandSolid} href={`#${zhiFeetId}`} />
          <use className={css.brandSolid} href={`#${zhiFrameId}`} />
          <path d="M-5 21L48 5V20L-5 35Z" className={css.brandFacet} clipPath={`url(#${zhiThreadClipId})`} />
          <path d="M48 -4H119V16L48 30Z" className={css.brandFacet} clipPath={`url(#${zhiFrameClipId})`} />
          {halftone && (
            <>
              <use
                href={`#${zhiThreadId}`}
                fill={`url(#${halftonePatternId})`}
                fillRule="evenodd"
                mask={`url(#${halftoneMaskId})`}
              />
              <use
                href={`#${zhiFeetId}`}
                fill={`url(#${halftonePatternId})`}
                fillRule="evenodd"
                mask={`url(#${halftoneMaskId})`}
              />
              <use
                href={`#${zhiFrameId}`}
                fill={`url(#${halftonePatternId})`}
                fillRule="evenodd"
                mask={`url(#${halftoneMaskId})`}
              />
            </>
          )}
        </g>
      </svg>
    </h1>
  )
}
