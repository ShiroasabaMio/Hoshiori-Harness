/**
 * Dedicated auxiliary vision-model analyzer for video contact sheets.
 * Runs strictly on the configured auxiliary provider/model so the main
 * companion model's context is never polluted with video frames.
 * @module @deepseek-ai/dsh-hoshiori-video/analyzer
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { VideoError } from './error.ts'
import type { ContactSheetResult, VideoMetadata } from './ffmpeg.ts'

/** Minimal streaming LLM interface used to invoke the dedicated auxiliary model. */
export interface AuxiliaryLlmStream {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** Route identifying the dedicated auxiliary vision model. */
export interface VideoAnalyzerRoute {
  readonly provider: string
  readonly model: string
}

/** Inputs required to produce textual viewing notes for one video contact sheet. */
export interface AnalyzeContactSheetInput {
  readonly route: VideoAnalyzerRoute
  readonly sheetAttachment: ImageAttachmentRef
  readonly sheet: ContactSheetResult
  readonly meta: VideoMetadata
  readonly fileName: string
  readonly transcript?: string
  readonly question?: string
  readonly maxTokens?: number
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

const VIEWING_NOTES_SYSTEM_PROMPT = [
  '你是专职的视频画面观察员（不负责角色扮演，不要自称猫猫或星瑶）。',
  '你会收到一张按时间先后顺序从左到右、从上到下排列的视频宫格截图（Contact Sheet）、视频基础信息，以及可能附带的音轨语音转写文本。',
  '请输出一份客观、紧凑、有信息量的中文「观影笔记」，方便下游对话助手用自己的人设自然和用户聊这个视频：',
  '1. 概览：一句话概括视频类型/画风/主体内容（例如搞笑二创、生活实拍、游戏剪辑、动漫切片、表情动图等）。',
  '2. 时间线画面：按从早到晚顺序简述关键动作、表情变化、转场或字幕文字（若画面里有清晰字幕/弹幕/标题请准确摘录）。',
  '3. 语音与梗：若附带了音轨转写文本，请结合画面提炼核心台词、笑点、反差或情绪转折；若未提供转写，则不要编造声音或台词。',
  '输出控制在 180~400 字左右，分点清晰，避免废话。',
].join('\n')

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '未知'
  if (sec < 60) return `${sec.toFixed(1)} 秒`
  const mins = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${mins} 分 ${rem} 秒`
}

function resolveStreamableLlm(ctx: Context): AuxiliaryLlmStream | undefined {
  const getter = ctx as { get?: (name: string) => unknown }
  const candidate = typeof getter.get === 'function' ? getter.get('llm') : undefined
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const maybeLlm = candidate as { stream?: unknown }
  return typeof maybeLlm.stream === 'function' ? maybeLlm as AuxiliaryLlmStream : undefined
}

/**
 * Analyze a contact-sheet image through the configured auxiliary vision model.
 * @param ctx - Cordis context providing `llm` (or pass a custom `llmOverride` in tests).
 * @param input - Contact sheet attachment, video metadata, and target auxiliary route.
 * @param llmOverride - Optional streamable LLM implementation for deterministic tests.
 * @returns Concise textual viewing notes ready to hand back to the main companion model.
 * @throws {VideoError} When the auxiliary route is missing, unavailable, or fails.
 */
export async function analyzeContactSheetWithAuxiliaryModel(
  ctx: Context,
  input: AnalyzeContactSheetInput,
  llmOverride?: AuxiliaryLlmStream,
): Promise<string> {
  const provider = input.route.provider.trim()
  const model = input.route.model.trim()
  if (provider.length === 0 || model.length === 0) {
    throw new VideoError(
      '尚未配置独立的视频分析模型（provider / model），请在星瑶大厅「视频理解」中配置。',
      'VIDEO_ANALYZER_NOT_CONFIGURED',
    )
  }

  const llm = llmOverride ?? resolveStreamableLlm(ctx)
  if (llm === undefined) {
    throw new VideoError('当前宿主未挂载 LLM 服务，无法调用独立视频分析模型。', 'VIDEO_ANALYSIS_FAILED')
  }

  const layoutDesc = input.sheet.frameCount === 1
    ? '单张关键帧截图'
    : `${input.sheet.rows} 行 × ${input.sheet.columns} 列宫格图（共 ${input.sheet.frameCount} 帧，按时间从左到右、从上到下均匀采样，约每 ${input.sheet.intervalSec} 秒一帧）`

  const transcriptText = input.transcript?.trim() ?? ''
  const userLines = [
    `文件名：${input.fileName}`,
    `时长：${formatDuration(input.meta.durationSec)}`,
    `分辨率：${input.meta.width > 0 && input.meta.height > 0 ? `${input.meta.width}x${input.meta.height}` : '未知'}`,
    `包含音轨：${input.meta.hasAudio ? (transcriptText ? '是（已提供语音转写）' : '是（当前仅分析画面帧）') : '否'}`,
    `采样方式：${layoutDesc}`,
    ...(transcriptText ? ['', '音轨语音转写稿：', transcriptText.slice(0, 2400)] : []),
    ...(input.question?.trim() ? ['', `重点关注问题：${input.question.trim()}`] : []),
    '',
    '请根据下面这张宫格图（以及上方转写稿，如有）写出客观、细致的观影笔记：',
  ].join('\n')

  const timeoutMs = Math.max(5_000, input.timeoutMs ?? 60_000)
  const controller = new AbortController()
  const onAbort = (): void => {
    controller.abort(input.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
  }
  if (input.signal?.aborted) {
    throw input.signal.reason instanceof Error ? input.signal.reason : new DOMException('Aborted', 'AbortError')
  }
  input.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => {
    controller.abort(new VideoError(`视频分析模型请求超时（${timeoutMs}ms）。`, 'VIDEO_ANALYSIS_FAILED'))
  }, timeoutMs)
  timer.unref()

  try {
    const chunks: string[] = []
    let finishError: string | undefined
    for await (const chunk of llm.stream({
      provider,
      model,
      system: VIEWING_NOTES_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: userLines },
            { type: 'image', attachment: input.sheetAttachment },
          ],
        },
      ],
      maxTokens: input.maxTokens ?? 1024,
      signal: controller.signal,
    })) {
      if (chunk.type === 'text-delta') {
        chunks.push(chunk.text)
      } else if (chunk.type === 'finish') {
        if (chunk.reason.kind === 'error') {
          finishError = chunk.reason.failure.message || '辅助视频模型返回错误。'
          break
        }
        if (chunk.reason.kind === 'aborted') {
          if (input.signal?.aborted) {
            throw input.signal.reason instanceof Error ? input.signal.reason : new DOMException('Aborted', 'AbortError')
          }
          finishError = '辅助视频模型请求已中止。'
          break
        }
      }
    }

    if (finishError !== undefined) {
      throw new VideoError(finishError, 'VIDEO_ANALYSIS_FAILED')
    }
    const text = chunks.join('').trim()
    if (text.length === 0) {
      throw new VideoError('辅助视频模型未返回有效观影笔记。', 'VIDEO_ANALYSIS_FAILED')
    }
    return text
  } catch (error) {
    if (error instanceof VideoError) throw error
    if (input.signal?.aborted) {
      throw input.signal.reason instanceof Error ? input.signal.reason : new DOMException('Aborted', 'AbortError')
    }
    if (controller.signal.aborted && controller.signal.reason instanceof VideoError) {
      throw controller.signal.reason
    }
    throw new VideoError(
      `调用视频分析模型 (${provider}/${model}) 失败：${error instanceof Error ? error.message : String(error)}`,
      'VIDEO_ANALYSIS_FAILED',
      { cause: error },
    )
  } finally {
    clearTimeout(timer)
    input.signal?.removeEventListener('abort', onAbort)
  }
}
