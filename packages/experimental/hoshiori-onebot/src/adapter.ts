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
import { allowed, decode, object, parseJsonCardSummary, textFile, type OneBotImageSegment, type OneBotMessage, type OneBotTextFile, type OneBotVideoSegment } from './protocol.ts'
import { routeFor } from './source-routes.ts'
import { ReverseWebSocket } from './transport.ts'

export function botId(selfId: string): string { return `onebot11:${selfId}` }

/** Format a Unix epoch ms timestamp into compact local `YYYY-MM-DD HH:mm:ss`. */
export function formatLocalTimestamp(ms: number): string {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
    + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** Build the official public QQ HD avatar URL for a numeric QQ user ID. */
export function qqAvatarUrl(userId: string): string {
  return `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(userId)}&s=640`
}

/** Normalized read-only QQ user/member profile returned by OneBot 11 RPCs. */
export interface OneBotUserProfile {
  readonly userId: string
  readonly groupId?: string
  readonly nickname?: string
  readonly card?: string
  readonly role?: string
  readonly title?: string
  readonly sex?: string
  readonly age?: number
  readonly level?: string
  readonly qid?: string
  readonly sign?: string
  readonly joinTime?: string
  readonly lastSentTime?: string
  readonly avatarUrl: string
}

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

/** Fetch an official QQ CDN image URL (validating host, redirects, size, and magic bytes). */
export async function fetchQqCdnImage(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<{ readonly mediaType: string; readonly bytes: Buffer; readonly data: string } | undefined> {
  if (!isOfficialQqCdnUrl(rawUrl)) return undefined
  try {
    let current = rawUrl
    const timeout = AbortSignal.timeout(15_000)
    const effectiveSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    for (let hop = 0; hop <= 2; hop += 1) {
      if (!isOfficialQqCdnUrl(current)) return undefined
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: effectiveSignal,
      })
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location')
        if (!loc) return undefined
        current = new URL(loc, current).toString()
        continue
      }
      if (!res.ok) return undefined
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0 || buf.length > 5 * 1024 * 1024) return undefined
      const mime = detectImageMime(buf, res.headers.get('content-type'))
      if (mime === undefined) return undefined
      return { mediaType: mime, bytes: buf, data: buf.toString('base64') }
    }
    return undefined
  } catch {
    return undefined
  }
}

async function resolveFakeIpQqCdnUrl(rawUrl: string): Promise<string> {
  if (!isOfficialQqCdnUrl(rawUrl)) return rawUrl
  try {
    const parsed = new URL(rawUrl)
    const records = await lookup(parsed.hostname, { all: true })
    if (!records.some(record => record.family === 4 && isFakeIpV4(record.address))) {
      return rawUrl
    }
    const fetched = await fetchQqCdnImage(rawUrl)
    return fetched === undefined ? rawUrl : `data:${fetched.mediaType};base64,${fetched.data}`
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
  if (allowedRoots.some(root => normalized.startsWith(root))) return true
  if (APPROVED_IMAGE_CACHE_RE.test(resolvedPath)) return true
  return false
}

/** Bridge OneBot messages and explicit Satori chat targets. */
export class OneBot extends Bot<OneBotConfig> {
  private transport: ReverseWebSocket
  private disposed = false
  private reloadWork = Promise.resolve()
  readonly groupBuffer = new GroupContextBuffer()
  readonly imageCache = new ImageContextCache()
  readonly groupGate: GroupReplyGate
  private readonly debouncer: MessageDebouncer<OneBotMessage>
  private readonly groupTriggerSenders = new Map<string, string>()
  private readonly countedGroupReplies = new Set<string>()
  private readonly activeTurnReservations = new Map<string, { release: () => void; timer: ReturnType<typeof setTimeout> }>()

  constructor(ctx: Context, config: OneBotConfig, verifier?: string,
    warn = (message: string) => { ctx.logger.warn(message) },
    private readonly activity?: import('./activity.ts').OneBotActivity,
  ) {
    super(ctx, config, { id: botId(config.selfId), platform: 'qq', adapter: 'onebot11' })
    this.selfId = config.selfId
    const rhythm = config.rhythm
    this.groupGate = new GroupReplyGate()
    this.configureGroupGate(rhythm)
    const readRhythm = () => this.config.rhythm
    this.debouncer = new MessageDebouncer<OneBotMessage>(
      {
        get windowMs() { return readRhythm().privateBatchWindowMs },
        get maxWaitMs() { return readRhythm().privateBatchMaxMs },
        getItemId: item => item.messageId,
      },
      async (_key, items) => { await this.emitBatch(items) },
    )
    this.transport = this.createTransport(config, verifier, warn)
  }

  private configureGroupGate(rhythm: OneBotConfig['rhythm']): void {
    this.groupGate.configure({
      mode: rhythm.groupReplyMode,
      wakeNames: rhythm.groupWakeNames,
      replyCooldownMs: rhythm.groupReplyCooldownSec * 1_000,
      dailyReplyLimit: rhythm.groupDailyReplyLimit,
      botGuardEnabled: rhythm.botGuardEnabled,
      botAccountIds: rhythm.botAccountIds,
      activeReplyProbability: rhythm.groupActiveReplyProbability,
    })
  }

  private createTransport(config: OneBotConfig, verifier: string | undefined, warn: (message: string) => void): ReverseWebSocket {
    return new ReverseWebSocket(config, event => this.receiveEvent(event),
      (online) => { if (online) this.online(); else this.offline() }, warn, verifier)
  }

  /**
   * Apply current message and reply policy to this account.
   * @param config - Validated runtime settings for the same account.
   */
  applyRuntimeConfig(config: OneBotConfig): void {
    this.config = config
    this.configureGroupGate(config.rhythm)
  }

  /**
   * Rebind this account's listener. Existing connections close before new credentials are accepted.
   * @param verifier - Hash of the authorization header to accept.
   * @param warn - Listener warning reporter.
   */
  reloadTransport(verifier: string | undefined, warn: (message: string) => void): Promise<void> {
    const reload = this.reloadWork.then(async () => {
      if (this.disposed) return
      await this.transport.close()
      if (this.disposed) return
      this.transport = this.createTransport(this.config, verifier, warn)
      if (this.config.enabled) await this.listen()
    })
    this.reloadWork = reload.then(() => undefined, () => undefined)
    return reload
  }

  runtimeStatus() { return this.transport.status() }

  listen(): Promise<number> { return this.transport.start() }
  override async dispose(): Promise<void> {
    this.disposed = true
    this.debouncer.dispose()
    for (const entry of this.activeTurnReservations.values()) {
      clearTimeout(entry.timer)
      entry.release()
    }
    this.activeTurnReservations.clear()
    await this.reloadWork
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
    const activityKey = `${value.chatId}:${value.messageId}`
    this.activity?.update(activityKey, value.chatId, {})
    if (this.config.pausedChats.includes(value.chatId)) {
      this.activity?.update(activityKey, value.chatId, { state: 'ignored', reason: 'chat-paused' })
      return
    }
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
    const mergedInitialVideos = [
      ...(value.videos ?? []),
      ...(quoteInfo?.videos ?? []),
    ].slice(0, 2)
    const files = [...(value.files ?? []), ...(quoteInfo?.files ?? [])].slice(0, 3)
    const valueWithQuoteImages: OneBotMessage = mergedInitialImages.length > 0
      ? { ...value, images: mergedInitialImages }
      : { ...value }
    if (mergedInitialVideos.length > 0) valueWithQuoteImages.videos = mergedInitialVideos
    if (files.length > 0) valueWithQuoteImages.files = files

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
        ...(value.videos ? { videos: value.videos } : {}),
      })
      const decision = this.groupGate.shouldReply(value.groupId, {
        text: value.text,
        senderId: value.userId,
        ...(value.mentionsSelf ? { mentionsSelf: true } : {}),
        now: value.time,
      })
      if (!decision.allowed) {
        this.activity?.update(activityKey, value.chatId, { state: 'ignored', reason: decision.reason })
        return
      }
      if (decision.reason === 'active') {
        const judgeProvider = this.config.rhythm.groupJudgeProvider.trim()
        const judgeModel = this.config.rhythm.groupJudgeModel.trim()
        if (judgeProvider.length === 0 || judgeModel.length === 0) {
          this.activity?.update(activityKey, value.chatId, { state: 'ignored', reason: 'judge-not-configured' })
          return
        }
        // Reserve active-mode slot BEFORE awaiting LLM judge so concurrent messages cannot bypass cooldown/daily cap.
        this.reserveActiveTurn(value.groupId, value.messageId)
        let worthy = false
        try {
          worthy = await judgeGroupReply(
            this.ctx,
            { provider: judgeProvider, model: judgeModel },
            {
              ...(recentContext === undefined ? {} : { recentContext }),
              senderName: value.senderName ?? value.userId,
              text: enrichedText,
            },
          )
        } catch (error) {
          this.releaseActiveTurn(value.groupId, value.messageId)
          throw error
        }
        if (!worthy) {
          this.releaseActiveTurn(value.groupId, value.messageId)
          this.activity?.update(activityKey, value.chatId, { state: 'ignored', reason: 'judge-declined' })
          return
        }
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
        const ts = formatLocalTimestamp(value.time)
        const timePart = ts.length > 0 ? `${ts} | ` : ''
        const speakerHeader = `[${timePart}QQ群:${value.groupId} | ${value.senderName ?? value.userId}(QQ:${value.userId})] ${enrichedText}`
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
    await this.dispatchToSatori(enrichedValue, this.formatFriendMessageText(enrichedValue, enrichedText))
  }

  private formatFriendMessageText(value: OneBotMessage, body: string): string {
    const ts = formatLocalTimestamp(value.time)
    const timePart = ts.length > 0 ? `${ts} | ` : ''
    const senderLabel = value.senderName?.trim() || value.userId
    return `[${timePart}QQ私聊 | ${senderLabel}(QQ:${value.userId})] ${body}`
  }

  /** Return the most recent non-bot speaker ID seen in a group buffer, if any. */
  getLatestGroupSpeaker(groupId: string): string | undefined {
    const recent = this.groupBuffer.getRecent(groupId)
    for (let i = recent.length - 1; i >= 0; i -= 1) {
      const entry = recent[i]
      if (entry !== undefined && entry.userId !== this.selfId) return entry.userId
    }
    return undefined
  }

  /** Fetch read-only QQ user/member profile info through OneBot 11 RPCs. */
  async getUserProfile(userId: string, groupId?: string): Promise<OneBotUserProfile> {
    const cleanUserId = userId.trim()
    const cleanGroupId = groupId?.trim() || undefined
    let memberData: Record<string, unknown> | undefined
    let strangerData: Record<string, unknown> | undefined

    if (cleanGroupId !== undefined) {
      memberData = object(await this.transport.request('get_group_member_info', {
        group_id: cleanGroupId,
        user_id: cleanUserId,
        no_cache: false,
      }))
      try {
        strangerData = object(await this.transport.request('get_stranger_info', {
          user_id: cleanUserId,
          no_cache: false,
        }))
      } catch {
        // Optional enrichment; group member info is already sufficient.
      }
    } else {
      strangerData = object(await this.transport.request('get_stranger_info', {
        user_id: cleanUserId,
        no_cache: false,
      }))
    }

    const pickString = (...values: unknown[]): string | undefined => {
      for (const v of values) {
        if (typeof v === 'string' && v.trim().length > 0) return v.trim()
      }
      return undefined
    }
    const pickNumber = (...values: unknown[]): number | undefined => {
      for (const v of values) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
      }
      return undefined
    }
    const pickEpochSec = (value: unknown): string | undefined => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
      const formatted = formatLocalTimestamp(value > 1e12 ? value : value * 1000)
      return formatted.length > 0 ? formatted : undefined
    }
    const rawLevel = memberData?.level ?? strangerData?.level
    const level = typeof rawLevel === 'string' && rawLevel.trim().length > 0
      ? rawLevel.trim()
      : typeof rawLevel === 'number' && Number.isFinite(rawLevel)
        ? String(rawLevel)
        : undefined
    const nickname = pickString(memberData?.nickname, strangerData?.nickname)
    const card = pickString(memberData?.card)
    const role = pickString(memberData?.role)
    const title = pickString(memberData?.title)
    const sexRaw = pickString(memberData?.sex, strangerData?.sex)
    const sex = sexRaw === 'unknown' ? undefined : sexRaw
    const age = pickNumber(memberData?.age, strangerData?.age)
    const qid = pickString(strangerData?.qid, memberData?.qid)
    const sign = pickString(strangerData?.sign, strangerData?.long_nick)
    const joinTime = pickEpochSec(memberData?.join_time)
    const lastSentTime = pickEpochSec(memberData?.last_sent_time)

    return Object.freeze({
      userId: cleanUserId,
      ...(cleanGroupId === undefined ? {} : { groupId: cleanGroupId }),
      ...(nickname === undefined ? {} : { nickname }),
      ...(card === undefined ? {} : { card }),
      ...(role === undefined ? {} : { role }),
      ...(title === undefined ? {} : { title }),
      ...(sex === undefined ? {} : { sex }),
      ...(age === undefined ? {} : { age }),
      ...(level === undefined ? {} : { level }),
      ...(qid === undefined ? {} : { qid }),
      ...(sign === undefined ? {} : { sign }),
      ...(joinTime === undefined ? {} : { joinTime }),
      ...(lastSentTime === undefined ? {} : { lastSentTime }),
      avatarUrl: qqAvatarUrl(cleanUserId),
    })
  }

  private async resolveQuote(value: OneBotMessage): Promise<{
    prefix?: string
    images?: OneBotImageSegment[]
    videos?: OneBotVideoSegment[]
    files?: OneBotTextFile[]
  } | undefined> {
    const refId = value.replyToMessageId
    if (refId === undefined) return undefined
    if (value.groupId !== undefined) {
      const hit = this.groupBuffer.getRecent(value.groupId, value.time).find(item => item.messageId === refId)
      if (hit !== undefined) {
        return {
          prefix: `[引用 ${hit.senderName}: ${hit.text.slice(0, 160)}]`,
          ...(hit.images && hit.images.length > 0 ? { images: [...hit.images] } : {}),
          ...(hit.videos && hit.videos.length > 0 ? { videos: [...hit.videos] } : {}),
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
      const quotedVideos: OneBotVideoSegment[] = []
      const quotedFiles: OneBotTextFile[] = []
      let rawText = ''
      if (Array.isArray(data.message)) {
        const segTexts: string[] = []
        for (const seg of data.message) {
          const s = object(seg)
          const d = object(s?.data)
          const fileRef = textFile(seg)
          if (fileRef && quotedFiles.length < 3) quotedFiles.push(fileRef)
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
          } else if (s?.type === 'video' && d !== undefined) {
            const url = typeof d.url === 'string' && d.url.trim() ? d.url.trim() : undefined
            const file = typeof d.file === 'string' && d.file.trim() ? d.file.trim() : undefined
            const rawName = d.name ?? d.file_name
            const name = typeof rawName === 'string' && rawName.trim() ? rawName.split(/[\\/]/u).at(-1)?.trim().slice(0, 150) : undefined
            if ((url !== undefined || file !== undefined) && quotedVideos.length < 2) {
              quotedVideos.push({
                ...(file === undefined ? {} : { file }),
                ...(url === undefined ? {} : { url }),
                ...(name === undefined ? {} : { name }),
              })
            }
            segTexts.push(name ? `[视频:${name}]` : '[视频]')
          } else if (s?.type === 'json') {
            segTexts.push(parseJsonCardSummary(d?.data) ?? '[卡片消息]')
          }
        }
        rawText = segTexts.join('').trim()
      }
      if (rawText.length === 0 && typeof data.raw_message === 'string') {
        rawText = data.raw_message.trim()
      }
      if (rawText.length === 0 && quotedImages.length === 0 && quotedVideos.length === 0 && quotedFiles.length === 0) return undefined
      return {
        ...(rawText.length > 0 ? { prefix: `[引用 ${name}: ${rawText.slice(0, 160)}]` } : {}),
        ...(quotedImages.length > 0 ? { images: quotedImages } : {}),
        ...(quotedVideos.length > 0 ? { videos: quotedVideos } : {}),
        ...(quotedFiles.length > 0 ? { files: quotedFiles } : {}),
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
      await this.dispatchToSatori(latest, this.formatFriendMessageText(latest, latest.text))
      return
    }
    const mergedText = items.map(item => item.text).join('\n')
    for (const item of items.slice(0, -1)) {
      this.activity?.update(`${item.chatId}:${item.messageId}`, item.chatId, { state: 'merged' })
    }
    const mergedImages = items.flatMap(item => item.images ?? [])
    const mergedVideos = items.flatMap(item => item.videos ?? []).slice(0, 2)
    const mergedFiles = items.flatMap(item => item.files ?? []).slice(0, 3)
    await this.dispatchToSatori(
      {
        ...latest,
        ...(mergedImages.length > 0 ? { images: mergedImages } : {}),
        ...(mergedVideos.length > 0 ? { videos: mergedVideos } : {}),
        ...(mergedFiles.length > 0 ? { files: mergedFiles } : {}),
      },
      this.formatFriendMessageText(latest, mergedText),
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

  private async resolveTextFile(file: OneBotTextFile, value: OneBotMessage): Promise<string | undefined> {
    if (file.url?.startsWith('data:text/plain;base64,') || isHttpUrl(file.url)) return file.url
    if (!file.id) return
    try {
      const data = object(value.groupId === undefined
        ? await this.transport.request('get_private_file_url', { user_id: value.userId, file_id: file.id })
        : await this.transport.request('get_group_file_url', { group_id: value.groupId, file_id: file.id, busid: file.bus ?? 102 }))
      return typeof data?.url === 'string' && isHttpUrl(data.url) ? data.url : undefined
    } catch (_unavailable) {
      return undefined
    }
  }

  private async resolveVideoSource(
    video: OneBotVideoSegment,
  ): Promise<{ readonly kind: 'url'; readonly url: string } | { readonly kind: 'localPath'; readonly path: string } | undefined> {
    const rawUrl = video.url?.trim()
    if (isHttpUrl(rawUrl)) return { kind: 'url', url: rawUrl }
    const rawFile = video.file?.trim()
    if (!rawFile) return undefined
    if (isHttpUrl(rawFile)) return { kind: 'url', url: rawFile }
    try {
      const data = object(await this.transport.request('get_file', { file: rawFile }))
      const rpcUrl = typeof data?.url === 'string' && isHttpUrl(data.url.trim()) ? data.url.trim() : undefined
      if (rpcUrl !== undefined) return { kind: 'url', url: rpcUrl }
      const localCandidate = typeof data?.file === 'string' && data.file.trim().length > 0
        ? data.file.trim()
        : rawFile
      const ext = extname(localCandidate).toLowerCase()
      if (['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'].includes(ext)) {
        const resolved = await realpath(localCandidate)
        if (isApprovedLocalImagePath(resolved)) {
          const info = await stat(resolved)
          if (info.isFile() && info.size > 0 && info.size <= 50 * 1024 * 1024) {
            return { kind: 'localPath', path: resolved }
          }
        }
      }
      return undefined
    } catch (_unavailable) {
      return undefined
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
    if (this.config.rhythm.visionEnabled && value.videos) {
      for (const video of value.videos) {
        const resolved = await this.resolveVideoSource(video)
        if (resolved?.kind === 'url') {
          children.push(h('video', {
            src: resolved.url,
            ...(video.name === undefined ? {} : { name: video.name }),
          }))
        } else if (resolved?.kind === 'localPath') {
          children.push(h.text(`\n[QQ 视频已缓存，可调用 watch_video({ file_path: ${JSON.stringify(resolved.path)} }) 查看]`))
        }
      }
    }
    if (value.source === 'friend' && value.files) {
      for (const file of value.files) {
        const src = await this.resolveTextFile(file, value)
        if (src !== undefined) children.push(h('file', { src, name: file.name }))
        else children.push(h.text(`\n[无法获取 TXT 附件：${file.name}]`))
      }
    }
    if (!allowed(this.config, value.source, value.userId, value.groupId) || this.config.pausedChats.includes(value.chatId)) return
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
