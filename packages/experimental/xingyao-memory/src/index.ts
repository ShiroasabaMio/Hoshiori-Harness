/** Cordis service for durable Xingyao memory and post-turn extraction. */

import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SubjectSnapshot, TurnCompletedSummary } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { DomainError, type KvTable } from '@deepseek-ai/dsh-storage-domain'
import { registerXingyaoMemoryApi } from './api.ts'
import {
  idempotentMemoryId,
  legacyMirrorId,
  planMemoryMigration,
  sourceMemoryId,
  type ImportedMemory,
  type MigrationSummary,
} from './migration.ts'
import { createPlanningMemoryServer } from './planning.ts'
import {
  consolidateEntriesWithLlm,
  hashConversationEntry,
  type BufferedTurnEntry,
} from './consolidator.ts'
import {
  memoryDomain,
  memoryInput,
  memorySettingsDomain,
  memorySettingsPatch,
  memorySettingsSchema,
  type XingyaoMemorySettings,
  type XingyaoMemorySettingsPatch,
} from './domain.ts'
import { extractExplicitMemories, normalizeMemoryContent } from './extractor.ts'
import { loadObsidianMemories, watchObsidianMemories, writeObsidianMemory } from './obsidian.ts'
import {
  XingyaoRagEngine,
  type XingyaoRagConfigPatch,
  type XingyaoRagStatus,
  type XingyaoRagTestResult,
} from './rag.ts'
import {
  compareMemories,
  isGroupSource,
  selectMemoriesForSnapshot,
  type MemoryRecallOptions,
} from './recall.ts'
import type { MemoryExtractor, MemoryId, MemoryInput, MemoryQuery, MemoryRecord } from './types.ts'

export class MemoryWriteConflict extends Error { override readonly name = 'MemoryWriteConflict' }

export type { MemoryExtractor, MemoryId, MemoryInput, MemoryKind, MemoryQuery, MemoryRecord, MemoryScope, MemorySourceChannel } from './types.ts'
export type { XingyaoMemorySettings, XingyaoMemorySettingsPatch } from './domain.ts'
export type { MemoryRecallOptions } from './recall.ts'
export type {
  EmbeddingProviderKind,
  XingyaoRagConfig,
  XingyaoRagConfigPatch,
  XingyaoRagPublicConfig,
  XingyaoRagStatus,
  XingyaoRagTestResult,
} from './rag.ts'
export type { BufferedTurnEntry, ConsolidatedMemoryProposal, ConsolidationConfig } from './consolidator.ts'
export { consolidateEntriesWithLlm, hashConversationEntry, parseConsolidationProposals } from './consolidator.ts'
export { loadObsidianMemories, watchObsidianMemories, writeObsidianMemory } from './obsidian.ts'

/** Configuration for the Xingyao memory service, Obsidian vault bridge, and background consolidation. */
export interface XingyaoMemoryConfig {
  /** Optional root directory of an Obsidian `cat_memory: v1` library. */
  readonly obsidianDir?: string | undefined
  /** Use the Core store only. Legacy sources are then read only by explicit migration. */
  readonly unifiedMemory?: boolean | undefined
  /** Whether newly saved owner-scoped semantic/episodic memories append to Obsidian. */
  readonly obsidianWriteBack?: boolean | undefined
  /** Optional provider for background hippocampus consolidation (e.g. `deepseek-account`). */
  readonly consolidationProvider?: string | undefined
  /** Optional model for background hippocampus consolidation (e.g. `deepseek-flash`). */
  readonly consolidationModel?: string | undefined
  /**
   * Idle delay in ms after a completed turn before running background consolidation.
   * Set `0` to disable the idle timer. Defaults to 15 minutes.
   */
  readonly idleConsolidationMs?: number | undefined
  /** Minimum completed turns before an idle consolidation triggers. Defaults to 2. */
  readonly minTurnsToConsolidate?: number | undefined
  /** Days before relation-scoped (e.g. group chat) episodic memories expire from recall. Set `0` to disable. Defaults to 30. */
  readonly relationEpisodicTtlDays?: number | undefined
}

const DEFAULT_IDLE_CONSOLIDATION_MS = 15 * 60 * 1000
const DEFAULT_MIN_TURNS_TO_CONSOLIDATE = 2
const MAX_BUFFERED_ENTRIES = 64

interface SessionConsolidationState {
  readonly entries: BufferedTurnEntry[]
  readonly seenHashes: Set<string>
  lastSnapshot: SubjectSnapshot | undefined
  completedTurns: number
  idleTimer: ReturnType<typeof setTimeout> | undefined
  running: boolean
}

const userSources = new Set<string>(['user', 'im'])

interface TurnTextBuffer {
  active: { turn: number; texts: string[] } | undefined
  readonly completed: Map<number, string[]>
}

function dedupKey(record: Pick<MemoryRecord, 'scope' | 'relationId' | 'content'>): string {
  return JSON.stringify([record.scope, record.relationId, normalizeMemoryContent(record.content)])
}

const SETTINGS_KEY = 'default'

/** Snapshot returned to the Xingyao Space UI settings panel. */
export interface XingyaoMemorySettingsResponse extends XingyaoMemorySettings {
  readonly obsidianDir: string
}

interface RuntimeCompactionTarget {
  updateRuntimePolicy?: (patch: Record<string, unknown>) => unknown
}

function defaultSettingsFromConfig(options: XingyaoMemoryConfig): XingyaoMemorySettings {
  const idleMs = options.idleConsolidationMs ?? DEFAULT_IDLE_CONSOLIDATION_MS
  return memorySettingsSchema.parse({
    consolidationEnabled: true,
    consolidationProvider: options.consolidationProvider ?? '',
    consolidationModel: options.consolidationModel ?? '',
    idleConsolidationMinutes: Math.max(0, Math.min(240, Math.round(idleMs / 60_000))),
    minTurnsToConsolidate: Math.max(1, Math.min(20, options.minTurnsToConsolidate ?? DEFAULT_MIN_TURNS_TO_CONSOLIDATE)),
    obsidianWriteBack: options.obsidianWriteBack === true,
    relationEpisodicTtlDays: Math.max(0, Math.min(365, options.relationEpisodicTtlDays ?? 30)),
    compactionMaxThresholdTokens: 32_000,
    compactionRetainTokens: 10_000,
    compactionSummaryStyle: 'companion',
    compactionProvider: options.consolidationProvider ?? '',
    compactionModel: options.consolidationModel ?? '',
    groupBufferMaxMessages: 40,
    groupBufferWindowMinutes: 30,
  })
}

/** Stores memories and contributes visible records to Xingyao's frozen turn context. */
export default class XingyaoMemoryService extends Service {
  /** Required services for recall, persistence and turn extraction. */
  static inject = ['xingyao', 'storageDomain', 'sessions']

  /** Plugin configuration schema for optional Obsidian vault and background consolidation integration. */
  static Config = Schema.object({
    unifiedMemory: Schema.boolean().default(false),
    obsidianDir: Schema.string().description('Root directory of the Obsidian cat_memory library.'),
    obsidianWriteBack: Schema.boolean().default(false).description('Append new owner memories as cat_memory v1 markdown files.'),
    consolidationProvider: Schema.string().description('Auxiliary LLM provider for background hippocampus consolidation.'),
    consolidationModel: Schema.string().description('Auxiliary LLM model for background hippocampus consolidation.'),
    idleConsolidationMs: Schema.number().default(DEFAULT_IDLE_CONSOLIDATION_MS).description('Idle ms before background memory consolidation runs.'),
    minTurnsToConsolidate: Schema.number().default(DEFAULT_MIN_TURNS_TO_CONSOLIDATE).description('Minimum turns before idle consolidation runs.'),
    relationEpisodicTtlDays: Schema.number().default(30).description('Days before relation/group episodic memories expire from recall.'),
  })

  private table!: KvTable<MemoryId, MemoryRecord>
  private settingsTable!: KvTable<string, XingyaoMemorySettings>
  private runtimeSettings: XingyaoMemorySettings
  private extractor: MemoryExtractor = extractExplicitMemories
  private readonly turnTexts = new WeakMap<Session, TurnTextBuffer>()
  private readonly consolidationStates = new Map<string, SessionConsolidationState>()
  private readonly latestQueryBySession = new Map<string, string>()
  private rag!: XingyaoRagEngine
  private obsidianRecords: readonly MemoryRecord[] = []
  private readonly options: XingyaoMemoryConfig
  private tail = Promise.resolve()
  private closing = false

  /**
   * Declare the memory service on its plugin context.
   * @param ctx - Owning plugin context.
   * @param config - Optional Obsidian bridge settings.
   */
  constructor(ctx: Context, config: XingyaoMemoryConfig = {}) {
    super(ctx, 'xingyaoMemory')
    this.options = config
    this.runtimeSettings = defaultSettingsFromConfig(config)
  }

  /** @returns resolution after the table opens and the turn and HTTP hooks are registered. */
  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    const domain = await ctx.storageDomain.open(memoryDomain)
    const settingsDomain = await ctx.storageDomain.open(memorySettingsDomain)
    this.table = domain.table('memories')
    this.settingsTable = settingsDomain.table('settings')
    const persisted = this.settingsTable.get(SETTINGS_KEY)
    if (persisted !== undefined) {
      this.runtimeSettings = persisted
      this.syncCompactionRuntimePolicy(persisted)
    }
    const profileCtx = (ctx as unknown as { get?: (name: string) => unknown }).get?.('profileContext') as { dir?: string; home?: string } | undefined
    const ragStorageDir = profileCtx?.dir
      ? `${profileCtx.dir}/xingyao-rag`
      : profileCtx?.home
        ? `${profileCtx.home}/storages`
        : undefined
    this.rag = new XingyaoRagEngine(ragStorageDir)
    await this.rag.load()
    const obsidianDir = this.options.obsidianDir
    if (!this.options.unifiedMemory && obsidianDir !== undefined && obsidianDir !== '') {
      this.obsidianRecords = loadObsidianMemories(obsidianDir)
      ctx.effect(() => watchObsidianMemories(obsidianDir, (refreshed) => {
        this.obsidianRecords = refreshed
      }))
    }
    ctx.effect(() => async () => {
      this.closing = true
      for (const state of this.consolidationStates.values()) {
        if (state.idleTimer !== undefined) clearTimeout(state.idleTimer)
        state.idleTimer = undefined
      }
      this.consolidationStates.clear()
      await this.tail
      await settingsDomain.close()
      await domain.close()
    })
    ctx.on('session/event', (session, event) => this.recordTurnText(session, event))
    // B2: Extract current-turn query from claimed inbox message BEFORE systemPrompt.assemble() freezes memory recall.
    const onClaimed = (ctx as unknown as {
      on: (
        event: string,
        listener: (payload: {
          agent: { session: { id: string } }
          message: { content: readonly { type: string; text?: string }[] }
        }) => void,
        options?: { prepend?: boolean },
      ) => void
    }).on.bind(ctx)
    onClaimed('agent/inbox/claimed', ({ agent, message }) => {
      const parts: string[] = []
      for (const block of message.content) {
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0) parts.push(block.text)
      }
      const queryText = parts.join('\n').trim()
      if (queryText.length > 0) {
        this.latestQueryBySession.set(agent.session.id, queryText)
        this.rag.warmQueryVector(queryText)
      }
    }, { prepend: true })
    ctx.effect(() => ctx.xingyao.registerModule({
      name: 'memory',
      project: (snapshot) => {
        const text = this.recallForSnapshot(snapshot)
        return text === undefined ? undefined : { text }
      },
      absorb: summary => this.absorb(summary),
    }))
    ctx.inject(['connection'], scoped => registerXingyaoMemoryApi(scoped, scoped.connection, this))
    const port = process.env.HOSHIORI_MEMORY_PLANNING_PORT
    const token = process.env.HOSHIORI_MEMORY_PLANNING_TOKEN
    if (this.options.unifiedMemory && (port !== undefined || token !== undefined)) {
      if (!port || !/^\d{1,5}$/u.test(port) || Number(port) < 1024 || Number(port) > 65535 || !token) {
        throw new Error('Planning memory requires a loopback port (1024–65535) and a dedicated token.')
      }
      const server = createPlanningMemoryServer(token, (query, limit) => this.searchPlanningMemories(query, limit))
      server.listen(Number(port), '127.0.0.1')
      await once(server, 'listening')
      server.on('error', () => ctx.logger.warn('Xingyao planning memory listener error.'))
      ctx.effect(() => async () => { await new Promise<void>(resolve => server.close(() => resolve())) })
    }
  }

  private allRecords(): MemoryRecord[] {
    const combined: MemoryRecord[] = []
    const seen = new Set<string>()
    const ids = new Set<string>()
    for (const [, record] of this.table.entries()) {
      combined.push(record)
      ids.add(record.id)
      ids.add(legacyMirrorId(record.id))
      seen.add(dedupKey(record))
    }
    for (const record of this.obsidianRecords) {
      const key = dedupKey(record)
      if (ids.has(record.id) || seen.has(key)) continue
      combined.push(record)
      seen.add(key)
    }
    return combined
  }

  private write<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new DomainError('closed', 'The Xingyao memory domain is closing.'))
    const result = this.tail.then(operation)
    this.tail = result.then(() => {}, () => {})
    return result
  }

  /**
   * List committed records matching operator filters.
   * @param query - Optional scope, relationship, kind, text and archive filters.
   * @returns matching records in recall rank order.
   */
  listMemories(query: MemoryQuery = {}): readonly MemoryRecord[] {
    const search = query.q === undefined ? undefined : normalizeMemoryContent(query.q)
    return this.allRecords()
      .filter(record =>
        (query.includeArchived || (!record.archived && !record.forgotten && (record.expiresAt == null || record.expiresAt > Date.now())))
        && (query.scope === undefined || record.scope === query.scope)
        && (query.relationId === undefined || record.relationId === query.relationId)
        && (query.kind === undefined || record.kind === query.kind)
        && (search === undefined
          || [record.content, record.topic ?? '', ...record.tags].some(text => normalizeMemoryContent(text).includes(search))))
      .sort(compareMemories)
  }

  get unified(): boolean { return this.options.unifiedMemory === true }

  searchPlanningMemories(query: string, limit: number, now: number = Date.now()): readonly MemoryRecord[] {
    const search = normalizeMemoryContent(query)
    if (!search) return []
    return Array.from(this.table.entries(), ([, row]) => row)
      .filter(row => !row.archived && !row.forgotten && (row.expiresAt == null || row.expiresAt > now)
        && (row.scope === 'owner' || row.scope === 'global')
        && [row.content, row.topic ?? '', ...row.tags].some(text => normalizeMemoryContent(text).includes(search)))
      .sort(compareMemories).slice(0, limit)
  }

  previewMigration(records: readonly ImportedMemory[], skipped: number = 0): MigrationSummary {
    return planMemoryMigration(records, Array.from(this.table.entries(), ([, row]) => row), skipped, Date.now()).summary
  }

  applyMigration(records: readonly ImportedMemory[], skipped: number, fingerprint: string): Promise<MigrationSummary> {
    return this.write(async () => {
      const { additions, summary } = planMemoryMigration(records, Array.from(this.table.entries(), ([, row]) => row), skipped, Date.now())
      if (summary.fingerprint !== fingerprint) throw new MemoryWriteConflict('Preview is stale; run a new preview before applying.')
      for (const candidate of additions) {
        const record: MemoryRecord = Object.freeze({
          id: brandString<MemoryId>(sourceMemoryId(candidate)), kind: candidate.kind, scope: candidate.scope,
          relationId: candidate.relationId == null ? null : brandString<NonNullable<MemoryRecord['relationId']>>(candidate.relationId),
          content: candidate.forgotten ? '[forgotten]' : candidate.content.trim(),
          tags: Object.freeze(candidate.forgotten ? [] : [...(candidate.tags ?? [])]), importance: candidate.importance ?? 0.5,
          archived: candidate.forgotten ?? false, forgotten: candidate.forgotten ?? false,
          createdAt: candidate.createdAt, updatedAt: candidate.updatedAt, expiresAt: candidate.expiresAt ?? null,
          sourceChannel: 'manual', sourceSessionId: null, revision: 1,
          provenance: Object.freeze({ source: candidate.source, sourceId: candidate.sourceId, metadata: Object.freeze(Object.fromEntries(
            Object.entries({ occurredOn: candidate.occurredOn, expiresOn: candidate.expiresOn, sourceType: candidate.sourceType,
              sourceState: candidate.sourceState, sourceRef: candidate.forgotten ? undefined : candidate.sourceRef,
              sourceOperationId: candidate.sourceOperationId, linkedDayweaveId: candidate.linkedDayweaveId })
              .filter((entry): entry is [string, string] => entry[1] !== undefined),
          )) }),
          ...(candidate.topic && !candidate.forgotten ? { topic: candidate.topic } : {}),
        })
        await this.table.put(record.id, record)
      }
      return summary
    })
  }

  /**
   * Create a memory or update an existing ID, preserving its creation time and omitted metadata.
   * @param input - Complete content, kind and audience, plus optional metadata.
   * @returns the committed record. An unknown supplied ID rejects with a missing-key error.
   */
  async saveMemory(input: MemoryInput): Promise<MemoryRecord> {
    const fields = memoryInput.parse(input)
    return this.write(() => this.commit(fields))
  }

  private async commit(fields: MemoryInput): Promise<MemoryRecord> {
    const { id, kind, scope, relationId, content } = fields
    if (id !== undefined && fields.requestId !== undefined) throw new MemoryWriteConflict('Use a new request ID only when creating a memory.')
    const build = (key: MemoryId, current?: MemoryRecord): MemoryRecord => {
      if (current?.forgotten) throw new MemoryWriteConflict('Forgotten records cannot be revived.')
      if (fields.expectedRevision !== undefined && fields.expectedRevision !== (current?.revision ?? 0)) {
        throw new MemoryWriteConflict('The memory changed; reload it before saving.')
      }
      const updatedAt = Math.max(Date.now(), current?.updatedAt ?? 0)
      return Object.freeze({
        ...current,
        revision: (current?.revision ?? 0) + 1,
        id: key, kind, scope, relationId: relationId ?? null, content,
        tags: Object.freeze([...(fields.tags ?? current?.tags ?? [])]),
        importance: fields.importance ?? current?.importance ?? 0.5,
        sourceChannel: fields.sourceChannel ?? current?.sourceChannel ?? 'manual',
        sourceSessionId: fields.sourceSessionId === undefined ? current?.sourceSessionId ?? null : fields.sourceSessionId,
        archived: fields.archived ?? current?.archived ?? false,
        createdAt: current?.createdAt ?? updatedAt,
        updatedAt,
      })
    }
    if (id !== undefined) {
      const updated = await this.table.update(id, current => build(id, current))
      void this.rag.indexRecord(updated).catch(() => {})
      return updated
    }
    const key = brandString<MemoryId>(fields.requestId === undefined ? randomUUID() : idempotentMemoryId(fields.requestId))
    const prior = this.table.get(key)
    if (prior !== undefined) {
      const isMismatch = prior.forgotten
        || prior.content !== content
        || prior.kind !== kind
        || prior.scope !== scope
        || prior.relationId !== (relationId ?? null)
      if (isMismatch) {
        throw new MemoryWriteConflict('This request ID was already used.')
      }
      return prior
    }
    const record = build(key)
    await this.table.put(record.id, record)
    void this.rag.indexRecord(record).catch(() => {})
    const obsidianDir = this.options.obsidianDir
    if (!this.options.unifiedMemory && obsidianDir !== undefined && obsidianDir !== '' && this.runtimeSettings.obsidianWriteBack) {
      await writeObsidianMemory(obsidianDir, record).catch(() => {
        this.ctx.logger.warn('Failed to sync new owner memory to Obsidian vault.')
      })
    }
    return record
  }

  /**
   * Archive a memory so subsequent turns and default listings omit it.
   * @param id - Existing memory ID.
   * @returns the archived record. An unknown ID rejects with a missing-key error.
   */
  deleteMemory(id: MemoryId, expectedRevision?: number): Promise<MemoryRecord> {
    return this.write(async () => {
      const current = this.table.get(id)
      if (current?.forgotten) return current
      if (current !== undefined && expectedRevision !== undefined && expectedRevision !== (current.revision ?? 0)) {
        throw new MemoryWriteConflict('The memory changed; reload it before forgetting.')
      }
      const archived = await this.table.update(id, (record) => {
        const { topic: _topic, provenance, ...retained } = record
        const safeProvenance = provenance === undefined ? undefined : { source: provenance.source, sourceId: provenance.sourceId }
        return Object.freeze({ ...retained, provenance: safeProvenance, content: '[forgotten]', tags: Object.freeze([]), archived: true, forgotten: true,
          revision: (record.revision ?? 0) + 1, updatedAt: Math.max(Date.now(), record.updatedAt) })
      })
      void this.rag.removeVector(id)
      return archived
    })
  }

  /** Return current live settings for hippocampus consolidation, compaction, and group buffers. */
  getSettings(): XingyaoMemorySettingsResponse {
    return Object.freeze({
      ...this.runtimeSettings,
      ...(this.unified ? { obsidianWriteBack: false } : {}),
      obsidianDir: this.options.obsidianDir ?? '',
    })
  }

  /** Validate, persist, and hot-apply memory & compaction settings without restarting Core. */
  async updateSettings(patch: XingyaoMemorySettingsPatch): Promise<XingyaoMemorySettingsResponse> {
    const partial = memorySettingsPatch.parse(patch)
    const next = memorySettingsSchema.parse({ ...this.runtimeSettings, ...partial })
    await this.write(async () => {
      await this.settingsTable.put(SETTINGS_KEY, next)
      this.runtimeSettings = next
    })
    this.syncCompactionRuntimePolicy(next)
    return this.getSettings()
  }

  /** Build the normalized compaction policy patch consumed by preset-isolated compaction engines. */
  getCompactionRuntimePatch(): Record<string, unknown> {
    const settings = this.runtimeSettings
    const hasPair = settings.compactionProvider.length > 0 && settings.compactionModel.length > 0
    return {
      maxThresholdTokens: settings.compactionMaxThresholdTokens,
      retainTokens: settings.compactionRetainTokens,
      summaryStyle: settings.compactionSummaryStyle,
      summarizationProvider: hasPair ? settings.compactionProvider : '',
      summarizationModel: hasPair ? settings.compactionModel : '',
    }
  }

  private syncCompactionRuntimePolicy(settings: XingyaoMemorySettings): void {
    void settings
    const patch = this.getCompactionRuntimePatch()
    let targetCtx: unknown = this.ctx
    try {
      const maybeRoot = (this.ctx as unknown as { root?: Context }).root
      if (maybeRoot !== undefined) targetCtx = maybeRoot
    } catch {
      targetCtx = this.ctx
    }
    const rootCtx = targetCtx as {
      emit?: (event: string, payload: unknown) => void
      get?: (name: string) => unknown
    }
    try {
      rootCtx.emit?.('xingyao/compaction-policy', patch)
    } catch {
      this.ctx.logger.warn('Failed to broadcast compaction runtime policy to presets.')
    }
    const direct = rootCtx.get?.('compaction') as RuntimeCompactionTarget | undefined
    if (typeof direct?.updateRuntimePolicy === 'function') {
      try {
        direct.updateRuntimePolicy(patch)
      } catch {
        this.ctx.logger.warn('Failed to sync runtime compaction policy from Xingyao memory settings.')
      }
    }
  }

  /**
   * Recall committed memories isolated to the snapshot's audience.
   * @param snapshot - Frozen subject context.
   * @param options - Optional text budget overrides.
   * @returns formatted recall text, or undefined when nothing fits.
   */
  recallForSnapshot(snapshot: SubjectSnapshot, options?: MemoryRecallOptions): string | undefined {
    const ttlDays = this.runtimeSettings.relationEpisodicTtlDays
    const relationEpisodicTtlMs = ttlDays <= 0
      ? 0
      : ttlDays * 24 * 60 * 60 * 1000
    const ragCfg = this.rag.getConfig()
    const queryText = options?.queryText ?? this.latestQueryBySession.get(snapshot.sessionId)
    const queryVector = queryText ? this.rag.getCachedQueryVector(queryText) : undefined
    return selectMemoriesForSnapshot(this.allRecords(), snapshot, {
      relationEpisodicTtlMs,
      queryText,
      lexicalEnabled: ragCfg.lexicalEnabled,
      queryVector,
      getMemoryVector: record => this.rag.getMemoryVector(record),
      vectorWeight: ragCfg.vectorWeight,
      lexicalWeight: ragCfg.lexicalWeight,
      ...options,
    })
  }

  /** Return public RAG & Embedding configuration and vector index coverage stats. */
  getRagStatus(): XingyaoRagStatus {
    return this.rag.getPublicStatus(this.allRecords())
  }

  /** Persist updated RAG & Embedding settings without restarting Core. */
  async updateRagConfig(patch: XingyaoRagConfigPatch): Promise<XingyaoRagStatus> {
    await this.rag.updateConfig(patch)
    return this.getRagStatus()
  }

  /** Run a live connectivity & dimension probe against the configured embedding model. */
  testRagConnection(): Promise<XingyaoRagTestResult> {
    return this.rag.testConnection()
  }

  /** Backfill/rebuild embedding vectors for all active memories (including Obsidian records). */
  async reindexRagVectors(): Promise<{ status: XingyaoRagStatus; summary: { indexed: number; skipped: number; failed: number } }> {
    const summary = await this.rag.reindexAll(this.allRecords())
    return { status: this.getRagStatus(), summary }
  }

  /**
   * Replace the post-turn extractor for subsequent turns.
   * @param extractor - Trusted synchronous or asynchronous candidate extractor.
   * @returns No value. Absorbs already in progress retain their extractor.
   */
  setExtractor(extractor: MemoryExtractor): void {
    this.extractor = extractor
  }

  private consolidationTarget(): { provider: string; model: string } | undefined {
    if (!this.runtimeSettings.consolidationEnabled) return undefined
    const provider = this.runtimeSettings.consolidationProvider.trim()
    const model = this.runtimeSettings.consolidationModel.trim()
    if (!provider || !model) return undefined
    return { provider, model }
  }

  private getOrCreateState(sessionId: string): SessionConsolidationState {
    let state = this.consolidationStates.get(sessionId)
    if (state === undefined) {
      state = {
        entries: [],
        seenHashes: new Set(),
        lastSnapshot: undefined,
        completedTurns: 0,
        idleTimer: undefined,
        running: false,
      }
      this.consolidationStates.set(sessionId, state)
    }
    return state
  }

  private pushBufferedEntry(sessionId: string, role: BufferedTurnEntry['role'], text: string): void {
    const trimmed = text.trim()
    if (trimmed === '') return
    const state = this.getOrCreateState(sessionId)
    const hash = hashConversationEntry(role, trimmed)
    if (state.seenHashes.has(hash)) return
    if (state.entries.some(entry => entry.hash === hash)) return
    state.entries.push({ role, text: trimmed, hash, timestamp: Date.now() })
    if (state.entries.length > MAX_BUFFERED_ENTRIES) {
      state.entries.splice(0, state.entries.length - MAX_BUFFERED_ENTRIES)
    }
  }

  private scheduleIdleConsolidation(sessionId: string): void {
    const target = this.consolidationTarget()
    const delayMs = this.runtimeSettings.idleConsolidationMinutes * 60_000
    const minTurns = this.runtimeSettings.minTurnsToConsolidate
    if (target === undefined || delayMs <= 0 || this.closing) return
    const state = this.consolidationStates.get(sessionId)
    if (state === undefined) return
    if (state.idleTimer !== undefined) {
      clearTimeout(state.idleTimer)
      state.idleTimer = undefined
    }
    if (state.completedTurns < minTurns || state.entries.length === 0) return
    state.idleTimer = setTimeout(() => {
      state.idleTimer = undefined
      void this.consolidateSession(sessionId, 'idle')
    }, delayMs)
    state.idleTimer.unref?.()
  }

  /**
   * Run one background hippocampus consolidation pass for a session's
   * unconsolidated turns or compaction checkpoint.
   * @param sessionId - Target session ID.
   * @param reason - Trigger label (`'idle'`, `'compaction'`, or `'manual'`).
   * @returns number of newly committed memories.
   */
  async consolidateSession(sessionId: string, reason: 'idle' | 'compaction' | 'manual' = 'manual'): Promise<number> {
    const target = this.consolidationTarget()
    if (target === undefined || this.closing) return 0
    const state = this.consolidationStates.get(sessionId)
    if (state === undefined || state.running || state.entries.length === 0) return 0
    const original = state.lastSnapshot
    if (original === undefined || original.relation === undefined || original.conflict) return 0
    const snapshot = isGroupSource(original.attribution) && original.relation.role === 'owner'
      ? { ...original, relation: { ...original.relation, role: 'friend' as const } } : original

    state.running = true
    const batch = [...state.entries]
    try {
      const candidates = await consolidateEntriesWithLlm(
        this.ctx,
        target,
        batch,
        snapshot,
        sessionId,
      )
      if (this.closing) return 0
      const parsed = candidates.map(item => memoryInput.parse(item))
      let added = 0
      if (parsed.length > 0) {
        await this.write(async () => {
          const seen = new Set(Array.from(this.table.entries(), ([, record]) => dedupKey(record)))
          for (const input of parsed) {
            const key = dedupKey({ ...input, relationId: input.relationId ?? null })
            if (seen.has(key)) continue
            await this.commit(input)
            seen.add(key)
            added += 1
          }
        })
      }
      const processedHashes = new Set(batch.map(entry => entry.hash))
      for (const hash of processedHashes) state.seenHashes.add(hash)
      for (let i = state.entries.length - 1; i >= 0; i -= 1) {
        const entry = state.entries[i]
        if (entry !== undefined && processedHashes.has(entry.hash)) state.entries.splice(i, 1)
      }
      state.completedTurns = 0
      if (added > 0) {
        this.ctx.logger.info('Xingyao memory consolidated %d item(s) for session %s (%s).', added, sessionId, reason)
      }
      return added
    } catch {
      this.ctx.logger.warn('Xingyao background memory consolidation failed (%s).', reason)
      return 0
    } finally {
      state.running = false
    }
  }

  private recordTurnText(session: Session, event: SessionEvent): void {
    if ((event.type as string) === 'compaction/summary') {
      const data = event.data as { readonly summary?: readonly unknown[] } | undefined
      const blocks = Array.isArray(data?.summary) ? data.summary : []
      const summaryText = blocks
        .flatMap((block): string[] => {
          if (typeof block !== 'object' || block === null) return []
          const record = block as { readonly type?: unknown; readonly text?: unknown }
          return record.type === 'text' && typeof record.text === 'string' ? [record.text] : []
        })
        .join('\n')
      this.pushBufferedEntry(session.id, 'summary', summaryText)
      void this.consolidateSession(session.id, 'compaction')
      return
    }
    let buffer = this.turnTexts.get(session)
    if (event.type === 'turn/start') {
      if (buffer === undefined) {
        buffer = { active: undefined, completed: new Map() }
        this.turnTexts.set(session, buffer)
      }
      buffer.active = { turn: event.data.turn, texts: [] }
      const state = this.consolidationStates.get(session.id)
      if (state?.idleTimer !== undefined) {
        clearTimeout(state.idleTimer)
        state.idleTimer = undefined
      }
      return
    }
    const active = buffer?.active
    if (buffer === undefined || active === undefined) return
    if (event.type === 'turn/end' && event.data.turn === active.turn) {
      if (event.data.reason.kind === 'completed') buffer.completed.set(active.turn, active.texts)
      buffer.active = undefined
    } else if (event.type === 'user/message' && userSources.has(event.data.source.kind)) {
      const joinedParts: string[] = []
      for (const block of event.data.content) {
        if (block.type === 'text') {
          active.texts.push(block.text)
          joinedParts.push(block.text)
          this.pushBufferedEntry(session.id, 'user', block.text)
        }
      }
      const queryText = joinedParts.join('\n').trim()
      if (queryText.length > 0) {
        this.latestQueryBySession.set(session.id, queryText)
        this.rag.warmQueryVector(queryText)
      }
    } else if (event.type === 'assistant/message') {
      const assistantText = event.data.message.content
        .flatMap(block => block.type === 'text' ? [block.text] : [])
        .join('')
      this.pushBufferedEntry(session.id, 'assistant', assistantText)
    }
  }

  private async absorb(summary: TurnCompletedSummary): Promise<void> {
    try {
      const session = this.ctx.sessions.get(summary.sessionId)
      const completed = session === undefined ? undefined : this.turnTexts.get(session)?.completed
      const texts = completed?.get(summary.turn)
      completed?.delete(summary.turn)
      const { snapshot } = summary
      const relation = snapshot?.relation
      if (this.closing || summary.reason.kind !== 'completed' || summary.conflict
        || snapshot === undefined || snapshot.turn !== summary.turn || snapshot.conflict || relation === undefined) return

      const state = this.getOrCreateState(summary.sessionId)
      state.lastSnapshot = snapshot
      state.completedTurns += 1
      this.scheduleIdleConsolidation(summary.sessionId)

      if (texts === undefined || texts.length === 0) return
      const candidates = await this.extractor(texts, snapshot)
      if (this.closing || candidates.length === 0) return
      const owner = relation.role === 'owner' && !isGroupSource(snapshot.attribution)
      const scoped = candidates.map(({ kind, content, tags, importance }) => memoryInput.parse({
        kind, content, tags, importance,
        scope: owner ? 'owner' : 'relation',
        relationId: owner ? null : relation.relationId,
        sourceChannel: snapshot.attribution.kind === 'external' ? snapshot.attribution.identity.channel : relation.channel,
        sourceSessionId: summary.sessionId,
      }))
      await this.write(async () => {
        const seen = new Set(Array.from(this.table.entries(), ([, record]) => dedupKey(record)))
        for (const input of scoped) {
          const key = dedupKey({ ...input, relationId: input.relationId ?? null })
          if (seen.has(key)) continue
          await this.commit(input)
          seen.add(key)
        }
      })
    } catch (_absorbError) {
      this.ctx.logger.warn('Xingyao memory extraction or persistence failed.')
    }
  }
}
