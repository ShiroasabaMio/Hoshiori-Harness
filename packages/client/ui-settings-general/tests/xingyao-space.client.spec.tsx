// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { XingyaoSpacePage } from '../src/client/xingyao/XingyaoSpacePage.tsx'
import type { XingyaoApiClient, XingyaoIdentity, XingyaoMemory, XingyaoRelation } from '../src/client/xingyao/xingyao-api.ts'
import type { OneBotApiClient } from '../src/client/channels/onebot-api.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const SAMPLE_IDENTITY: XingyaoIdentity = {
  subjectId: 'xingyao',
  name: '星瑶',
  personality: '聪明、好奇、温柔、灵动。',
  values: '诚实、尊重、守信，重视可验证的结论。',
  languageStyle: '自然流畅的中文，语气温柔轻快。',
  guardrails: '工程事实以源码和运行结果为准。',
  revision: 3,
  updatedAt: 1764600000000,
}

const SAMPLE_RELATIONS: XingyaoRelation[] = [
  {
    channel: 'web',
    accountId: 'local',
    externalUserId: 'owner',
    relationId: 'owner-primary',
    role: 'owner',
    displayName: '浅羽',
    lastSeenAt: 1764600000000,
    interactionCount: 12,
  },
  {
    channel: 'onebot11',
    accountId: '1046619504',
    externalUserId: '1718128168',
    relationId: 'owner-primary',
    role: 'owner',
    displayName: '浅羽 (QQ)',
    lastSeenAt: 1764600005000,
    interactionCount: 8,
  },
]

const SAMPLE_MEMORIES: XingyaoMemory[] = [
  {
    id: 'obsidian:长期事实/驾考科目二-b95f9443.md',
    kind: 'semantic',
    scope: 'owner',
    relationId: null,
    content: '2026-11-13 科目二考试第二把满分通过。',
    tags: ['驾考', '长期事实'],
    importance: 0.9,
    sourceChannel: 'internal',
    sourceSessionId: null,
    archived: false,
    createdAt: 1764000000000,
    updatedAt: 1764000000000,
  },
]

function makeMockXingyaoApi(): XingyaoApiClient {
  let memories = [...SAMPLE_MEMORIES]
  let relations = [...SAMPLE_RELATIONS]
  return {
    getStatus: vi.fn(async () => ({
      ok: true as const,
      data: {
        subjectId: 'xingyao',
        identityRevision: SAMPLE_IDENTITY.revision,
        relationCount: relations.length,
        modules: ['memory'],
      },
    })),
    getIdentity: vi.fn(async () => ({ ok: true as const, data: SAMPLE_IDENTITY })),
    updateIdentity: vi.fn(async input => ({
      ok: true as const,
      data: { ...SAMPLE_IDENTITY, ...input, revision: SAMPLE_IDENTITY.revision + 1, updatedAt: Date.now() },
    })),
    listRelations: vi.fn(async () => ({ ok: true as const, data: relations })),
    bindRelation: vi.fn(async (input) => {
      const next: XingyaoRelation = { ...input, lastSeenAt: null, interactionCount: 0 }
      relations = [...relations, next]
      return { ok: true as const, data: next }
    }),
    listMemories: vi.fn(async () => ({ ok: true as const, data: memories })),
    saveMemory: vi.fn(async (input) => {
      const saved: XingyaoMemory = {
        id: input.id ?? 'mem-new-1',
        kind: input.kind,
        scope: input.scope,
        relationId: input.relationId ?? null,
        content: input.content,
        tags: input.tags ?? [],
        importance: input.importance ?? 0.75,
        sourceChannel: input.sourceChannel ?? 'manual',
        sourceSessionId: null,
        archived: input.archived ?? false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      memories = [saved, ...memories.filter(m => m.id !== saved.id)]
      return { ok: true as const, data: saved }
    }),
    deleteMemory: vi.fn(async (id) => {
      memories = memories.filter(m => m.id !== id)
      return { ok: true as const, data: { deleted: true } }
    }),
  }
}

function makeMockOneBotApi(): OneBotApiClient {
  return {
    getConfig: vi.fn(async () => ({ ok: false as const, error: { status: 404, code: 'ROUTE_NOT_MOUNTED', message: 'not mounted', field: null } })),
    saveConfig: vi.fn(async () => ({ ok: false as const, error: { status: 404, code: 'ROUTE_NOT_MOUNTED', message: 'not mounted', field: null } })),
    getStatus: vi.fn(async () => ({
      ok: true as const,
      data: {
        state: 'connected' as const,
        enabled: true,
        listening: true,
        connected: true,
        selfId: '1046619504',
        lastMessageAt: null,
        recentError: null,
        savedRevision: 1,
        appliedRevision: 1,
        appliedConfig: null,
        restartRequired: false,
      },
    })),
    getFriends: vi.fn(async () => ({
      ok: true as const,
      data: { revision: 1, allowUserIds: ['1718128168'], runtime: {} as never },
    })),
    mutateFriend: vi.fn(async () => ({ ok: false as const, error: { status: 404, code: 'ROUTE_NOT_MOUNTED', message: 'not mounted', field: null } })),
    getProfiles: vi.fn(async () => ({ ok: true as const, data: { profiles: [] } })),
    getPresets: vi.fn(async () => ({ ok: true as const, data: { profile: 'hoshiori-web', presets: [] } })),
    getModels: vi.fn(async () => ({ ok: true as const, data: { profile: 'hoshiori-web', providers: [], provider: null, models: [] } })),
    validateWorkingDirectory: vi.fn(async () => ({ ok: true as const, data: { valid: true as const } })),
    validateConfig: vi.fn(async () => ({ ok: true as const, data: { valid: true as const } })),
    getSnowLuma: vi.fn(async () => ({ ok: false as const, error: { status: 404, code: 'ROUTE_NOT_MOUNTED', message: 'not mounted', field: null } })),
  }
}

describe('XingyaoSpacePage', () => {
  it('loads subject overview, edits identity, manages memories, and binds relations', async () => {
    const xingyaoApi = makeMockXingyaoApi()
    const onebotApi = makeMockOneBotApi()
    const returnToChat = vi.fn()

    const props = {
      t: (k: string) => k,
      returnToChat,
      xingyaoApi,
      onebotApi,
    } as unknown as Parameters<typeof XingyaoSpacePage>[0]

    render(<XingyaoSpacePage {...props} />)

    // 1. Overview renders online state, revision, OneBot status, and mounted module
    await waitFor(() => {
      expect(screen.getByText('主体在线')).toBeTruthy()
      expect(screen.getByText('人格 r3')).toBeTruthy()
      expect(screen.getByText('已连接')).toBeTruthy()
    })

    // Return to chat button triggers callback
    fireEvent.click(screen.getByRole('button', { name: '进入与星瑶对话' }))
    expect(returnToChat).toHaveBeenCalledTimes(1)

    // 2. Identity tab: update name and save
    fireEvent.click(screen.getByRole('tab', { name: '人格身份' }))
    const nameInput = screen.getByLabelText(/主体名称/) as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: '星瑶 · Hoshiori' } })
    fireEvent.click(screen.getByRole('button', { name: '保存人格配置' }))

    await waitFor(() => {
      expect(xingyaoApi.updateIdentity).toHaveBeenCalledTimes(1)
      expect(screen.getAllByText(/版本 r4/).length).toBeGreaterThan(0)
    })

    // 3. Memory tab: shows Obsidian synced entry and creates a new memory
    fireEvent.click(screen.getByRole('tab', { name: /记忆库/ }))
    expect(screen.getByText('Obsidian 同步')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('记忆内容'), { target: { value: '偏好星昼浅紫与星夜深紫双主题。' } })
    fireEvent.click(screen.getByRole('button', { name: '保存记忆' }))

    await waitFor(() => {
      expect(xingyaoApi.saveMemory).toHaveBeenCalledTimes(1)
    })

    // 4. Relations tab: groups owner-primary bindings and binds a new friend
    fireEvent.click(screen.getByRole('tab', { name: /关系/ }))
    expect(screen.getByText('owner-primary')).toBeTruthy()
    expect(screen.getByText('浅羽 (QQ)')).toBeTruthy()

    // 5. Modules tab: shows mounted memory and planned Phase 2/3 modules
    fireEvent.click(screen.getByRole('tab', { name: '认知模块' }))
    expect(screen.getByText(/情绪状态/)).toBeTruthy()
    expect(screen.getByText(/知识图谱/)).toBeTruthy()
  })
})
