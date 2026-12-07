// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { XingyaoSpacePage } from '../src/client/xingyao/XingyaoSpacePage.tsx'
import { PORTRAIT_ROTATION_MS, PortraitStage } from '../src/client/xingyao/PortraitStage.tsx'
import { zh, type HoshioriKey } from '../src/client/locales.ts'
import { createSpaceStore } from '../src/client/xingyao/space-store.ts'
import type { XingyaoApiClient, XingyaoIdentity, XingyaoMemory, XingyaoRelation } from '../src/client/xingyao/xingyao-api.ts'
import type { OneBotApiClient } from '../src/client/channels/onebot-api.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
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
  it('changes layouts while retaining access to the same profile, memory, relationships and Core status', async () => {
    const xingyaoApi = makeMockXingyaoApi()
    const onebotApi = makeMockOneBotApi()
    const returnToChat = vi.fn()
    const openSchedules = vi.fn()
    const store = createSpaceStore().create()
    const schedules = createSnapshotStore(true)

    const props = {
      t: (key: HoshioriKey, params: Record<string, unknown> = {}) => Object.entries(params)
        .reduce((label, [name, value]) => label.replaceAll(`{${name}}`, String(value)), zh[key]),
      returnToChat,
      desktop: false,
      useSessions: (select: (state: { byId: object }) => unknown) => select({ byId: {} }),
      renderSlot: (_name: string, _owner: object, opts?: { fallback?: React.ReactNode }) => opts?.fallback ?? null,
      openSchedules,
      useScheduleAvailable: bindSnapshotSelector(schedules),
      useStore: bindSnapshotSelector(store),
      actions: store.actions,
      xingyaoApi,
      onebotApi,
    } as unknown as Parameters<typeof XingyaoSpacePage>[0]

    render(<XingyaoSpacePage {...props} />)

    await screen.findByText('Core 已连接')
    expect(screen.getByRole('heading', { level: 1, name: '星织' })).toBeTruthy()
    expect(screen.getByText('HOSHIORI')).toBeTruthy()

    // E2: Staged loading — home screen becomes ready without pre-fetching memories/relations
    expect(xingyaoApi.listMemories).not.toHaveBeenCalled()
    expect(xingyaoApi.listRelations).not.toHaveBeenCalled()

    // Return to chat button triggers callback
    fireEvent.click(screen.getByRole('button', { name: '与星瑶对话' }))
    expect(returnToChat).toHaveBeenCalledTimes(1)

    // Bottom dialogue bar rotates lines
    expect(screen.getByText(zh['space.dialogueLine1'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /换一句/ }))
    expect(screen.getByText(zh['space.dialogueLine2'])).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '工作模式' }))
    expect(screen.getByRole('heading', { level: 1, name: '星织' })).toBeTruthy()
    expect(screen.getByText('认知控制台')).toBeTruthy()
    expect(screen.getByText('r3')).toBeTruthy()
    expect(screen.getByText('已连接')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /任务调度/ }))
    expect(openSchedules).toHaveBeenCalledTimes(1)

    // 2. Identity tab: update name and save
    fireEvent.click(screen.getByRole('button', { name: '主体档案' }))
    const nameInput = screen.getByLabelText(/主体名称/) as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: '星瑶 · Hoshiori' } })
    fireEvent.click(screen.getByRole('button', { name: '保存人格配置' }))

    await waitFor(() => {
      expect(xingyaoApi.updateIdentity).toHaveBeenCalledTimes(1)
      expect(screen.getAllByText(/版本 r4/).length).toBeGreaterThan(0)
    })

    // 3. Memory tab: lazy-loads Obsidian synced entry and creates a new memory
    fireEvent.click(screen.getByRole('button', { name: '记忆库' }))
    expect(await screen.findByText('Obsidian 同步')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('记忆内容'), { target: { value: '偏好星昼浅紫与星夜深紫双主题。' } })
    fireEvent.click(screen.getByRole('button', { name: '保存记忆' }))

    await waitFor(() => {
      expect(xingyaoApi.saveMemory).toHaveBeenCalledTimes(1)
    })

    // 4. Relations tab: groups owner-primary bindings and binds a new friend
    fireEvent.click(screen.getByRole('button', { name: '关系' }))
    expect(await screen.findByText('owner-primary')).toBeTruthy()
    expect(screen.getByText('浅羽 (QQ)')).toBeTruthy()

    // Settings tabs (channels, memes, diagnostics, modules) now live in the unified Control Center
    expect(screen.queryByRole('button', { name: '认知模块' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '陪伴模式' }))
    fireEvent.click(screen.getByRole('button', { name: '概览' }))
    expect(screen.getByRole('heading', { level: 1, name: '星织' })).toBeTruthy()
    expect(screen.getByText('星瑶 · Hoshiori')).toBeTruthy()
    expect(screen.getByText('偏好星昼浅紫与星夜深紫双主题。')).toBeTruthy()
  })

  it('surfaces honest restart-required notice on home and links directly to QQ channels', async () => {
    const xingyaoApi = makeMockXingyaoApi()
    const onebotApi = makeMockOneBotApi()
    onebotApi.getStatus = vi.fn(async () => ({
      ok: true as const,
      data: {
        state: 'listening' as const,
        enabled: true,
        listening: true,
        connected: false,
        selfId: '1046619504',
        lastMessageAt: null,
        recentError: null,
        savedRevision: 2,
        appliedRevision: 1,
        appliedConfig: null,
        restartRequired: true,
      },
    }))
    const store = createSpaceStore().create()
    const schedules = createSnapshotStore(false)

    const props = {
      t: (key: HoshioriKey, params: Record<string, unknown> = {}) => Object.entries(params)
        .reduce((label, [name, value]) => label.replaceAll(`{${name}}`, String(value)), zh[key]),
      returnToChat: vi.fn(),
      desktop: false,
      useSessions: (select: (state: { byId: object }) => unknown) => select({ byId: {} }),
      renderSlot: () => null,
      openSchedules: vi.fn(),
      useScheduleAvailable: bindSnapshotSelector(schedules),
      useStore: bindSnapshotSelector(store),
      actions: store.actions,
      xingyaoApi,
      onebotApi,
    } as unknown as Parameters<typeof XingyaoSpacePage>[0]

    render(<XingyaoSpacePage {...props} />)

    expect(await screen.findByText(zh['space.qqNoticeRestart'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['space.qqNoticeAction'] }))
    expect(store.getSnapshot().tab).toBe('channels')
  })
})

describe('PortraitStage', () => {
  const translate = (key: HoshioriKey) => zh[key]

  it('auto-rotates A -> B -> C -> A every 12s, resets on manual pick, and pauses when hidden or toggled', () => {
    vi.useFakeTimers()
    const { container } = render(<PortraitStage t={translate} active />)
    const figure = () => container.querySelector('figure')

    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cards')

    act(() => { vi.advanceTimersByTime(PORTRAIT_ROTATION_MS) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('palm')

    act(() => { vi.advanceTimersByTime(PORTRAIT_ROTATION_MS) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cuff')

    act(() => { vi.advanceTimersByTime(PORTRAIT_ROTATION_MS) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cards')

    // Manual pick jumps immediately and resets the 12s interval
    act(() => { vi.advanceTimersByTime(8_000) })
    fireEvent.click(screen.getByRole('button', { name: zh['space.portraitVariantCuff'] }))
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cuff')

    act(() => { vi.advanceTimersByTime(8_000) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cuff')

    act(() => { vi.advanceTimersByTime(4_000) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cards')

    // Document hidden pauses rotation until visible again
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    act(() => { vi.advanceTimersByTime(PORTRAIT_ROTATION_MS * 2) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cards')

    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    act(() => { vi.advanceTimersByTime(PORTRAIT_ROTATION_MS) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('palm')

    // Pause toggle stops auto-rotation
    fireEvent.click(screen.getByRole('button', { name: zh['space.portraitPause'] }))
    act(() => { vi.advanceTimersByTime(PORTRAIT_ROTATION_MS * 2) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('palm')
  })

  it('defaults to manual switching when prefers-reduced-motion: reduce matches', () => {
    vi.useFakeTimers()
    const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMediaMock })

    const { container } = render(<PortraitStage t={translate} active />)
    const figure = () => container.querySelector('figure')

    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cards')
    act(() => { vi.advanceTimersByTime(PORTRAIT_ROTATION_MS * 3) })
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('cards')

    fireEvent.click(screen.getByRole('button', { name: zh['space.portraitVariantPalm'] }))
    expect(figure()?.getAttribute('data-portrait-variant')).toBe('palm')
  })
})
