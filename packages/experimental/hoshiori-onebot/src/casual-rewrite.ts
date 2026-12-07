/**
 * Anti-encyclopedia / casual QQ rewrite guard ported from user's AstrBot companion workflow.
 * Detects overly formal, textbook, or Markdown-list-heavy replies in casual QQ chat and
 * rewrites them into concise, natural spoken QQ messages before bubble splitting.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'

const CODE_FENCE_RE = /```/u
const HEADING_RE = /^#{1,4}\s+\S/mu
const LIST_ITEM_RE = /^\s*(?:\d+[.、)]\s+|[-*•]\s+)/gmu
const AI_TRANSITION_RE = /(?:综上所述|总而言之|总的来说|总结如下|首先需要说明|值得注意的是|核心要点如下|具体来说|首先[，,].{4,80}其次[，,]|一方面.{4,80}另一方面)/su

/**
 * Heuristic check deciding whether an outbound QQ reply reads like an AI essay or encyclopedia.
 * Code-bearing replies and short messages are always bypassed.
 */
export function looksLikeEncyclopedia(text: string, minChars = 140): boolean {
  const trimmed = text.trim()
  const threshold = Math.max(60, minChars)
  if (trimmed.length < threshold) return false
  if (CODE_FENCE_RE.test(trimmed)) return false
  if (HEADING_RE.test(trimmed)) return true
  const listMatches = trimmed.match(LIST_ITEM_RE)
  if (listMatches !== null && listMatches.length >= 2) return true
  if (AI_TRANSITION_RE.test(trimmed)) return true
  if (trimmed.length >= Math.max(threshold * 2, 320)) return true
  return false
}

/**
 * Rewrite an overly formal / encyclopedia-style reply into natural, concise QQ spoken Chinese.
 * Falls back cleanly to `originalText` on any error or empty output.
 */
export async function rewriteToCasualQq(
  ctx: Context,
  target: { readonly provider: string; readonly model: string },
  originalText: string,
  options: { readonly isGroup: boolean; readonly signal?: AbortSignal },
): Promise<string> {
  const provider = target.provider.trim()
  const model = target.model.trim()
  if (provider.length === 0 || model.length === 0) return originalText

  const llm = (ctx as unknown as {
    get?: (name: string) => { stream?: (opts: GenerateOptions) => AsyncIterable<StreamChunk> } | undefined
  }).get?.('llm')
  if (typeof llm?.stream !== 'function') return originalText

  const systemPrompt = [
    '你是 QQ 聊天口语化润色器。',
    '请把下面这段偏长、偏书面或带分点/标题/百科腔的回复，改写成自然、简短、像真人在 QQ 里随手发出来的口语回复。',
    '要求：',
    '1. 保留核心意思与关键结论，不要编造新信息；',
    '2. 彻底去掉 Markdown 标题、编号列表、项目符号、「综上所述/首先其次」等 AI 腔；',
    options.isGroup
      ? '3. 群聊尽量控制在 1–2 句、80 字以内，轻松自然；'
      : '3. 私聊控制在 1–3 句、120 字以内，温柔自然；',
    '4. 只输出改写后的最终聊天正文，不要加引号、解释或前缀。',
  ].join('\n')

  try {
    const timeout = AbortSignal.timeout(12_000)
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    const stream = llm.stream({
      provider,
      model,
      maxTokens: 320,
      system: systemPrompt,
      messages: [{ role: 'user', content: [{ type: 'text', text: originalText }] }],
      signal,
    })
    let out = ''
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') out += chunk.text
    }
    const cleaned = out.trim()
    if (cleaned.length >= 2 && cleaned.length < originalText.length * 1.15) {
      return cleaned
    }
    return originalText
  } catch {
    return originalText
  }
}
