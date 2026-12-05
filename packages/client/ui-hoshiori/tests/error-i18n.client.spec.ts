import { describe, expect, it } from 'vitest'
import { formatFriendlyErrorZh } from '../src/client/error-i18n.ts'

describe('formatFriendlyErrorZh', () => {
  it('translates common streaming JSON, auth, rate-limit, and network errors into Chinese', () => {
    expect(formatFriendlyErrorZh('Incomplete JSON segment at the end')).toContain('Base URL 缺少 /v1beta 或 /v1')
    expect(formatFriendlyErrorZh('HTTP 401: Invalid token')).toContain('API Key 无效或未通过鉴权')
    expect(formatFriendlyErrorZh('429 RESOURCE_EXHAUSTED')).toContain('触发接口限流（429）')
    expect(formatFriendlyErrorZh('connect ECONNREFUSED 127.0.0.1:18199')).toContain('连接被拒绝')
    expect(formatFriendlyErrorZh('Request timed out')).toContain('请求超时')
  })

  it('preserves already-Chinese messages and handles empty inputs', () => {
    expect(formatFriendlyErrorZh('请先填写协议端路径')).toBe('请先填写协议端路径')
    expect(formatFriendlyErrorZh('')).toBe('未知错误')
  })
})
