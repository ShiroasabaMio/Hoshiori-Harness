/**
 * Read-only QQ user/member profile and avatar inspection tool (`im_user_info`)
 * scoped strictly to the active OneBot 11 conversation.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type ParameterSchemaSpec, type ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import { fetchQqCdnImage, type OneBot, type OneBotUserProfile } from './adapter.ts'

const OWNER = 'hoshiori-onebot'
const NUMERIC_QQ_RE = /^[1-9]\d{4,15}$/u

const imUserInfoParameters = {
  user_id: {
    type: 'string',
    description: '要查询的 QQ 号；留空则默认查询当前私聊对象或群聊最新发言人。',
  },
  include_avatar: {
    type: 'boolean',
    description: '是否同时拉取该用户的 QQ 高清头像图片以便直接查看（需开启 QQ 视觉看图）。',
  },
} as const satisfies ParameterSchemaSpec

const imUserInfoOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['ok', 'error'], required: true },
    profile: {
      type: 'object',
      additionalProperties: false,
      properties: {
        userId: { type: 'string', required: true },
        groupId: { type: 'string' },
        nickname: { type: 'string' },
        card: { type: 'string' },
        role: { type: 'string' },
        title: { type: 'string' },
        sex: { type: 'string' },
        age: { type: 'number' },
        level: { type: 'string' },
        qid: { type: 'string' },
        sign: { type: 'string' },
        joinTime: { type: 'string' },
        lastSentTime: { type: 'string' },
        avatarUrl: { type: 'string', required: true },
      },
    },
    avatarIncluded: { type: 'boolean' },
    avatarNote: { type: 'string' },
    avatarAttachment: {
      type: 'object',
      additionalProperties: true,
      properties: {},
    },
    error: { type: 'string' },
  },
} as const satisfies ValueSchemaSpec

function parseOwnedSessionKey(
  key: string | undefined,
  selfId: string,
): { kind: 'friend'; userId: string } | { kind: 'group'; groupId: string } | undefined {
  if (key === undefined) return undefined
  const friendPrefix = `${OWNER}:${selfId}:friend:`
  if (key.startsWith(friendPrefix)) {
    const userId = key.slice(friendPrefix.length).trim()
    return userId.length > 0 ? { kind: 'friend', userId } : undefined
  }
  const groupPrefix = `${OWNER}:${selfId}:group:`
  if (key.startsWith(groupPrefix)) {
    const groupId = key.slice(groupPrefix.length).trim()
    return groupId.length > 0 ? { kind: 'group', groupId } : undefined
  }
  return undefined
}

/**
 * Register the read-only `im_user_info` tool and its QQ prompt guidance on `ctx`.
 * Both registrations automatically dispose when the OneBot mount scope disposes.
 */
export function registerOneBotUserInfoTool(ctx: Context, bot: OneBot): void {
  ctx.tools.register(defineTool({
    name: 'im_user_info',
    description: '查询当前 QQ 会话中用户的基本资料（QQ号、昵称、群名片、群身份/头衔、性别、等级、个性签名等），并可在 include_avatar=true 时直接查看其 QQ 高清头像。',
    parameters: imUserInfoParameters,
    output: {
      schema: imUserInfoOutputSchema,
      render: (_args, value): ContentBlock[] => {
        const { avatarAttachment, ...publicFields } = value
        const blocks: ContentBlock[] = [
          { type: 'text', text: JSON.stringify(publicFields) },
        ]
        if (avatarAttachment !== undefined) {
          blocks.push({
            type: 'image',
            attachment: avatarAttachment as unknown as ImageAttachmentRef,
          })
        }
        return blocks
      },
    },
    isConcurrencySafe: () => true,
    execute: async (args, exec) => {
      const record = exec.agent ? ctx.im.sessions.get(exec.agent.session.id) : undefined
      const scoped = parseOwnedSessionKey(record?.key, bot.selfId)
      if (scoped === undefined) {
        return { status: 'error' as const, error: '当前会话不是已绑定的 QQ 会话，无法查询 QQ 用户信息。' }
      }

      let targetUserId = typeof args.user_id === 'string' ? args.user_id.trim() : undefined
      if (targetUserId !== undefined && targetUserId.length > 0 && !NUMERIC_QQ_RE.test(targetUserId)) {
        return { status: 'error' as const, error: '请提供有效的数字 QQ 号（user_id）。' }
      }
      if (targetUserId === '') targetUserId = undefined
      if (scoped.kind === 'friend') {
        targetUserId ??= scoped.userId
        if (targetUserId !== scoped.userId && targetUserId !== bot.selfId) {
          return { status: 'error' as const, error: '私聊中仅允许查询当前好友或机器人自身的资料。' }
        }
      } else {
        targetUserId ??= bot.getLatestGroupSpeaker(scoped.groupId)
        if (targetUserId === undefined || !NUMERIC_QQ_RE.test(targetUserId)) {
          return { status: 'error' as const, error: '请提供要查询的群成员 QQ 号（user_id）。' }
        }
      }

      let profile: OneBotUserProfile
      try {
        profile = await bot.getUserProfile(
          targetUserId,
          scoped.kind === 'group' ? scoped.groupId : undefined,
        )
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        return { status: 'error' as const, error: `获取 QQ 用户信息失败：${reason}` }
      }

      if (args.include_avatar !== true) {
        return { status: 'ok' as const, profile, avatarIncluded: false }
      }
      if (!bot.config.rhythm.visionEnabled) {
        return {
          status: 'ok' as const,
          profile,
          avatarIncluded: false,
          avatarNote: 'QQ 视觉看图未开启，已返回头像链接但未加载图像内容。',
        }
      }
      const fetched = await fetchQqCdnImage(profile.avatarUrl, exec.signal)
      if (fetched === undefined) {
        return {
          status: 'ok' as const,
          profile,
          avatarIncluded: false,
          avatarNote: '头像图片拉取失败，仅返回头像链接与文字资料。',
        }
      }
      const attachments = ctx.get('attachments')
      if (attachments === undefined) {
        return {
          status: 'ok' as const,
          profile,
          avatarIncluded: false,
          avatarNote: '附件存储服务不可用，仅返回头像链接与文字资料。',
        }
      }
      const [saved] = await attachments.saveImages([{
        data: fetched.bytes,
        mediaType: fetched.mediaType as ImageMediaType,
        name: `qq-avatar-${targetUserId}`,
      }])
      if (saved === undefined) {
        return {
          status: 'ok' as const,
          profile,
          avatarIncluded: false,
          avatarNote: '头像图片持久化失败，仅返回头像链接与文字资料。',
        }
      }
      return {
        status: 'ok' as const,
        profile,
        avatarIncluded: true,
        avatarAttachment: { ...saved },
      }
    },
  }))

  const systemPrompt = (ctx as unknown as {
    get?: (name: string) => {
      section?: (spec: {
        name: string
        order: number
        interpolate: boolean
        text: (c: { agent?: { session: { id: string } } }) => string
      }) => void
    } | undefined
  }).get?.('systemPrompt')

  systemPrompt?.section?.({
    name: 'hoshiori:qq-user-info',
    order: 82,
    interpolate: false,
    text: ({ agent }) => {
      const record = agent ? ctx.im.sessions.get(agent.session.id as never) : undefined
      const scoped = parseOwnedSessionKey(record?.key, bot.selfId)
      if (scoped === undefined) return ''
      return [
        '【QQ 消息元信息与用户资料】',
        '- 每条入站 QQ 消息前缀包含准确的本地时间戳、会话来源与发言人昵称/QQ号，请以该时间与 QQ 号为准。',
        '- 当对方让你看头像、查昵称/群名片/头衔/资料，或你需要确认当前对象信息时，可调用只读工具 `im_user_info`（查看头像时传 `include_avatar: true`）。',
      ].join('\n')
    },
  })
}
