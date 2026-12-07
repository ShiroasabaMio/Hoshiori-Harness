/**
 * Client behavior tests for the Hoshiori SSS+ Unified Control Center.
 * @vitest-environment jsdom
 */
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HoshioriControlCenterPage } from '../src/client/settings/HoshioriControlCenterPage.tsx'
import { createSpaceStore } from '../src/client/xingyao/space-store.ts'

function renderControlCenter() {
  const storeHandle = createSpaceStore()
  const store = storeHandle.create()
  const returnToChat = vi.fn()
  const renderFactorySlot = vi.fn(() => null)
  const onSetHostTheme = vi.fn()
  const onSetHostFontSize = vi.fn()
  const onSetHostLocale = vi.fn()

  const useStore = <T,>(selector: (state: ReturnType<typeof store.getSnapshot>) => T): T =>
    useSyncExternalStore(store.subscribe, () => selector(store.getSnapshot()))

  const props: Parameters<typeof HoshioriControlCenterPage>[0] = {
    useStore,
    actions: store.actions,
    returnToChat,
    onSetHostTheme,
    onSetHostFontSize,
    onSetHostLocale,
    renderFactorySlot,
    xingyaoApi: {
      getStatus: vi.fn(async () => ({ ok: true as const, data: { identityRevision: 14, relationCount: 3, modules: ['memory'] } })),
      getIdentity: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'm', status: 503 } })),
      updateIdentity: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'm', status: 503 } })),
      listRelations: vi.fn(async () => ({ ok: true as const, data: [] })),
      bindRelation: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'm', status: 503 } })),
      listMemories: vi.fn(async () => ({ ok: true as const, data: [] })),
      createMemory: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'm', status: 503 } })),
      updateMemory: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'm', status: 503 } })),
      deleteMemory: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'm', status: 503 } })),
    },
    onebotApi: {
      getConfig: vi.fn(async () => ({ ok: false as const, error: { code: 'ROUTE_NOT_MOUNTED', message: 'offline', status: 404, field: null } })),
      saveConfig: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'offline', status: 503, field: null } })),
      getStatus: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'offline', status: 503, field: null } })),
      getProfiles: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'offline', status: 503, field: null } })),
      getPresets: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'offline', status: 503, field: null } })),
      getModels: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'offline', status: 503, field: null } })),
      getSnowLuma: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'offline', status: 503, field: null } })),
      checkWorkingDirectory: vi.fn(async () => ({ ok: false as const, error: { code: 'E', message: 'offline', status: 503, field: null } })),
      getFriends: vi.fn(async () => ({ ok: true as const, data: { allowUserIds: [] } })),
      updateFriends: vi.fn(async () => ({ ok: true as const, data: { allowUserIds: [] } })),
    },
  } as never
  const utils = render(<HoshioriControlCenterPage {...props} />)

  return { ...utils, store, renderFactorySlot, onSetHostTheme, onSetHostFontSize, onSetHostLocale }
}

describe('HoshioriControlCenterPage', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders the SSS+ Home overview with orbital hero, scene modes, and quick switch tiles', () => {
    renderControlCenter()
    expect(screen.getByRole('heading', { name: '设置主页' })).toBeTruthy()
    expect(screen.getByText('星瑶中枢 · Hoshiori Core')).toBeTruthy()
    expect(screen.getByRole('button', { name: '日常陪伴' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '专注协作' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '深夜勿扰' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'QQ 通信通道' })).toBeTruthy()
  })

  it('switches across sections and updates visual controls interactively', () => {
    renderControlCenter()

    // Navigate to Memory & Knowledge and verify context energy gauge
    fireEvent.click(screen.getByRole('button', { name: /记忆与知识/ }))
    expect(screen.getByRole('heading', { name: '记忆与知识' })).toBeTruthy()
    expect(screen.getByText('上下文压缩与保留能量槽')).toBeTruthy()
    expect(screen.getByText(/完整保留最近 24 轮对话原文/)).toBeTruthy()

    // Apply Long-Chat preset and verify turn count updates
    fireEvent.click(screen.getByRole('button', { name: '长文预设' }))
    expect(screen.getByText(/完整保留最近 36 轮对话原文/)).toBeTruthy()

    // Navigate to Models & Routing and verify hedge timeline
    fireEvent.click(screen.getByRole('button', { name: /模型与线路/ }))
    expect(screen.getByText('极速对冲快回时间轴')).toBeTruthy()

    // Navigate to QQ Channels and verify rhythm segmented control
    fireEvent.click(screen.getByRole('button', { name: /QQ 通信渠道/ }))
    expect(screen.getByText('群聊接话活跃度与节奏')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /活跃插嘴/ }))
    expect(screen.getByText(/高活跃陪伴模式/)).toBeTruthy()
  })

  it('supports Ctrl+K global search jump and propagates host theme/locale changes', () => {
    const { onSetHostTheme, onSetHostLocale } = renderControlCenter()
    fireEvent.click(screen.getByRole('button', { name: /深梅夜间/ }))
    expect(onSetHostTheme).toHaveBeenCalledWith('dark')

    fireEvent.click(screen.getByRole('button', { name: /外观与交互/ }))
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(onSetHostLocale).toHaveBeenCalledWith('en')

    const input = screen.getByRole('searchbox', { name: '全局设置搜索' })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '对冲' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('heading', { name: '模型与线路' })).toBeTruthy()
  })
})
