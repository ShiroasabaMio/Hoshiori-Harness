/**
 * Standalone video understanding plugin for Hoshiori.
 * Extracts timestamped contact-sheet frames with FFmpeg and analyzes videos through
 * a dedicated auxiliary vision model (default: `commandcode / deepseek/deepseek-v4.1-flash`)
 * so the main companion model only receives concise textual viewing notes.
 * @module @deepseek-ai/dsh-hoshiori-video
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ConnectionFetchMethod, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type ParameterSchemaSpec, type ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import { ZodError, z } from 'zod'
import { analyzeContactSheetWithAuxiliaryModel, type AuxiliaryLlmStream } from './analyzer.ts'
import { VideoError } from './error.ts'
import {
  extractAudioWav,
  extractContactSheet,
  isSupportedVideoFilename,
  probeFfmpegAvailability,
  probeVideo,
  type FfmpegAvailability,
} from './ffmpeg.ts'

export { VideoError, type VideoErrorCode } from './error.ts'
export {
  SUPPORTED_VIDEO_EXTENSIONS,
  extractAudioWav,
  extractContactSheet,
  isSupportedVideoFilename,
  probeFfmpegAvailability,
  probeVideo,
  type ContactSheetOptions,
  type ContactSheetResult,
  type ExtractAudioOptions,
  type FfmpegAvailability,
  type FfmpegCommandOptions,
  type VideoMetadata,
} from './ffmpeg.ts'
export {
  analyzeContactSheetWithAuxiliaryModel,
  type AnalyzeContactSheetInput,
  type AuxiliaryLlmStream,
  type VideoAnalyzerRoute,
} from './analyzer.ts'

/** Default auxiliary provider for video analysis (dedicated, never uses the main chat model). */
export const DEFAULT_VIDEO_PROVIDER = 'commandcode'
/** Default auxiliary model for video analysis. */
export const DEFAULT_VIDEO_MODEL = 'deepseek/deepseek-v4.1-flash'

const persistedConfigSchema = z.strictObject({
  enabled: z.boolean().default(true),
  provider: z.string().trim().max(128).default(DEFAULT_VIDEO_PROVIDER),
  model: z.string().trim().max(256).default(DEFAULT_VIDEO_MODEL),
  enableAudioTranscription: z.boolean().default(true),
  maxFileBytes: z.number().int().min(1024 * 1024).max(200 * 1024 * 1024).default(50 * 1024 * 1024),
  maxDurationSec: z.number().int().min(5).max(1800).default(300),
  gridColumns: z.number().int().min(1).max(4).default(3),
  gridRows: z.number().int().min(1).max(4).default(3),
  tileWidth: z.number().int().min(240).max(640).default(480),
  timeoutMs: z.number().int().min(5_000).max(180_000).default(60_000),
  ffmpegPath: z.string().trim().max(512).default(''),
  ffprobePath: z.string().trim().max(512).default(''),
})

/** Persisted configuration for {@link HoshioriVideoService}. */
export type HoshioriVideoConfig = z.infer<typeof persistedConfigSchema>

/** Explicit non-defaulted PATCH schema so omitted fields preserve existing values. */
export const videoConfigPatchSchema = z.strictObject({
  enabled: z.boolean().optional(),
  provider: z.string().trim().max(128).optional(),
  model: z.string().trim().max(256).optional(),
  enableAudioTranscription: z.boolean().optional(),
  maxFileBytes: z.number().int().min(1024 * 1024).max(200 * 1024 * 1024).optional(),
  maxDurationSec: z.number().int().min(5).max(1800).optional(),
  gridColumns: z.number().int().min(1).max(4).optional(),
  gridRows: z.number().int().min(1).max(4).optional(),
  tileWidth: z.number().int().min(240).max(640).optional(),
  timeoutMs: z.number().int().min(5_000).max(180_000).optional(),
  ffmpegPath: z.string().trim().max(512).optional(),
  ffprobePath: z.string().trim().max(512).optional(),
})

/** Partial update accepted by `/api/hoshiori/video/config`. */
export type HoshioriVideoConfigPatch = z.infer<typeof videoConfigPatchSchema>

/** Runtime status snapshot exposed to the Hoshiori UI. */
export interface HoshioriVideoStatus {
  readonly available: boolean
  readonly config: HoshioriVideoConfig
  readonly ffmpeg: FfmpegAvailability
  readonly cacheSize: number
}

/** Result of testing FFmpeg availability and the configured auxiliary model route. */
export interface HoshioriVideoTestResult {
  readonly ok: boolean
  readonly ffmpeg: FfmpegAvailability
  readonly provider: string
  readonly model: string
  readonly latencyMs: number
  readonly preview: string
  readonly error: string | null
}

/** Structured result produced by analyzing one video file. */
export interface VideoAnalysisResult {
  readonly source: string
  readonly durationSec: number
  readonly width: number
  readonly height: number
  readonly hasAudio: boolean
  readonly audioTranscribed: boolean
  readonly framesExtracted: number
  readonly analyzerModel: string
  readonly cached: boolean
  readonly notes: string
}

/** Per-call options for video analysis. */
export interface AnalyzeVideoOptions {
  readonly question?: string
  readonly signal?: AbortSignal
}

/** Minimal speech-to-text surface optionally provided by `ctx.speechToText`. */
export interface OptionalSpeechToText {
  resolve(request: { readonly audio: Uint8Array }): unknown
  transcribe(spec: unknown, signal: AbortSignal): Promise<{ readonly text: string }>
}

/** Construction options used primarily for isolated tests. */
export interface HoshioriVideoServiceOptions {
  readonly storageDir?: string
  readonly llmOverride?: AuxiliaryLlmStream
  readonly speechOverride?: OptionalSpeechToText
  readonly probeFfmpegImpl?: typeof probeFfmpegAvailability
  readonly probeVideoImpl?: typeof probeVideo
  readonly extractSheetImpl?: typeof extractContactSheet
  readonly extractAudioImpl?: typeof extractAudioWav
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    hoshioriVideo: HoshioriVideoService
  }
}

const API_BASE = '/api/hoshiori/video'
const JSON_HEADERS = { 'Cache-Control': 'no-store' }
const MAX_CACHE_ENTRIES = 64

function apiFailure(status: number, code: string, message: string): Response {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: JSON_HEADERS })
}

function registerVideoApi(
  ctx: Context,
  connection: HostConnectionHandle,
  service: HoshioriVideoService,
): void {
  const route = (suffix: string, methods: ConnectionFetchMethod[], handle: (request: Request) => unknown) => {
    connection.fetch.register({
      path: `${API_BASE}/${suffix}`,
      methods,
      requestBody: 'buffered',
      async fetch(request) {
        if (request.method === 'POST' && request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
          return apiFailure(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.')
        }
        try {
          const result = await handle(request)
          return Response.json({ ok: true, data: result }, { headers: JSON_HEADERS })
        } catch (error) {
          if (error instanceof ZodError) {
            return apiFailure(400, 'INVALID_INPUT', error.issues[0]?.message ?? 'Invalid input.')
          }
          ctx.logger.warn('Hoshiori video API request failed: %s', String(error))
          return apiFailure(400, 'VIDEO_ERROR', error instanceof Error ? error.message : String(error))
        }
      },
    })
  }

  route('status', ['GET'], () => service.getStatus())
  route('config', ['POST'], async (request) => {
    const body = videoConfigPatchSchema.parse(await request.json())
    return await service.updateConfig(body)
  })
  route('test', ['POST'], () => service.testSetup())
}

const watchVideoParameters = {
  file_path: {
    type: 'string',
    description: '本地或桌面端上传的视频文件路径（例如 .mp4 / .mov / .webm / .gif）。与 media_id 二选一。',
  },
  media_id: {
    type: 'string',
    description: 'QQ 或 IM 消息里的视频媒体编号（例如 #12.1 或 12.1）。与 file_path 二选一。',
  },
  chat: {
    type: 'string',
    description: '可选：当使用 media_id 时指定所属 IM 会话键；留空默认当前会话。',
  },
  question: {
    type: 'string',
    description: '可选：希望重点观察视频中的什么细节或问题。',
  },
} as const satisfies ParameterSchemaSpec

const watchVideoOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['ok', 'error'], required: true },
    source: { type: 'string' },
    durationSec: { type: 'number' },
    width: { type: 'number' },
    height: { type: 'number' },
    hasAudio: { type: 'boolean' },
    audioTranscribed: { type: 'boolean' },
    framesExtracted: { type: 'number' },
    analyzerModel: { type: 'string' },
    cached: { type: 'boolean' },
    notes: { type: 'string' },
    error: { type: 'string' },
  },
} as const satisfies ValueSchemaSpec

interface ImRuntimeSubset {
  readonly sessions?: {
    of?(sessionId: string): {
      readonly bindings?: ReadonlyArray<{ readonly chat: string }>
    } | undefined
    get?(sessionId: string): {
      readonly bindings?: ReadonlyArray<{ readonly chat: string }>
    } | undefined
  }
  readonly media?: {
    readFile?(chat: string, id: string, signal?: AbortSignal): Promise<{
      readonly ref: { readonly name?: string; readonly kind?: string }
      readonly file?: { readonly attachment?: { readonly name?: string } }
      readonly data?: Uint8Array
      readonly skipped?: string
    }>
  }
}

function getContextService<T>(ctx: Context, name: string): T | undefined {
  const getter = ctx as { get?: (serviceName: string) => unknown }
  if (typeof getter.get !== 'function') return undefined
  const found = getter.get(name)
  return found === undefined ? undefined : found as T
}

function resolveImChatForSession(
  im: ImRuntimeSubset,
  sessionId: string,
  requestedChat?: string,
): string | undefined {
  const record = im.sessions?.of?.(sessionId) ?? im.sessions?.get?.(sessionId)
  const bindings = record?.bindings ?? []
  if (bindings.length === 0) return undefined
  const trimmed = requestedChat?.trim()
  if (!trimmed) return bindings[0]?.chat
  const exact = bindings.find(binding => binding.chat === trimmed || binding.chat.endsWith(`|${trimmed}`))
  return exact?.chat
}

function sanitizeTempExtension(name: string): string {
  const ext = extname(name).toLowerCase()
  return isSupportedVideoFilename(`clip${ext}`) ? ext : '.mp4'
}

/**
 * Cordis service owning video analysis configuration, FFmpeg frame extraction,
 * dedicated auxiliary model invocation, result caching, and the `watch_video` tool.
 */
export default class HoshioriVideoService extends Service {
  private config: HoshioriVideoConfig = persistedConfigSchema.parse({})
  private readonly configPath: string
  private readonly cache = new Map<string, VideoAnalysisResult>()
  private readonly llmOverride: AuxiliaryLlmStream | undefined
  private readonly speechOverride: OptionalSpeechToText | undefined
  private readonly probeFfmpegImpl: typeof probeFfmpegAvailability
  private readonly probeVideoImpl: typeof probeVideo
  private readonly extractSheetImpl: typeof extractContactSheet
  private readonly extractAudioImpl: typeof extractAudioWav
  private writes = Promise.resolve()

  constructor(ctx: Context, options: HoshioriVideoServiceOptions = {}) {
    super(ctx, 'hoshioriVideo')
    const profileCtx = getContextService<{ dir?: string; home?: string }>(ctx, 'profileContext')
    const root = options.storageDir?.trim()
      || (profileCtx?.dir ? join(profileCtx.dir, 'hoshiori-video') : undefined)
      || join(profileCtx?.home || process.env.DSH_HOME || join(homedir(), '.hoshiori'), 'hoshiori-video')
    this.configPath = join(root, 'hoshiori_video_config.json')
    this.llmOverride = options.llmOverride
    this.speechOverride = options.speechOverride
    this.probeFfmpegImpl = options.probeFfmpegImpl ?? probeFfmpegAvailability
    this.probeVideoImpl = options.probeVideoImpl ?? probeVideo
    this.extractSheetImpl = options.extractSheetImpl ?? extractContactSheet
    this.extractAudioImpl = options.extractAudioImpl ?? extractAudioWav
  }

  protected async [Service.init](): Promise<void> {
    await this.load()
    this.ctx.inject(['tools'], (scoped) => {
      this.registerTool(scoped)
    })
    this.ctx.inject(['systemPrompt'], (scoped) => {
      scoped.systemPrompt.section({
        name: 'tool:hoshiori-video',
        order: 82,
        interpolate: false,
        text: () => {
          if (!this.config.enabled) return ''
          return [
            '## 视频与动图查看能力',
            '- 当用户发来本地视频或动图文件（如 `.mp4`/`.mov`/`.webm`/`.gif`）或聊天记录中出现 `[视频 #seq.n]` 标签，且你需要了解动态内容时，请调用只读工具 `watch_video`（传 `file_path` 或 `media_id`）。',
            '- `watch_video` 由独立的视频分析助手完成看片（并在可用时自动转写音轨台词），返回纯文本「观影笔记」。拿到笔记后，请直接用你平时自然的人设和语气回应，不要机械复读笔记格式或标题。',
          ].join('\n')
        },
      })
    })
    this.ctx.inject(['connection'], (scoped) => {
      registerVideoApi(scoped, scoped.connection, this)
    })
  }

  private async load(): Promise<void> {
    try {
      const raw = await readFile(this.configPath, 'utf8')
      const parsed = persistedConfigSchema.safeParse(JSON.parse(raw))
      if (parsed.success) this.config = parsed.data
    } catch (_missingConfig) {
      // No saved config file yet; keep validated defaults.
    }
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.configPath), { recursive: true })
    await writeFile(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`, 'utf8')
  }

  /**
   * Read the current validated configuration.
   * @returns Detached copy of current settings.
   */
  getConfig(): HoshioriVideoConfig {
    return { ...this.config }
  }

  /**
   * Read runtime availability including FFmpeg probe results and cache size.
   * @returns Status snapshot suitable for settings UI.
   */
  async getStatus(): Promise<HoshioriVideoStatus> {
    const ffmpeg = await this.probeFfmpegImpl({
      ffmpegPath: this.config.ffmpegPath,
      ffprobePath: this.config.ffprobePath,
    })
    const configured = this.config.provider.trim().length > 0 && this.config.model.trim().length > 0
    return {
      available: this.config.enabled && configured && ffmpeg.available,
      config: this.getConfig(),
      ffmpeg,
      cacheSize: this.cache.size,
    }
  }

  /**
   * Apply a partial configuration update and persist it atomically in order.
   * @param patch - Validated partial settings patch.
   * @returns Updated status snapshot.
   */
  async updateConfig(patch: HoshioriVideoConfigPatch): Promise<HoshioriVideoStatus> {
    const validated = videoConfigPatchSchema.parse(patch)
    const next = persistedConfigSchema.parse({ ...this.config, ...validated })
    this.config = next
    const write = this.writes.then(() => this.persist())
    this.writes = write.then(() => undefined, () => undefined)
    await write
    return await this.getStatus()
  }

  /**
   * Test FFmpeg availability and send a lightweight ping to the configured auxiliary model.
   * @returns Combined diagnostics for FFmpeg and the auxiliary LLM route.
   */
  async testSetup(): Promise<HoshioriVideoTestResult> {
    const started = Date.now()
    const ffmpeg = await this.probeFfmpegImpl({
      ffmpegPath: this.config.ffmpegPath,
      ffprobePath: this.config.ffprobePath,
    })
    const provider = this.config.provider.trim()
    const model = this.config.model.trim()
    if (!ffmpeg.available) {
      return {
        ok: false,
        ffmpeg,
        provider,
        model,
        latencyMs: Date.now() - started,
        preview: '',
        error: ffmpeg.error ?? 'FFmpeg 不可用。',
      }
    }
    if (!provider || !model) {
      return {
        ok: false,
        ffmpeg,
        provider,
        model,
        latencyMs: Date.now() - started,
        preview: '',
        error: '请先填写独立的视频分析模型（provider 和 model）。',
      }
    }
    const llm = this.llmOverride ?? getContextService<AuxiliaryLlmStream>(this.ctx, 'llm')
    if (llm === undefined || typeof llm.stream !== 'function') {
      return {
        ok: false,
        ffmpeg,
        provider,
        model,
        latencyMs: Date.now() - started,
        preview: '',
        error: '当前宿主未挂载 LLM 服务。',
      }
    }
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort(new Error('timeout')) }, Math.min(20_000, this.config.timeoutMs))
    timer.unref()
    try {
      const chunks: string[] = []
      for await (const chunk of llm.stream({
        provider,
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with OK only.' }] }],
        maxTokens: 16,
        signal: controller.signal,
      })) {
        if (chunk.type === 'text-delta') chunks.push(chunk.text)
        if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
          throw new Error(chunk.reason.failure.message || 'Auxiliary model returned error.')
        }
      }
      return {
        ok: true,
        ffmpeg,
        provider,
        model,
        latencyMs: Date.now() - started,
        preview: chunks.join('').trim().slice(0, 80) || 'OK',
        error: null,
      }
    } catch (error) {
      return {
        ok: false,
        ffmpeg,
        provider,
        model,
        latencyMs: Date.now() - started,
        preview: '',
        error: error instanceof Error ? error.message : String(error),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  private rememberCache(key: string, value: VideoAnalysisResult): void {
    if (this.cache.has(key)) this.cache.delete(key)
    this.cache.set(key, value)
    if (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
  }

  private cacheKey(sha256: string, question?: string): string {
    const q = question?.trim() ?? ''
    const sttFlag = this.config.enableAudioTranscription ? 'stt1' : 'stt0'
    return `${sha256}|${this.config.provider}|${this.config.model}|${this.config.gridColumns}x${this.config.gridRows}|${sttFlag}|${q}`
  }

  private async tryTranscribeAudio(
    filePath: string,
    hasAudio: boolean,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    if (!this.config.enableAudioTranscription || !hasAudio) return undefined
    const stt = this.speechOverride ?? getContextService<OptionalSpeechToText>(this.ctx, 'speechToText')
    if (stt === undefined || typeof stt.resolve !== 'function' || typeof stt.transcribe !== 'function') {
      return undefined
    }
    const controller = new AbortController()
    const onAbort = (): void => { controller.abort(signal?.reason ?? new DOMException('Aborted', 'AbortError')) }
    if (signal?.aborted) return undefined
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => { controller.abort(new Error('stt-timeout')) }, Math.min(30_000, this.config.timeoutMs))
    timer.unref()
    try {
      const wav = await this.extractAudioImpl(filePath, {
        ffmpegPath: this.config.ffmpegPath,
        maxDurationSec: Math.min(180, this.config.maxDurationSec),
        timeoutMs: Math.min(20_000, this.config.timeoutMs),
        signal: controller.signal,
      })
      const spec = stt.resolve({ audio: wav })
      const transcript = await stt.transcribe(spec, controller.signal)
      const text = transcript.text.trim()
      return text.length > 0 ? text : undefined
    } catch (error) {
      if (signal?.aborted) throw error
      this.ctx.logger.debug('Hoshiori video optional audio transcription skipped: %s', String(error))
      return undefined
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  private assertEnabled(): void {
    if (!this.config.enabled) {
      throw new VideoError('视频理解功能已在设置中关闭。', 'VIDEO_DISABLED')
    }
    if (!this.config.provider.trim() || !this.config.model.trim()) {
      throw new VideoError('尚未配置独立的视频分析模型。', 'VIDEO_ANALYZER_NOT_CONFIGURED')
    }
  }

  /**
   * Analyze a local video file and return concise textual viewing notes.
   * @param filePath - Absolute path to a local video file.
   * @param options - Optional focus question and cancellation signal.
   * @returns Structured analysis metadata and viewing notes.
   * @throws {VideoError} On disabled state, invalid file, limit overflow, or decode/LLM failure.
   */
  async analyzeLocalFile(filePath: string, options: AnalyzeVideoOptions = {}): Promise<VideoAnalysisResult> {
    this.assertEnabled()
    const cleanPath = filePath.trim()
    if (!cleanPath) {
      throw new VideoError('视频文件路径不能为空。', 'VIDEO_NOT_FOUND')
    }
    let fileInfo: { size: number; isFile: () => boolean }
    try {
      fileInfo = await stat(cleanPath)
    } catch (error) {
      throw new VideoError(`无法找到视频文件：${cleanPath}`, 'VIDEO_NOT_FOUND', { cause: error })
    }
    if (!fileInfo.isFile()) {
      throw new VideoError(`路径不是普通文件：${cleanPath}`, 'VIDEO_NOT_FOUND')
    }
    if (fileInfo.size === 0) {
      throw new VideoError('视频文件为空。', 'VIDEO_DECODE_FAILED')
    }
    if (fileInfo.size > this.config.maxFileBytes) {
      const mb = (this.config.maxFileBytes / (1024 * 1024)).toFixed(0)
      throw new VideoError(`视频文件超过大小上限（最大 ${mb} MB）。`, 'VIDEO_TOO_LARGE')
    }

    const rawBytes = await readFile(cleanPath)
    const digest = createHash('sha256').update(rawBytes).digest('hex')
    const key = this.cacheKey(digest, options.question)
    const hit = this.cache.get(key)
    if (hit !== undefined) {
      return { ...hit, cached: true }
    }

    const meta = await this.probeVideoImpl(cleanPath, {
      ffprobePath: this.config.ffprobePath,
      timeoutMs: Math.min(20_000, this.config.timeoutMs),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
    if (meta.durationSec > this.config.maxDurationSec) {
      throw new VideoError(
        `视频时长（${Math.round(meta.durationSec)} 秒）超过上限（最大 ${this.config.maxDurationSec} 秒）。`,
        'VIDEO_TOO_LONG',
      )
    }

    const [sheet, transcript] = await Promise.all([
      this.extractSheetImpl(cleanPath, meta, {
        columns: this.config.gridColumns,
        rows: this.config.gridRows,
        tileWidth: this.config.tileWidth,
        ffmpegPath: this.config.ffmpegPath,
        timeoutMs: Math.min(45_000, this.config.timeoutMs),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      }),
      this.tryTranscribeAudio(cleanPath, meta.hasAudio, options.signal),
    ])

    const attachments = getContextService<AttachmentStore>(this.ctx, 'attachments')
    if (attachments === undefined) {
      throw new VideoError('当前宿主未挂载附件服务，无法传递视频宫格帧给辅助视觉模型。', 'VIDEO_ANALYSIS_FAILED')
    }
    const [sheetAttachment] = await attachments.saveImages([{
      data: sheet.jpegBytes,
      mediaType: 'image/jpeg',
      name: `${basename(cleanPath)}.grid.jpg`,
    }])
    if (sheetAttachment === undefined) {
      throw new VideoError('保存视频宫格图失败。', 'VIDEO_ANALYSIS_FAILED')
    }

    const notes = await analyzeContactSheetWithAuxiliaryModel(
      this.ctx,
      {
        route: { provider: this.config.provider, model: this.config.model },
        sheetAttachment,
        sheet,
        meta,
        fileName: basename(cleanPath),
        ...(transcript === undefined ? {} : { transcript }),
        ...(options.question === undefined ? {} : { question: options.question }),
        timeoutMs: this.config.timeoutMs,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      this.llmOverride,
    )

    const result: VideoAnalysisResult = {
      source: basename(cleanPath),
      durationSec: Number(meta.durationSec.toFixed(1)),
      width: meta.width,
      height: meta.height,
      hasAudio: meta.hasAudio,
      audioTranscribed: transcript !== undefined,
      framesExtracted: sheet.frameCount,
      analyzerModel: `${this.config.provider}/${this.config.model}`,
      cached: false,
      notes,
    }
    this.rememberCache(key, result)
    return result
  }

  /**
   * Analyze in-memory video bytes (for example from IM media downloads) using a scoped temp file.
   * @param bytes - Complete video payload bytes.
   * @param fileName - Display name used to infer container extension and label output.
   * @param options - Optional focus question and cancellation signal.
   * @returns Structured analysis metadata and viewing notes.
   */
  async analyzeBytes(
    bytes: Uint8Array,
    fileName: string,
    options: AnalyzeVideoOptions = {},
  ): Promise<VideoAnalysisResult> {
    this.assertEnabled()
    if (bytes.byteLength === 0) {
      throw new VideoError('收到的视频内容为空。', 'VIDEO_DECODE_FAILED')
    }
    if (bytes.byteLength > this.config.maxFileBytes) {
      const mb = (this.config.maxFileBytes / (1024 * 1024)).toFixed(0)
      throw new VideoError(`视频超过大小上限（最大 ${mb} MB）。`, 'VIDEO_TOO_LARGE')
    }

    const digest = createHash('sha256').update(bytes).digest('hex')
    const key = this.cacheKey(digest, options.question)
    const hit = this.cache.get(key)
    if (hit !== undefined) {
      return { ...hit, source: fileName || hit.source, cached: true }
    }

    const workDir = await mkdtemp(join(tmpdir(), 'hoshiori-video-in-'))
    const tempPath = join(workDir, `clip${sanitizeTempExtension(fileName)}`)
    try {
      await writeFile(tempPath, bytes)
      const analyzed = await this.analyzeLocalFile(tempPath, options)
      return { ...analyzed, source: fileName || analyzed.source }
    } finally {
      try {
        await rm(workDir, { recursive: true, force: true })
      } catch (_cleanupFailed) {
        // Best-effort temporary video cleanup.
      }
    }
  }

  private registerTool(scoped: Context): void {
    scoped.tools.register(defineTool({
      name: 'watch_video',
      description: '使用独立的视频分析模型查看视频内容（支持本地/上传视频路径 file_path 或 QQ/IM 视频标签 media_id 如 #12.1），返回简洁的纯文本观影笔记，不占用主模型视觉上下文。',
      parameters: watchVideoParameters,
      output: {
        schema: watchVideoOutputSchema,
        render: (_args, value): ContentBlock[] => {
          if (value.status === 'error') {
            return [{ type: 'text', text: `无法查看视频：${value.error ?? '未知错误'}` }]
          }
          const audioNote = value.hasAudio
            ? (value.audioTranscribed ? '有（已转写台词）' : '有（仅分析画面）')
            : '无'
          const header = [
            `[视频观影笔记] ${value.source ?? 'video'}`,
            `时长：${value.durationSec ?? 0}s | 分辨率：${value.width ?? 0}x${value.height ?? 0} | 采样帧：${value.framesExtracted ?? 0} | 音轨：${audioNote}`,
          ].join('\n')
          return [{ type: 'text', text: `${header}\n\n${value.notes ?? ''}` }]
        },
      },
      isConcurrencySafe: () => true,
      execute: async (args, exec) => {
        const filePath = typeof args.file_path === 'string' ? args.file_path.trim() : ''
        const mediaId = typeof args.media_id === 'string' ? args.media_id.trim() : ''
        const question = typeof args.question === 'string' && args.question.trim().length > 0
          ? args.question.trim()
          : undefined
        if (!filePath && !mediaId) {
          return { status: 'error' as const, error: '请提供 file_path（视频文件路径）或 media_id（如 #12.1）。' }
        }
        try {
          if (mediaId) {
            const im = getContextService<ImRuntimeSubset>(this.ctx, 'im')
            const sessionId = exec.agent?.session.id
            if (im === undefined || sessionId === undefined) {
              return { status: 'error' as const, error: '当前会话不是 IM 会话，无法按 media_id 读取视频。' }
            }
            const chat = resolveImChatForSession(im, sessionId, typeof args.chat === 'string' ? args.chat : undefined)
            if (chat === undefined) {
              return { status: 'error' as const, error: '当前会话没有对应的 IM 聊天权限，无法读取该视频。' }
            }
            const item = await im.media?.readFile?.(chat, mediaId, exec.signal)
            if (item === undefined || item.data === undefined) {
              return {
                status: 'error' as const,
                error: `无法下载视频 ${mediaId}（${item?.skipped ?? 'unavailable'}）。`,
              }
            }
            const displayName = item.file?.attachment?.name ?? item.ref.name ?? `video-${mediaId.replace('#', '')}.mp4`
            const result = await this.analyzeBytes(item.data, displayName, {
              ...(question === undefined ? {} : { question }),
              signal: exec.signal,
            })
            return { status: 'ok' as const, ...result }
          }

          const result = await this.analyzeLocalFile(filePath, {
            ...(question === undefined ? {} : { question }),
            signal: exec.signal,
          })
          return { status: 'ok' as const, ...result }
        } catch (error) {
          if (exec.signal.aborted) throw error
          return {
            status: 'error' as const,
            error: error instanceof Error ? error.message : String(error),
          }
        }
      },
    }))
  }
}
