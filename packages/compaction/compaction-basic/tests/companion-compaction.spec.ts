import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { resolveCompactSpec, resolveConfig, resolveTargetPolicy } from '../src/config.ts'
import {
  notifyCompactionPolicyChanged,
  registerCompactionPolicyResolver,
  registerCompactionSummaryTemplate,
  subscribeCompactionPolicyUpdates,
} from '../src/extensions.ts'
import { frameSummary } from '../src/summarizer.ts'

describe('maxThresholdTokens and generic compaction extension points', () => {
  it('caps thresholdTokens and scales ratio retention on 1M context windows', () => {
    const config = resolveConfig({
      maxThresholdTokens: 32_000,
      summaryStyle: 'companion',
      summarizationProvider: 'deepseek-account',
      summarizationModel: 'deepseek-flash',
    })
    const policy = resolveTargetPolicy(config, {
      provider: 'googlegemini',
      model: 'gemini-4-hydrogen',
    })
    const spec = resolveCompactSpec(policy, 1_048_576, 65_536)

    expect(spec.thresholdTokens).toBe(32_000)
    expect(spec.retainTokens).toBe(6_400)
    expect(spec.summaryStyle).toBe('companion')
    expect(spec.summarizationProvider).toBe('deepseek-account')
    expect(spec.summarizationModel).toBe('deepseek-flash')
  })

  it('honors explicit retainTokens alongside maxThresholdTokens', () => {
    const config = resolveConfig({
      maxThresholdTokens: 32_000,
      retainTokens: 10_000,
    })
    const policy = resolveTargetPolicy(config, {
      provider: 'googlegemini',
      model: 'gemini-4-hydrogen',
    })
    const spec = resolveCompactSpec(policy, 1_048_576, 65_536)

    expect(spec.thresholdTokens).toBe(32_000)
    expect(spec.retainTokens).toBe(10_000)
  })

  it('rejects invalid maxThresholdTokens and empty summaryStyle values', () => {
    expect(() => resolveConfig({ maxThresholdTokens: 0 })).toThrow(/maxThresholdTokens/)
    expect(() => resolveConfig({ summaryStyle: '   ' })).toThrow(/summaryStyle/)
  })

  it('frames checkpoints using a registered summary template and falls back cleanly after disposal', () => {
    const dispose = registerCompactionSummaryTemplate('companion', {
      instruction: 'Summarize the conversation warmly.',
      checkpointPreamble: '[前情提要] 以下是由更早对话整理出的背景摘要。',
    })
    try {
      const framed = frameSummary([{ type: 'text', text: '## 当前主线\n- 正在聊星瑶记忆架构' }], 'companion')
      const first = framed[0]
      expect(first?.type === 'text' ? first.text : '').toContain('[前情提要]')
      expect(first?.type === 'text' ? first.text : '').toContain('<compacted-summary>')
    } finally {
      dispose()
    }

    const fallback = frameSummary([{ type: 'text', text: 'after disposal' }], 'companion')
    const first = fallback[0]
    expect(first?.type === 'text' ? first.text : '').toContain('automatically generated checkpoint')
  })

  it('propagates injected policy resolvers across root and child contexts and resets on disposal', () => {
    const root = new Context()
    const child = root.extend()
    let maxThresholdTokens = 32_000
    const received: Array<number | undefined> = []

    const stopResolver = registerCompactionPolicyResolver(root, () => ({ maxThresholdTokens }))
    const stopSub = subscribeCompactionPolicyUpdates(child, (patch) => {
      received.push(patch?.maxThresholdTokens)
    })

    expect(received).toEqual([32_000])
    maxThresholdTokens = 48_000
    notifyCompactionPolicyChanged(root)
    expect(received).toEqual([32_000, 48_000])

    stopResolver()
    expect(received).toEqual([32_000, 48_000, undefined])
    stopSub()
  })
})
