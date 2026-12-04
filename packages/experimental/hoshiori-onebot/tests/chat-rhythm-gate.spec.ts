import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { MessageDebouncer, sanitizeOutboundReply, splitIntoBubbles } from '../src/chat-rhythm.ts'
import { GroupReplyGate, judgeGroupReply, reviewGroupToolCall } from '../src/group-gate.ts'
import { decode } from '../src/protocol.ts'

describe('QQ chat rhythm: bubble splitting and burst debouncing', () => {
  it('splits long conversational replies into up to 3 natural bubbles', () => {
    const reply = [
      '今天下午我们把星瑶的记忆巩固和上下文压缩终于彻底跑通啦，测试全绿的感觉真不错。',
      '接下来只要把 QQ 的连发合并、多气泡拆分和看图多模态接好，日常聊天就非常顺手了。',
      '晚上要不要一起在真机 QQ 里试聊一轮，顺便验收一下自动压缩后会不会跑偏？',
    ].join('')
    const bubbles = splitIntoBubbles(reply, { enabled: true, maxBubbles: 3 })
    expect(bubbles.length).toBeGreaterThanOrEqual(2)
    expect(bubbles.length).toBeLessThanOrEqual(3)
    expect(bubbles.join('')).toBe(reply)
  })

  it('never splits short replies, code blocks, or structured lists', () => {
    expect(splitIntoBubbles('好呀，马上开工！')).toEqual(['好呀，马上开工！'])
    const withCode = '这里是一段很长的说明文字用来超过六十字符阈值，下面是示例代码：\n```ts\nconsole.log(1)\n```\n后面还有一句补充说明。'
    expect(splitIntoBubbles(withCode)).toEqual([withCode])
    const withList = '今天完成了以下几项比较长的改动，按顺序列出来方便你验收：\n- 第一项上下文压缩阈值上限\n- 第二项海马体后台巩固'
    expect(splitIntoBubbles(withList)).toEqual([withList])
  })

  it('extracts human reply text and strips leaked fullwidth DSML im_reply blocks', () => {
    const leaked = [
      '<｜｜DSML｜｜ calls>',
      '<｜｜DSML｜｜ invoke name="im_reply">',
      '<｜｜DSML｜｜ parameter name="chat" string="true">onebot11:1046619504|friend:1718128168</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="message" string="true">（凑过去蹭一下你的手）\n\n嗯，在的。今天忙了些什么呀？</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="quote" string="true">true</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="message" string="true">15</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '</｜｜DSML｜｜ calls>',
    ].join('\n')
    expect(sanitizeOutboundReply(leaked)).toBe('（凑过去蹭一下你的手）\n\n嗯，在的。今天忙了些什么呀？')
  })

  it('merges rapid consecutive messages within the debounce window', async () => {
    vi.useFakeTimers()
    try {
      const flushed: Array<{ key: string; items: readonly string[] }> = []
      const debouncer = new MessageDebouncer<string>(
        { windowMs: 1200, maxWaitMs: 3000 },
        (key, items) => { flushed.push({ key, items: [...items] }) },
      )
      debouncer.push('friend:1001', '在吗')
      vi.advanceTimersByTime(500)
      debouncer.push('friend:1001', '刚看到一个好玩的')
      vi.advanceTimersByTime(500)
      debouncer.push('friend:1001', '发给你看看')
      expect(flushed).toHaveLength(0)

      vi.advanceTimersByTime(1200)
      expect(flushed).toHaveLength(1)
      expect(flushed[0]).toEqual({
        key: 'friend:1001',
        items: ['在吗', '刚看到一个好玩的', '发给你看看'],
      })
      debouncer.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('GroupReplyGate', () => {
  it('listens silently by default and replies only on @mention or wake name', () => {
    const gate = new GroupReplyGate({ mode: 'mention_only', wakeNames: ['星瑶'] })
    expect(gate.shouldReply('31', { text: '今天午饭吃什么' })).toEqual({ allowed: false, reason: 'silent-listen' })
    expect(gate.shouldReply('31', { text: '星瑶你觉得呢' })).toEqual({ allowed: true, reason: 'wake-name' })
    expect(gate.shouldReply('31', { text: '帮我看看', mentionsSelf: true })).toEqual({ allowed: true, reason: 'mention' })
  })

  it('enforces cooldown and daily cap in active mode while still honoring @mentions', () => {
    const gate = new GroupReplyGate({
      mode: 'active',
      replyCooldownMs: 60_000,
      dailyReplyLimit: 2,
    })
    const t0 = 1_700_000_000_000
    expect(gate.shouldReply('31', { text: '聊点啥', now: t0 })).toEqual({ allowed: true, reason: 'active' })
    gate.recordReply('31', t0)

    expect(gate.shouldReply('31', { text: '继续聊', now: t0 + 10_000 })).toEqual({ allowed: false, reason: 'cooldown' })
    expect(gate.shouldReply('31', { text: '叫你啦', mentionsSelf: true, now: t0 + 10_000 })).toEqual({
      allowed: true,
      reason: 'mention',
    })

    expect(gate.shouldReply('31', { text: '一分钟后', now: t0 + 70_000 })).toEqual({ allowed: true, reason: 'active' })
    gate.recordReply('31', t0 + 70_000)

    expect(gate.shouldReply('31', { text: '第三次', now: t0 + 140_000 })).toEqual({
      allowed: false,
      reason: 'daily-limit',
    })
  })

  it('caps consecutive replies to known bot accounts and resets after quiet period', () => {
    const gate = new GroupReplyGate({
      mode: 'mention_only',
      botGuardEnabled: true,
      botAccountIds: ['8888'],
      botMaxReplies: 2,
      botIdleResetMs: 600_000,
    })
    const t0 = 1_700_000_000_000
    expect(gate.shouldReply('31', { text: 'hi', senderId: '8888', mentionsSelf: true, now: t0 })).toEqual({
      allowed: true,
      reason: 'mention',
    })
    gate.recordReply('31', t0, '8888')
    gate.recordReply('31', t0 + 5_000, '8888')

    expect(gate.shouldReply('31', { text: 'hi again', senderId: '8888', mentionsSelf: true, now: t0 + 10_000 })).toEqual({
      allowed: false,
      reason: 'bot-guard',
    })
    expect(gate.shouldReply('31', { text: 'after cooldown', senderId: '8888', mentionsSelf: true, now: t0 + 620_000 })).toEqual({
      allowed: true,
      reason: 'mention',
    })
  })

  it('decodes OneBot reply quote segments cleanly', () => {
    const msg = decode({
      post_type: 'message',
      message_type: 'group',
      sub_type: 'normal',
      self_id: 9999,
      group_id: 31,
      user_id: 1001,
      message_id: 77,
      message: [
        { type: 'reply', data: { id: '55' } },
        { type: 'text', data: { text: '你刚才说的这个怎么弄？' } },
      ],
    }, '9999')
    expect(msg?.replyToMessageId).toBe('55')
    expect(msg?.text).toBe('你刚才说的这个怎么弄？')
  })

  it('evaluates active-mode chime-in via judgeGroupReply', async () => {
    const makeCtx = (answer: string) => ({
      get(name: string) {
        if (name !== 'llm') return undefined
        return {
          async *stream() {
            yield { type: 'text-delta', text: answer }
          },
        }
      },
    }) as unknown as Context

    expect(await judgeGroupReply(
      makeCtx('YES'),
      { provider: 'deepseek-account', model: 'deepseek-flash' },
      { senderName: '群友A', text: '有人知道今晚新番几点更新吗？' },
    )).toBe(true)

    expect(await judgeGroupReply(
      makeCtx('NO'),
      { provider: 'deepseek-account', model: 'deepseek-flash' },
      { senderName: '群友B', text: '111' },
    )).toBe(false)
  })

  it('enforces A1 two-layer group tool review with 0 LLM calls on hard blocks and fail-closed on errors/ambiguity', async () => {
    let llmCalls = 0
    const makeCtx = (behavior: 'allow' | 'deny' | 'ambiguous' | 'stream-error' | 'timeout') => ({
      get(name: string) {
        if (name !== 'llm') return undefined
        return {
          async *stream({ signal }: { signal?: AbortSignal }) {
            llmCalls += 1
            if (behavior === 'timeout') {
              await new Promise<void>((_, reject) => {
                signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
              })
            }
            if (behavior === 'stream-error') {
              yield { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream failed' } } }
              return
            }
            yield {
              type: 'text-delta',
              text: behavior === 'allow' ? 'ALLOW' : behavior === 'deny' ? 'DENY: 越权查询' : 'ALLOW maybe',
            }
          },
        }
      },
    }) as unknown as Context

    const route = { provider: 'commandcode', model: 'deepseek/deepseek-v4.1-flash' }
    const hardBash = await reviewGroupToolCall(makeCtx('allow'), route, {
      toolName: 'bash',
      argsPreview: '{"cmd":"ls"}',
      chatKey: 'onebot11:1|group:99',
    })
    expect(hardBash.allowed).toBe(false)
    expect(hardBash.stage).toBe('hard-block')
    expect(llmCalls).toBe(0)

    const hardRead = await reviewGroupToolCall(makeCtx('allow'), route, {
      toolName: 'read_file',
      argsPreview: '{"path":"foo.txt"}',
      chatKey: 'onebot11:1|group:99',
    })
    expect(hardRead.allowed).toBe(false)
    expect(llmCalls).toBe(0)

    const hardSensitive = await reviewGroupToolCall(makeCtx('allow'), route, {
      toolName: 'web_search',
      argsPreview: '{"q":".credentials.yaml api_key=sk-1234567890"}',
      chatKey: 'onebot11:1|group:99',
    })
    expect(hardSensitive.allowed).toBe(false)
    expect(llmCalls).toBe(0)

    const ok = await reviewGroupToolCall(makeCtx('allow'), route, {
      toolName: 'web_search',
      argsPreview: '{"q":"天气预报"}',
      chatKey: 'onebot11:1|group:99',
    })
    expect(ok.allowed).toBe(true)
    expect(llmCalls).toBe(1)

    expect((await reviewGroupToolCall(makeCtx('ambiguous'), route, {
      toolName: 'web_search',
      argsPreview: '{"q":"test"}',
      chatKey: 'onebot11:1|group:99',
    })).allowed).toBe(false)
    expect((await reviewGroupToolCall(makeCtx('stream-error'), route, {
      toolName: 'web_search',
      argsPreview: '{"q":"test"}',
      chatKey: 'onebot11:1|group:99',
    })).allowed).toBe(false)
    expect((await reviewGroupToolCall(makeCtx('timeout'), route, {
      toolName: 'web_search',
      argsPreview: '{"q":"test"}',
      chatKey: 'onebot11:1|group:99',
      timeoutMs: 250,
    })).allowed).toBe(false)
    expect((await reviewGroupToolCall(makeCtx('allow'), { provider: '', model: '' }, {
      toolName: 'web_search',
      argsPreview: '{"q":"test"}',
      chatKey: 'onebot11:1|group:99',
    })).allowed).toBe(false)
  })
})
