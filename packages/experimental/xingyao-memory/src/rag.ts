/**
 * Hybrid RAG engine for Xingyao Memory:
 * - Zero-dependency Chinese + English lexical BM25/n-gram scorer (always active, 0ms latency)
 * - Optional Embedding client supporting Voyage AI, OpenAI-compatible, and Google Gemini
 * - Content-hashed local vector cache so each memory is embedded at most once
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { MemoryId, MemoryRecord } from './types.ts'

export type EmbeddingProviderKind = 'none' | 'voyage' | 'openai' | 'gemini'

export const ragConfigFields = z.strictObject({
  lexicalEnabled: z.boolean().default(true),
  embeddingProvider: z.enum(['none', 'voyage', 'openai', 'gemini']).default('none'),
  embeddingBaseUrl: z.string().trim().max(512).default(''),
  embeddingModel: z.string().trim().max(128).default(''),
  embeddingApiKeyEnv: z.string().trim().max(128).default(''),
  embeddingApiKey: z.string().trim().max(512).default(''),
  clearApiKey: z.boolean().optional(),
  vectorWeight: z.number().min(0).max(1).default(0.6),
  lexicalWeight: z.number().min(0).max(1).default(0.25),
})

const persistedRagConfigSchema = z.strictObject({
  lexicalEnabled: z.boolean().default(true),
  embeddingProvider: z.enum(['none', 'voyage', 'openai', 'gemini']).default('none'),
  embeddingBaseUrl: z.string().trim().max(512).default(''),
  embeddingModel: z.string().trim().max(128).default(''),
  embeddingApiKeyEnv: z.string().trim().max(128).default(''),
  vectorWeight: z.number().min(0).max(1).default(0.6),
  lexicalWeight: z.number().min(0).max(1).default(0.25),
})

export type XingyaoRagConfig = z.infer<typeof ragConfigFields>
export const ragConfigPatchSchema = z.strictObject({
  lexicalEnabled: z.boolean().optional(),
  embeddingProvider: z.enum(['none', 'voyage', 'openai', 'gemini']).optional(),
  embeddingBaseUrl: z.string().trim().max(512).optional(),
  embeddingModel: z.string().trim().max(128).optional(),
  embeddingApiKeyEnv: z.string().trim().max(128).optional(),
  embeddingApiKey: z.string().trim().max(512).optional(),
  clearApiKey: z.boolean().optional(),
  vectorWeight: z.number().min(0).max(1).optional(),
  lexicalWeight: z.number().min(0).max(1).optional(),
})
export type XingyaoRagConfigPatch = z.infer<typeof ragConfigPatchSchema>

export interface XingyaoRagPublicConfig {
  readonly lexicalEnabled: boolean
  readonly embeddingProvider: EmbeddingProviderKind
  readonly embeddingBaseUrl: string
  readonly embeddingModel: string
  readonly embeddingApiKeyEnv: string
  readonly hasApiKey: boolean
  readonly apiKeyHint: string
  readonly vectorWeight: number
  readonly lexicalWeight: number
}

export interface XingyaoRagStatus {
  readonly config: XingyaoRagPublicConfig
  readonly stats: {
    readonly totalMemories: number
    readonly indexedCount: number
    readonly vectorDim: number | null
    readonly lastIndexedAt: number | null
  }
}

export interface XingyaoRagTestResult {
  readonly ok: boolean
  readonly provider: EmbeddingProviderKind
  readonly model: string
  readonly latencyMs: number
  readonly dimensions: number | null
  readonly error: string | null
}

interface VectorCacheEntry {
  readonly hash: string
  readonly modelKey: string
  readonly vector: readonly number[]
  readonly updatedAt: number
}

interface VectorCacheFile {
  readonly version: 1
  readonly entries: Record<string, VectorCacheEntry>
}

const DEFAULT_ENDPOINTS: Readonly<Record<Exclude<EmbeddingProviderKind, 'none'>, { baseUrl: string; model: string; env: string }>> = {
  voyage: {
    baseUrl: 'https://api.voyageai.com/v1/embeddings',
    model: 'voyage-3.5-lite',
    env: 'VOYAGE_API_KEY',
  },
  openai: {
    baseUrl: 'https://api.siliconflow.cn/v1/embeddings',
    model: 'BAAI/bge-m3',
    env: 'OPENAI_API_KEY',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-embedding-001',
    env: 'GOOGLEGEMINI_API_KEY',
  },
}

/** Tokenize mixed Chinese/English text into normalized terms + CJK bigrams for BM25-style matching. */
export function tokenizeHybrid(text: string): string[] {
  const clean = text.toLowerCase().replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, ' ').trim()
  if (!clean) return []
  const tokens: string[] = []
  for (const part of clean.split(/\s+/u)) {
    if (!part) continue
    if (/^[\u4e00-\u9fff]+$/u.test(part)) {
      if (part.length === 1) {
        tokens.push(part)
      } else {
        for (let i = 0; i < part.length - 1; i += 1) {
          tokens.push(part.slice(i, i + 2))
        }
        if (part.length <= 4) tokens.push(part)
      }
    } else if (/[\u4e00-\u9fff]/u.test(part)) {
      const cjkRuns = part.match(/[\u4e00-\u9fff]+/gu) ?? []
      const latinRuns = part.match(/[a-z0-9]+/gu) ?? []
      for (const word of latinRuns) {
        if (word.length >= 2) tokens.push(word)
      }
      for (const run of cjkRuns) {
        if (run.length === 1) tokens.push(run)
        else {
          for (let i = 0; i < run.length - 1; i += 1) tokens.push(run.slice(i, i + 2))
        }
      }
    } else if (part.length >= 2) {
      tokens.push(part)
    }
  }
  return tokens
}

/** Compute normalized lexical relevance in [0, 1] between a query and a memory record. */
export function scoreLexicalRelevance(queryTokens: readonly string[], record: MemoryRecord): number {
  if (queryTokens.length === 0) return 0
  const docTokens = new Set(tokenizeHybrid(`${record.content} ${record.tags.join(' ')}`))
  if (docTokens.size === 0) return 0
  const uniqueQuery = new Set(queryTokens)
  let hits = 0
  for (const token of uniqueQuery) {
    if (docTokens.has(token)) hits += 1
  }
  if (hits === 0) return 0
  // Saturating recall score: matching 4+ distinct query terms approaches 1.0
  const ratio = hits / uniqueQuery.size
  const coverage = Math.min(1, hits / 4)
  return Math.min(1, ratio * 0.65 + coverage * 0.35)
}

/** Compute cosine similarity clamped to [0, 1]. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i] ?? 0
    const vb = b[i] ?? 0
    dot += va * vb
    normA += va * va
    normB += vb * vb
  }
  if (normA <= 0 || normB <= 0) return 0
  return Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))))
}

function contentHash(record: Pick<MemoryRecord, 'content' | 'tags'>): string {
  return createHash('sha256')
    .update(`${record.content}\n${record.tags.join(',')}`)
    .digest('hex')
    .slice(0, 24)
}

function maskApiKey(raw: string, envName: string): { hasApiKey: boolean; hint: string } {
  if (raw.trim().length > 0) {
    const trimmed = raw.trim()
    const tail = trimmed.length > 6 ? trimmed.slice(-4) : '***'
    return { hasApiKey: true, hint: `直接填写 (…${tail})` }
  }
  if (envName.trim().length > 0) {
    const envVal = process.env[envName.trim()]
    return {
      hasApiKey: Boolean(envVal && envVal.trim().length > 0),
      hint: envVal ? `环境变量 ${envName.trim()}（已就绪）` : `环境变量 ${envName.trim()}（未检测到）`,
    }
  }
  return { hasApiKey: false, hint: '未配置' }
}

function normalizeEndpointKey(provider: EmbeddingProviderKind, rawBaseUrl: string): string {
  if (provider === 'none') return 'none'
  const effective = rawBaseUrl.trim() || DEFAULT_ENDPOINTS[provider].baseUrl
  try {
    const parsed = new URL(effective)
    return `${provider}::${parsed.origin.toLowerCase()}${parsed.pathname.replace(/\/+$/u, '')}`
  } catch {
    return `${provider}::${effective.replace(/\/+$/u, '').toLowerCase()}`
  }
}

/** Manages RAG config, endpoint-scoped credentials, local vector cache, and embedding HTTP calls. */
export class XingyaoRagEngine {
  private config: XingyaoRagConfig = ragConfigFields.parse({})
  private boundSecret: { bindingKey: string; apiKey: string } | null = null
  private readonly vectors = new Map<string, VectorCacheEntry>()
  private readonly removedVersions = new Map<string, number>()
  private readonly queryVectorCache = new Map<string, { vector: readonly number[]; cachedAt: number }>()
  private readonly inFlightQueries = new Map<string, Promise<void>>()
  private readonly configPath: string
  private readonly secretPath: string
  private readonly cachePath: string
  private lastIndexedAt: number | null = null

  constructor(storageDir?: string) {
    const root = storageDir ?? join(process.env.DSH_HOME || join(homedir(), '.hoshiori'), 'storages')
    this.configPath = join(root, 'xingyao_memory_rag_config.json')
    this.secretPath = join(root, '.xingyao_memory_rag_secret.json')
    this.cachePath = join(root, 'xingyao_memory_vectors.json')
  }

  async load(): Promise<void> {
    let migratedPlaintext = false
    try {
      const raw = await readFile(this.configPath, 'utf8')
      const rawObj = JSON.parse(raw) as Record<string, unknown>
      const parsed = ragConfigFields.safeParse(rawObj)
      if (parsed.success) {
        const legacyKey = parsed.data.embeddingApiKey.trim()
        this.config = { ...parsed.data, embeddingApiKey: '' }
        if (legacyKey.length > 0 && parsed.data.embeddingProvider !== 'none') {
          this.boundSecret = {
            bindingKey: normalizeEndpointKey(parsed.data.embeddingProvider, parsed.data.embeddingBaseUrl),
            apiKey: legacyKey,
          }
          migratedPlaintext = true
        }
      }
    } catch {
      // No saved RAG config yet; use defaults.
    }
    if (!migratedPlaintext) {
      try {
        const rawSec = await readFile(this.secretPath, 'utf8')
        const parsedSec = JSON.parse(rawSec) as { bindingKey?: unknown; apiKey?: unknown }
        if (typeof parsedSec.bindingKey === 'string' && typeof parsedSec.apiKey === 'string' && parsedSec.apiKey.length > 0) {
          this.boundSecret = { bindingKey: parsedSec.bindingKey, apiKey: parsedSec.apiKey }
        }
      } catch {
        // No bound secret file yet.
      }
    } else {
      await this.persistSecret().catch(() => {})
      await this.persistConfig().catch(() => {})
    }
    try {
      const raw = await readFile(this.cachePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<VectorCacheFile>
      if (parsed.entries && typeof parsed.entries === 'object') {
        for (const [id, entry] of Object.entries(parsed.entries)) {
          if (Array.isArray(entry.vector) && entry.vector.length > 0) {
            this.vectors.set(id, entry)
            if (this.lastIndexedAt === null || entry.updatedAt > this.lastIndexedAt) {
              this.lastIndexedAt = entry.updatedAt
            }
          }
        }
      }
    } catch {
      // No saved vector cache yet.
    }
  }

  private async persistConfig(): Promise<void> {
    await mkdir(dirname(this.configPath), { recursive: true })
    const safeConfig = persistedRagConfigSchema.parse({
      lexicalEnabled: this.config.lexicalEnabled,
      embeddingProvider: this.config.embeddingProvider,
      embeddingBaseUrl: this.config.embeddingBaseUrl,
      embeddingModel: this.config.embeddingModel,
      embeddingApiKeyEnv: this.config.embeddingApiKeyEnv,
      vectorWeight: this.config.vectorWeight,
      lexicalWeight: this.config.lexicalWeight,
    })
    await writeFile(this.configPath, JSON.stringify(safeConfig, null, 2), 'utf8')
  }

  private async persistSecret(): Promise<void> {
    await mkdir(dirname(this.secretPath), { recursive: true })
    if (this.boundSecret === null) {
      await writeFile(this.secretPath, JSON.stringify({ bindingKey: '', apiKey: '' }), { encoding: 'utf8', mode: 0o600 })
      return
    }
    await writeFile(this.secretPath, JSON.stringify(this.boundSecret), { encoding: 'utf8', mode: 0o600 })
  }

  private activeBoundKey(): string {
    if (this.boundSecret === null || this.config.embeddingProvider === 'none') return ''
    const currentBinding = normalizeEndpointKey(this.config.embeddingProvider, this.config.embeddingBaseUrl)
    return this.boundSecret.bindingKey === currentBinding ? this.boundSecret.apiKey : ''
  }

  private async persistVectors(): Promise<void> {
    await mkdir(dirname(this.cachePath), { recursive: true })
    const payload: VectorCacheFile = {
      version: 1,
      entries: Object.fromEntries(this.vectors.entries()),
    }
    await writeFile(this.cachePath, JSON.stringify(payload), 'utf8')
  }

  getConfig(): XingyaoRagConfig {
    return Object.freeze({ ...this.config })
  }

  getPublicStatus(records: readonly MemoryRecord[]): XingyaoRagStatus {
    const modelKey = this.currentModelKey()
    let indexedCount = 0
    let vectorDim: number | null = null
    for (const record of records) {
      if (record.archived) continue
      const entry = this.vectors.get(record.id)
      if (entry && entry.modelKey === modelKey && entry.hash === contentHash(record)) {
        indexedCount += 1
        if (vectorDim === null) vectorDim = entry.vector.length
      }
    }
    const { hasApiKey, hint } = maskApiKey(this.activeBoundKey(), this.effectiveApiKeyEnv())
    return Object.freeze({
      config: Object.freeze({
        lexicalEnabled: this.config.lexicalEnabled,
        embeddingProvider: this.config.embeddingProvider,
        embeddingBaseUrl: this.effectiveBaseUrl(),
        embeddingModel: this.effectiveModel(),
        embeddingApiKeyEnv: this.effectiveApiKeyEnv(),
        hasApiKey,
        apiKeyHint: hint,
        vectorWeight: this.config.vectorWeight,
        lexicalWeight: this.config.lexicalWeight,
      }),
      stats: Object.freeze({
        totalMemories: records.filter(r => !r.archived).length,
        indexedCount,
        vectorDim,
        lastIndexedAt: this.lastIndexedAt,
      }),
    })
  }

  async updateConfig(patch: XingyaoRagConfigPatch): Promise<XingyaoRagConfig> {
    const clean = ragConfigPatchSchema.parse(patch)
    const prevBinding = normalizeEndpointKey(this.config.embeddingProvider, this.config.embeddingBaseUrl)
    const nextProvider = clean.embeddingProvider ?? this.config.embeddingProvider
    const nextBaseUrl = clean.embeddingBaseUrl ?? this.config.embeddingBaseUrl
    const nextBinding = normalizeEndpointKey(nextProvider, nextBaseUrl)
    const endpointChanged = prevBinding !== nextBinding

    const nextEnvName = clean.embeddingApiKeyEnv !== undefined
      ? clean.embeddingApiKeyEnv
      : endpointChanged
        ? ''
        : this.config.embeddingApiKeyEnv
    const next: XingyaoRagConfig = {
      lexicalEnabled: clean.lexicalEnabled ?? this.config.lexicalEnabled,
      embeddingProvider: nextProvider,
      embeddingBaseUrl: nextBaseUrl,
      embeddingModel: clean.embeddingModel ?? this.config.embeddingModel,
      embeddingApiKeyEnv: nextEnvName,
      embeddingApiKey: '',
      vectorWeight: clean.vectorWeight ?? this.config.vectorWeight,
      lexicalWeight: clean.lexicalWeight ?? this.config.lexicalWeight,
    }
    this.config = ragConfigFields.parse(next)

    const suppliedKey = clean.embeddingApiKey?.trim() ?? ''
    if (nextProvider === 'none' || clean.clearApiKey === true) {
      this.boundSecret = null
    } else if (suppliedKey.length > 0) {
      this.boundSecret = { bindingKey: nextBinding, apiKey: suppliedKey }
    } else if (endpointChanged) {
      // Never carry an old direct API key across provider or endpoint changes!
      this.boundSecret = null
    }

    await this.persistSecret()
    await this.persistConfig()
    return this.getConfig()
  }

  private effectiveBaseUrl(): string {
    if (this.config.embeddingProvider === 'none') return ''
    return this.config.embeddingBaseUrl.trim() || DEFAULT_ENDPOINTS[this.config.embeddingProvider].baseUrl
  }

  private effectiveModel(): string {
    if (this.config.embeddingProvider === 'none') return ''
    return this.config.embeddingModel.trim() || DEFAULT_ENDPOINTS[this.config.embeddingProvider].model
  }

  private effectiveApiKeyEnv(): string {
    if (this.config.embeddingProvider === 'none') return ''
    const explicit = this.config.embeddingApiKeyEnv.trim()
    if (explicit.length > 0) return explicit
    const isCustomEndpoint = this.config.embeddingBaseUrl.trim().length > 0
      && normalizeEndpointKey(this.config.embeddingProvider, this.config.embeddingBaseUrl)
        !== normalizeEndpointKey(this.config.embeddingProvider, '')
    if (isCustomEndpoint) return ''
    return DEFAULT_ENDPOINTS[this.config.embeddingProvider].env
  }

  private resolveApiKey(): string | undefined {
    const bound = this.activeBoundKey()
    if (bound.length > 0) return bound
    const envName = this.effectiveApiKeyEnv()
    const fromEnv = envName ? process.env[envName]?.trim() : undefined
    return fromEnv && fromEnv.length > 0 ? fromEnv : undefined
  }

  private currentModelKey(): string {
    const endpoint = normalizeEndpointKey(this.config.embeddingProvider, this.config.embeddingBaseUrl)
    return `${endpoint}:${this.effectiveModel()}`
  }

  isEmbeddingReady(): boolean {
    return this.config.embeddingProvider !== 'none' && this.resolveApiKey() !== undefined
  }

  /** Fetch embedding vectors for a batch of texts, with automatic 429/503 rate-limit backoff retry. */
  async embedBatch(
    texts: readonly string[],
    inputType: 'document' | 'query' = 'document',
    timeoutMs = 30_000,
  ): Promise<readonly (readonly number[])[]> {
    if (texts.length === 0) return []
    const provider = this.config.embeddingProvider
    if (provider === 'none') throw new Error('尚未启用向量模型。')
    const apiKey = this.resolveApiKey()
    if (!apiKey) throw new Error(`未找到可用的向量 API Key（环境变量 ${this.effectiveApiKeyEnv()} 未设置）。`)
    const model = this.effectiveModel()
    const baseUrl = this.effectiveBaseUrl()

    const parseRetryAfterMs = (header: string | null, attempt: number): number => {
      if (header !== null) {
        const secs = Number(header.trim())
        if (Number.isFinite(secs) && secs > 0) return Math.min(60_000, Math.ceil(secs * 1000) + 250)
        const targetMs = Date.parse(header)
        if (Number.isFinite(targetMs) && targetMs > Date.now()) {
          return Math.min(60_000, targetMs - Date.now() + 250)
        }
      }
      if (provider === 'voyage') return Math.min(30_000, 21_000 + attempt * 2_000)
      return Math.min(30_000, 3_000 * (2 ** attempt))
    }

    const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

    const runOnce = async (): Promise<Response> => {
      const signal = AbortSignal.timeout(timeoutMs)
      if (provider === 'gemini') {
        const normalizedBase = baseUrl.replace(/\/+$/u, '')
        const modelPath = model.startsWith('models/') ? model : `models/${model}`
        const taskType = inputType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT'
        if (texts.length === 1) {
          const url = `${normalizedBase}/${modelPath}:embedContent?key=${encodeURIComponent(apiKey)}`
          return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: modelPath,
              content: { parts: [{ text: texts[0] }] },
              taskType,
            }),
            signal,
          })
        }
        const url = `${normalizedBase}/${modelPath}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`
        return fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requests: texts.map(text => ({
              model: modelPath,
              content: { parts: [{ text }] },
              taskType,
            })),
          }),
          signal,
        })
      }

      const normalizedBase = baseUrl.replace(/\/+$/u, '')
      const endpoint = normalizedBase.endsWith('/embeddings')
        ? normalizedBase
        : `${normalizedBase}/embeddings`
      const payload: Record<string, unknown> = provider === 'voyage'
        ? { model, input: [...texts], input_type: inputType }
        : { model, input: texts.length === 1 ? texts[0] : [...texts] }
      return fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal,
      })
    }

    const maxAttempts = 5
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const res = await runOnce()
      if ((res.status === 429 || res.status === 503) && attempt + 1 < maxAttempts) {
        const waitMs = parseRetryAfterMs(res.headers.get('retry-after'), attempt)
        await res.text().catch(() => '')
        await sleep(waitMs)
        continue
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        const label = provider === 'gemini' ? 'Gemini' : provider
        throw new Error(`${label} Embedding HTTP ${res.status}: ${body.slice(0, 160)}`)
      }
      if (provider === 'gemini') {
        if (texts.length === 1) {
          const data = await res.json() as { embedding?: { values?: number[] } }
          const values = data.embedding?.values
          if (!Array.isArray(values) || values.length === 0) throw new Error('Gemini Embedding 返回了空向量。')
          return [values]
        }
        const data = await res.json() as { embeddings?: Array<{ values?: number[] }> }
        const list = data.embeddings
        if (!Array.isArray(list) || list.length !== texts.length) {
          throw new Error('Gemini Batch Embedding 返回数量不匹配。')
        }
        return list.map((item) => {
          if (!Array.isArray(item.values) || item.values.length === 0) {
            throw new Error('Gemini Batch Embedding 返回了空向量。')
          }
          return item.values
        })
      }
      const data = await res.json() as { data?: Array<{ index?: number; embedding?: number[] }> }
      const list = data.data
      if (!Array.isArray(list) || list.length !== texts.length) {
        throw new Error(`${provider} Embedding 返回数量不匹配。`)
      }
      const ordered = [...list].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      return ordered.map((item) => {
        if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
          throw new Error(`${provider} Embedding 返回了空向量。`)
        }
        return item.embedding
      })
    }
    throw new Error(`${provider} Embedding 触发速率限制，多次重试后仍失败。`)
  }

  /** Fetch an embedding vector for a single string using the configured provider. */
  async embedText(text: string, inputType: 'document' | 'query' = 'document', timeoutMs = 10_000): Promise<readonly number[]> {
    const [vec] = await this.embedBatch([text], inputType, timeoutMs)
    if (vec === undefined) throw new Error('Embedding 返回了空向量。')
    return vec
  }

  /** Test the currently configured embedding provider & model. */
  async testConnection(): Promise<XingyaoRagTestResult> {
    const started = performance.now()
    const provider = this.config.embeddingProvider
    const model = this.effectiveModel()
    try {
      const vec = await this.embedText('星瑶记忆语义检索连通性测试', 'query', 12_000)
      return Object.freeze({
        ok: true,
        provider,
        model,
        latencyMs: Math.round(performance.now() - started),
        dimensions: vec.length,
        error: null,
      })
    } catch (error) {
      return Object.freeze({
        ok: false,
        provider,
        model,
        latencyMs: Math.round(performance.now() - started),
        dimensions: null,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /** Embed and cache a single memory record if missing or stale. */
  async indexRecord(record: MemoryRecord): Promise<boolean> {
    const expired = record.expiresAt != null && record.expiresAt <= Date.now()
    if (!this.isEmbeddingReady() || record.archived || record.forgotten || expired) return false
    const hash = contentHash(record)
    const modelKey = this.currentModelKey()
    const existing = this.vectors.get(record.id)
    if (existing && existing.hash === hash && existing.modelKey === modelKey) return false
    const revBefore = this.removedVersions.get(record.id) ?? 0
    const vector = await this.embedText(`${record.content}${record.tags.length > 0 ? ` [${record.tags.join(', ')}]` : ''}`, 'document')
    // M04: Abort write if the record was forgotten/removed or the active model changed while embedding was in flight.
    if ((this.removedVersions.get(record.id) ?? 0) !== revBefore || this.currentModelKey() !== modelKey) {
      return false
    }
    const now = Date.now()
    this.vectors.set(record.id, { hash, modelKey, vector, updatedAt: now })
    this.lastIndexedAt = now
    await this.persistVectors()
    return true
  }

  /** Rebuild/backfill vectors for all active memories in rate-limit-friendly batches with per-batch persistence. */
  async reindexAll(records: readonly MemoryRecord[]): Promise<{ indexed: number; skipped: number; failed: number }> {
    if (!this.isEmbeddingReady()) throw new Error('尚未启用向量模型或缺少可用的 API Key。')
    const modelKey = this.currentModelKey()
    let indexed = 0
    let skipped = 0
    let failed = 0
    const pending: Array<{ record: MemoryRecord; hash: string; text: string; revBefore: number }> = []
    const nowStart = Date.now()
    for (const record of records) {
      if (record.archived || record.forgotten || (record.expiresAt != null && record.expiresAt <= nowStart)) continue
      const hash = contentHash(record)
      const existing = this.vectors.get(record.id)
      if (existing && existing.hash === hash && existing.modelKey === modelKey) {
        skipped += 1
        continue
      }
      pending.push({
        record,
        hash,
        text: `${record.content}${record.tags.length > 0 ? ` [${record.tags.join(', ')}]` : ''}`,
        revBefore: this.removedVersions.get(record.id) ?? 0,
      })
    }

    const batchSize = 32
    for (let offset = 0; offset < pending.length; offset += batchSize) {
      if (this.currentModelKey() !== modelKey) break
      const batch = pending.slice(offset, offset + batchSize)
      let batchIndexed = 0
      try {
        const vectors = await this.embedBatch(batch.map(item => item.text), 'document', 45_000)
        const now = Date.now()
        for (let i = 0; i < batch.length; i += 1) {
          const item = batch[i]
          const vector = vectors[i]
          if (item === undefined || vector === undefined) {
            failed += 1
            continue
          }
          if ((this.removedVersions.get(item.record.id) ?? 0) !== item.revBefore || this.currentModelKey() !== modelKey) {
            continue
          }
          this.vectors.set(item.record.id, { hash: item.hash, modelKey, vector, updatedAt: now })
          this.lastIndexedAt = now
          indexed += 1
          batchIndexed += 1
        }
      } catch {
        failed += batch.length
      }
      if (batchIndexed > 0) {
        await this.persistVectors()
      }
      if (offset + batchSize < pending.length) {
        await new Promise<void>((resolve) => { setTimeout(resolve, 250) })
      }
    }
    return { indexed, skipped, failed }
  }

  /** Remove deleted memory's cached vector and bump tombstone version to cancel in-flight writes. */
  async removeVector(id: MemoryId): Promise<void> {
    this.removedVersions.set(id, (this.removedVersions.get(id) ?? 0) + 1)
    if (this.vectors.delete(id)) {
      await this.persistVectors().catch(() => {})
    }
  }

  /** Get cached vector for a memory record matching the active embedding model. */
  getMemoryVector(record: MemoryRecord): readonly number[] | undefined {
    if (this.config.embeddingProvider === 'none') return undefined
    const entry = this.vectors.get(record.id)
    if (!entry || entry.modelKey !== this.currentModelKey() || entry.hash !== contentHash(record)) return undefined
    return entry.vector
  }

  /** Synchronously read a recently cached query vector (if warmed up). */
  getCachedQueryVector(queryText: string): readonly number[] | undefined {
    if (this.config.embeddingProvider === 'none') return undefined
    const key = `${this.currentModelKey()}:${queryText.trim().slice(0, 200)}`
    const cached = this.queryVectorCache.get(key)
    if (!cached) return undefined
    if (Date.now() - cached.cachedAt > 5 * 60 * 1000) {
      this.queryVectorCache.delete(key)
      return undefined
    }
    return cached.vector
  }

  /** Asynchronously warm the query vector cache for upcoming recall turns. */
  warmQueryVector(queryText: string): Promise<void> {
    const trimmed = queryText.trim().slice(0, 200)
    if (!trimmed || !this.isEmbeddingReady()) return Promise.resolve()
    const key = `${this.currentModelKey()}:${trimmed}`
    if (this.queryVectorCache.has(key)) return Promise.resolve()
    const existing = this.inFlightQueries.get(key)
    if (existing !== undefined) return existing
    const task = this.embedText(trimmed, 'query', 6_000).then((vector) => {
      this.queryVectorCache.set(key, { vector, cachedAt: Date.now() })
      if (this.queryVectorCache.size > 64) {
        const oldest = this.queryVectorCache.keys().next()
        if (!oldest.done) this.queryVectorCache.delete(oldest.value)
      }
    }).catch(() => {}).finally(() => {
      this.inFlightQueries.delete(key)
    })
    this.inFlightQueries.set(key, task)
    return task
  }
}
