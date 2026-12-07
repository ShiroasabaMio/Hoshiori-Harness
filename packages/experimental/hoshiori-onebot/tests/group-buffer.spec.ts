import { describe, expect, it } from 'vitest'
import { GroupContextBuffer, ImageContextCache } from '../src/group-buffer.ts'
import { decode } from '../src/protocol.ts'
import { sourceRoutes } from '../src/source-routes.ts'

describe('GroupContextBuffer and ImageContextCache', () => {
  it('enforces per-group isolation, maxMessages cap, and age expiry', () => {
    const buffer = new GroupContextBuffer({ maxMessages: 2, maxAgeMs: 60_000 })
    const t0 = 1_700_000_000_000

    buffer.record('100', { messageId: '1', userId: 'u1', senderName: '甲', text: '旧消息', timestamp: t0 - 120_000 }, t0)
    buffer.record('100', { messageId: '2', userId: 'u1', senderName: '甲', text: '第一句', timestamp: t0 - 20_000 }, t0)
    buffer.record('100', { messageId: '3', userId: 'u2', senderName: '乙', text: '第二句', timestamp: t0 - 10_000 }, t0)
    buffer.record('100', { messageId: '4', userId: 'u3', senderName: '丙', text: '第三句', timestamp: t0 }, t0)
    buffer.record('200', { messageId: '9', userId: 'u9', senderName: '他群', text: '不该串群', timestamp: t0 }, t0)

    const formatted = buffer.formatRecentContext('100', { now: t0, excludeMessageId: '4' })
    expect(formatted).toContain('[群聊近期上下文]')
    expect(formatted).toMatch(/- \[\d{2}:\d{2}:\d{2}\] 乙\(QQ:u2\): 第二句/)
    expect(formatted).not.toContain('旧消息')
    expect(formatted).not.toContain('第三句')
    expect(formatted).not.toContain('不该串群')
  })

  it('evicts expired and overflowed image entries in ImageContextCache', () => {
    const cache = new ImageContextCache({ ttlMs: 90_000, maxItems: 2 })
    const t0 = 1_700_000_000_000
    cache.add('group:100', { url: 'https://a', senderId: 'u1', timestamp: t0 - 100_000 }, t0)
    cache.add('group:100', { url: 'https://b', senderId: 'u1', timestamp: t0 - 10_000 }, t0)
    cache.add('group:100', { url: 'https://c', senderId: 'u2', timestamp: t0 - 5_000 }, t0)
    cache.add('group:100', { url: 'https://d', senderId: 'u3', timestamp: t0 }, t0)

    const items = cache.list('group:100', t0)
    expect(items.map(i => i.url)).toEqual(['https://c', 'https://d'])
  })

  it('decodes @self, image segments with url/file, and sender nicknames while rejecting bare image segments', () => {
    const selfId = '9999'
    const valid = decode({
      post_type: 'message',
      message_type: 'group',
      sub_type: 'normal',
      self_id: Number(selfId),
      group_id: 31,
      user_id: 1001,
      message_id: 55,
      sender: { card: '浅羽', nickname: 'fallback' },
      message: [
        { type: 'at', data: { qq: selfId } },
        { type: 'text', data: { text: '看这张图 ' } },
        { type: 'image', data: { url: 'https://example.com/a.png', summary: '立绘预览' } },
      ],
    }, selfId)

    expect(valid?.mentionsSelf).toBe(true)
    expect(valid?.senderName).toBe('浅羽')
    expect(valid?.images).toHaveLength(1)
    expect(valid?.text).toContain('[图片:立绘预览]')

    const bareImage = decode({
      post_type: 'message',
      message_type: 'private',
      sub_type: 'friend',
      self_id: Number(selfId),
      user_id: 1001,
      message_id: 56,
      message: [{ type: 'image' }],
    }, selfId)
    expect(bareImage).toBeUndefined()
  })

  it('maps group chat identities to send_group_msg destinations', () => {
    const groupRoute = sourceRoutes.group
    expect(groupRoute).toBeDefined()
    const identity = groupRoute!.identity({ id: 'group:31', type: 'group' })
    expect(identity).toEqual({ groupId: '31' })
    expect(groupRoute!.destination(identity!)).toEqual({
      action: 'send_group_msg',
      params: { group_id: 31 },
    })
  })
})
