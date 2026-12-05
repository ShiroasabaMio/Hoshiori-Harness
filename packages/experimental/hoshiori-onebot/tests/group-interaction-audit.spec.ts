import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MessageDebouncer } from '../src/chat-rhythm.ts'
import { decode } from '../src/protocol.ts'
import { GroupContextBuffer } from '../src/group-buffer.ts'
import { GROUP_READONLY_TOOL_ALLOWLIST, GroupReplyGate } from '../src/group-gate.ts'

describe('QQ group interaction audit regressions (G01-G12)', () => {
  it('G08: decodes pure @bot, pure reply, and preserves valid text alongside malformed segments', () => {
    const pureAt = decode({
      post_type: 'message',
      message_type: 'group',
      self_id: 999,
      user_id: 1001,
      group_id: 2001,
      message_id: 501,
      message: [{ type: 'at', data: { qq: '999' } }],
    }, '999')
    expect(pureAt).toBeDefined()
    expect(pureAt?.mentionsSelf).toBe(true)
    expect(pureAt?.text).toBe('[提到你]')

    const pureReply = decode({
      post_type: 'message',
      message_type: 'group',
      self_id: 999,
      user_id: 1001,
      group_id: 2001,
      message_id: 502,
      message: [{ type: 'reply', data: { id: '400' } }],
    }, '999')
    expect(pureReply).toBeDefined()
    expect(pureReply?.replyToMessageId).toBe('400')
    expect(pureReply?.text).toBe('[引用回复]')

    const mixedWithBadSegments = decode({
      post_type: 'message',
      message_type: 'group',
      self_id: 999,
      user_id: 1001,
      group_id: 2001,
      message_id: 503,
      message: [
        { type: 'reply', data: { id: '' } },
        { type: 'text', data: { text: '正文保留' } },
        { type: 'image', data: {} },
      ],
    }, '999')
    expect(mixedWithBadSegments).toBeDefined()
    expect(mixedWithBadSegments?.text).toContain('正文保留')
    expect(mixedWithBadSegments?.text).toContain('[图片]')
  })

  it('G12: retains up to 100 messages and 240 minutes in GroupContextBuffer when configured', () => {
    const buffer = new GroupContextBuffer()
    const baseTime = 1_700_000_000_000
    for (let i = 1; i <= 65; i += 1) {
      buffer.record('group-a', {
        messageId: String(i),
        userId: '1001',
        senderName: '甲',
        text: `第${i}条消息`,
        timestamp: baseTime - (65 - i) * 60_000,
      }, baseTime)
    }
    const wide = buffer.formatRecentContext('group-a', {
      now: baseTime,
      maxMessages: 100,
      windowMs: 240 * 60_000,
      maxChars: 10_000,
    })
    expect(wide).toContain('第1条消息')
    expect(wide).toContain('第65条消息')

    const defaultRendered = buffer.formatRecentContext('group-a', {
      now: baseTime,
      maxChars: 10_000,
    })
    expect(defaultRendered).not.toContain('第1条消息')
    expect(defaultRendered).toContain('第65条消息')
  })

  it('G06: checks wake words only against current message text, not quoted history', () => {
    const gate = new GroupReplyGate({ mode: 'mention_only', wakeNames: ['星瑶'] })
    const decision = gate.shouldReply('group-a', {
      text: '我也觉得不错',
      senderId: '1002',
      mentionsSelf: false,
      now: 1_700_000_000_000,
    })
    expect(decision).toEqual({ allowed: false, reason: 'silent-listen' })
  })

  it('G03: Context.root is accessible without triggering inject guards', () => {
    const root = new Context()
    const child = root.extend()
    expect(child[Context.root]).toBe(root)
  })

  it('D03: MessageDebouncer serializes per-key flushes and deduplicates redelivered message IDs', async () => {
    const delivered: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })

    const debouncer = new MessageDebouncer<{ id: string; text: string }>(
      { windowMs: 10, maxWaitMs: 30, getItemId: item => item.id },
      async (_key, items) => {
        if (items[0]?.id === '1') await firstGate
        delivered.push(items.map(i => i.text).join('|'))
      },
    )
    debouncer.push('friend:1', { id: '1', text: 'old' })
    debouncer.push('friend:1', { id: '1', text: 'old' }) // duplicate
    debouncer.flush('friend:1')
    debouncer.push('friend:1', { id: '2', text: 'new' })
    debouncer.flush('friend:1')

    await new Promise(resolve => setTimeout(resolve, 20))
    expect(delivered).toEqual([])
    releaseFirst()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(delivered).toEqual(['old', 'new'])
    debouncer.dispose()
  })

  it('Q01 & Q03: active reservation blocks concurrent over-limit bursts and im_members is removed', () => {
    expect(GROUP_READONLY_TOOL_ALLOWLIST).not.toContain('im_members')
    const gate = new GroupReplyGate({ mode: 'active', replyCooldownMs: 0, dailyReplyLimit: 1 })
    const now = 1_700_000_000_000
    expect(gate.shouldReply('g1', { text: 'msg1', now }).allowed).toBe(true)
    const release = gate.reserveActive('g1')
    expect(gate.shouldReply('g1', { text: 'msg2', now })).toEqual({ allowed: false, reason: 'daily-limit' })
    release()
    expect(gate.shouldReply('g1', { text: 'msg3', now }).allowed).toBe(true)
  })
})
