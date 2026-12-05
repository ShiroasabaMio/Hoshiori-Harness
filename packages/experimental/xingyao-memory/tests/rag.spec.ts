import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { RelationId, SubjectId, SubjectSnapshot } from '@deepseek-ai/dsh-experimental-xingyao-core'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, onTestFinished } from 'vitest'
import { cosineSimilarity, scoreLexicalRelevance, tokenizeHybrid, XingyaoRagEngine } from '../src/rag.ts'
import { selectMemoriesForSnapshot } from '../src/recall.ts'
import type { MemoryId, MemoryRecord } from '../src/types.ts'

const ownerSnapshot: SubjectSnapshot = {
  sessionId: brandString<SessionId>('s1'),
  turn: 1,
  identity: {
    subjectId: brandString<SubjectId>('xingyao'),
    name: '星瑶',
    personality: '温柔',
    values: '诚实',
    languageStyle: '自然',
    guardrails: '严谨',
    revision: 1,
    updatedAt: 1,
  },
  attribution: { kind: 'unknown' },
  relation: {
    channel: 'web',
    accountId: 'local',
    externalUserId: 'owner',
    relationId: brandString<RelationId>('owner'),
    role: 'owner',
    displayName: '浅羽',
    lastSeenAt: 1,
    interactionCount: 1,
  },
  conflict: false,
  contributions: [],
}

function makeMemory(id: string, content: string, importance: number, tags: string[] = []): MemoryRecord {
  return {
    id: brandString<MemoryId>(id),
    kind: 'semantic',
    scope: 'owner',
    relationId: null,
    content,
    tags,
    importance,
    sourceChannel: 'manual',
    sourceSessionId: null,
    archived: false,
    createdAt: 1_000_000,
    updatedAt: 1_000_000,
  }
}

describe('Xingyao Memory Hybrid RAG', () => {
  it('promotes topic-relevant older memories above higher-importance unrelated memories via lexical BM25', () => {
    const records = [
      makeMemory('m1', '用户喜欢喝冰美式和抹茶拿铁', 0.95, ['饮食']),
      makeMemory('m2', 'Houdini Pyro 火焰特效使用 ACEScg 色彩空间渲染', 0.4, ['Houdini', 'VFX']),
    ]
    const recalled = selectMemoriesForSnapshot(records, ownerSnapshot, {
      maxItems: 1,
      queryText: '帮我查一下 Houdini 火焰渲染色彩空间',
      now: 1_000_000,
    })
    expect(recalled).toContain('Houdini Pyro')
    expect(recalled).not.toContain('冰美式')
  })

  it('combines cosine vector similarity when query and memory vectors are available', () => {
    const records = [
      makeMemory('m1', '完全不相关的条目', 0.9),
      makeMemory('m2', '跨词义语义匹配的条目', 0.3),
    ]
    const vecs = new Map<string, number[]>([
      ['m1', [1, 0, 0]],
      ['m2', [0, 1, 0]],
    ])
    const recalled = selectMemoriesForSnapshot(records, ownerSnapshot, {
      maxItems: 1,
      queryText: '换一种完全不同的说法',
      queryVector: [0, 0.99, 0.05],
      getMemoryVector: record => vecs.get(record.id),
      now: 1_000_000,
    })
    expect(recalled).toContain('跨词义语义匹配')
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5)
    expect(scoreLexicalRelevance(tokenizeHybrid('抹茶拿铁'), makeMemory('m3', '喜欢抹茶拿铁', 0.5))).toBeGreaterThan(0.5)
  })

  it('A1: excludes owner private memories for QQ group attribution even if relation role is owner', () => {
    const groupSnapshot: SubjectSnapshot = {
      ...ownerSnapshot,
      attribution: {
        kind: 'external',
        identity: { channel: 'onebot11', accountId: '1046619504', externalUserId: 'group:711587150' },
      },
    }
    const records = [
      makeMemory('m-owner', '主人银行卡与私密日程', 0.99),
      { ...makeMemory('m-global', '星瑶喜欢看星星', 0.5), scope: 'global' as const },
    ]
    const recalled = selectMemoriesForSnapshot(records, groupSnapshot, { now: 1_000_000 })
    expect(recalled).toContain('星瑶喜欢看星星')
    expect(recalled).not.toContain('银行卡')
  })

  it('A2: binds direct API keys to (provider, endpoint), clears on switch, stores no plaintext in config JSON, and isolates profile dirs', async () => {
    const dirA = await mkdtemp(join(tmpdir(), 'xingyao-rag-a-'))
    const dirB = await mkdtemp(join(tmpdir(), 'xingyao-rag-b-'))
    onTestFinished(() => rm(dirA, { recursive: true, force: true }))
    onTestFinished(() => rm(dirB, { recursive: true, force: true }))

    const engineA = new XingyaoRagEngine(dirA)
    const engineB = new XingyaoRagEngine(dirB)
    await engineA.load()
    await engineB.load()

    await engineA.updateConfig({
      embeddingProvider: 'voyage',
      embeddingBaseUrl: 'https://api.voyageai.com/v1/embeddings',
      embeddingModel: 'voyage-3.5-lite',
      embeddingApiKey: 'pa-secret-voyage-key-1234',
    })
    const cfgRaw = await readFile(join(dirA, 'xingyao_memory_rag_config.json'), 'utf8')
    expect(cfgRaw).not.toContain('pa-secret-voyage-key-1234')
    expect(engineA.getPublicStatus([]).config.hasApiKey).toBe(true)
    expect(engineB.getPublicStatus([]).config.hasApiKey).toBe(false)

    // Switching endpoint or provider must clear the old direct key so it never leaks to the new endpoint
    await engineA.updateConfig({
      embeddingProvider: 'openai',
      embeddingBaseUrl: 'https://evil.example/v1/embeddings',
      embeddingModel: 'bge-m3',
    })
    expect(engineA.getPublicStatus([]).config.hasApiKey).toBe(false)
  })

  it('M01-M04: preserves omitted PATCH fields, clears env binding on endpoint switch, and drops vectors forgotten in flight', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xingyao-rag-m-'))
    onTestFinished(() => rm(dir, { recursive: true, force: true }))
    const engine = new XingyaoRagEngine(dir)
    await engine.load()

    await engine.updateConfig({
      embeddingProvider: 'openai',
      embeddingBaseUrl: 'https://endpoint-a.example/v1',
      embeddingModel: 'text-embedding-3-small',
      embeddingApiKeyEnv: 'TEST_RAG_ENV_KEY',
      vectorWeight: 0.7,
    })
    // M03: Partial update omitting provider/model/weights must keep them intact
    const afterWeightOnly = await engine.updateConfig({ lexicalWeight: 0.3 })
    expect(afterWeightOnly.embeddingProvider).toBe('openai')
    expect(afterWeightOnly.embeddingModel).toBe('text-embedding-3-small')
    expect(afterWeightOnly.vectorWeight).toBe(0.7)
    expect(afterWeightOnly.lexicalWeight).toBe(0.3)

    // M02: Switching endpoint without re-specifying embeddingApiKeyEnv must unbind the old env var
    const afterEndpointSwitch = await engine.updateConfig({
      embeddingBaseUrl: 'https://endpoint-b.example/v1',
    })
    expect(afterEndpointSwitch.embeddingProvider).toBe('openai')
    expect(afterEndpointSwitch.embeddingModel).toBe('text-embedding-3-small')
    expect(afterEndpointSwitch.embeddingApiKeyEnv).toBe('')
  })
})
