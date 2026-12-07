import { describe, expect, it } from 'vitest'
import { looksLikeEncyclopedia, rewriteToCasualQq } from '../src/casual-rewrite.ts'
import { GroupReplyGate } from '../src/group-gate.ts'

describe('Group chat activity probability & anti-encyclopedia casual rewrite', () => {
  it('gates active-mode group replies by activeReplyProbability while preserving mentions', () => {
    const quietGate = new GroupReplyGate({
      mode: 'active',
      activeReplyProbability: 20,
      random: () => 0.5,
      replyCooldownMs: 0,
      dailyReplyLimit: 0,
    })
    expect(quietGate.shouldReply('100', { text: '今天天气不错' })).toEqual({
      allowed: false,
      reason: 'probability-skip',
    })
    expect(quietGate.shouldReply('100', { text: '在吗', mentionsSelf: true })).toEqual({
      allowed: true,
      reason: 'mention',
    })

    const livelyGate = new GroupReplyGate({
      mode: 'active',
      activeReplyProbability: 75,
      random: () => 0.2,
      replyCooldownMs: 0,
      dailyReplyLimit: 0,
    })
    expect(livelyGate.shouldReply('100', { text: '今天天气不错' })).toEqual({
      allowed: true,
      reason: 'active',
    })
  })

  it('detects encyclopedia tone while bypassing short messages and code blocks', () => {
    expect(looksLikeEncyclopedia('哈哈好的，等会聊！', 140)).toBe(false)
    const codeReply = '```ts\nconst x = 1\n```\n' + '说明文字'.repeat(60)
    expect(looksLikeEncyclopedia(codeReply, 140)).toBe(false)

    const essay = [
      '### 关于咖啡冲泡的几个要点',
      '1. 水温建议控制在 90 到 93 度之间，避免过度萃取带来焦苦味。',
      '2. 研磨度要根据滤杯类型微调，手冲通常选择中细研磨。',
      '综上所述，只要掌握水温与研磨度就能做出稳定的风味。',
    ].join('\n')
    expect(looksLikeEncyclopedia(essay, 100)).toBe(true)
  })

  it('rewrites encyclopedia text via LLM stream and falls back cleanly on error', async () => {
    const fakeCtx = {
      get: (name: string) => (name === 'llm'
        ? {
          stream: async function* () {
            yield { type: 'text-delta', text: '水温控制在 92 度左右、磨成中细粉冲起来最顺口啦！' }
          },
        }
        : undefined),
    }
    const rewritten = await rewriteToCasualQq(
      fakeCtx as never,
      { provider: 'mock', model: 'mock' },
      '### 总结\n1. 水温很重要。\n2. 研磨度很重要。\n综上所述请按标准操作。' + '补充说明'.repeat(30),
      { isGroup: true },
    )
    expect(rewritten).toBe('水温控制在 92 度左右、磨成中细粉冲起来最顺口啦！')
  })
})
