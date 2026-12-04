/**
 * Background hippocampus consolidation for Xingyao Memory.
 *
 * Distills unconsolidated conversation turns or compaction checkpoints into
 * durable `semantic` / `procedural` / `episodic` memories using a lightweight
 * auxiliary LLM (e.g. `deepseek-account` / `deepseek-flash`), with SHA-256
 * deduplication and strict `owner` vs `relation` scope isolation.
 */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { MemoryInput, MemoryKind, MemoryScope } from './types.ts'

interface StreamableLlm {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

function getStreamableLlm(ctx: Context): StreamableLlm | undefined {
  const getter = ctx as unknown as { get?: (name: string) => unknown }
  const candidate = getter.get?.('llm')
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const maybeLlm = candidate as { stream?: unknown }
  return typeof maybeLlm.stream === 'function' ? candidate as StreamableLlm : undefined
}

/** One buffered dialogue snippet waiting for background consolidation. */
export interface BufferedTurnEntry {
  readonly role: 'user' | 'assistant' | 'summary'
  readonly text: string
  readonly hash: string
  readonly timestamp: number
}

/** Configuration for auxiliary LLM consolidation. */
export interface ConsolidationConfig {
  readonly provider: string
  readonly model: string
  readonly maxEntriesPerBatch?: number
  readonly maxInputChars?: number
  readonly maxTokens?: number
}

/** Parsed memory proposal returned by the consolidation model. */
export interface ConsolidatedMemoryProposal {
  readonly kind: MemoryKind
  readonly content: string
  readonly tags: readonly string[]
  readonly importance: number
}

const VALID_KINDS = new Set<MemoryKind>(['episodic', 'semantic', 'procedural'])

const OWNER_CONSOLIDATION_PROMPT = [
  '你是星瑶的后台海马体记忆整理器。请阅读下面这段尚未整理的对话（或前情摘要），从中提炼值得长期记住的高价值记忆条目。',
  '',
  '分类规则（kind）：',
  '- semantic：长期稳定的个人事实、身份、职业、项目背景、设备/环境信息。',
  '- procedural：明确的偏好、习惯、沟通风格要求、禁忌或对助手的纠正。',
  '- episodic：近期正在推进的计划、重要近况、约定或阶段性事件。',
  '',
  '严格要求：',
  '- 宁缺毋滥：寒暄、重复内容、一次性琐碎问答不要写入；没有值得记的内容时直接输出空数组 []。',
  '- 每条 content 用 1-2 句简洁、自包含的中文陈述，不要编造未出现的事实。',
  '- 绝对不要提取密码、Token、API Key、密钥等敏感凭证。',
  '- 只输出一个合法 JSON 数组，不要输出任何额外解释或 Markdown 代码块之外的文字。',
  '- 数组元素格式：{"kind":"semantic|procedural|episodic","content":"...","tags":["标签"],"importance":0.5}',
].join('\n')

const RELATION_CONSOLIDATION_PROMPT = [
  '你是群聊/外部关系的轻量记忆整理器。请阅读下面这段群聊或外部对话片段，仅提炼该群/该关系内的公共话题、群内梗或阶段性事件。',
  '',
  '严格要求：',
  '- 仅限公共上下文：绝对不要写入任何私人隐私、敏感凭证或猜测他人隐私。',
  '- 群聊近况/梗优先使用 kind="episodic"，群规/约定使用 kind="procedural"，公共背景使用 kind="semantic"。',
  '- 宁缺毋滥：纯水群、刷屏、表情包不要写入；没有值得记的内容直接输出 []。',
  '- 只输出一个合法 JSON 数组，元素格式：{"kind":"episodic|semantic|procedural","content":"...","tags":["标签"],"importance":0.45}',
].join('\n')

/**
 * Compute a deterministic short SHA-256 fingerprint for a dialogue line so the
 * same span is never consolidated twice across idle and compaction triggers.
 */
export function hashConversationEntry(role: BufferedTurnEntry['role'], text: string): string {
  const normalized = text.trim().replace(/\s+/gu, ' ')
  return createHash('sha256').update(`${role}\u0000${normalized}`).digest('hex').slice(0, 16)
}

/**
 * Parse a strict JSON array of memory proposals from model text output.
 * Tolerates optional fenced code blocks while rejecting malformed entries.
 */
export function parseConsolidationProposals(rawText: string): ConsolidatedMemoryProposal[] {
  const trimmed = rawText.trim()
  if (trimmed === '' || trimmed === '[]') return []
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(trimmed)?.[1]?.trim()
  const candidate = fenced ?? trimmed
  const start = candidate.indexOf('[')
  const end = candidate.lastIndexOf(']')
  if (start === -1 || end === -1 || end <= start) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const results: ConsolidatedMemoryProposal[] = []
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    const record = item as Record<string, unknown>
    const kind = record.kind
    const content = typeof record.content === 'string' ? record.content.trim() : ''
    if (typeof kind !== 'string' || !VALID_KINDS.has(kind as MemoryKind)) continue
    if (content.length < 4 || content.length > 400) continue
    const rawTags = Array.isArray(record.tags)
      ? record.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).map(tag => tag.trim())
      : []
    const rawImportance = typeof record.importance === 'number' && Number.isFinite(record.importance)
      ? Math.max(0.1, Math.min(1, record.importance))
      : 0.6
    results.push({
      kind: kind as MemoryKind,
      content,
      tags: rawTags.slice(0, 6),
      importance: rawImportance,
    })
  }
  return results.slice(0, 8)
}

/**
 * Format unconsolidated dialogue entries into a bounded prompt transcript.
 */
export function formatEntriesForConsolidation(
  entries: readonly BufferedTurnEntry[],
  maxEntries = 24,
  maxChars = 6000,
): string {
  const slice = entries.slice(-maxEntries)
  const lines: string[] = []
  let totalChars = 0
  for (const entry of slice) {
    const label = entry.role === 'user' ? '用户' : entry.role === 'assistant' ? '助手' : '前情摘要'
    const cleaned = entry.text.trim().replace(/\s+/gu, ' ').slice(0, 800)
    if (cleaned === '') continue
    const line = `[${label}] ${cleaned}`
    if (totalChars + line.length + 1 > maxChars && lines.length > 0) break
    lines.push(line)
    totalChars += line.length + 1
  }
  return lines.join('\n')
}

/**
 * Run one auxiliary LLM consolidation pass over unconsolidated entries and map
 * the proposals into scope-isolated `MemoryInput` records.
 */
export async function consolidateEntriesWithLlm(
  ctx: Context,
  config: ConsolidationConfig,
  entries: readonly BufferedTurnEntry[],
  snapshot: SubjectSnapshot,
  sessionId: string,
  signal?: AbortSignal,
): Promise<MemoryInput[]> {
  const relation = snapshot.relation
  if (relation === undefined || snapshot.conflict || entries.length === 0) return []
  const llm = getStreamableLlm(ctx)
  if (llm === undefined) return []
  const transcript = formatEntriesForConsolidation(
    entries,
    config.maxEntriesPerBatch ?? 24,
    config.maxInputChars ?? 6000,
  )
  if (transcript === '') return []

  const scope: MemoryScope = relation.role === 'owner' ? 'owner' : 'relation'
  const systemText = scope === 'owner' ? OWNER_CONSOLIDATION_PROMPT : RELATION_CONSOLIDATION_PROMPT
  const options: GenerateOptions = {
    provider: config.provider,
    model: config.model,
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: `${systemText}\n\n以下是待整理的对话片段：\n\n${transcript}` }],
      },
    ],
    maxTokens: config.maxTokens ?? 1024,
    ...(signal === undefined ? {} : { signal }),
  }

  const chunks: string[] = []
  for await (const chunk of llm.stream(options)) {
    if (chunk.type === 'text-delta') chunks.push(chunk.text)
  }
  const proposals = parseConsolidationProposals(chunks.join(''))
  const sourceChannel = snapshot.attribution.kind === 'external'
    ? snapshot.attribution.identity.channel
    : relation.channel

  return proposals.map(proposal => ({
    kind: proposal.kind,
    scope,
    relationId: scope === 'owner' ? null : relation.relationId,
    content: proposal.content,
    tags: [...proposal.tags, 'consolidated'],
    importance: proposal.importance,
    sourceChannel,
    sourceSessionId: sessionId,
  }))
}
