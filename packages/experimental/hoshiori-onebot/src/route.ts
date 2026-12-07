import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { h } from '@deepseek-ai/cordis-plugin-im-core'
import { deliveryMessageId, type ImChatKey, type ImMessageEvent, type ImOutcome, type ImSessionRecord } from '@deepseek-ai/dsh-im'
import type { Session, SessionEvent, SessionEventMap, SessionId } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import { isAgentLoopRequest, type LlmStreamRoute } from '@deepseek-ai/dsh-llm'
import { sanitizeOutboundReply, splitIntoBubbles } from './chat-rhythm.ts'
import { looksLikeEncyclopedia, rewriteToCasualQq } from './casual-rewrite.ts'
import type { OneBotConfig } from './config.ts'
import { GROUP_READONLY_TOOL_ALLOWLIST, reviewGroupToolCall } from './group-gate.ts'
import { routeFor } from './source-routes.ts'
import { botId } from './adapter.ts'
import { hedgeStream, RouteHealth } from './hedging.ts'
import type { ActivityState, OneBotActivity } from './activity.ts'

declare module '@deepseek-ai/dsh-session' {
  interface PluginRecordMap {
    /** Adapter routes attempted for the same logged Agent request and the selected winner. */
    'plugin:hoshiori-onebot/model-route': {
      readonly winner: LlmStreamRoute
      readonly attempted: readonly LlmStreamRoute[]
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Associate a message with its trusted source before inbox claim.
     * @mode emit
     * @param payload - Session, message ID, and external identity attribution.
     */
    'xingyao/message-attribution'(payload: {
      sessionId: SessionId
      messageId: SessionEventMap['user/message']['id']
      attribution:
        | { readonly kind: 'unknown' }
        | {
          readonly kind: 'external'
          readonly identity: {
            readonly channel: 'web' | 'onebot11' | 'schedule' | 'internal'
            readonly accountId: string
            readonly externalUserId: string
          }
        }
    }): void
  }
}

const OWNER = 'hoshiori-onebot'
interface Reply { session: Session; text: string; images: readonly ImageAttachmentRef[] }
interface PendingTurn {
  messageId: SessionEventMap['user/message']['id']
  activityKey: string
  chatId: string
  reason?: string
  turn?: number
  otherClaims: Set<number>
  text?: string | undefined
  images?: readonly ImageAttachmentRef[] | undefined
  resolve: (reply?: Reply) => void
}

/** Own the IM-to-Agent routing policy and reply correlation for this account. */
export class OneBotRoute {
  private closed = false
  private readonly pending = new Map<SessionId, PendingTurn>()
  private readonly routeHealth = new RouteHealth()
  private readonly listeners: Array<() => void> = []

  constructor(
    private readonly ctx: Context,
    private config: OneBotConfig,
    private readonly activity: OneBotActivity,
    private readonly onGroupTurnFinished?: (groupId: string, msgId: string) => void,
  ) {}

  start(): void {
    const ctx = this.ctx
    this.listeners.push(ctx.on('llm/stream-transport', (request, next) => {
      const dispatch = next()
      const hedging = this.config.hedging
      if (this.closed || request.sessionId === undefined || !isAgentLoopRequest(request)) return dispatch
      const pending = this.pending.get(request.sessionId)
      if (pending !== undefined) {
        this.activity.update(pending.activityKey, pending.chatId, { route: `${request.provider}/${request.model}` })
      }
      const xingyao = (this.ctx as unknown as {
        get?: (name: string) => {
          resolveSessionOverride?: (id: SessionId) => {
            fallbackModels?: ReadonlyArray<{ readonly provider: string; readonly model: string }>
          }
        } | undefined
      }).get?.('xingyao')
      const sessionBackups = xingyao?.resolveSessionOverride?.(request.sessionId)?.fallbackModels
      // Desktop sessions (pending === undefined) also honor explicit per-session fallbackModels.
      if (pending === undefined && (sessionBackups === undefined || sessionBackups.length === 0)) return dispatch
      const effectiveBackups = sessionBackups !== undefined && sessionBackups.length > 0
        ? sessionBackups.map(item => ({ provider: item.provider, model: item.model }))
        : hedging.backups
      if (pending !== undefined && !hedging.enabled && (sessionBackups === undefined || sessionBackups.length === 0)) return dispatch
      const session = ctx.sessions.get(request.sessionId)
      if (session === undefined) return dispatch
      return (route, signal) => hedgeStream(dispatch,
        route ?? { provider: request.provider, model: request.model },
        { ...hedging, enabled: true, backups: effectiveBackups }, this.routeHealth, signal ?? request.signal, (winner, attempted) => {
          appendPluginRecord(session, 'plugin:hoshiori-onebot/model-route', { winner, attempted })
          if (pending !== undefined) {
            this.activity.update(pending.activityKey, pending.chatId, { route: `${winner.provider}/${winner.model}` })
          }
        })
    }))
    this.listeners.push(ctx.on('im/message', (event, next) => this.route(event, next), { prepend: true }))
    this.listeners.push(ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
      const pending = this.pending.get(agent.session.id)
      if (!pending) return
      if (message.id === pending.messageId) {
        pending.turn = turn
        // Sync QQ channel's configured model onto resumed/shared sessions before model.current() is read.
        // Prepended so xingyao-core's per-session override listener can still override this afterwards.
        const current = agent.model.current()
        if (this.config.provider && this.config.model
          && (current?.provider !== this.config.provider || current?.model !== this.config.model)) {
          agent.model.select({ provider: this.config.provider, model: this.config.model })
        }
      } else if (pending.turn === undefined || turn === pending.turn) {
        pending.otherClaims.add(turn)
      }
    }, { prepend: true }))
    this.listeners.push(ctx.on('session/event', (session, event) => { this.observe(session, event) }))
    this.listeners.push(ctx.on('session/disposed', (session) => { this.pending.get(session.id)?.resolve() }))
    this.listeners.push(ctx.on('tools/pre-execute', async (exec, next) => {
      const record = exec.agent && ctx.im.sessions.get(exec.agent.session.id)
      if (!this.owns(record)) return await next()
      const toolName = exec.name
      const isFriendDirect = record?.key.startsWith(`${OWNER}:${this.config.selfId}:friend:`) === true
      const isGroupChat = record?.key.startsWith(`${OWNER}:${this.config.selfId}:group:`) === true
      const source = isFriendDirect ? this.config.sources.friend : this.config.sources.group
      const peerId = record?.key.split(':').at(-1) ?? ''
      const admitted = source.enabled && (isFriendDirect ? source.allowUserIds : source.allowGroupIds).includes(peerId)
      if (this.config.enabled === false || !admitted) {
        return { kind: 'deny', reason: 'This QQ conversation is no longer enabled.' }
      }

      // OneBotRoute owns outbound QQ replies; never let the model invoke IM send/reply tools directly.
      if (toolName === 'im_send' || toolName === 'im_reply' || toolName === 'im_send_file') {
        ctx.logger.warn('OneBot tool hard-deny: %s (%s) — outbound IM tools disabled', toolName, record?.key ?? 'qq')
        return { kind: 'deny', reason: 'Tools are disabled for direct IM reply; write your reply as normal text.' }
      }
      if (toolName === 'im_read_image' || toolName === 'watch_video') {
        if (!this.config.rhythm.visionEnabled) {
          ctx.logger.warn('OneBot tool hard-deny: %s (%s) — vision disabled', toolName, record?.key ?? 'qq')
          return { kind: 'deny', reason: 'QQ 视觉感知未开启。' }
        }
        ctx.logger.info('OneBot tool ALLOW [vision-readonly]: %s (%s)', toolName, record?.key ?? 'qq')
        return await next()
      }
      if (toolName === 'im_user_info') {
        ctx.logger.info('OneBot tool ALLOW [profile-readonly]: im_user_info (%s)', record?.key ?? 'qq')
        return await next()
      }
      if (isFriendDirect && this.config.rhythm.privateToolsEnabled) {
        const friendUserId = record?.key.slice(`${OWNER}:${this.config.selfId}:friend:`.length) ?? ''
        if (!this.isBoundOwnerFriend(friendUserId)) {
          ctx.logger.warn('OneBot tool hard-deny: %s (%s) — non-owner friend cannot invoke tools', toolName, record?.key ?? 'friend')
          return { kind: 'deny', reason: 'Tools are only enabled for the bound owner in direct QQ chat.' }
        }
        if (toolName === 'im_read_file') return await next()
        if (toolName.startsWith('im_')) {
          ctx.logger.warn('OneBot tool hard-deny: %s (%s) — IM tool disabled in direct chat', toolName, record?.key ?? 'friend')
          return { kind: 'deny', reason: 'Tools are disabled for QQ conversations.' }
        }
        return await next()
      }

      if (isGroupChat) {
        const judgeProvider = this.config.rhythm.groupJudgeProvider.trim()
        const judgeModel = this.config.rhythm.groupJudgeModel.trim()
        let argsPreview = ''
        try {
          argsPreview = typeof exec.arguments === 'string' ? exec.arguments : JSON.stringify(exec.arguments ?? {})
        } catch {
          argsPreview = '[unserializable arguments]'
        }
        const verdict = await reviewGroupToolCall(
          ctx,
          { provider: judgeProvider, model: judgeModel },
          { toolName, argsPreview, chatKey: record?.key ?? 'group', signal: exec.signal },
        )
        if (verdict.allowed) {
          ctx.logger.info('Group tool review ALLOW [%s]: %s (%s)', verdict.stage, toolName, record?.key ?? 'group')
          return await next()
        }
        ctx.logger.warn('Group tool review DENY [%s]: %s (%s) — %s', verdict.stage, toolName, record?.key ?? 'group', verdict.reason)
        return { kind: 'deny', reason: `群聊安全二审未通过：${verdict.reason}` }
      }
      return { kind: 'deny', reason: 'Tools are disabled for QQ conversations.' }
    }, { prepend: true }))
  }

  /**
   * Apply live model, workspace, and tool policy to this route.
   * @param config - Runtime settings for the mounted account.
   */
  applyRuntimeConfig(config: OneBotConfig): void {
    this.config = config
  }

  dispose(): void {
    this.closed = true
    for (const dispose of this.listeners.splice(0)) dispose()
    for (const pending of this.pending.values()) pending.resolve()
  }

  private owns(record: ImSessionRecord | undefined): boolean {
    return record?.owner === OWNER && record.key.startsWith(`${OWNER}:${this.config.selfId}:`)
  }

  /**
   * Resolve the existing writable private chat of the bound owner.
   * @param chatId - QQ private destination.
   * @returns Hosted Session for receipt attribution, if eligible.
   */
  reminderSession(chatId: string): ImSessionRecord | undefined {
    if (!chatId.startsWith('friend:') || this.closed || this.config.enabled === false) return
    const friend = chatId.slice('friend:'.length)
    if (!this.config.sources.friend.enabled || !this.config.sources.friend.allowUserIds.includes(friend)
      || !this.isBoundOwnerFriend(friend)) return
    const record = this.ctx.im.sessions.get(`${OWNER}:${this.config.selfId}:${chatId}`)
    const binding = record?.bindings.find(entry => entry.chat === `${botId(this.config.selfId)}|${chatId}` && entry.writable)
    return binding !== undefined && this.writable(record, binding.chat) ? record : undefined
  }

  /**
   * Send the reminder through the same receipt-checked QQ publication path as ordinary replies.
   * @param chatId - Destination owning the writable private Session.
   * @param id - Persisted reminder ID.
   * @param text - Complete plain-text reminder.
   * @returns IM delivery outcome.
   */
  async sendReminder(chatId: string, id: string, text: string) {
    if (this.closed) return undefined
    const session = this.reminderSession(chatId)
    const binding = session?.bindings.find(entry => entry.chat === `${botId(this.config.selfId)}|${chatId}` && entry.writable)
    if (!session || !binding) return 'failed' as const
    try {
      const result = await this.ctx.im.send(binding.chat, [h.text(text)], {
        session: session.sessionId, operationId: `${OWNER}:reminder:${id}`,
      })
      return result.status
    } catch {
      // Transient transport disconnect: leave pending for retry once reconnected.
      return undefined
    }
  }

  private isBoundOwnerFriend(externalUserId: string): boolean {
    if (!externalUserId) return false
    let xingyao: {
      resolveRelation?: (identity: { channel: string; accountId: string; externalUserId: string }) => { role?: string } | undefined
    } | undefined
    try {
      xingyao = (this.ctx as unknown as { get?: (name: string) => unknown }).get?.('xingyao') as typeof xingyao
    } catch {
      xingyao = undefined
    }
    const relation = xingyao?.resolveRelation?.({
      channel: 'onebot11',
      accountId: this.config.selfId,
      externalUserId,
    })
    return relation?.role === 'owner'
  }

  private observe(session: Session, event: SessionEvent): void {
    const pending = this.pending.get(session.id)
    if (!pending || pending.turn === undefined) return
    if (event.type === 'assistant/message' && event.data.turn === pending.turn) {
      const blocks = event.data.message.content
      const intermediate = blocks.some(block => block.type === 'tool-call')
      pending.text = intermediate ? undefined : blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
      pending.images = intermediate ? undefined : blocks.flatMap(block =>
        block.type === 'image' && !block.offloaded ? [block.attachment] : []).slice(0, 3)
    }
    if (event.type === 'turn/end' && event.data.turn === pending.turn) {
      if (event.data.reason.kind === 'completed' && (pending.text?.trim() || pending.images?.length)
        && !pending.otherClaims.has(pending.turn)) {
        pending.resolve({ session, text: pending.text ?? '', images: pending.images ?? [] })
      } else {
        pending.reason = event.data.reason.kind
        this.ctx.logger.warn(
          'OneBot turn %d ended without reply (reason=%s, hasText=%s, otherClaims=%s).',
          pending.turn,
          event.data.reason.kind,
          Boolean(pending.text?.trim()),
          pending.otherClaims.has(pending.turn),
        )
        pending.resolve()
      }
    }
  }

  private writable(record: ImSessionRecord | undefined, chat: ImChatKey): boolean {
    return this.owns(record) && record?.bindings.length === 1
      && record.bindings[0]?.chat === chat && record.bindings[0].writable && record.bindings[0].thread === undefined
  }

  private async route(event: ImMessageEvent, next: () => Promise<ImOutcome>): Promise<ImOutcome> {
    if (event.message.chat.bot !== botId(this.config.selfId)) return await next()
    const { message, source } = event
    const { ref, key: chat } = message.chat
    const quotePrefix = `${ref.id}:`
    const activityOffset = message.key.lastIndexOf(quotePrefix)
    const activityKey = activityOffset < 0 ? message.key : message.key.slice(activityOffset)
    const quoteIdx = ref.type === 'group' ? message.key.lastIndexOf(quotePrefix) : -1
    const quoteMessageId = quoteIdx !== -1 ? message.key.slice(quoteIdx + quotePrefix.length) : undefined
    const groupId = ref.type === 'group' && ref.id.startsWith('group:') ? ref.id.slice('group:'.length) : undefined
    const releaseGroupTurn = (): void => {
      if (groupId !== undefined && quoteMessageId !== undefined) {
        this.onGroupTurnFinished?.(groupId, quoteMessageId)
      }
    }
    const route = routeFor(this.config, ref, message.sender.id)
    if (this.closed || !route || message.sender.self
      || message.via !== 'platform' || message.thread !== undefined
      || source.id !== route.policy.imSourceId || source.bot !== message.chat.bot
      || !source.writable
      || (source.users !== undefined && !source.users.includes(message.sender.id))
      || !source.chats?.includes(ref.id)) {
      releaseGroupTurn()
      return { kind: 'ignored', reason: 'OneBot source or binding is not enabled.' }
    }
    const key = `${OWNER}:${this.config.selfId}:${ref.id}`
    const host = this.ctx.im.sessions
    const already = host.deliveredTo(key, message.key)
    if (already) {
      releaseGroupTurn()
      return { kind: 'handled', by: OWNER, sessions: [already] }
    }
    const known = host.get(key)
    if (known && !this.writable(known, chat)) {
      releaseGroupTurn()
      return { kind: 'ignored', reason: 'OneBot session is bound elsewhere or not writable.' }
    }
    const { agentPreset, cwd, model, provider } = this.config
    const allowPrivateTools = ref.type === 'direct'
      && this.config.rhythm.privateToolsEnabled
      && this.isBoundOwnerFriend(message.sender.id)
    const allowReviewedGroupTools = ref.type === 'group'
      && this.config.rhythm.groupJudgeProvider.trim().length > 0
      && this.config.rhythm.groupJudgeModel.trim().length > 0
    const knownToolNames = new Set<string>(
      ((this.ctx as unknown as { tools?: { getAll?: () => ReadonlyArray<{ name: string }> } }).tools?.getAll?.() ?? [])
        .map(tool => tool.name),
    )
    const visionOnlyAllow = this.config.rhythm.visionEnabled
      ? ['im_read_image', 'watch_video'].filter(name => knownToolNames.size === 0 || knownToolNames.has(name))
      : []
    const reviewedGroupAllow = GROUP_READONLY_TOOL_ALLOWLIST.filter(name =>
      ((name !== 'im_read_image' && name !== 'watch_video') || this.config.rhythm.visionEnabled)
      && (knownToolNames.size === 0 || knownToolNames.has(name)),
    )
    const restrict = allowPrivateTools
      ? {
        deny: [
          'im_send', 'im_reply', 'im_send_file',
          ...(this.config.rhythm.visionEnabled ? [] : ['im_read_image', 'watch_video']),
        ].filter(name => knownToolNames.size === 0 || knownToolNames.has(name)),
      }
      : allowReviewedGroupTools
        ? { allow: reviewedGroupAllow }
        : { allow: visionOnlyAllow }
    const { sessionId } = await host.ensure({
      key,
      owner: OWNER,
      composition: {
        agentPreset,
        cwd,
        model,
        provider,
        restrict,
      },
      bindings: [{ chat, writable: true }],
      output: 'none',
    })
    if (this.closed || !routeFor(this.config, ref, message.sender.id)) {
      releaseGroupTurn()
      return { kind: 'ignored' }
    }
    const { promise, resolve } = Promise.withResolvers<Reply | undefined>()
    const pending: PendingTurn = {
      messageId: deliveryMessageId(sessionId, message.key), activityKey, chatId: ref.id, otherClaims: new Set(), resolve,
    }
    this.pending.set(sessionId, pending)
    this.activity.update(activityKey, ref.id, { state: 'generating', sessionId })
    const timeout = setTimeout(() => {
      pending.reason = 'timeout'
      try {
        const agents = (this.ctx as unknown as {
          get?: (name: string) => { get?: (id: SessionId) => { abort?: () => void; interrupt?: () => void } | undefined } | undefined
        }).get?.('agents')
        const agent = agents?.get?.(sessionId)
        if (typeof agent?.abort === 'function') agent.abort()
        else if (typeof agent?.interrupt === 'function') agent.interrupt()
      } catch {
        // Best-effort turn cancellation on timeout.
      }
      resolve(undefined)
    }, this.config.turnTimeoutMs)
    try {
      this.ctx.emit('xingyao/message-attribution', {
        sessionId,
        messageId: pending.messageId,
        attribution: {
          kind: 'external',
          identity: {
            channel: 'onebot11',
            accountId: this.config.selfId,
            // Group chats always use an isolated group identity so owner private memories never leak into groups.
            externalUserId: ref.type === 'group' ? ref.id : message.sender.id,
          },
        },
      })
      await event.deliver(sessionId, { mode: 'followup', media: this.config.rhythm.visionEnabled || allowPrivateTools })
      const reply = await promise
      const state = reply && !this.closed && !this.config.pausedChats.includes(ref.id)
        ? await this.publish(chat, message.key, sessionId, reply, quoteMessageId)
        : 'no-reply'
      this.activity.update(activityKey, ref.id, { state, ...(pending.reason === undefined ? {} : { reason: pending.reason }) })
      return { kind: 'handled', by: OWNER, sessions: [sessionId] }
    } catch (error) {
      this.activity.update(activityKey, ref.id, { state: 'failed', reason: 'delivery-failed' })
      throw error
    } finally {
      clearTimeout(timeout)
      this.pending.delete(sessionId)
      releaseGroupTurn()
    }
  }

  private async publish(
    chat: ImChatKey,
    input: string,
    id: SessionId,
    reply: Reply,
    quoteMessageId?: string,
  ): Promise<ActivityState> {
    const outcomes = new Set<'confirmed' | 'failed' | 'uncertain' | 'partial'>()
    const summarize = (): ActivityState => {
      if (outcomes.has('uncertain')) return 'uncertain'
      if (outcomes.has('partial') || outcomes.size > 1) return 'partial'
      return outcomes.values().next().value ?? 'no-reply'
    }
    try {
      if (!await this.ctx.sessions.flush(reply.session) || this.closed || !this.writable(this.ctx.im.sessions.get(id), chat)) return 'no-reply'
      const sanitized = sanitizeOutboundReply(reply.text)
      if (sanitized.length === 0 && reply.images.length === 0) return 'no-reply'

      // Optional standalone Hoshiori Memes plugin integration (no hard coupling).
      let cleanText = sanitized
      let memeDataUri: string | undefined
      const memesGetter = (this.ctx as unknown as { get?: (name: string) => unknown }).get?.('hoshioriMemes') as {
        extractAndPickMeme?: (text: string, ctx: { chatKey: string; isGroup: boolean }) => Promise<{
          cleanText: string
          meme?: { dataUri: string }
        }>
      } | undefined
      const isGroup = chat.includes('|group:')
      if (typeof memesGetter?.extractAndPickMeme === 'function') {
        const extracted = await memesGetter.extractAndPickMeme(sanitized, {
          chatKey: chat,
          isGroup,
        })
        cleanText = extracted.cleanText
        memeDataUri = extracted.meme?.dataUri
      }

      if (this.config.rhythm.casualRewriteEnabled
        && cleanText.length > 0
        && looksLikeEncyclopedia(cleanText, this.config.rhythm.casualRewriteMinChars)) {
        const rewriteProvider = this.config.rhythm.groupJudgeProvider.trim() || this.config.provider
        const rewriteModel = this.config.rhythm.groupJudgeModel.trim() || this.config.model
        if (rewriteProvider.length > 0 && rewriteModel.length > 0) {
          cleanText = await rewriteToCasualQq(
            this.ctx,
            { provider: rewriteProvider, model: rewriteModel },
            cleanText,
            { isGroup },
          )
        }
      }

      const attachQuote = isGroup && this.config.rhythm.groupQuoteReplyEnabled && quoteMessageId !== undefined
      let quoteConsumed = false
      const delayMs = this.config.rhythm.bubbleDelayMs
      if (cleanText.length > 0) {
        const bubbles = splitIntoBubbles(cleanText, {
          enabled: this.config.rhythm.bubbleSplitEnabled,
          maxBubbles: this.config.rhythm.bubbleMaxCount,
        })
        for (let i = 0; i < bubbles.length; i += 1) {
          const bubble = bubbles[i]
          if (bubble === undefined) continue
          if (i > 0 && delayMs > 0) {
            await new Promise<void>((resolve) => { setTimeout(resolve, delayMs) })
            if (this.closed) return outcomes.size > 0 ? 'partial' : 'no-reply'
          }
          const operationId = i === 0 ? `${OWNER}:${id}:${input}` : `${OWNER}:${id}:${input}:b${i}`
          const shouldEmitReply = attachQuote && !quoteConsumed
          if (shouldEmitReply) quoteConsumed = true
          const markerNodes = isGroup && quoteMessageId !== undefined
            ? [h('quote', { id: quoteMessageId, key: shouldEmitReply ? 'quote' : 'meta' })]
            : []
          const fragment = [...markerNodes, h.text(bubble)]
          const result = await this.ctx.im.send(chat, fragment, { session: id, operationId })
          outcomes.add(result.status)
          if (result.status !== 'confirmed') this.ctx.logger.warn('OneBot reply status: %s.', result.status)
        }
      }
      if (memeDataUri !== undefined && !this.closed) {
        if (cleanText.length > 0 && delayMs > 0) {
          await new Promise<void>((resolve) => { setTimeout(resolve, delayMs) })
          if (this.closed) return outcomes.size > 0 ? 'partial' : 'no-reply'
        }
        const shouldEmitReply = attachQuote && !quoteConsumed
        quoteConsumed = true
        const markerNodes = isGroup && quoteMessageId !== undefined
          ? [h('quote', { id: quoteMessageId, key: shouldEmitReply ? 'quote' : 'meta' })]
          : []
        const memeFragment = [...markerNodes, h('img', { src: memeDataUri })]
        const memeResult = await this.ctx.im.send(chat, memeFragment, {
          session: id,
          operationId: `${OWNER}:${id}:${input}:meme`,
        })
        outcomes.add(memeResult.status)
        if (memeResult.status !== 'confirmed') this.ctx.logger.warn('OneBot meme status: %s.', memeResult.status)
      }
      const attachmentStore = this.ctx.get('attachments')
      for (const [index, ref] of reply.images.entries()) {
        if (this.closed || this.config.pausedChats.includes(chat.slice(chat.indexOf('|') + 1))) return outcomes.size > 0 ? 'partial' : 'no-reply'
        if (!attachmentStore || ref.bytes > 5 * 1024 * 1024) {
          outcomes.add('failed')
          continue
        }
        let bytes: Uint8Array
        try { bytes = (await attachmentStore.readImage(ref)).data } catch (_unavailable) {
          outcomes.add('failed')
          continue
        }
        const shouldEmitReply = attachQuote && !quoteConsumed
        quoteConsumed = true
        const fragment = [
          ...(isGroup && quoteMessageId !== undefined ? [h('quote', { id: quoteMessageId, key: shouldEmitReply ? 'quote' : 'meta' })] : []),
          h('img', { src: `data:${ref.mediaType};base64,${Buffer.from(bytes).toString('base64')}` }),
        ]
        const sent = await this.ctx.im.send(chat, fragment, { session: id, operationId: `${OWNER}:${id}:${input}:image${index}` })
        outcomes.add(sent.status)
      }
    } catch {
      outcomes.add('uncertain')
      this.ctx.logger.warn('OneBot reply could not be published.')
    }
    return summarize()
  }
}
