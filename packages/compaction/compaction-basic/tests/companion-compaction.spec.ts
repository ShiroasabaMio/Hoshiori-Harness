import { describe, expect, it } from 'vitest'
import { resolveCompactSpec, resolveConfig, resolveTargetPolicy } from '../src/config.ts'
import { frameSummary } from '../src/summarizer.ts'

describe('maxThresholdTokens and companion summaryStyle', () => {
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

  it('rejects invalid maxThresholdTokens and summaryStyle values', () => {
    expect(() => resolveConfig({ maxThresholdTokens: 0 })).toThrow(/maxThresholdTokens/)
    expect(() => resolveConfig({ summaryStyle: 'invalid' as 'coding' })).toThrow(/summaryStyle/)
  })

  it('frames companion checkpoints with natural Chinese recap preamble', () => {
    const framed = frameSummary([{ type: 'text', text: '## 当前主线与聊天氛围\n- 正在聊星瑶记忆架构' }], 'companion')
    const first = framed[0]
    expect(first?.type === 'text' ? first.text : '').toContain('[前情提要]')
    expect(first?.type === 'text' ? first.text : '').toContain('<compacted-summary>')
  })
})
