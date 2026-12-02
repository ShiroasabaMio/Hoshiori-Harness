/** Cordis service for durable Xingyao memory and post-turn extraction. */

import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SubjectSnapshot, TurnCompletedSummary } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { DomainError, type KvTable } from '@deepseek-ai/dsh-storage-domain'
import { registerXingyaoMemoryApi } from './api.ts'
import { memoryDomain, memoryInput } from './domain.ts'
import { extractExplicitMemories, normalizeMemoryContent } from './extractor.ts'
import { loadObsidianMemories, watchObsidianMemories, writeObsidianMemory } from './obsidian.ts'
import { compareMemories, selectMemoriesForSnapshot, type MemoryRecallOptions } from './recall.ts'
import type { MemoryExtractor, MemoryId, MemoryInput, MemoryQuery, MemoryRecord } from './types.ts'

export type { MemoryExtractor, MemoryId, MemoryInput, MemoryKind, MemoryQuery, MemoryRecord, MemoryScope, MemorySourceChannel } from './types.ts'
export type { MemoryRecallOptions } from './recall.ts'
export { loadObsidianMemories, watchObsidianMemories, writeObsidianMemory } from './obsidian.ts'

/** Configuration for the Xingyao memory service and optional Obsidian vault bridge. */
export interface XingyaoMemoryConfig {
  /** Optional root directory of an Obsidian `cat_memory: v1` library. */
  readonly obsidianDir?: string | undefined
  /** Whether newly saved owner-scoped semantic/episodic memories append to Obsidian. */
  readonly obsidianWriteBack?: boolean | undefined
}

const userSources = new Set<string>(['user', 'im'])

interface TurnTextBuffer {
  active: { turn: number; texts: string[] } | undefined
  readonly completed: Map<number, string[]>
}

function dedupKey(record: Pick<MemoryRecord, 'scope' | 'relationId' | 'content'>): string {
  return JSON.stringify([record.scope, record.relationId, normalizeMemoryContent(record.content)])
}

/** Stores memories and contributes visible records to Xingyao's frozen turn context. */
export default class XingyaoMemoryService extends Service {
  /** Required services for recall, persistence and turn extraction. */
  static inject = ['xingyao', 'storageDomain', 'sessions']

  /** Plugin configuration schema for optional Obsidian vault integration. */
  static Config = Schema.object({
    obsidianDir: Schema.string().description('Root directory of the Obsidian cat_memory library.'),
    obsidianWriteBack: Schema.boolean().default(false).description('Append new owner memories as cat_memory v1 markdown files.'),
  })

  private table!: KvTable<MemoryId, MemoryRecord>
  private extractor: MemoryExtractor = extractExplicitMemories
  private readonly turnTexts = new WeakMap<Session, TurnTextBuffer>()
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
  }

  /** @returns resolution after the table opens and the turn and HTTP hooks are registered. */
  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    const domain = await ctx.storageDomain.open(memoryDomain)
    this.table = domain.table('memories')
    const obsidianDir = this.options.obsidianDir
    if (obsidianDir !== undefined && obsidianDir !== '') {
      this.obsidianRecords = loadObsidianMemories(obsidianDir)
      ctx.effect(() => watchObsidianMemories(obsidianDir, refreshed => {
        this.obsidianRecords = refreshed
      }))
    }
    ctx.effect(() => async () => {
      this.closing = true
      await this.tail
      await domain.close()
    })
    ctx.on('session/event', (session, event) => this.recordTurnText(session, event))
    ctx.effect(() => ctx.xingyao.registerModule({
      name: 'memory',
      project: snapshot => {
        const text = this.recallForSnapshot(snapshot)
        return text === undefined ? undefined : { text }
      },
      absorb: summary => this.absorb(summary),
    }))
    ctx.inject(['connection'], scoped => registerXingyaoMemoryApi(scoped, scoped.connection, this))
  }

  private allRecords(): MemoryRecord[] {
    const combined: MemoryRecord[] = []
    const seen = new Set<string>()
    for (const [, record] of this.table.entries()) {
      combined.push(record)
      seen.add(dedupKey(record))
    }
    for (const record of this.obsidianRecords) {
      const key = dedupKey(record)
      if (seen.has(key)) continue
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
      .filter(record => (query.includeArchived || !record.archived)
        && (query.scope === undefined || record.scope === query.scope)
        && (query.relationId === undefined || record.relationId === query.relationId)
        && (query.kind === undefined || record.kind === query.kind)
        && (search === undefined || [record.content, ...record.tags].some(text => normalizeMemoryContent(text).includes(search))))
      .sort(compareMemories)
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
    const build = (key: MemoryId, current?: MemoryRecord): MemoryRecord => {
      const updatedAt = Math.max(Date.now(), current?.updatedAt ?? 0)
      return Object.freeze({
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
    if (id !== undefined) return this.table.update(id, current => build(id, current))
    const record = build(brandString<MemoryId>(randomUUID()))
    await this.table.put(record.id, record)
    const obsidianDir = this.options.obsidianDir
    if (obsidianDir !== undefined && obsidianDir !== '' && this.options.obsidianWriteBack === true) {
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
  deleteMemory(id: MemoryId): Promise<MemoryRecord> {
    return this.write(async () => {
      const current = this.table.get(id)
      if (current?.archived) return current
      return this.table.update(id, record => Object.freeze({
        ...record, archived: true, updatedAt: Math.max(Date.now(), record.updatedAt),
      }))
    })
  }

  /**
   * Recall committed memories isolated to the snapshot's audience.
   * @param snapshot - Frozen subject context.
   * @param options - Optional text budget overrides.
   * @returns formatted recall text, or undefined when nothing fits.
   */
  recallForSnapshot(snapshot: SubjectSnapshot, options?: MemoryRecallOptions): string | undefined {
    return selectMemoriesForSnapshot(this.allRecords(), snapshot, options)
  }

  /**
   * Replace the post-turn extractor for subsequent turns.
   * @param extractor - Trusted synchronous or asynchronous candidate extractor.
   * @returns No value. Absorbs already in progress retain their extractor.
   */
  setExtractor(extractor: MemoryExtractor): void {
    this.extractor = extractor
  }

  private recordTurnText(session: Session, event: SessionEvent): void {
    let buffer = this.turnTexts.get(session)
    if (event.type === 'turn/start') {
      if (buffer === undefined) {
        buffer = { active: undefined, completed: new Map() }
        this.turnTexts.set(session, buffer)
      }
      buffer.active = { turn: event.data.turn, texts: [] }
      return
    }
    const active = buffer?.active
    if (buffer === undefined || active === undefined) return
    if (event.type === 'turn/end' && event.data.turn === active.turn) {
      if (event.data.reason.kind === 'completed') buffer.completed.set(active.turn, active.texts)
      buffer.active = undefined
    } else if (event.type === 'user/message' && userSources.has(event.data.source.kind)) {
      for (const block of event.data.content) {
        if (block.type === 'text') active.texts.push(block.text)
      }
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
        || snapshot === undefined || snapshot.turn !== summary.turn || snapshot.conflict || relation === undefined
        || texts === undefined || texts.length === 0) return
      const candidates = await this.extractor(texts, snapshot)
      if (this.closing || candidates.length === 0) return
      const scoped = candidates.map(({ kind, content, tags, importance }) => memoryInput.parse({
        kind, content, tags, importance,
        scope: relation.role === 'owner' ? 'owner' : 'relation',
        relationId: relation.role === 'owner' ? null : relation.relationId,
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
