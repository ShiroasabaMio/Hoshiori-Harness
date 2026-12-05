import { accountId, messageId, type OneBotConfig, type SourceKind } from './config.ts'

export interface OneBotImageSegment {
  file?: string
  url?: string
  summary?: string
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
}

export function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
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
      parts.push('[视频]')
      continue
    }
    if (segment?.type === 'forward') {
      parts.push('[合并转发]')
      continue
    }
    if (segment?.type === 'file') {
      parts.push('[文件]')
      continue
    }
    if (segment?.type === 'json' || segment?.type === 'xml') {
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
  }
}

/** Apply the source-specific allowlists. Allowlisted groups accept all non-self group members. */
export function allowed(config: OneBotConfig, source: SourceKind, user: string, group?: string): boolean {
  const policy = config.sources[source]
  if (!policy.enabled || user === config.selfId) return false
  if (source === 'group') return group !== undefined && policy.allowGroupIds.includes(group)
  return policy.allowUserIds.includes(user)
    && (source === 'friend' || (group !== undefined && policy.allowGroupIds.includes(group)))
}
