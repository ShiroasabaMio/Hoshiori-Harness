import type { Context } from '@deepseek-ai/cordis'
import { h } from '@deepseek-ai/cordis-plugin-im-core'
import { deliveryMessageId, type ImChatKey, type ImMessageEvent, type ImOutcome, type ImSessionRecord } from '@deepseek-ai/dsh-im'
import type { Session, SessionEvent, SessionEventMap, SessionId } from '@deepseek-ai/dsh-session'
import { sanitizeOutboundReply, splitIntoBubbles } from './chat-rhythm.ts'
import type { OneBotConfig } from './config.ts'
import { GROUP_READONLY_TOOL_ALLOWLIST, reviewGroupToolCall } from './group-gate.ts'
import { routeFor } from './source-routes.ts'
import { botId } from './adapter.ts'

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
interface Reply { session: Session; text: string }
interface PendingTurn {
  messageId: SessionEventMap['user/message']['id']
  turn?: number
  otherClaims: Set<number>
  text?: string | undefined
  resolve: (reply?: Reply) => void
}

/** Own the IM-to-Agent routing policy and reply correlation for this account. */
export class OneBotRoute {
  private closed = false
  private readonly pending = new Map<SessionId, PendingTurn>()

  constructor(
    private readonly ctx: Context,
    private readonly config: OneBotConfig,
    private readonly onGroupTurnFinished?: (groupId: string, msgId: string) => void,
  ) {}

  start(): void {
    const ctx = this.ctx
    ctx.on('im/message', (event, next) => this.route(event, next), { prepend: true })
    ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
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
    }, { prepend: true })
    ctx.on('session/event', (session, event) => { this.observe(session, event) })
    ctx.on('session/disposed', (session) => { this.pending.get(session.id)?.resolve() })
    ctx.on('tools/pre-execute', async (exec, next) => {
      const record = exec.agent && ctx.im.sessions.get(exec.agent.session.id)
      if (!this.owns(record)) return await next()
      const toolName = exec.name
      const isFriendDirect = record?.key.startsWith(`${OWNER}:${this.config.selfId}:friend:`) === true
      const isGroupChat = record?.key.startsWith(`${OWNER}:${this.config.selfId}:group:`) === true

      // OneBotRoute owns outbound QQ replies; never let the model invoke IM send/reply tools directly.
      if (toolName === 'im_send' || toolName === 'im_reply' || toolName === 'im_send_file') {
        ctx.logger.warn('OneBot tool hard-deny: %s (%s) — outbound IM tools disabled', toolName, record?.key ?? 'qq')
        return { kind: 'deny', reason: 'Tools are disabled for direct IM reply; write your reply as normal text.' }
      }
      if (toolName === 'im_read_image') {
        if (!this.config.rhythm.visionEnabled) {
          ctx.logger.warn('OneBot tool hard-deny: im_read_image (%s) — vision disabled', record?.key ?? 'qq')
          return { kind: 'deny', reason: 'QQ 视觉读图未开启。' }
        }
        ctx.logger.info('OneBot tool ALLOW [vision-readonly]: im_read_image (%s)', record?.key ?? 'qq')
        return await next()
      }
      if (isFriendDirect && this.config.rhythm.privateToolsEnabled) {
        const friendUserId = record?.key.slice(`${OWNER}:${this.config.selfId}:friend:`.length) ?? ''
        if (!this.isBoundOwnerFriend(friendUserId)) {
          ctx.logger.warn('OneBot tool hard-deny: %s (%s) — non-owner friend cannot invoke tools', toolName, record?.key ?? 'friend')
          return { kind: 'deny', reason: 'Tools are only enabled for the bound owner in direct QQ chat.' }
        }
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
    }, { prepend: true })
  }

  dispose(): void {
    this.closed = true
    for (const pending of this.pending.values()) pending.resolve()
  }

  private owns(record: ImSessionRecord | undefined): boolean {
    return record?.owner === OWNER && record.key.startsWith(`${OWNER}:${this.config.selfId}:`)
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
      pending.text = blocks.some(block => block.type === 'tool-call') ? undefined
        : blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
    }
    if (event.type === 'turn/end' && event.data.turn === pending.turn) {
      if (event.data.reason.kind === 'completed' && pending.text?.trim() && !pending.otherClaims.has(pending.turn)) {
        pending.resolve({ session, text: pending.text })
      } else {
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
      ? ['im_read_image'].filter(name => knownToolNames.size === 0 || knownToolNames.has(name))
      : []
    const reviewedGroupAllow = GROUP_READONLY_TOOL_ALLOWLIST.filter(name =>
      (name !== 'im_read_image' || this.config.rhythm.visionEnabled)
      && (knownToolNames.size === 0 || knownToolNames.has(name)),
    )
    const restrict = allowPrivateTools
      ? {
        deny: [
          'im_send', 'im_reply', 'im_send_file',
          ...(this.config.rhythm.visionEnabled ? [] : ['im_read_image']),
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
    if (this.closed) return { kind: 'ignored' }
    const { promise, resolve } = Promise.withResolvers<Reply | undefined>()
    const pending: PendingTurn = { messageId: deliveryMessageId(sessionId, message.key), otherClaims: new Set(), resolve }
    this.pending.set(sessionId, pending)
    const timeout = setTimeout(resolve, this.config.turnTimeoutMs)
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
      await event.deliver(sessionId, { mode: 'followup', media: this.config.rhythm.visionEnabled })
      const reply = await promise
      if (reply && !this.closed) await this.publish(chat, message.key, sessionId, reply, quoteMessageId)
      return { kind: 'handled', by: OWNER, sessions: [sessionId] }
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
  ): Promise<void> {
    try {
      if (!await this.ctx.sessions.flush(reply.session) || this.closed || !this.writable(this.ctx.im.sessions.get(id), chat)) return
      const sanitized = sanitizeOutboundReply(reply.text)
      if (sanitized.length === 0) return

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
            if (this.closed) return
          }
          const operationId = i === 0 ? `${OWNER}:${id}:${input}` : `${OWNER}:${id}:${input}:b${i}`
          const shouldEmitReply = attachQuote && !quoteConsumed
          if (shouldEmitReply) quoteConsumed = true
          const markerNodes = isGroup && quoteMessageId !== undefined
            ? [h('quote', { id: quoteMessageId, key: shouldEmitReply ? 'quote' : 'meta' })]
            : []
          const fragment = [...markerNodes, h.text(bubble)]
          const result = await this.ctx.im.send(chat, fragment, { session: id, operationId })
          if (result.status !== 'confirmed') this.ctx.logger.warn('OneBot reply status: %s.', result.status)
        }
      }
      if (memeDataUri !== undefined && !this.closed) {
        if (cleanText.length > 0 && delayMs > 0) {
          await new Promise<void>((resolve) => { setTimeout(resolve, delayMs) })
          if (this.closed) return
        }
        const shouldEmitReply = attachQuote && !quoteConsumed
        const markerNodes = isGroup && quoteMessageId !== undefined
          ? [h('quote', { id: quoteMessageId, key: shouldEmitReply ? 'quote' : 'meta' })]
          : []
        const memeFragment = [...markerNodes, h('img', { src: memeDataUri })]
        const memeResult = await this.ctx.im.send(chat, memeFragment, {
          session: id,
          operationId: `${OWNER}:${id}:${input}:meme`,
        })
        if (memeResult.status !== 'confirmed') this.ctx.logger.warn('OneBot meme status: %s.', memeResult.status)
      }
    } catch {
      this.ctx.logger.warn('OneBot reply could not be published.')
    }
  }
}
