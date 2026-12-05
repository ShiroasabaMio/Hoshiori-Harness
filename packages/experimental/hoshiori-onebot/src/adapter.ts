import { lookup } from 'node:dns/promises'
import { readFile, realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, resolve, sep } from 'node:path'
import { Bot, PlatformError, createRenderReport, h, normalize, toText } from '@deepseek-ai/cordis-plugin-im-core'
import type { Context, Fragment, SendResult, Target } from '@deepseek-ai/cordis-plugin-im-core'
import { MessageDebouncer } from './chat-rhythm.ts'
import { messageId, type OneBotConfig } from './config.ts'
import { GroupContextBuffer, ImageContextCache } from './group-buffer.ts'
import { GroupReplyGate, judgeGroupReply } from './group-gate.ts'
import { allowed, decode, object, type OneBotImageSegment, type OneBotMessage } from './protocol.ts'
import { routeFor } from './source-routes.ts'
import { ReverseWebSocket } from './transport.ts'

export function botId(selfId: string): string { return `onebot11:${selfId}` }

function isHttpUrl(url: string | undefined): url is string {
  if (url === undefined) return false
  return /^https?:\/\/\S+$/iu.test(url)
}

const OFFICIAL_QQ_CDN_HOST_RE = /(?:^|\.)(?:nt\.qq\.com\.cn|qpic\.cn|qlogo\.cn)$/iu

function isOfficialQqCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'https:' && OFFICIAL_QQ_CDN_HOST_RE.test(parsed.hostname)
  } catch {
    return false
  }
}

function isFakeIpV4(address: string): boolean {
  const parts = address.split('.').map(Number)
  return parts.length === 4 && parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)
}

function detectImageMime(bytes: Buffer, contentType: string | null): string | undefined {
  const normalized = contentType?.split(';')[0]?.trim().toLowerCase()
  const candidates = [
    ...(normalized && normalized.startsWith('image/') ? [normalized] : []),
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
  ]
  for (const mime of candidates) {
    if (hasImageMagicBytes(bytes, mime)) return mime
  }
  return undefined
}

async function resolveFakeIpQqCdnUrl(rawUrl: string): Promise<string> {
  if (!isOfficialQqCdnUrl(rawUrl)) return rawUrl
  try {
    const parsed = new URL(rawUrl)
    const records = await lookup(parsed.hostname, { all: true })
    if (!records.some(record => record.family === 4 && isFakeIpV4(record.address))) {
      return rawUrl
    }
    let current = rawUrl
    for (let hop = 0; hop <= 2; hop += 1) {
      if (!isOfficialQqCdnUrl(current)) return rawUrl
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      })
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location')
        if (!loc) return rawUrl
        current = new URL(loc, current).toString()
        continue
      }
      if (!res.ok) return rawUrl
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0 || buf.length > 5 * 1024 * 1024) return rawUrl
      const mime = detectImageMime(buf, res.headers.get('content-type'))
      if (mime === undefined) return rawUrl
      return `data:${mime};base64,${buf.toString('base64')}`
    }
    return rawUrl
  } catch {
    return rawUrl
  }
}

const SENSITIVE_PATH_SEGMENT_RE = /(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.env|credentials|cat_memory|猫猫记忆|system32)(?:$|[\\/])/iu
const APPROVED_IMAGE_CACHE_RE = new RegExp(
  '(?:^|[\\\\/])(?:'
  + 'cache|caches|image|images|img|temp|tmp|nt_qq|tencent\\s+files'
  + '|snowluma|napcat|onebot|llonebot|lagrange|go-cqhttp|shamrock|hoshiori'
  + ')(?:$|[\\\\/])',
  'iu',
)

function hasImageMagicBytes(bytes: Buffer, mime: string): boolean {
  if (bytes.length < 12) return false
  if (mime === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  }
  if (mime === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (mime === 'image/gif') {
    return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
  }
  if (mime === 'image/webp') {
    return bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  }
  return false
}

function isApprovedLocalImagePath(resolvedPath: string): boolean {
  if (SENSITIVE_PATH_SEGMENT_RE.test(resolvedPath)) return false
  const normalized = resolvedPath.toLowerCase()
  const allowedRoots = [
    tmpdir(),
    process.env.DSH_HOME,
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
  ]
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map(entry => `${resolve(entry).toLowerCase()}${sep}`)
  const inTmp = allowedRoots[0] !== undefined && normalized.startsWith(allowedRoots[0])
  if (inTmp) return true
  if (APPROVED_IMAGE_CACHE_RE.test(resolvedPath)) return true
  return false
}

/** Bridge OneBot messages and explicit Satori chat targets. */
export class OneBot extends Bot<OneBotConfig> {
  private readonly transport: ReverseWebSocket
  readonly groupBuffer = new GroupContextBuffer()
  readonly imageCache = new ImageContextCache()
  readonly groupGate: GroupReplyGate
  private readonly debouncer: MessageDebouncer<OneBotMessage>
  private readonly groupTriggerSenders = new Map<string, string>()
  private readonly countedGroupReplies = new Set<string>()
  private readonly activeTurnReservations = new Map<string, { release: () => void; timer: ReturnType<typeof setTimeout> }>()

  constructor(ctx: Context, config: OneBotConfig, verifier?: string, warn = (message: string) => { ctx.logger.warn(message) }) {
    super(ctx, config, { id: botId(config.selfId), platform: 'qq', adapter: 'onebot11' })
    this.selfId = config.selfId
    const rhythm = config.rhythm
    this.groupGate = new GroupReplyGate({
      mode: rhythm.groupReplyMode,
      wakeNames: rhythm.groupWakeNames,
      replyCooldownMs: rhythm.groupReplyCooldownSec * 1_000,
      dailyReplyLimit: rhythm.groupDailyReplyLimit,
      botGuardEnabled: rhythm.botGuardEnabled,
      botAccountIds: rhythm.botAccountIds,
    })
    this.debouncer = new MessageDebouncer<OneBotMessage>(
      {
        windowMs: rhythm.privateBatchWindowMs,
        maxWaitMs: rhythm.privateBatchMaxMs,
        getItemId: item => item.messageId,
      },
      async (_key, items) => { await this.emitBatch(items) },
    )
    this.transport = new ReverseWebSocket(config, event => this.receiveEvent(event),
      (online) => { if (online) this.online(); else this.offline() }, warn, verifier)
  }

  runtimeStatus() { return this.transport.status() }

  listen(): Promise<number> { return this.transport.start() }
  override async dispose(): Promise<void> {
    this.debouncer.dispose()
    for (const entry of this.activeTurnReservations.values()) {
      clearTimeout(entry.timer)
      entry.release()
    }
    this.activeTurnReservations.clear()
    await this.transport.close()
    await super.dispose()
  }

  private reserveActiveTurn(groupId: string, msgId: string): void {
    const key = `${groupId}:${msgId}`
    if (this.activeTurnReservations.has(key)) return
    const release = this.groupGate.reserveActive(groupId)
    const timer = setTimeout(() => {
      this.releaseActiveTurn(groupId, msgId)
    }, Math.max(10_000, this.config.turnTimeoutMs + 5_000))
    timer.unref()
    this.activeTurnReservations.set(key, { release, timer })
  }

  /** Release an active-mode reservation once the route turn finishes (or fails/cancels). */
  releaseActiveTurn(groupId: string, msgId: string): void {
    const key = `${groupId}:${msgId}`
    const entry = this.activeTurnReservations.get(key)
    if (entry === undefined) return
    this.activeTurnReservations.delete(key)
    clearTimeout(entry.timer)
    entry.release()
  }

  private async receiveEvent(event: Record<string, unknown>): Promise<void> {
    const value = decode(event, this.selfId)
    if (!value || !allowed(this.config, value.source, value.userId, value.groupId)) return
    if (value.images) {
      for (const image of value.images) {
        this.imageCache.add(value.chatId, {
          ...(image.file === undefined ? {} : { file: image.file }),
          ...(image.url === undefined ? {} : { url: image.url }),
          ...(image.summary === undefined ? {} : { summary: image.summary }),
          senderId: value.userId,
          timestamp: value.time,
        })
      }
    }
    const quoteInfo = value.replyToMessageId === undefined
      ? undefined
      : await this.resolveQuote(value)
    const quotePrefix = quoteInfo?.prefix
    const enrichedText = quotePrefix === undefined ? value.text : `${quotePrefix}\n${value.text}`
    const mergedInitialImages = [
      ...(value.images ?? []),
      ...(quoteInfo?.images ?? []),
    ]
    const valueWithQuoteImages: OneBotMessage = mergedInitialImages.length > 0
      ? { ...value, images: mergedInitialImages }
      : value

    if (value.source === 'group' && value.groupId !== undefined) {
      let memSettings: {
        getSettings?: () => { groupBufferMaxMessages?: number; groupBufferWindowMinutes?: number }
      } | undefined
      try {
        memSettings = (this.ctx as unknown as { get?: (name: string) => unknown }).get?.('xingyaoMemory') as typeof memSettings
      } catch {
        memSettings = undefined
      }
      const liveBufSettings = memSettings?.getSettings?.()
      const recentContext = this.groupBuffer.formatRecentContext(value.groupId, {
        now: value.time,
        excludeMessageId: value.messageId,
        ...(typeof liveBufSettings?.groupBufferMaxMessages === 'number'
          ? { maxMessages: liveBufSettings.groupBufferMaxMessages }
          : {}),
        ...(typeof liveBufSettings?.groupBufferWindowMinutes === 'number'
          ? { windowMs: liveBufSettings.groupBufferWindowMinutes * 60_000 }
          : {}),
      })
      this.groupBuffer.record(value.groupId, {
        messageId: value.messageId,
        userId: value.userId,
        senderName: value.senderName ?? value.userId,
        text: enrichedText,
        timestamp: value.time,
        ...(value.mentionsSelf ? { mentionsSelf: true } : {}),
        ...(value.images ? { imageCount: value.images.length, images: value.images } : {}),
      })
      const decision = this.groupGate.shouldReply(value.groupId, {
        text: value.text,
        senderId: value.userId,
        ...(value.mentionsSelf ? { mentionsSelf: true } : {}),
        now: value.time,
      })
      if (!decision.allowed) return
      if (decision.reason === 'active') {
        const judgeProvider = this.config.rhythm.groupJudgeProvider.trim()
        const judgeModel = this.config.rhythm.groupJudgeModel.trim()
        if (judgeProvider.length === 0 || judgeModel.length === 0) return
        const worthy = await judgeGroupReply(
          this.ctx,
          { provider: judgeProvider, model: judgeModel },
          {
            ...(recentContext === undefined ? {} : { recentContext }),
            senderName: value.senderName ?? value.userId,
            text: enrichedText,
          },
        )
        if (!worthy) return
      }
      if (decision.reason === 'active') {
        this.reserveActiveTurn(value.groupId, value.messageId)
      }
      try {
        this.rememberGroupTriggerSender(value.groupId, value.messageId, value.userId)
        // If the speaker just sent an image in the last 60s and followed up with text, attach up to 2 recent images
        let groupDispatchValue = valueWithQuoteImages
        if ((groupDispatchValue.images?.length ?? 0) === 0 && this.config.rhythm.visionEnabled) {
          const recentSenderImages = this.imageCache
            .list(value.chatId, value.time)
            .filter(img => img.senderId === value.userId && value.time - img.timestamp <= 60_000)
            .slice(-2)
            .map(img => ({
              ...(img.file === undefined ? {} : { file: img.file }),
              ...(img.url === undefined ? {} : { url: img.url }),
              ...(img.summary === undefined ? {} : { summary: img.summary }),
            }))
          if (recentSenderImages.length > 0) {
            groupDispatchValue = { ...groupDispatchValue, images: recentSenderImages }
          }
        }
        const speakerHeader = `[当前发言] ${value.senderName ?? value.userId}(${value.userId}): ${enrichedText}`
        const outboundText = recentContext === undefined
          ? speakerHeader
          : `${recentContext}\n\n${speakerHeader}`
        await this.dispatchToSatori(groupDispatchValue, outboundText)
      } catch (error) {
        this.releaseActiveTurn(value.groupId, value.messageId)
        throw error
      }
      return
    }
    const enrichedValue = quotePrefix === undefined ? valueWithQuoteImages : { ...valueWithQuoteImages, text: enrichedText }
    if (value.source === 'friend' && this.config.rhythm.privateBatchWindowMs > 0) {
      this.debouncer.push(value.chatId, enrichedValue)
      return
    }
    await this.dispatchToSatori(enrichedValue, enrichedText)
  }

  private async resolveQuote(value: OneBotMessage): Promise<{ prefix?: string; images?: OneBotImageSegment[] } | undefined> {
    const refId = value.replyToMessageId
    if (refId === undefined) return undefined
    if (value.groupId !== undefined) {
      const hit = this.groupBuffer.getRecent(value.groupId, value.time).find(item => item.messageId === refId)
      if (hit !== undefined) {
        return {
          prefix: `[引用 ${hit.senderName}: ${hit.text.slice(0, 160)}]`,
          ...(hit.images && hit.images.length > 0 ? { images: [...hit.images] } : {}),
        }
      }
    }
    try {
      const rawId = Number(refId)
      const data = object(await this.transport.request('get_msg', {
        message_id: Number.isSafeInteger(rawId) ? rawId : refId,
      }))
      if (data === undefined) return undefined
      // B4: Verify the fetched quoted message belongs to the same authorized chat and message type.
      if (value.source === 'group') {
        if (data.message_type !== 'group') return undefined
        const fetchedGroup = data.group_id !== undefined ? String(data.group_id).trim() : undefined
        if (fetchedGroup !== value.groupId) return undefined
      } else {
        if (data.message_type !== 'private') return undefined
        const fetchedUser = data.user_id !== undefined ? String(data.user_id).trim() : undefined
        if (fetchedUser === value.userId) {
          // Inbound DM from this exact contact.
        } else if (fetchedUser === this.selfId) {
          // Outbound DM from bot: must prove it was addressed to this exact contact.
          const targetObj = object(data.target)
          const rawRecipient = data.target_id ?? data.peer_id ?? targetObj?.user_id
          const fetchedRecipient = rawRecipient !== undefined ? String(rawRecipient).trim() : undefined
          if (fetchedRecipient !== value.userId) return undefined
        } else {
          return undefined
        }
      }
      const sender = object(data.sender)
      const name = (typeof sender?.card === 'string' && sender.card.trim())
        || (typeof sender?.nickname === 'string' && sender.nickname.trim())
        || String(data.user_id ?? '对方')
      const quotedImages: OneBotImageSegment[] = []
      let rawText = ''
      if (Array.isArray(data.message)) {
        const segTexts: string[] = []
        for (const seg of data.message) {
          const s = object(seg)
          const d = object(s?.data)
          if (s?.type === 'text' && typeof d?.text === 'string') {
            segTexts.push(d.text)
          } else if (s?.type === 'image' && d !== undefined) {
            const url = typeof d.url === 'string' && d.url.trim() ? d.url.trim() : undefined
            const file = typeof d.file === 'string' && d.file.trim() ? d.file.trim() : undefined
            const summary = typeof d.summary === 'string' && d.summary.trim() ? d.summary.trim() : undefined
            if (url !== undefined || file !== undefined) {
              quotedImages.push({
                ...(file === undefined ? {} : { file }),
                ...(url === undefined ? {} : { url }),
                ...(summary === undefined ? {} : { summary }),
              })
            }
            segTexts.push(summary ? `[图片:${summary}]` : '[图片]')
          }
        }
        rawText = segTexts.join('').trim()
      }
      if (rawText.length === 0 && typeof data.raw_message === 'string') {
        rawText = data.raw_message.trim()
      }
      if (rawText.length === 0 && quotedImages.length === 0) return undefined
      return {
        ...(rawText.length > 0 ? { prefix: `[引用 ${name}: ${rawText.slice(0, 160)}]` } : {}),
        ...(quotedImages.length > 0 ? { images: quotedImages } : {}),
      }
    } catch {
      return undefined
    }
  }

  private async resolveImageSrc(image: OneBotImageSegment): Promise<string | undefined> {
    const rawUrl = image.url?.trim()
    if (rawUrl !== undefined && rawUrl.startsWith('data:image/')) return rawUrl
    if (isHttpUrl(rawUrl)) return await resolveFakeIpQqCdnUrl(rawUrl)
    if (typeof image.file !== 'string' || image.file.trim().length === 0) return undefined
    try {
      const data = object(await this.transport.request('get_image', { file: image.file.trim() }))
      if (data === undefined) return undefined
      if (typeof data.url === 'string' && isHttpUrl(data.url.trim())) {
        return await resolveFakeIpQqCdnUrl(data.url.trim())
      }
      if (typeof data.base64 === 'string' && data.base64.trim().length > 0) {
        const b64 = data.base64.trim()
        return b64.startsWith('data:image/') ? b64 : `data:image/png;base64,${b64}`
      }
      if (typeof data.file === 'string' && data.file.trim().length > 0) {
        const localPath = data.file.trim()
        const ext = extname(localPath).toLowerCase()
        const mimeByExt: Record<string, string> = {
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
          '.gif': 'image/gif',
        }
        const mime = mimeByExt[ext]
        if (mime !== undefined) {
          const resolved = await realpath(localPath)
          if (isApprovedLocalImagePath(resolved)) {
            const info = await stat(resolved)
            if (info.isFile() && info.size > 0 && info.size <= 5 * 1024 * 1024) {
              const bytes = await readFile(resolved)
              if (hasImageMagicBytes(bytes, mime)) {
                return `data:${mime};base64,${bytes.toString('base64')}`
              }
            }
          }
        }
      }
      return undefined
    } catch {
      return undefined
    }
  }

  private async emitBatch(items: readonly OneBotMessage[]): Promise<void> {
    const latest = items[items.length - 1]
    if (latest === undefined) return
    if (items.length === 1) {
      await this.dispatchToSatori(latest, latest.text)
      return
    }
    const mergedText = items.map(item => item.text).join('\n')
    const mergedImages = items.flatMap(item => item.images ?? [])
    await this.dispatchToSatori(
      { ...latest, ...(mergedImages.length > 0 ? { images: mergedImages } : {}) },
      mergedText,
    )
  }

  private rememberGroupTriggerSender(groupId: string, msgId: string, userId: string): void {
    const key = `${groupId}:${msgId}`
    this.groupTriggerSenders.set(key, userId)
    if (this.groupTriggerSenders.size > 256) {
      const oldest = this.groupTriggerSenders.keys().next().value
      if (oldest !== undefined) this.groupTriggerSenders.delete(oldest)
    }
  }

  private async dispatchToSatori(value: OneBotMessage, outboundText: string): Promise<void> {
    const id = `${value.chatId}:${value.messageId}`
    const children: Fragment[] = [h.text(outboundText)]
    if (this.config.rhythm.visionEnabled && value.images) {
      for (const image of value.images) {
        const src = await this.resolveImageSrc(image)
        if (src !== undefined) {
          children.push(h('img', {
            src,
            ...(image.summary === undefined ? {} : { alt: image.summary }),
          }))
        }
      }
    }
    await this.receive(this.session({
      id, type: 'message', timestamp: value.time,
      message: {
        id, time: value.time, chat: { id: value.chatId, type: value.source === 'group' ? 'group' : 'direct' },
        sender: { id: value.userId, ...(value.senderName === undefined ? {} : { name: value.senderName }) },
        content: h('message', ...children),
        mentions: { all: false, self: Boolean(value.mentionsSelf), users: [] }, referrer: undefined,
      },
    }))
  }

  override async send(target: Target, fragment: Fragment): Promise<SendResult> {
    const destination = routeFor(this.config, target.chat)?.destination
    if (!destination || target.thread !== undefined) {
      throw new PlatformError('permission', 'OneBot outbound target is not enabled.', { published: 'no' })
    }
    const content = normalize(fragment)
    type SatoriNode = { type?: string; key?: string; attrs?: Record<string, unknown>; children?: readonly unknown[] }
    const imageSegments: Array<{ type: string; data: Record<string, string> }> = []
    const textParts: string[] = []
    let quoteId: string | undefined
    let triggerId: string | undefined
    const walkNodes = (nodes: readonly SatoriNode[]): void => {
      for (const node of nodes) {
        if (node.type === 'quote' && typeof node.attrs?.id === 'string') {
          const parsedQuote = messageId(node.attrs.id)
          if (parsedQuote !== undefined) {
            if (triggerId === undefined) triggerId = parsedQuote
            const isMetaOnly = node.key === 'meta' || node.attrs.key === 'meta'
            if (!isMetaOnly && quoteId === undefined) quoteId = parsedQuote
          }
          continue
        }
        if (node.type === 'img' && typeof node.attrs?.src === 'string') {
          const src = node.attrs.src.trim()
          const b64Idx = src.indexOf(';base64,')
          if (src.startsWith('data:') && b64Idx !== -1) {
            imageSegments.push({ type: 'image', data: { file: `base64://${src.slice(b64Idx + ';base64,'.length)}` } })
          } else if (isHttpUrl(src)) {
            imageSegments.push({ type: 'image', data: { file: src } })
          }
          continue
        }
        if (node.type === 'text' && typeof node.attrs?.content === 'string') {
          textParts.push(node.attrs.content)
          continue
        }
        if (node.type === 'br') {
          textParts.push('\n')
          continue
        }
        if (Array.isArray(node.children)) {
          walkNodes(node.children as readonly SatoriNode[])
        }
      }
    }
    const rootNodes = Array.isArray(content) ? (content as readonly SatoriNode[]) : [content as unknown as SatoriNode]
    walkNodes(rootNodes)
    const text = (imageSegments.length > 0 || quoteId !== undefined || triggerId !== undefined)
      ? textParts.join('')
      : toText(content)
    if ((!text.trim() && imageSegments.length === 0) || Buffer.byteLength(text) > 8192) {
      throw new PlatformError('limit', 'OneBot reply is empty or exceeds the text limit.', { published: 'no' })
    }
    const segments: Array<{ type: string; data: Record<string, string> }> = [
      ...(quoteId === undefined ? [] : [{ type: 'reply', data: { id: quoteId } }]),
      ...(text.trim() ? [{ type: 'text', data: { text } }] : []),
      ...imageSegments,
    ]
    const data = await this.transport.request(destination.action, {
      ...destination.params,
      message: segments,
    })
    const id = messageId(object(data)?.message_id)
    if (id === undefined) throw new PlatformError('fatal', 'OneBot success response has no usable message ID.')
    const time = Date.now()
    if (target.chat.type === 'group' && target.chat.id.startsWith('group:')) {
      const groupId = target.chat.id.slice('group:'.length)
      const effectiveTrigger = triggerId ?? quoteId
      const replyKey = effectiveTrigger !== undefined ? `${groupId}:${effectiveTrigger}` : `${groupId}:${id}`
      if (!this.countedGroupReplies.has(replyKey)) {
        this.countedGroupReplies.add(replyKey)
        if (this.countedGroupReplies.size > 256) {
          const oldest = this.countedGroupReplies.values().next().value
          if (oldest !== undefined) this.countedGroupReplies.delete(oldest)
        }
        const triggerSenderId = effectiveTrigger !== undefined ? this.groupTriggerSenders.get(replyKey) : undefined
        this.groupGate.recordReply(groupId, time, triggerSenderId)
        if (effectiveTrigger !== undefined) this.releaseActiveTurn(groupId, effectiveTrigger)
      }
      if (text.trim().length > 0) {
        this.groupBuffer.record(groupId, {
          messageId: id,
          userId: this.selfId,
          senderName: '星瑶(你)',
          text: text.trim(),
          timestamp: time,
        })
      }
    }
    const kind = imageSegments.length > 0 && !text.trim() ? 'image' : 'text'
    const result: SendResult = {
      handle: { bot: this.id, target, mode: 'text', parts: [{ id: `${target.chat.id}:${id}`, kind, time }],
        createdAt: time, edits: 0, content },
      report: createRenderReport(),
    }
    this.ctx.emit('send', this, result)
    return result
  }
}
