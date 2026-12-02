import { accountId, messageId, type OneBotConfig, type SourceKind } from './config.ts'

export interface OneBotMessage {
  source: SourceKind
  userId: string
  groupId?: string
  messageId: string
  text: string
  time: number
  chatId: string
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
  for (const value of event.message) {
    const segment = object(value)
    const data = object(segment?.data)
    if (segment?.type !== 'text' || typeof data?.text !== 'string') return
    parts.push(data.text)
  }
  const text = parts.join('')
  if (!text.trim() || Buffer.byteLength(text) > 8192) return
  const chatId = source === 'friend' ? `friend:${userId}`
    : source === 'group' ? `group:${groupId}` : `groupTemporary:${groupId}:${userId}`
  const time = typeof event.time === 'number' && Number.isSafeInteger(event.time * 1000) && event.time > 0
    ? event.time * 1000 : Date.now()
  return { source, userId, ...groupId === undefined ? {} : { groupId }, messageId: id, text, time, chatId }
}

/** Apply the source-specific allowlists with a deny-by-default user policy. */
export function allowed(config: OneBotConfig, source: SourceKind, user: string, group?: string): boolean {
  const policy = config.sources[source]
  return policy.enabled && user !== config.selfId && policy.allowUserIds.includes(user)
    && (source === 'friend' || (group !== undefined && policy.allowGroupIds.includes(group)))
}
