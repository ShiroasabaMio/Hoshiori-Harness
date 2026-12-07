/** Typed error codes for video probing, frame extraction, and auxiliary analysis. @module @deepseek-ai/dsh-hoshiori-video/error */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable machine-readable failure codes emitted by `hoshiori-video`. */
export type VideoErrorCode =
  | 'VIDEO_DISABLED'
  | 'VIDEO_NOT_FOUND'
  | 'VIDEO_TOO_LARGE'
  | 'VIDEO_TOO_LONG'
  | 'VIDEO_UNSUPPORTED_FORMAT'
  | 'FFMPEG_UNAVAILABLE'
  | 'VIDEO_DECODE_FAILED'
  | 'VIDEO_ANALYZER_NOT_CONFIGURED'
  | 'VIDEO_ANALYSIS_FAILED'

/** Structured failure thrown by the video understanding service and tool. */
export class VideoError extends HarnessError {
  override readonly code: VideoErrorCode

  /**
   * Create a typed video understanding error.
   * @param message - Human-readable failure explanation.
   * @param code - Stable error code for callers and tool surfaces.
   * @param options - Optional underlying cause.
   */
  constructor(message: string, code: VideoErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'VideoError'
    this.code = code
  }
}
