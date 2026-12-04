import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { RelationId, SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import {
  consolidateEntriesWithLlm,
  hashConversationEntry,
  parseConsolidationProposals,
  type BufferedTurnEntry,
} from '../src/consolidator.ts'
import { DEFAULT_RELATION_EPISODIC_TTL_MS, selectMemoriesForSnapshot } from '../src/recall.ts'
import type { MemoryId, MemoryRecord } from '../src/types.ts'

function makeSnapshot(role: 'owner' | 'friend' | 'guest', relationId = 'rel-1'): SubjectSnapshot {
  return {
    sessionId: 'sess-1',
    turn: 1,
    conflict: false,
    attribution: {
      kind: 'external',
      identity: { channel: 'onebot11', accountId: '10001', externalUserId: role === 'owner' ? '20001' : 'group:999' },
    },
    relation: {
      relationId: brandString<RelationId>(relationId),
      role,
      channel: 'onebot11',
      displayName: role === 'owner' ? '浅羽' : '测试群',
    },
  } as unknown as SubjectSnapshot
}

describe('xingyao-memory hippocampus consolidation & TTL', () => {
  it('produces stable normalized hashes for deduplication', () => {
    const a = hashConversationEntry('user', '我最近在写  Hoshiori 桌面端 ')
    const b = hashConversationEntry('user', '我最近在写 Hoshiori 桌面端')
    const c = hashConversationEntry('assistant', '我最近在写 Hoshiori 桌面端')
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toHaveLength(16)
  })

  it('parses fenced or bare JSON proposal arrays and filters invalid entries', () => {
    const raw = [
      '```json',
      '[',
      '  {"kind":"semantic","content":"用户正在开发 Hoshiori Windows 桌面端。","tags":["Hoshiori","开发"],"importance":0.85},',
      '  {"kind":"invalid","content":"should drop"},',
      '  {"kind":"episodic","content":"短"}',
      ']',
      '```',
    ].join('\n')
    const proposals = parseConsolidationProposals(raw)
    expect(proposals).toHaveLength(1)
    expect(proposals[0]).toEqual({
      kind: 'semantic',
      content: '用户正在开发 Hoshiori Windows 桌面端。',
      tags: ['Hoshiori', '开发'],
      importance: 0.85,
    })
  })

  it('expires relation-scoped episodic memories after 30 days while keeping owner memories intact', () => {
    const now = 1_800_000_000_000
    const staleTime = now - DEFAULT_RELATION_EPISODIC_TTL_MS - 1_000
    const freshTime = now - 60_000
    const relId = brandString<RelationId>('group:999')
    const records: MemoryRecord[] = [
      {
        id: brandString<MemoryId>('m-stale-group'),
        kind: 'episodic',
        scope: 'relation',
        relationId: relId,
        content: '上个月群里聊的旧梗',
        tags: [],
        importance: 0.9,
        sourceChannel: 'onebot11',
        sourceSessionId: null,
        createdAt: staleTime,
        updatedAt: staleTime,
        archived: false,
      },
      {
        id: brandString<MemoryId>('m-fresh-group'),
        kind: 'episodic',
        scope: 'relation',
        relationId: relId,
        content: '昨天群里约好周末开黑',
        tags: [],
        importance: 0.7,
        sourceChannel: 'onebot11',
        sourceSessionId: null,
        createdAt: freshTime,
        updatedAt: freshTime,
        archived: false,
      },
      {
        id: brandString<MemoryId>('m-owner-secret'),
        kind: 'semantic',
        scope: 'owner',
        relationId: null,
        content: '主人的私聊长期记忆',
        tags: [],
        importance: 1,
        sourceChannel: 'onebot11',
        sourceSessionId: null,
        createdAt: staleTime,
        updatedAt: staleTime,
        archived: false,
      },
    ]

    const groupRecall = selectMemoriesForSnapshot(records, makeSnapshot('friend', 'group:999'), { now })
    expect(groupRecall).toContain('昨天群里约好周末开黑')
    expect(groupRecall).not.toContain('上个月群里聊的旧梗')
    expect(groupRecall).not.toContain('主人的私聊长期记忆')

    const ownerRecall = selectMemoriesForSnapshot(records, makeSnapshot('owner'), { now })
    expect(ownerRecall).toContain('主人的私聊长期记忆')
  })

  it('consolidates entries through auxiliary LLM with strict scope isolation', async () => {
    const mockCtx = {
      get(name: string) {
        if (name !== 'llm') return undefined
        return {
          async *stream() {
            yield {
              type: 'text-delta',
              text: JSON.stringify([
                {
                  kind: 'episodic',
                  content: '群里大家正在一起测试星瑶群聊模式。',
                  tags: ['群聊'],
                  importance: 0.65,
                },
              ]),
            }
          },
        }
      },
    } as unknown as Context

    const entries: BufferedTurnEntry[] = [
      { role: 'user', text: '大家快来测试星瑶群聊模式！', hash: 'abc', timestamp: Date.now() },
    ]
    const inputs = await consolidateEntriesWithLlm(
      mockCtx,
      { provider: 'deepseek-account', model: 'deepseek-flash' },
      entries,
      makeSnapshot('friend', 'group:999'),
      'sess-group-999',
    )
    expect(inputs).toHaveLength(1)
    expect(inputs[0]?.scope).toBe('relation')
    expect(inputs[0]?.relationId).toBe('group:999')
    expect(inputs[0]?.tags).toContain('consolidated')
  })
})
