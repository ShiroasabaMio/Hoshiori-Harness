/**
 * Bounded per-group sliding context buffer and short-TTL image context cache
 * ported from `astrbot_plugin_group_companion/conversation_context.py`.
 *
 * Keeps group chat context strictly bounded in both message count and time so
 * busy QQ groups never bloat prompt tokens or leak across groups.
 */

import type { OneBotImageSegment, OneBotVideoSegment } from './protocol.ts'

/** One lightweight message stored in a group's sliding context window. */
export interface GroupMessageEntry {
  readonly messageId: string
  readonly userId: string
  readonly senderName: string
  readonly text: string
  readonly timestamp: number
  readonly mentionsSelf?: boolean
  readonly imageCount?: number
  readonly images?: readonly OneBotImageSegment[]
  readonly videos?: readonly OneBotVideoSegment[]
}

/** Options controlling the bounded per-group sliding window. */
export interface GroupContextBufferOptions {
  /** Maximum messages kept per group. Defaults to `40`. */
  readonly maxMessages?: number
  /** Maximum age of buffered messages in ms. Defaults to 30 minutes. */
  readonly maxAgeMs?: number
  /** Maximum UTF-16 characters emitted by `formatRecentContext`. Defaults to `3200`. */
  readonly maxRenderChars?: number
}

/** Short-lived cached image descriptor for group/direct multimodal bursts. */
export interface CachedImageEntry {
  readonly file?: string
  readonly url?: string
  readonly summary?: string
  readonly senderId: string
  readonly timestamp: number
}

/** Options controlling `ImageContextCache`. */
export interface ImageContextCacheOptions {
  /** Entry TTL in milliseconds. Defaults to 90 seconds. */
  readonly ttlMs?: number
  /** Maximum cached images per chat. Defaults to `16`. */
  readonly maxItems?: number
}

const DEFAULT_MAX_MESSAGES = 40
const DEFAULT_MAX_AGE_MS = 30 * 60 * 1000
const DEFAULT_STORAGE_MAX_MESSAGES = 100
const DEFAULT_STORAGE_MAX_AGE_MS = 240 * 60 * 1000
const DEFAULT_MAX_RENDER_CHARS = 3200
const DEFAULT_IMAGE_TTL_MS = 90_000
const DEFAULT_IMAGE_MAX_ITEMS = 16

/** Per-group bounded sliding window for recent group messages. */
export class GroupContextBuffer {
  private readonly maxMessages: number
  private readonly maxAgeMs: number
  private readonly defaultRenderMaxMessages: number
  private readonly defaultRenderWindowMs: number
  private readonly maxRenderChars: number
  private readonly groups = new Map<string, GroupMessageEntry[]>()

  constructor(options: GroupContextBufferOptions = {}) {
    this.defaultRenderMaxMessages = Math.max(1, options.maxMessages ?? DEFAULT_MAX_MESSAGES)
    this.defaultRenderWindowMs = Math.max(1_000, options.maxAgeMs ?? DEFAULT_MAX_AGE_MS)
    this.maxMessages = Math.max(this.defaultRenderMaxMessages, DEFAULT_STORAGE_MAX_MESSAGES)
    this.maxAgeMs = Math.max(this.defaultRenderWindowMs, DEFAULT_STORAGE_MAX_AGE_MS)
    this.maxRenderChars = Math.max(200, options.maxRenderChars ?? DEFAULT_MAX_RENDER_CHARS)
  }

  /** Record a group message and immediately prune expired/excess entries. */
  record(groupId: string, entry: GroupMessageEntry, now: number = entry.timestamp): void {
    let list = this.groups.get(groupId)
    if (list === undefined) {
      list = []
      this.groups.set(groupId, list)
    }
    this.pruneList(list, now)
    if (list.some(item => item.messageId === entry.messageId)) return
    list.push(entry)
    if (list.length > this.maxMessages) {
      list.splice(0, list.length - this.maxMessages)
    }
  }

  /** Return non-expired recent messages for one group in chronological order. */
  getRecent(groupId: string, now: number = Date.now(), excludeMessageId?: string): readonly GroupMessageEntry[] {
    const list = this.groups.get(groupId)
    if (list === undefined) return []
    this.pruneList(list, now)
    if (list.length === 0) {
      this.groups.delete(groupId)
      return []
    }
    return excludeMessageId === undefined
      ? [...list]
      : list.filter(item => item.messageId !== excludeMessageId)
  }

  /** Format recent group messages into a compact, character-bounded prompt block. */
  formatRecentContext(
    groupId: string,
    options: { now?: number; excludeMessageId?: string; maxChars?: number; maxMessages?: number; windowMs?: number } = {},
  ): string | undefined {
    const now = options.now ?? Date.now()
    let entries = this.getRecent(groupId, now, options.excludeMessageId)
    const effectiveWindowMs = options.windowMs !== undefined && options.windowMs > 0
      ? options.windowMs
      : this.defaultRenderWindowMs
    const cutoff = now - effectiveWindowMs
    entries = entries.filter(item => item.timestamp >= cutoff)
    const effectiveMaxMessages = options.maxMessages !== undefined && options.maxMessages > 0
      ? options.maxMessages
      : this.defaultRenderMaxMessages
    if (entries.length > effectiveMaxMessages) {
      entries = entries.slice(entries.length - effectiveMaxMessages)
    }
    if (entries.length === 0) return undefined
    const budget = options.maxChars ?? this.maxRenderChars
    const header = '[群聊近期上下文]'
    const lines: string[] = []
    let used = header.length
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i]
      if (entry === undefined) continue
      const name = entry.senderName.trim() || entry.userId
      const text = entry.text.trim().replace(/\s+/gu, ' ').slice(0, 240)
      if (text === '') continue
      const d = new Date(entry.timestamp)
      const clock = Number.isNaN(d.getTime())
        ? ''
        : `[${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}] `
      const line = `- ${clock}${name}(QQ:${entry.userId}): ${text}`
      if (used + line.length + 1 > budget) break
      lines.unshift(line)
      used += line.length + 1
    }
    return lines.length > 0 ? `${header}\n${lines.join('\n')}` : undefined
  }

  /** Remove all buffered entries for a group or across all groups. */
  clear(groupId?: string): void {
    if (groupId === undefined) this.groups.clear()
    else this.groups.delete(groupId)
  }

  private pruneList(list: GroupMessageEntry[], now: number): void {
    const cutoff = now - this.maxAgeMs
    let removeCount = 0
    while (removeCount < list.length) {
      const item = list[removeCount]
      if (item === undefined || item.timestamp >= cutoff) break
      removeCount += 1
    }
    if (removeCount > 0) list.splice(0, removeCount)
  }
}

/** Short-TTL image context cache preventing image/sticker bursts from bloating context. */
export class ImageContextCache {
  private readonly ttlMs: number
  private readonly maxItems: number
  private readonly chats = new Map<string, CachedImageEntry[]>()

  constructor(options: ImageContextCacheOptions = {}) {
    this.ttlMs = Math.max(1_000, options.ttlMs ?? DEFAULT_IMAGE_TTL_MS)
    this.maxItems = Math.max(1, options.maxItems ?? DEFAULT_IMAGE_MAX_ITEMS)
  }

  /** Add one image entry to the chat cache and evict expired/oldest entries. */
  add(chatId: string, entry: CachedImageEntry, now: number = entry.timestamp): void {
    let list = this.chats.get(chatId)
    if (list === undefined) {
      list = []
      this.chats.set(chatId, list)
    }
    this.pruneList(list, now)
    list.push(entry)
    if (list.length > this.maxItems) {
      list.splice(0, list.length - this.maxItems)
    }
  }

  /** Return all non-expired cached images for a chat. */
  list(chatId: string, now: number = Date.now()): readonly CachedImageEntry[] {
    const list = this.chats.get(chatId)
    if (list === undefined) return []
    this.pruneList(list, now)
    if (list.length === 0) {
      this.chats.delete(chatId)
      return []
    }
    return [...list]
  }

  clear(chatId?: string): void {
    if (chatId === undefined) this.chats.clear()
    else this.chats.delete(chatId)
  }

  private pruneList(list: CachedImageEntry[], now: number): void {
    const cutoff = now - this.ttlMs
    let removeCount = 0
    while (removeCount < list.length) {
      const item = list[removeCount]
      if (item === undefined || item.timestamp >= cutoff) break
      removeCount += 1
    }
    if (removeCount > 0) list.splice(0, removeCount)
  }
}
