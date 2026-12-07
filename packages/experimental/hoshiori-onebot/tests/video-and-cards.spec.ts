import { describe, expect, it } from 'vitest'
import { decode, parseJsonCardSummary } from '../src/protocol.ts'

describe('OneBot video segments and JSON share cards', () => {
  it('decodes OneBot video segments with url, file, and display name', () => {
    const msg = decode({
      post_type: 'message',
      message_type: 'private',
      sub_type: 'friend',
      self_id: '10001',
      user_id: '20002',
      message_id: '9001',
      time: 1_700_000_000,
      message: [
        { type: 'text', data: { text: '看这个' } },
        {
          type: 'video',
          data: {
            url: 'https://cdn.example.com/cat.mp4',
            file: 'cat.mp4',
            name: 'funny-cat.mp4',
          },
        },
      ],
    }, '10001')

    expect(msg).toBeDefined()
    expect(msg?.text).toBe('看这个[视频:funny-cat.mp4]')
    expect(msg?.videos).toEqual([
      {
        file: 'cat.mp4',
        url: 'https://cdn.example.com/cat.mp4',
        name: 'funny-cat.mp4',
      },
    ])
  })

  it('extracts structured summary from Bilibili mini-program JSON card', () => {
    const rawCard = JSON.stringify({
      prompt: '[QQ小程序]哔哩哔哩',
      meta: {
        detail_1: {
          title: '哔哩哔哩',
          desc: '【猫猫二创】当你半夜三点还在写代码',
          qqdocurl: 'https://b23.tv/BV1xx411c7mD',
        },
      },
    })

    const summary = parseJsonCardSummary(rawCard)
    expect(summary).toBe('[分享卡片: 哔哩哔哩 | 标题: 【猫猫二创】当你半夜三点还在写代码 | 链接: https://b23.tv/BV1xx411c7mD]')

    const msg = decode({
      post_type: 'message',
      message_type: 'group',
      self_id: '10001',
      group_id: '30003',
      user_id: '20002',
      message_id: '9002',
      time: 1_700_000_001,
      message: [{ type: 'json', data: { data: rawCard } }],
    }, '10001')

    expect(msg?.text).toBe(summary)
  })

  it('falls back to [卡片消息] when JSON card is malformed', () => {
    expect(parseJsonCardSummary('{not-valid-json')).toBeUndefined()
    const msg = decode({
      post_type: 'message',
      message_type: 'private',
      sub_type: 'friend',
      self_id: '10001',
      user_id: '20002',
      message_id: '9003',
      time: 1_700_000_002,
      message: [{ type: 'json', data: { data: '{broken' } }],
    }, '10001')
    expect(msg?.text).toBe('[卡片消息]')
  })
})
