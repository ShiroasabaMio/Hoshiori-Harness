/**
 * Legacy compatibility re-export for downstream DSH callers.
 * New Hoshiori components must import {@link HoshioriEmblem} directly.
 */
export {
  HOSHIORI_EMBLEM_PATH as FISH_LOGO_PATH,
  HOSHIORI_EMBLEM_VIEWBOX as FISH_LOGO_VIEWBOX,
  HoshioriEmblem as FishLogo,
} from './HoshioriEmblem.tsx'
