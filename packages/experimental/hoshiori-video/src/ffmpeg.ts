/**
 * FFprobe metadata inspection and FFmpeg contact-sheet frame extraction.
 * @module @deepseek-ai/dsh-hoshiori-video/ffmpeg
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { VideoError } from './error.ts'

/** Video container extensions accepted by the local video analyzer. */
export const SUPPORTED_VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.m4v',
  '.gif',
])

/** Result of checking whether `ffmpeg` and `ffprobe` are runnable on this host. */
export interface FfmpegAvailability {
  readonly available: boolean
  readonly ffmpegVersion: string | null
  readonly ffprobeVersion: string | null
  readonly error: string | null
}

/** Basic stream metadata extracted from a video file via `ffprobe`. */
export interface VideoMetadata {
  readonly durationSec: number
  readonly width: number
  readonly height: number
  readonly hasAudio: boolean
  readonly bytes: number
  readonly codec: string | null
}

/** One rendered contact-sheet JPEG ready for vision analysis. */
export interface ContactSheetResult {
  readonly jpegBytes: Uint8Array
  readonly columns: number
  readonly rows: number
  readonly frameCount: number
  readonly intervalSec: number
}

/** Command execution options for FFmpeg/FFprobe subprocesses. */
export interface FfmpegCommandOptions {
  readonly ffmpegPath?: string
  readonly ffprobePath?: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

/** Contact-sheet layout options. */
export interface ContactSheetOptions extends FfmpegCommandOptions {
  readonly columns: number
  readonly rows: number
  readonly tileWidth?: number
}

/** Audio extraction options for optional speech-to-text transcription. */
export interface ExtractAudioOptions extends FfmpegCommandOptions {
  readonly maxDurationSec?: number
}

interface ExecResult {
  readonly stdout: Buffer
  readonly stderr: string
  readonly code: number | null
}

function isAbortLike(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.message === 'aborted')
}

function runSubprocess(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ExecResult> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'))
  }
  return new Promise<ExecResult>((resolve, reject) => {
    const child = spawn(command, [...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const outChunks: Buffer[] = []
    const errChunks: Buffer[] = []
    let settled = false

    const finish = (cb: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      cb()
    }

    const killChild = (): void => {
      try {
        child.kill('SIGKILL')
      } catch (_alreadyExited) {
        // Child process already terminated.
      }
    }

    const onAbort = (): void => {
      killChild()
      finish(() => {
        reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'))
      })
    }

    const timer = setTimeout(() => {
      killChild()
      finish(() => {
        reject(new VideoError(`Subprocess "${command}" timed out after ${timeoutMs}ms.`, 'VIDEO_DECODE_FAILED'))
      })
    }, Math.max(1_000, timeoutMs))
    timer.unref()

    signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk: Buffer) => { outChunks.push(chunk) })
    child.stderr.on('data', (chunk: Buffer) => { errChunks.push(chunk) })

    child.on('error', (error: NodeJS.ErrnoException) => {
      finish(() => {
        if (error.code === 'ENOENT') {
          reject(new VideoError(
            `未找到 "${command}"，请先安装 FFmpeg 并确保其在 PATH 中或在设置里指定路径。`,
            'FFMPEG_UNAVAILABLE',
            { cause: error },
          ))
          return
        }
        reject(new VideoError(`执行 "${command}" 失败：${error.message}`, 'VIDEO_DECODE_FAILED', { cause: error }))
      })
    })

    child.on('close', (code) => {
      finish(() => {
        resolve({
          stdout: Buffer.concat(outChunks),
          stderr: Buffer.concat(errChunks).toString('utf8'),
          code,
        })
      })
    })
  })
}

function firstLine(text: string): string {
  return text.split(/\r?\n/u)[0]?.trim() ?? ''
}

/**
 * Check whether both `ffmpeg` and `ffprobe` can be invoked.
 * @param options - Optional custom executable paths and signal.
 * @returns Availability snapshot with first-line version strings.
 */
export async function probeFfmpegAvailability(options: FfmpegCommandOptions = {}): Promise<FfmpegAvailability> {
  const ffmpegCmd = options.ffmpegPath?.trim() || 'ffmpeg'
  const ffprobeCmd = options.ffprobePath?.trim() || 'ffprobe'
  const timeoutMs = options.timeoutMs ?? 8_000
  try {
    const [ffRes, fpRes] = await Promise.all([
      runSubprocess(ffmpegCmd, ['-version'], timeoutMs, options.signal),
      runSubprocess(ffprobeCmd, ['-version'], timeoutMs, options.signal),
    ])
    if (ffRes.code !== 0 || fpRes.code !== 0) {
      return {
        available: false,
        ffmpegVersion: ffRes.code === 0 ? firstLine(ffRes.stdout.toString('utf8')) : null,
        ffprobeVersion: fpRes.code === 0 ? firstLine(fpRes.stdout.toString('utf8')) : null,
        error: 'ffmpeg 或 ffprobe 返回非零退出码。',
      }
    }
    return {
      available: true,
      ffmpegVersion: firstLine(ffRes.stdout.toString('utf8')) || 'ffmpeg',
      ffprobeVersion: firstLine(fpRes.stdout.toString('utf8')) || 'ffprobe',
      error: null,
    }
  } catch (error) {
    if (isAbortLike(error)) throw error
    return {
      available: false,
      ffmpegVersion: null,
      ffprobeVersion: null,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * Inspect whether a filename extension is a supported video/animation container.
 * @param filePath - Local path or display filename.
 * @returns True when the extension is in {@link SUPPORTED_VIDEO_EXTENSIONS}.
 */
export function isSupportedVideoFilename(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase()
  return SUPPORTED_VIDEO_EXTENSIONS.has(ext)
}

/**
 * Inspect a local video file with `ffprobe` to read duration, dimensions, and audio presence.
 * @param filePath - Existing absolute path to a video file.
 * @param options - Custom ffprobe path, timeout, and cancellation signal.
 * @returns Normalized stream metadata.
 * @throws {VideoError} When the file is missing, unreadable, or not a valid video.
 */
export async function probeVideo(filePath: string, options: FfmpegCommandOptions = {}): Promise<VideoMetadata> {
  let fileBytes: number
  try {
    const info = await stat(filePath)
    if (!info.isFile()) {
      throw new VideoError(`目标路径不是普通文件：${filePath}`, 'VIDEO_NOT_FOUND')
    }
    fileBytes = info.size
  } catch (error) {
    if (error instanceof VideoError) throw error
    throw new VideoError(`无法访问视频文件：${filePath}`, 'VIDEO_NOT_FOUND', { cause: error })
  }

  const ffprobeCmd = options.ffprobePath?.trim() || 'ffprobe'
  const res = await runSubprocess(
    ffprobeCmd,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    options.timeoutMs ?? 15_000,
    options.signal,
  )
  if (res.code !== 0) {
    throw new VideoError(
      `ffprobe 无法解析该视频：${firstLine(res.stderr) || `exit ${res.code}`}`,
      'VIDEO_DECODE_FAILED',
    )
  }

  let parsed: {
    format?: { duration?: string }
    streams?: Array<{
      codec_type?: string
      codec_name?: string
      width?: number
      height?: number
      duration?: string
    }>
  }
  try {
    parsed = JSON.parse(res.stdout.toString('utf8')) as typeof parsed
  } catch (error) {
    throw new VideoError('ffprobe 输出了无法解析的 JSON。', 'VIDEO_DECODE_FAILED', { cause: error })
  }

  const streams = Array.isArray(parsed.streams) ? parsed.streams : []
  const videoStream = streams.find(stream => stream.codec_type === 'video')
  if (videoStream === undefined) {
    throw new VideoError('该文件中不包含有效的视频轨道。', 'VIDEO_UNSUPPORTED_FORMAT')
  }
  const hasAudio = streams.some(stream => stream.codec_type === 'audio')
  const rawDuration = Number(parsed.format?.duration ?? videoStream.duration ?? 0)
  const durationSec = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0
  const width = typeof videoStream.width === 'number' && videoStream.width > 0 ? Math.round(videoStream.width) : 0
  const height = typeof videoStream.height === 'number' && videoStream.height > 0 ? Math.round(videoStream.height) : 0
  const codec = typeof videoStream.codec_name === 'string' && videoStream.codec_name.trim().length > 0
    ? videoStream.codec_name.trim()
    : null

  return { durationSec, width, height, hasAudio, bytes: fileBytes, codec }
}

/**
 * Render one uniformly sampled JPEG contact sheet (grid) from a video using FFmpeg.
 * @param filePath - Local path to the video file.
 * @param meta - Metadata previously obtained from {@link probeVideo}.
 * @param options - Grid columns/rows, tile width, executable path, timeout, and signal.
 * @returns JPEG bytes and effective grid layout metadata.
 * @throws {VideoError} When FFmpeg fails to extract frames.
 */
export async function extractContactSheet(
  filePath: string,
  meta: VideoMetadata,
  options: ContactSheetOptions,
): Promise<ContactSheetResult> {
  const ffmpegCmd = options.ffmpegPath?.trim() || 'ffmpeg'
  const columns = Math.max(1, Math.min(4, Math.round(options.columns)))
  const rows = Math.max(1, Math.min(4, Math.round(options.rows)))
  const tileWidth = Math.max(240, Math.min(640, Math.round(options.tileWidth ?? 480)))
  const duration = meta.durationSec
  const isGif = extname(filePath).toLowerCase() === '.gif'

  // For ultra-short non-GIF clips (< 1.2s), extract a single clean keyframe.
  // Animated GIFs often report duration 0 in ffprobe, so sample at 2 fps into a multi-frame grid.
  const singleFrame = !isGif && duration > 0 && duration < 1.2
  const effectiveCols = singleFrame ? 1 : columns
  const effectiveRows = singleFrame ? 1 : rows
  const effectiveFrames = effectiveCols * effectiveRows
  const fpsExpr = duration > 0
    ? `${(effectiveFrames / Math.max(duration, 0.5)).toFixed(4)}`
    : (isGif ? '2' : '1')

  const vf = effectiveFrames === 1
    ? `scale=${Math.min(1280, tileWidth * 2)}:-2:force_original_aspect_ratio=decrease`
    : `fps=${fpsExpr},scale=${tileWidth}:-2:force_original_aspect_ratio=decrease,tile=${effectiveCols}x${effectiveRows}:padding=4:margin=4:color=black`

  const workDir = await mkdtemp(join(tmpdir(), 'hoshiori-video-'))
  const outPath = join(workDir, 'sheet.jpg')
  try {
    const res = await runSubprocess(
      ffmpegCmd,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        filePath,
        '-frames:v',
        '1',
        '-vf',
        vf,
        '-q:v',
        '4',
        outPath,
      ],
      options.timeoutMs ?? 30_000,
      options.signal,
    )
    if (res.code !== 0) {
      throw new VideoError(
        `FFmpeg 抽帧失败：${firstLine(res.stderr) || `exit ${res.code}`}`,
        'VIDEO_DECODE_FAILED',
      )
    }
    const bytes = new Uint8Array(await readFile(outPath))
    if (bytes.byteLength === 0) {
      throw new VideoError('FFmpeg 输出了空的宫格图片。', 'VIDEO_DECODE_FAILED')
    }
    return {
      jpegBytes: bytes,
      columns: effectiveCols,
      rows: effectiveRows,
      frameCount: effectiveFrames,
      intervalSec: duration > 0 ? Number((duration / effectiveFrames).toFixed(2)) : 0,
    }
  } finally {
    try {
      await rm(workDir, { recursive: true, force: true })
    } catch (_cleanupFailed) {
      // Best-effort temp directory cleanup.
    }
  }
}

/**
 * Extract a 16 kHz mono PCM WAV track from a video for speech-to-text transcription.
 * @param filePath - Local path to the video file.
 * @param options - Duration cap, custom ffmpeg path, timeout, and cancellation signal.
 * @returns Raw WAV bytes suitable for `SpeechToText`.
 * @throws {VideoError} When FFmpeg fails to decode or write the audio track.
 */
export async function extractAudioWav(
  filePath: string,
  options: ExtractAudioOptions = {},
): Promise<Uint8Array> {
  const ffmpegCmd = options.ffmpegPath?.trim() || 'ffmpeg'
  const maxDurationSec = Math.max(5, Math.min(300, Math.round(options.maxDurationSec ?? 180)))
  const workDir = await mkdtemp(join(tmpdir(), 'hoshiori-audio-'))
  const outPath = join(workDir, 'audio.wav')
  try {
    const res = await runSubprocess(
      ffmpegCmd,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        filePath,
        '-t',
        String(maxDurationSec),
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        outPath,
      ],
      options.timeoutMs ?? 25_000,
      options.signal,
    )
    if (res.code !== 0) {
      throw new VideoError(
        `FFmpeg 提取音轨失败：${firstLine(res.stderr) || `exit ${res.code}`}`,
        'VIDEO_DECODE_FAILED',
      )
    }
    const bytes = new Uint8Array(await readFile(outPath))
    if (bytes.byteLength <= 44) {
      throw new VideoError('提取的音轨为空。', 'VIDEO_DECODE_FAILED')
    }
    return bytes
  } finally {
    try {
      await rm(workDir, { recursive: true, force: true })
    } catch (_cleanupFailed) {
      // Best-effort temp directory cleanup.
    }
  }
}
