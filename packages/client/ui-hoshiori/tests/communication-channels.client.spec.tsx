// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  CommunicationChannelsSection,
  type CommunicationChannelsSectionProps,
} from '../src/client/channels/CommunicationChannelsSection.tsx'
import {
  createOneBotApiClient,
  validateOneBotDraft,
  type ConfigView,
  type OneBotApiClient,
  type OneBotConfig,
  type RuntimeStatus,
  type SnowLumaSnippet,
} from '../src/client/channels/onebot-api.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function makeConfig(overrides?: Partial<OneBotConfig>): OneBotConfig {
  return {
    connection: {
      enabled: false,
      host: '127.0.0.1',
      port: 6200,
      websocketPath: '/hoshiori/onebot',
      selfId: '123456789',
      ...overrides?.connection,
    },
    accessControl: {
      allowUserIds: ['987654321'],
      privateMessageEnabled: true,
      groupMessageEnabled: false,
      groupTemporaryMessageEnabled: false,
      ...overrides?.accessControl,
    },
    agentBinding: {
      profile: 'hoshiori-web',
      preset: 'hoshiori-qq',
      provider: 'deepseek',
      model: 'deepseek-chat',
      workingDirectory: 'E:/Hoshiori-QQ',
      ...overrides?.agentBinding,
    },
  }
}

function makeRuntime(overrides?: Partial<RuntimeStatus>): RuntimeStatus {
  return {
    state: 'listening',
    enabled: true,
    listening: true,
    connected: false,
    selfId: null,
    lastMessageAt: null,
    recentError: null,
    savedRevision: 1,
    appliedRevision: 1,
    appliedConfig: makeConfig(),
    restartRequired: false,
    ...overrides,
  }
}

function makeConfigView(overrides?: Partial<ConfigView>): ConfigView {
  return {
    config: makeConfig(),
    revision: 1,
    authentication: {
      mode: 'bearer',
      selfIdHeader: 'X-Self-ID',
      clientRole: 'Universal',
      token: { configured: true, source: 'managed' },
    },
    supportedSources: {
      privateMessage: true,
      groupMessage: false,
      groupTemporaryMessage: false,
    },
    runtime: makeRuntime(),
    ...overrides,
  }
}

function makeSnowLuma(): SnowLumaSnippet {
  return {
    revision: 1,
    tokenPlaceholder: 'REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN',
    networks: {
      wsClients: [{
        name: 'hoshiori-onebot',
        enabled: true,
        url: 'ws://127.0.0.1:6200/hoshiori/onebot',
        role: 'Universal',
        accessToken: 'REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN',
        messageFormat: 'array',
        reportSelfMessage: false,
        reconnectIntervalMs: 5000,
      }],
    },
  }
}

function makeMockApi(view: ConfigView = makeConfigView()): OneBotApiClient {
  return {
    getConfig: vi.fn(async () => ({ ok: true as const, data: view })),
    saveConfig: vi.fn(async payload => ({
      ok: true as const,
      data: {
        ...view,
        revision: payload.expectedRevision + 1,
        config: payload.config,
        runtime: { ...view.runtime, savedRevision: payload.expectedRevision + 1, restartRequired: true },
      },
    })),
    getStatus: vi.fn(async () => ({ ok: true as const, data: view.runtime })),
    getFriends: vi.fn(async () => ({
      ok: true as const,
      data: { revision: view.revision, allowUserIds: view.config.accessControl.allowUserIds, runtime: view.runtime },
    })),
    mutateFriend: vi.fn(async (payload) => {
      const current = new Set(view.config.accessControl.allowUserIds)
      if (payload.operation === 'add') current.add(payload.userId)
      else current.delete(payload.userId)
      const nextList = [...current].sort()
      return {
        ok: true as const,
        data: {
          revision: payload.expectedRevision + 1,
          allowUserIds: nextList,
          runtime: { ...view.runtime, savedRevision: payload.expectedRevision + 1, restartRequired: true },
        },
      }
    }),
    getProfiles: vi.fn(async () => ({
      ok: true as const,
      data: {
        profiles: [
          { id: 'hoshiori-web', active: true, editable: true },
          { id: 'other-profile', active: false, editable: false },
        ],
      },
    })),
    getPresets: vi.fn(async () => ({
      ok: true as const,
      data: {
        profile: 'hoshiori-web',
        presets: [
          { id: 'hoshiori-qq', name: 'Hoshiori QQ', available: true },
          { id: 'unavailable-preset', name: 'Broken Preset', available: false },
        ],
      },
    })),
    getModels: vi.fn(async (provider?: string) => ({
      ok: true as const,
      data: {
        profile: 'hoshiori-web',
        providers: [{ id: 'deepseek', name: 'DeepSeek' }],
        provider: provider ?? null,
        models: provider === 'deepseek'
          ? [
            { provider: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek Chat', acceptsText: true },
            { provider: 'deepseek', id: 'vision-only', name: 'Vision Only', acceptsText: false },
          ]
          : [],
      },
    })),
    validateWorkingDirectory: vi.fn(async () => ({ ok: true as const, data: { valid: true as const } })),
    validateConfig: vi.fn(async () => ({ ok: true as const, data: { valid: true as const } })),
    getSnowLuma: vi.fn(async () => ({ ok: true as const, data: makeSnowLuma() })),
  }
}

const slotBaseProps = {
  t: (key: string) => key,
  close: () => {},
} as unknown as CommunicationChannelsSectionProps

describe('validateOneBotDraft', () => {
  it('rejects reserved port 6199 and invalid token format without echoing token value', () => {
    const draft = makeConfig({ connection: { enabled: true, host: '127.0.0.1', port: 6199, websocketPath: '/hoshiori/onebot', selfId: '123456789' } })
    const issues = validateOneBotDraft(draft, 'short bad', false)
    expect(issues.some(i => i.field === 'connection.port')).toBe(true)
    expect(issues.some(i => i.field === 'token')).toBe(true)
    expect(issues.every(i => !i.message.includes('short bad'))).toBe(true)
  })
})

describe('createOneBotApiClient', () => {
  it('omits token field when empty and handles non-JSON 404 gracefully', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: makeConfigView() }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
    const client = createOneBotApiClient(fetchMock)

    const notFound = await client.getConfig()
    expect(notFound.ok).toBe(false)
    if (!notFound.ok) expect(notFound.error.code).toBe('ROUTE_NOT_MOUNTED')

    await client.saveConfig({ expectedRevision: 1, config: makeConfig(), token: '' })
    const [, init] = fetchMock.mock.calls[1]!
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('token')
  })
})

describe('CommunicationChannelsSection', () => {
  it('keeps configuration groups folded initially and preserves a draft when folded', async () => {
    const api = makeMockApi()
    render(<CommunicationChannelsSection {...slotBaseProps} api={api} pollIntervalMs={0} />)
    const connection = await screen.findByRole('button', { name: '连接与鉴权', expanded: false })
    expect(screen.getByLabelText('监听端口').closest('[hidden]')).not.toBeNull()
    fireEvent.click(connection)
    const port = screen.getByLabelText('监听端口') as HTMLInputElement
    fireEvent.change(port, { target: { value: '6202' } })
    fireEvent.click(screen.getByRole('button', { name: 'space.collapseAll' }))
    expect(connection.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'space.expandAll' }))
    expect(connection.getAttribute('aria-expanded')).toBe('true')
    expect(port.value).toBe('6202')
  })

  it('loads configuration, shows runtime status, disables unsupported sources, and masks write-only token', async () => {
    const api = makeMockApi()
    render(<CommunicationChannelsSection {...slotBaseProps} api={api} pollIntervalMs={0} />)

    await waitFor(() => {
      expect(screen.getByText('OneBot 11')).toBeTruthy()
    })

    // Runtime listening state badge
    expect(screen.getAllByText('等待连接').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'space.expandAll' }))

    // Token input is masked (password) and empty (never echoes existing backend token)
    const tokenInput = screen.getByLabelText(/Access Token/) as HTMLInputElement
    expect(tokenInput.type).toBe('password')
    expect(tokenInput.value).toBe('')

    // Unsupported message sources are disabled
    const groupSwitch = screen.getByRole('switch', { name: /允许群聊/ }) as HTMLButtonElement
    const tempSwitch = screen.getByRole('switch', { name: /允许群临时会话/ }) as HTMLButtonElement
    expect(groupSwitch.disabled).toBe(true)
    expect(tempSwitch.disabled).toBe(true)

    // SnowLuma snippet renders placeholder only
    const snippetEl = document.querySelector('[data-snowluma-snippet="true"]')
    expect(snippetEl?.textContent).toContain('REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN')
  })

  it('shows explicit deny-all warning when friend whitelist is empty and supports adding/removing friends', async () => {
    const api = makeMockApi(makeConfigView({
      config: makeConfig({
        accessControl: {
          allowUserIds: [],
          privateMessageEnabled: true,
          groupMessageEnabled: false,
          groupTemporaryMessageEnabled: false,
        },
      }),
    }))
    render(<CommunicationChannelsSection {...slotBaseProps} api={api} initialSection="access" pollIntervalMs={0} />)

    await waitFor(() => {
      expect(document.querySelector('[data-empty-whitelist="true"]')).toBeTruthy()
    })

    const addInput = screen.getByLabelText('添加白名单 QQ 用户 ID')
    fireEvent.change(addInput, { target: { value: '555666777' } })
    fireEvent.click(screen.getByRole('button', { name: '添加' }))

    await waitFor(() => {
      expect(api.mutateFriend).toHaveBeenCalledWith({
        expectedRevision: 1,
        operation: 'add',
        userId: '555666777',
      })
      expect(screen.getByText('555666777')).toBeTruthy()
    })
  })

  it('saves updated config, clears token input after save, and surfaces restartRequired notice', async () => {
    const api = makeMockApi()
    render(<CommunicationChannelsSection {...slotBaseProps} api={api} initialSection="connection" pollIntervalMs={0} />)

    await waitFor(() => {
      expect(screen.getByLabelText('监听端口')).toBeTruthy()
    })

    const portInput = screen.getByLabelText('监听端口')
    fireEvent.change(portInput, { target: { value: '6201' } })

    const tokenInput = screen.getByLabelText(/Access Token/) as HTMLInputElement
    fireEvent.change(tokenInput, { target: { value: 'NewValidSecretToken_2026_Hoshiori' } })

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))

    await waitFor(() => {
      expect(api.saveConfig).toHaveBeenCalledTimes(1)
      expect(tokenInput.value).toBe('')
      expect(screen.getAllByText('需要重启生效').length).toBeGreaterThan(0)
    })
  })

  it('handles 409 REVISION_CONFLICT with reload prompt', async () => {
    const api = makeMockApi()
    vi.mocked(api.saveConfig).mockResolvedValueOnce({
      ok: false,
      error: { status: 409, code: 'REVISION_CONFLICT', message: 'Reload first.', field: 'expectedRevision' },
    })

    render(<CommunicationChannelsSection {...slotBaseProps} api={api} initialSection="connection" pollIntervalMs={0} />)
    await waitFor(() => { expect(screen.getByLabelText('监听端口')).toBeTruthy() })

    fireEvent.change(screen.getByLabelText('监听端口'), { target: { value: '6202' } })
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))

    await waitFor(() => {
      expect(screen.getByText(/REVISION_CONFLICT/)).toBeTruthy()
      expect(screen.getByRole('button', { name: '重新加载配置' })).toBeTruthy()
    })
  })

  it('copies SnowLuma snippet to clipboard', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const api = makeMockApi()
    render(<CommunicationChannelsSection {...slotBaseProps} api={api} initialSection="snowluma" pollIntervalMs={0} />)

    await waitFor(() => { expect(screen.getByRole('button', { name: '复制配置片段' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '复制配置片段' }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(screen.getByText('已复制片段')).toBeTruthy()
    })
  })
})
