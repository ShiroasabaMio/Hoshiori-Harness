/**
 * Human-like QQ chat rhythm helpers ported from `astrbot_plugin_cat_dsh`:
 * - Semantic multi-bubble splitting (preserving code blocks & structured lists)
 * - Per-chat burst debouncing (merging rapid consecutive messages into one turn)
 */

export interface BubbleSplitOptions {
  /** Whether semantic bubble splitting is enabled. Defaults to `true`. */
  readonly enabled?: boolean
  /** Maximum number of QQ bubbles per reply (1 to 3). Defaults to `3`. */
  readonly maxBubbles?: number
  /** Replies shorter than this UTF-16 length stay in one bubble. Defaults to `60`. */
  readonly minLengthToSplit?: number
}

const CODE_FENCE_RE = /```/u
const STRUCTURED_LIST_RE = /(?:^|\n)\s*(?:[-*+]|\d+\.)\s+\S/u
const MARKDOWN_TABLE_RE = /(?:^|\n)\s*\|.+\|\s*(?:\n\s*\|[-:\s|]+\|)/u
const DSML_OPEN_RE = /<[|｜]{1,2}\s*DSML\s*[|｜]{1,2}/iu
const DSML_TAG_RE = /<\/?[|｜]{1,2}\s*DSML\s*[|｜]{1,2}[^>]*>/giu
const DSML_MSG_PARAM_RE = new RegExp(
  '<[|｜]{1,2}\\s*DSML\\s*[|｜]{1,2}\\s*parameter\\s+name="(?:message|text|content)"[^>]*>'
  + '([\\s\\S]*?)<\\/[|｜]{1,2}\\s*DSML\\s*[|｜]{1,2}\\s*parameter>',
  'giu',
)

/**
 * Strip leaked raw DSML/tool-call markup from outbound QQ text.
 * If a model erroneously emits raw `<|DSML| invoke name="im_reply">` blocks in
 * plain text, extract the human message payload and remove all protocol tags.
 */
export function sanitizeOutboundReply(rawText: string): string {
  const trimmed = rawText.trim()
  if (trimmed.length === 0) return ''
  if (!DSML_OPEN_RE.test(trimmed)) return trimmed

  const extracted: string[] = []
  let match: RegExpExecArray | null
  DSML_MSG_PARAM_RE.lastIndex = 0
  while ((match = DSML_MSG_PARAM_RE.exec(trimmed)) !== null) {
    const body = (match[1] ?? '').trim()
    // Skip short numeric/id-only stray parameters (e.g. "15").
    if (body.length > 0 && !/^\d+$/u.test(body)) {
      extracted.push(body)
    }
  }
  if (extracted.length > 0) {
    return extracted.join('\n\n').replace(DSML_TAG_RE, '').trim()
  }
  return trimmed.replace(DSML_TAG_RE, '').trim()
}

/**
 * Split a conversational reply into 1..3 natural QQ chat bubbles.
 * Technical outputs (code blocks, markdown lists/tables) and short replies are
 * never split so formatting stays intact.
 */
export function splitIntoBubbles(
  rawText: string,
  options: BubbleSplitOptions = {},
): string[] {
  const text = rawText.trim()
  if (text.length === 0) return []
  const enabled = options.enabled ?? true
  const maxBubbles = Math.max(1, Math.min(3, Math.floor(options.maxBubbles ?? 3)))
  const minLength = Math.max(20, Math.floor(options.minLengthToSplit ?? 60))

  if (!enabled || maxBubbles <= 1 || text.length <= minLength) return [text]
  if (CODE_FENCE_RE.test(text) || STRUCTURED_LIST_RE.test(text) || MARKDOWN_TABLE_RE.test(text)) {
    return [text]
  }

  const paragraphs = text
    .split(/\n{2,}/u)
    .map(part => part.trim())
    .filter(part => part.length > 0)

  if (paragraphs.length >= 2) {
    return mergeIntoCap(paragraphs, maxBubbles, '\n\n')
  }

  const sentences = splitSentences(text)
  if (sentences.length < 2) return [text]
  return balanceSentences(sentences, maxBubbles)
}

function splitSentences(text: string): string[] {
  const parts: string[] = []
  let start = 0
  const re = /[。！？!?～~]+(?:[”’"'」』）)])?/gu
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const end = match.index + match[0].length
    const slice = text.slice(start, end).trim()
    if (slice.length > 0) parts.push(slice)
    start = end
  }
  const tail = text.slice(start).trim()
  if (tail.length > 0) parts.push(tail)
  return parts
}

function mergeIntoCap(items: readonly string[], cap: number, glue: string): string[] {
  if (items.length <= cap) return [...items]
  const buckets = items.slice(0, cap - 1)
  buckets.push(items.slice(cap - 1).join(glue))
  return buckets
}

function balanceSentences(sentences: readonly string[], maxBubbles: number): string[] {
  const totalLen = sentences.reduce((sum, s) => sum + s.length, 0)
  const targetCount = totalLen < 120 ? Math.min(2, maxBubbles) : maxBubbles
  const targetLen = Math.ceil(totalLen / targetCount)
  const buckets: string[] = []
  let current = ''
  for (let i = 0; i < sentences.length; i += 1) {
    const sentence = sentences[i]
    if (sentence === undefined) continue
    const next = current.length === 0 ? sentence : `${current}${sentence}`
    const remaining = sentences.length - 1 - i
    const needMoreBuckets = targetCount - buckets.length - 1
    if (current.length > 0 && next.length > targetLen && buckets.length < targetCount - 1) {
      buckets.push(current)
      current = sentence
    } else if (remaining < needMoreBuckets && buckets.length < targetCount - 1) {
      buckets.push(next)
      current = ''
    } else {
      current = next
    }
  }
  if (current.length > 0) buckets.push(current)
  return buckets.length > 0 ? buckets : [sentences.join('')]
}

export interface DebouncerOptions<T = unknown> {
  /** Idle window after the latest message before flushing (ms). */
  readonly windowMs: number
  /** Maximum wait from the first message in a burst before forced flush (ms). */
  readonly maxWaitMs: number
  /** Optional item identifier extractor for per-key deduplication across redeliveries. */
  readonly getItemId?: (item: T) => string
}

interface PendingBatch<T> {
  readonly items: T[]
  idleTimer: ReturnType<typeof setTimeout> | undefined
  maxTimer: ReturnType<typeof setTimeout> | undefined
}

const MAX_SEEN_IDS_PER_KEY = 512

/**
 * Per-key burst debouncer that merges rapid consecutive QQ messages into one
 * batch before delivering them to the agent loop, preserving strict per-key
 * flush order and deduplicating redelivered message IDs.
 */
export class MessageDebouncer<T> {
  private readonly batches = new Map<string, PendingBatch<T>>()
  private readonly chains = new Map<string, Promise<void>>()
  private readonly seenIds = new Map<string, Set<string>>()

  constructor(
    private readonly options: DebouncerOptions<T>,
    private readonly onFlush: (key: string, items: readonly T[]) => void | Promise<void>,
    private readonly onError?: (key: string, error: unknown) => void,
  ) {}

  private rememberId(key: string, id: string): boolean {
    let seen = this.seenIds.get(key)
    if (seen === undefined) {
      seen = new Set<string>()
      this.seenIds.set(key, seen)
    }
    if (seen.has(id)) return false
    seen.add(id)
    if (seen.size > MAX_SEEN_IDS_PER_KEY) {
      const oldest = seen.values().next().value
      if (oldest !== undefined) seen.delete(oldest)
    }
    return true
  }

  private invokeFlush(key: string, items: readonly T[]): void {
    const run = (): Promise<void> | void => {
      try {
        const result = this.onFlush(key, items)
        if (result !== undefined && typeof (result as Promise<void>).then === 'function') {
          return (result as Promise<void>).catch((error: unknown) => {
            this.onError?.(key, error)
          })
        }
      } catch (error: unknown) {
        this.onError?.(key, error)
      }
    }
    const previous = this.chains.get(key)
    if (previous === undefined) {
      const pending = run()
      if (pending !== undefined) {
        this.chains.set(key, pending)
        void pending.finally(() => {
          if (this.chains.get(key) === pending) this.chains.delete(key)
        })
      }
      return
    }
    const next = previous.then(() => run())
    this.chains.set(key, next)
    void next.finally(() => {
      if (this.chains.get(key) === next) {
        this.chains.delete(key)
      }
    })
  }

  /** Enqueue an item under `key`. When `windowMs <= 0`, flushes immediately. */
  push(key: string, item: T): void {
    const itemId = this.options.getItemId?.(item)
    if (itemId !== undefined && !this.rememberId(key, itemId)) {
      return
    }
    if (this.options.windowMs <= 0) {
      this.invokeFlush(key, [item])
      return
    }
    let batch = this.batches.get(key)
    if (batch === undefined) {
      batch = { items: [], idleTimer: undefined, maxTimer: undefined }
      this.batches.set(key, batch)
      const maxWait = Math.max(this.options.windowMs, this.options.maxWaitMs)
      batch.maxTimer = setTimeout(() => { this.flush(key) }, maxWait)
      batch.maxTimer.unref()
    }
    batch.items.push(item)
    if (batch.idleTimer !== undefined) clearTimeout(batch.idleTimer)
    batch.idleTimer = setTimeout(() => { this.flush(key) }, this.options.windowMs)
    batch.idleTimer.unref()
  }

  /** Immediately flush all buffered items for `key`. */
  flush(key: string): void {
    const batch = this.batches.get(key)
    if (batch === undefined) return
    this.batches.delete(key)
    if (batch.idleTimer !== undefined) clearTimeout(batch.idleTimer)
    if (batch.maxTimer !== undefined) clearTimeout(batch.maxTimer)
    if (batch.items.length > 0) {
      this.invokeFlush(key, batch.items)
    }
  }

  /** Cancel all pending timers on shutdown. */
  dispose(): void {
    for (const batch of this.batches.values()) {
      if (batch.idleTimer !== undefined) clearTimeout(batch.idleTimer)
      if (batch.maxTimer !== undefined) clearTimeout(batch.maxTimer)
    }
    this.batches.clear()
    this.seenIds.clear()
  }
}
