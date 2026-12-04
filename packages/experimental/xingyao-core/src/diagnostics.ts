/**
 * Runtime log collector, token/latency telemetry tracker, and LLM API latency probe
 * for the Xingyao Diagnostics & Logs workbench.
 */

import { appendFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Logger, type Context, type Exporter, type Message } from '@deepseek-ai/cordis'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'

export type RuntimeLogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface RuntimeLogEntry {
  readonly id: number
  readonly time: number
  readonly level: RuntimeLogLevel
  readonly source: string
  readonly text: string
}

export interface RuntimeLogsView {
  readonly entries: readonly RuntimeLogEntry[]
  readonly total: number
  readonly sources: readonly string[]
  readonly levelCounts: Readonly<Record<RuntimeLogLevel, number>>
}

export interface TelemetryCallRecord {
  readonly id: number
  readonly time: number
  readonly sessionId: string
  readonly channel: 'desktop' | 'qq_friend' | 'qq_group'
  readonly provider: string
  readonly model: string
  readonly latencyMs: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly totalTokens: number
}

export interface TelemetryModelSummary {
  readonly provider: string
  readonly model: string
  readonly callCount: number
  readonly avgLatencyMs: number
  readonly minLatencyMs: number
  readonly maxLatencyMs: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly totalTokens: number
  readonly lastCallAt: number
}

export interface TelemetryView {
  readonly totals: {
    readonly callCount: number
    readonly avgLatencyMs: number
    readonly inputTokens: number
    readonly outputTokens: number
    readonly cacheReadTokens: number
    readonly totalTokens: number
  }
  readonly byModel: readonly TelemetryModelSummary[]
  readonly recentCalls: readonly TelemetryCallRecord[]
}

export interface ApiPingTarget {
  readonly provider: string
  readonly model: string
}

export interface ApiPingResult {
  readonly provider: string
  readonly model: string
  readonly ok: boolean
  readonly ttftMs: number | null
  readonly latencyMs: number
  readonly preview: string
  readonly error: string | null
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly checkedAt: number
}

const MAX_LOG_ENTRIES = 1000
const MAX_TELEMETRY_CALLS = 200
const BEARER_RE = /(Bearer\s+)[a-z0-9._~+/=-]{8,}/giu
const SK_RE = /\b(sk-[A-Za-z0-9_-]{12,})\b/gu
const AIZA_RE = /\b(AIza[0-9A-Za-z_-]{16,})\b/gu
const KV_SECRET_RE = /((?:api[_-]?key|access[_-]?token|secret|password)\s*[:=]\s*["']?)([^\s"',;]{6,})/giu

/** Mask obvious tokens or API keys before storing log text in memory. */
export function maskLogSecrets(text: string): string {
  return text
    .replace(BEARER_RE, '$1***')
    .replace(SK_RE, 'sk-***')
    .replace(AIZA_RE, 'AIza***')
    .replace(KV_SECRET_RE, '$1***')
}

function normalizeLevel(type: string): RuntimeLogLevel {
  if (type === 'error') return 'error'
  if (type === 'warn') return 'warn'
  if (type === 'debug') return 'debug'
  return 'info'
}

const SENSITIVE_KEY_RE = /(?:api[_-]?key|access[_-]?token|secret|password|authorization|cookie|token)/iu

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[Object]'
  if (value instanceof Error) return maskLogSecrets(`${value.name}: ${value.message}`)
  if (typeof value === 'string') return maskLogSecrets(value)
  if (Array.isArray(value)) return value.slice(0, 20).map(item => redactValue(item, depth + 1))
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '***' : redactValue(v, depth + 1)
    }
    return out
  }
  return value
}

/** Captures all Cordis runtime logs into a bounded in-memory ring buffer and sanitized local log file. */
export class RuntimeLogCollector implements Exporter {
  readonly colors = false as const
  readonly formatters = {}
  private readonly entries: RuntimeLogEntry[] = []
  private readonly logFilePath: string
  private nextId = 1
  private writeQueue: Promise<void> = Promise.resolve()
  private dirReady = false

  constructor(logFilePath?: string) {
    const baseHome = process.env.DSH_HOME || join(homedir(), '.hoshiori')
    this.logFilePath = logFilePath ?? join(baseHome, 'logs', 'runtime-latest.log')
  }

  private enqueueFileLine(entry: RuntimeLogEntry): void {
    const line = `${new Date(entry.time).toISOString()} ${entry.level.toUpperCase().padEnd(5)} [${entry.source}] ${entry.text}\n`
    this.writeQueue = this.writeQueue
      .then(async () => {
        if (!this.dirReady) {
          await mkdir(join(this.logFilePath, '..'), { recursive: true })
          this.dirReady = true
        }
        try {
          const st = await stat(this.logFilePath)
          if (st.size > 2 * 1024 * 1024) {
            await writeFile(this.logFilePath, line, 'utf8')
            return
          }
        } catch {
          // File does not exist yet
        }
        await appendFile(this.logFilePath, line, 'utf8')
      })
      .catch(() => {})
  }

  export(message: Message): void {
    const sanitizedMessage: Message = Array.isArray(message.args) && message.args.length > 0
      ? { ...message, args: message.args.map(arg => redactValue(arg)) }
      : message
    const formatted = Logger.format(this, sanitizedMessage)
    const entry: RuntimeLogEntry = Object.freeze({
      id: this.nextId++,
      time: typeof message.ts === 'number' && Number.isFinite(message.ts) ? message.ts : Date.now(),
      level: normalizeLevel(message.type),
      source: message.name || 'core',
      text: maskLogSecrets(formatted).slice(0, 4000),
    })
    this.entries.push(entry)
    if (this.entries.length > MAX_LOG_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_LOG_ENTRIES)
    }
    this.enqueueFileLine(entry)
  }

  query(options?: {
    readonly level?: RuntimeLogLevel | 'all' | undefined
    readonly source?: string | undefined
    readonly q?: string | undefined
    readonly limit?: number | undefined
    readonly sinceId?: number | undefined
  }): RuntimeLogsView {
    const levelCounts: Record<RuntimeLogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 }
    const sourceSet = new Set<string>()
    for (const item of this.entries) {
      levelCounts[item.level] += 1
      sourceSet.add(item.source)
    }
    const level = options?.level && options.level !== 'all' ? options.level : undefined
    const source = options?.source?.trim() || undefined
    const q = options?.q?.trim().toLowerCase() || undefined
    const limit = Math.min(Math.max(1, options?.limit ?? 300), MAX_LOG_ENTRIES)
    const sinceId = typeof options?.sinceId === 'number' && Number.isFinite(options.sinceId) && options.sinceId > 0
      ? options.sinceId
      : undefined

    const filtered: RuntimeLogEntry[] = []
    for (let i = this.entries.length - 1; i >= 0 && filtered.length < limit; i -= 1) {
      const item = this.entries[i]
      if (item === undefined) continue
      if (sinceId !== undefined && item.id <= sinceId) break
      if (level !== undefined && item.level !== level) continue
      if (source !== undefined && item.source !== source) continue
      if (q !== undefined && !item.text.toLowerCase().includes(q) && !item.source.toLowerCase().includes(q)) continue
      filtered.push(item)
    }
    return Object.freeze({
      entries: Object.freeze(filtered),
      total: this.entries.length,
      sources: Object.freeze([...sourceSet].sort()),
      levelCounts: Object.freeze(levelCounts),
    })
  }

  clear(): void {
    this.entries.length = 0
  }
}

interface ActiveStepState {
  startedAt: number
  provider: string
  model: string
}

interface MutableModelAggregate {
  provider: string
  model: string
  callCount: number
  totalLatencyMs: number
  minLatencyMs: number
  maxLatencyMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  totalTokens: number
  lastCallAt: number
}

/** Tracks real LLM token usage and per-step response latency across all sessions. */
export class UsageTelemetryTracker {
  private readonly activeSteps = new Map<SessionId, ActiveStepState>()
  private readonly recentCalls: TelemetryCallRecord[] = []
  private readonly byModel = new Map<string, MutableModelAggregate>()
  private nextId = 1

  observeSessionEvent(
    sessionId: SessionId,
    event: SessionEvent,
    channel: 'desktop' | 'qq_friend' | 'qq_group',
    logger?: { info: (fmt: string, ...args: unknown[]) => void },
  ): void {
    if (event.type === 'step/start') {
      const prev = this.activeSteps.get(sessionId)
      this.activeSteps.set(sessionId, {
        startedAt: event.time,
        provider: prev?.provider ?? 'unknown',
        model: prev?.model ?? 'unknown',
      })
      return
    }
    if (event.type === 'request/header') {
      const prev = this.activeSteps.get(sessionId)
      this.activeSteps.set(sessionId, {
        startedAt: prev?.startedAt ?? event.time,
        provider: event.data.header.config.provider,
        model: event.data.header.config.model,
      })
      return
    }
    if (event.type === 'assistant/message') {
      const step = this.activeSteps.get(sessionId)
      const provider = step?.provider ?? 'unknown'
      const model = step?.model ?? 'unknown'
      const latencyMs = step !== undefined ? Math.max(0, Math.round(event.time - step.startedAt)) : 0
      const usage = event.data.usage
      const inputTokens = usage?.inputTokens ?? 0
      const outputTokens = usage?.outputTokens ?? 0
      const cacheReadTokens = usage?.cacheReadTokens ?? 0
      const totalTokens = usage?.totalTokens ?? (inputTokens + outputTokens)

      const record: TelemetryCallRecord = Object.freeze({
        id: this.nextId++,
        time: event.time,
        sessionId: String(sessionId),
        channel,
        provider,
        model,
        latencyMs,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        totalTokens,
      })
      this.recentCalls.unshift(record)
      if (this.recentCalls.length > MAX_TELEMETRY_CALLS) {
        this.recentCalls.length = MAX_TELEMETRY_CALLS
      }

      const key = `${provider}::${model}`
      const agg = this.byModel.get(key)
      if (agg === undefined) {
        this.byModel.set(key, {
          provider,
          model,
          callCount: 1,
          totalLatencyMs: latencyMs,
          minLatencyMs: latencyMs,
          maxLatencyMs: latencyMs,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          totalTokens,
          lastCallAt: event.time,
        })
      } else {
        agg.callCount += 1
        agg.totalLatencyMs += latencyMs
        agg.minLatencyMs = Math.min(agg.minLatencyMs, latencyMs)
        agg.maxLatencyMs = Math.max(agg.maxLatencyMs, latencyMs)
        agg.inputTokens += inputTokens
        agg.outputTokens += outputTokens
        agg.cacheReadTokens += cacheReadTokens
        agg.totalTokens += totalTokens
        agg.lastCallAt = Math.max(agg.lastCallAt, event.time)
      }

      logger?.info(
        'LLM reply [%s] %s/%s · %dms · in=%d out=%d cache=%d total=%d',
        channel,
        provider,
        model,
        latencyMs,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        totalTokens,
      )
    }
  }

  disposeSession(sessionId: SessionId): void {
    this.activeSteps.delete(sessionId)
  }

  snapshot(): TelemetryView {
    let callCount = 0
    let totalLatencyMs = 0
    let inputTokens = 0
    let outputTokens = 0
    let cacheReadTokens = 0
    let totalTokens = 0
    const models: TelemetryModelSummary[] = []
    for (const agg of this.byModel.values()) {
      callCount += agg.callCount
      totalLatencyMs += agg.totalLatencyMs
      inputTokens += agg.inputTokens
      outputTokens += agg.outputTokens
      cacheReadTokens += agg.cacheReadTokens
      totalTokens += agg.totalTokens
      models.push(Object.freeze({
        provider: agg.provider,
        model: agg.model,
        callCount: agg.callCount,
        avgLatencyMs: Math.round(agg.totalLatencyMs / Math.max(1, agg.callCount)),
        minLatencyMs: agg.minLatencyMs,
        maxLatencyMs: agg.maxLatencyMs,
        inputTokens: agg.inputTokens,
        outputTokens: agg.outputTokens,
        cacheReadTokens: agg.cacheReadTokens,
        totalTokens: agg.totalTokens,
        lastCallAt: agg.lastCallAt,
      }))
    }
    models.sort((a, b) => b.lastCallAt - a.lastCallAt)
    return Object.freeze({
      totals: Object.freeze({
        callCount,
        avgLatencyMs: callCount > 0 ? Math.round(totalLatencyMs / callCount) : 0,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        totalTokens,
      }),
      byModel: Object.freeze(models),
      recentCalls: Object.freeze([...this.recentCalls]),
    })
  }

  clear(): void {
    this.recentCalls.length = 0
    this.byModel.clear()
  }
}

interface StreamableLlm {
  stream(options: {
    provider: string
    model: string
    messages: Array<{ role: 'user'; content: Array<{ type: 'text'; text: string }> }>
    maxTokens?: number
    signal?: AbortSignal
  }): AsyncIterable<{
    type: string
    text?: string
    usage?: { inputTokens?: number; outputTokens?: number }
    reason?: { kind?: string; failure?: { message?: string; code?: string } }
  }>
}

/** Probe a single LLM provider/model endpoint for TTFT and total latency using official StreamChunk protocol. */
export async function pingLlmTarget(
  ctx: Context,
  target: ApiPingTarget,
  timeoutMs = 15_000,
): Promise<ApiPingResult> {
  const checkedAt = Date.now()
  const started = performance.now()
  const getter = ctx as unknown as { get?: (name: string) => unknown }
  const candidate = getter.get?.('llm')
  const llm = typeof candidate === 'object' && candidate !== null && typeof (candidate as { stream?: unknown }).stream === 'function'
    ? candidate as StreamableLlm
    : undefined

  if (llm === undefined) {
    return Object.freeze({
      provider: target.provider,
      model: target.model,
      ok: false,
      ttftMs: null,
      latencyMs: Math.round(performance.now() - started),
      preview: '',
      error: '当前 Core 未挂载 LLM 服务。',
      inputTokens: null,
      outputTokens: null,
      checkedAt,
    })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort(new Error(`请求超时（>${Math.round(timeoutMs / 1000)}s）`)) }, timeoutMs)
  let ttftMs: number | null = null
  const chunks: string[] = []
  let inputTokens: number | null = null
  let outputTokens: number | null = null
  let streamError: string | null = null

  try {
    for await (const chunk of llm.stream({
      provider: target.provider,
      model: target.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK.' }] }],
      maxTokens: 16,
      signal: controller.signal,
    })) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string' && chunk.text.length > 0) {
        if (ttftMs === null) ttftMs = Math.round(performance.now() - started)
        chunks.push(chunk.text)
      } else if (chunk.type === 'usage' && chunk.usage !== undefined) {
        if (typeof chunk.usage.inputTokens === 'number') inputTokens = chunk.usage.inputTokens
        if (typeof chunk.usage.outputTokens === 'number') outputTokens = chunk.usage.outputTokens
      } else if (chunk.type === 'finish') {
        const kind = chunk.reason?.kind
        if (kind === 'error' || kind === 'aborted') {
          const msg = chunk.reason?.failure?.message || (kind === 'aborted' ? '请求被取消或超时' : '模型流返回错误结束')
          streamError = maskLogSecrets(msg).slice(0, 240)
        }
      }
    }
    const latencyMs = Math.round(performance.now() - started)
    if (streamError !== null || controller.signal.aborted) {
      return Object.freeze({
        provider: target.provider,
        model: target.model,
        ok: false,
        ttftMs,
        latencyMs,
        preview: '',
        error: streamError ?? '请求超时或已取消',
        inputTokens,
        outputTokens,
        checkedAt,
      })
    }
    return Object.freeze({
      provider: target.provider,
      model: target.model,
      ok: true,
      ttftMs,
      latencyMs,
      preview: chunks.join('').trim().slice(0, 60) || '(空响应)',
      error: null,
      inputTokens,
      outputTokens,
      checkedAt,
    })
  } catch (error: unknown) {
    const latencyMs = Math.round(performance.now() - started)
    const msg = error instanceof Error ? error.message : String(error)
    return Object.freeze({
      provider: target.provider,
      model: target.model,
      ok: false,
      ttftMs,
      latencyMs,
      preview: '',
      error: maskLogSecrets(msg).slice(0, 240),
      inputTokens,
      outputTokens,
      checkedAt,
    })
  } finally {
    clearTimeout(timer)
  }
}
