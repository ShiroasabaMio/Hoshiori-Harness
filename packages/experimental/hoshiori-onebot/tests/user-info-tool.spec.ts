import { describe, expect, it, vi } from 'vitest'
import { formatLocalTimestamp, qqAvatarUrl, type OneBot, type OneBotUserProfile } from '../src/adapter.ts'
import { registerOneBotUserInfoTool } from '../src/user-info-tool.ts'

interface RegisteredTool {
  name: string
  execute: (
    args: Record<string, unknown>,
    exec: { agent?: { session: { id: string } }; signal?: AbortSignal },
  ) => Promise<Record<string, unknown>>
  output: {
    render: (
      args: Record<string, unknown>,
      value: Record<string, unknown>,
    ) => Array<{ type: string; text?: string; data?: string; mediaType?: string }>
  }
}

function createHarness(options: {
  sessionKey: string
  selfId?: string
  visionEnabled?: boolean
  profile?: OneBotUserProfile
  latestSpeaker?: string
}) {
  const registered: RegisteredTool[] = []
  const sections: Array<{ name: string; text: (c: { agent?: { session: { id: string } } }) => string }> = []
  const getUserProfile = vi.fn(async (userId: string, groupId?: string): Promise<OneBotUserProfile> => (
    options.profile ?? {
      userId,
      ...(groupId === undefined ? {} : { groupId }),
      nickname: '浅羽',
      ...(groupId === undefined ? {} : { card: '群里的浅羽', role: 'admin', title: '星织守护者' }),
      sex: 'male',
      level: '42',
      sign: '测试个性签名',
      avatarUrl: qqAvatarUrl(userId),
    }
  ))
  const bot = {
    selfId: options.selfId ?? '1046619504',
    config: { rhythm: { visionEnabled: options.visionEnabled ?? true } },
    getUserProfile,
    getLatestGroupSpeaker: vi.fn(() => options.latestSpeaker),
  } as unknown as OneBot
  const ctx = {
    tools: {
      register: (tool: RegisteredTool) => { registered.push(tool) },
    },
    im: {
      sessions: {
        get: (id: string) => (id === 'sess-1' ? { key: options.sessionKey } : undefined),
      },
    },
    get: (name: string) => (name === 'systemPrompt'
      ? { section: (spec: { name: string; text: (c: { agent?: { session: { id: string } } }) => string }) => { sections.push(spec) } }
      : undefined),
  }
  registerOneBotUserInfoTool(ctx as never, bot)
  const tool = registered.find(t => t.name === 'im_user_info')
  if (!tool) throw new Error('im_user_info was not registered')
  return { tool, getUserProfile, sections }
}

describe('OneBot timestamp & im_user_info tool', () => {
  it('formats local timestamps and official QQ avatar URLs cleanly', () => {
    const ts = formatLocalTimestamp(new Date(2026, 11, 6, 13, 24, 36).getTime())
    expect(ts).toBe('2026-12-06 13:24:36')
    expect(qqAvatarUrl('1718128168')).toBe('https://q1.qlogo.cn/g?b=qq&nk=1718128168&s=640')
  })

  it('allows querying the active friend or self in DM and blocks unrelated strangers', async () => {
    const { tool, getUserProfile } = createHarness({
      sessionKey: 'hoshiori-onebot:1046619504:friend:1718128168',
      visionEnabled: false,
    })

    const res = await tool.execute({}, { agent: { session: { id: 'sess-1' } } })
    expect(res.status).toBe('ok')
    expect(getUserProfile).toHaveBeenCalledWith('1718128168', undefined)
    expect((res.profile as OneBotUserProfile).avatarUrl).toBe('https://q1.qlogo.cn/g?b=qq&nk=1718128168&s=640')

    const visionOff = await tool.execute({ include_avatar: true }, { agent: { session: { id: 'sess-1' } } })
    expect(visionOff.status).toBe('ok')
    expect(visionOff.avatarIncluded).toBe(false)
    expect(String(visionOff.avatarNote)).toContain('视觉看图未开启')

    const blocked = await tool.execute({ user_id: '99999999' }, { agent: { session: { id: 'sess-1' } } })
    expect(blocked.status).toBe('error')
    expect(String(blocked.error)).toContain('仅允许查询当前好友或机器人自身')
  })

  it('queries group member info in group sessions and renders image blocks when avatarImage is present', async () => {
    const { tool, getUserProfile, sections } = createHarness({
      sessionKey: 'hoshiori-onebot:1046619504:group:888888',
      latestSpeaker: '222333444',
    })

    const res = await tool.execute({}, { agent: { session: { id: 'sess-1' } } })
    expect(res.status).toBe('ok')
    expect(getUserProfile).toHaveBeenCalledWith('222333444', '888888')
    expect((res.profile as OneBotUserProfile).card).toBe('群里的浅羽')

    const rendered = tool.output.render({}, {
      status: 'ok',
      profile: res.profile,
      avatarIncluded: true,
      avatarAttachment: { id: 'att-1', mediaType: 'image/jpeg', width: 640, height: 640 },
    })
    expect(rendered).toHaveLength(2)
    expect(rendered[0]?.type).toBe('text')
    expect(rendered[0]?.text).not.toContain('att-1')
    expect(rendered[1]).toEqual({
      type: 'image',
      attachment: { id: 'att-1', mediaType: 'image/jpeg', width: 640, height: 640 },
    })

    expect(sections[0]?.text({ agent: { session: { id: 'sess-1' } } })).toContain('im_user_info')
    expect(sections[0]?.text({ agent: { session: { id: 'other-session' } } })).toBe('')
  })
})
