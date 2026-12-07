import { accountId, messageId, type OneBotConfig, type SourceKind } from './config.ts'

export interface OneBotImageSegment {
  file?: string
  url?: string
  summary?: string
}

/** A bounded video segment accepted from OneBot 11 (`video` segment). */
export interface OneBotVideoSegment {
  file?: string
  url?: string
  name?: string
}

/** A bounded named TXT attachment accepted from the bridge. */
export interface OneBotTextFile {
  name: string
  id?: string
  url?: string
  bus?: number
}

export interface OneBotMessage {
  source: SourceKind
  userId: string
  senderName?: string
  groupId?: string
  messageId: string
  replyToMessageId?: string
  text: string
  time: number
  chatId: string
  mentionsSelf?: boolean
  images?: OneBotImageSegment[]
  videos?: OneBotVideoSegment[]
  files?: OneBotTextFile[]
}

export function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function cleanCardField(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const collapsed = value.replace(/[\u0000-\u001f]+/gu, ' ').trim()
  if (!collapsed) return undefined
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1)}…` : collapsed
}

function pickHttpCardUrl(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (/^https?:\/\/\S+$/iu.test(trimmed) && trimmed.length <= 256) return trimmed
  }
  return undefined
}

/**
 * Extract a concise, safe summary from a OneBot `json` card segment (such as
 * Bilibili, Douyin, Xiaohongshu mini-program or link share cards).
 * @param rawData - Raw `segment.data.data` JSON string or parsed object.
 * @returns Human-readable card tag, or undefined when the payload is not a recognizable card.
 */
export function parseJsonCardSummary(rawData: unknown): string | undefined {
  let root: Record<string, unknown> | undefined
  if (typeof rawData === 'string') {
    if (rawData.length === 0 || rawData.length > 32_768) return undefined
    try {
      root = object(JSON.parse(rawData))
    } catch (_invalidJson) {
      return undefined
    }
  } else {
    root = object(rawData)
  }
  if (root === undefined) return undefined

  const meta = object(root.meta)
  const detail = object(meta?.detail_1)
  const news = object(meta?.news)
  const music = object(meta?.music)
  const container = detail ?? news ?? music

  const platform = cleanCardField(
    detail?.title ?? news?.tag ?? music?.tag ?? root.desc,
    40,
  )
  const title = cleanCardField(
    detail?.desc ?? news?.title ?? music?.title ?? root.prompt,
    140,
  )
  const extraDesc = cleanCardField(
    detail === undefined ? (news?.desc ?? music?.desc) : undefined,
    100,
  )
  const url = pickHttpCardUrl(
    container?.qqdocurl,
    container?.jumpUrl,
    container?.url,
    container?.musicUrl,
  )

  const segments: string[] = []
  if (platform) segments.push(platform)
  if (title && title !== platform) segments.push(`标题: ${title}`)
  if (extraDesc && extraDesc !== title) segments.push(extraDesc)
  if (url) segments.push(`链接: ${url}`)
  if (segments.length === 0) return undefined
  return `[分享卡片: ${segments.join(' | ')}]`
}

/**
 * Parse a text-file segment without treating any path as a local file.
 * @param value - Wire message segment.
 * @returns One TXT reference, if advertised by this segment.
 */
export function textFile(value: unknown): OneBotTextFile | undefined {
  const segment = object(value)
  const data = object(segment?.data)
  if (segment?.type !== 'file' || !data) return
  const rawName = data.name ?? data.file_name
  if (typeof rawName !== 'string') return
  const name = rawName.split(/[\\/]/u).at(-1)?.trim()
  if (!name || name.length > 150 || !/\.txt$/iu.test(name) || /[\u0000-\u001f]/u.test(name)) return
  const rawId = data.file_id ?? data.id
  const id = typeof rawId === 'string' && rawId.length <= 512 ? rawId : undefined
  const url = typeof data.url === 'string' && data.url.length <= 60_000 ? data.url : undefined
  const bus = Number(data.busid)
  return { name, ...(id ? { id } : {}), ...(url ? { url } : {}), ...(Number.isSafeInteger(bus) && bus >= 0 ? { bus } : {}) }
}

/** Classify the wire event before applying any deployment policy. */
export function classify(event: Record<string, unknown>): SourceKind | undefined {
  if (event.post_type !== 'message') return
  if (event.message_type === 'group') return 'group'
  if (event.message_type !== 'private') return
  if (event.sub_type === 'friend') return 'friend'
  if (event.sub_type === 'group') return 'groupTemporary'
}

export function decode(event: Record<string, unknown>, selfId: string): OneBotMessage | undefined {
  const source = classify(event)
  const userId = accountId(event.user_id)
  const id = messageId(event.message_id)
  if (!source || !userId || !id || accountId(event.self_id) !== selfId || userId === selfId) return
  const groupId = accountId(event.group_id ?? (source === 'groupTemporary' ? event.temp_source_group_id ?? object(event.sender)?.group_id : undefined))
  if (source !== 'friend' && !groupId) return
  if (!Array.isArray(event.message) || event.message.length === 0) return
  const parts: string[] = []
  const images: OneBotImageSegment[] = []
  const videos: OneBotVideoSegment[] = []
  const files: OneBotTextFile[] = []
  let mentionsSelf = false
  let replyToMessageId: string | undefined
  for (const value of event.message) {
    const segment = object(value)
    const data = object(segment?.data)
    if (segment?.type === 'text' && typeof data?.text === 'string') {
      parts.push(data.text)
      continue
    }
    if (segment?.type === 'reply') {
      const refId = messageId(data?.id)
      if (refId !== undefined) replyToMessageId = refId
      continue
    }
    if (segment?.type === 'at' && (typeof data?.qq === 'string' || typeof data?.qq === 'number')) {
      const targetQq = String(data.qq).trim()
      if (!targetQq) continue
      if (targetQq === selfId) mentionsSelf = true
      else parts.push(`@${targetQq} `)
      continue
    }
    if (segment?.type === 'image' && data !== undefined) {
      const url = typeof data.url === 'string' && data.url.trim() ? data.url.trim() : undefined
      const file = typeof data.file === 'string' && data.file.trim() ? data.file.trim() : undefined
      if (url === undefined && file === undefined) {
        parts.push('[图片]')
        continue
      }
      const summary = typeof data.summary === 'string' && data.summary.trim() ? data.summary.trim() : undefined
      images.push({
        ...(file === undefined ? {} : { file }),
        ...(url === undefined ? {} : { url }),
        ...(summary === undefined ? {} : { summary }),
      })
      parts.push(summary ? `[图片:${summary}]` : '[图片]')
      continue
    }
    if (segment?.type === 'face' || segment?.type === 'mface' || segment?.type === 'marketface') {
      parts.push('[表情]')
      continue
    }
    if (segment?.type === 'record') {
      parts.push('[语音]')
      continue
    }
    if (segment?.type === 'video') {
      const url = typeof data?.url === 'string' && data.url.trim() && data.url.length <= 60_000 ? data.url.trim() : undefined
      const file = typeof data?.file === 'string' && data.file.trim() && data.file.length <= 4096 ? data.file.trim() : undefined
      const rawName = data?.name ?? data?.file_name
      const name = typeof rawName === 'string' && rawName.trim() ? rawName.split(/[\\/]/u).at(-1)?.trim().slice(0, 150) : undefined
      if ((url !== undefined || file !== undefined) && videos.length < 2) {
        videos.push({
          ...(file === undefined ? {} : { file }),
          ...(url === undefined ? {} : { url }),
          ...(name === undefined ? {} : { name }),
        })
      }
      parts.push(name ? `[视频:${name}]` : '[视频]')
      continue
    }
    if (segment?.type === 'forward') {
      parts.push('[合并转发]')
      continue
    }
    if (segment?.type === 'file') {
      const file = textFile(value)
      if (file !== undefined && files.length < 3) files.push(file)
      parts.push(file === undefined ? '[文件]' : `[TXT: ${file.name}]`)
      continue
    }
    if (segment?.type === 'json') {
      parts.push(parseJsonCardSummary(data?.data) ?? '[卡片消息]')
      continue
    }
    if (segment?.type === 'xml') {
      parts.push('[卡片消息]')
      continue
    }
    // Ignore other auxiliary OneBot segments without dropping the rest of the message.
  }
  let text = parts.join('')
  if (!text.trim()) {
    if (mentionsSelf) text = '[提到你]'
    else if (replyToMessageId !== undefined) text = '[引用回复]'
    else return
  }
  if (Buffer.byteLength(text) > 8192) return
  const sender = object(event.sender)
  const card = typeof sender?.card === 'string' ? sender.card.trim() : ''
  const nickname = typeof sender?.nickname === 'string' ? sender.nickname.trim() : ''
  const senderName = card || nickname || undefined
  const chatId = source === 'friend' ? `friend:${userId}`
    : source === 'group' ? `group:${groupId}` : `groupTemporary:${groupId}:${userId}`
  const time = typeof event.time === 'number' && Number.isSafeInteger(event.time * 1000) && event.time > 0
    ? event.time * 1000 : Date.now()
  return {
    source,
    userId,
    ...(senderName === undefined ? {} : { senderName }),
    ...(groupId === undefined ? {} : { groupId }),
    messageId: id,
    ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
    text,
    time,
    chatId,
    ...(mentionsSelf ? { mentionsSelf: true } : {}),
    ...(images.length > 0 ? { images } : {}),
    ...(videos.length > 0 ? { videos } : {}),
    ...(files.length > 0 ? { files } : {}),
  }
}

/** Apply the source-specific allowlists. Allowlisted groups accept all non-self group members. */
export function allowed(config: OneBotConfig, source: SourceKind, user: string, group?: string): boolean {
  const policy = config.sources[source]
  if (config.enabled === false || !policy.enabled || user === config.selfId) return false
  if (source === 'group') return group !== undefined && policy.allowGroupIds.includes(group)
  return policy.allowUserIds.includes(user)
    && (source === 'friend' || (group !== undefined && policy.allowGroupIds.includes(group)))
}
