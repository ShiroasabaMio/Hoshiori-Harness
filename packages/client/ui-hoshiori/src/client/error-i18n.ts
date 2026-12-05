/**
 * Translates common raw English API, network, HTTP, auth, and streaming JSON errors
 * into concise, actionable Simplified Chinese explanations for the Hoshiori UI.
 */

interface ErrorRule {
  readonly pattern: RegExp
  readonly zh: string
}

const FRIENDLY_ERROR_RULES: readonly ErrorRule[] = [
  {
    pattern: /incomplete json segment|unexpected token\s*['"]?<|<!doctype html|<html\b/iu,
    zh: '接口返回格式异常（可能是 Base URL 缺少 /v1beta 或 /v1，或中转站中途断流）',
  },
  {
    pattern: /unexpected end of json|invalid json|json\.parse|not valid json/iu,
    zh: '返回的 JSON 不完整或格式无效，请检查接口地址与协议类型',
  },
  {
    pattern: /\b401\b|invalid[_ ]?token|invalid[_ ]?api[_ ]?key|api_key_invalid|incorrect api key|unauthorized|authentication failed/iu,
    zh: 'API Key 无效或未通过鉴权，请检查密钥是否正确配置',
  },
  {
    pattern: /\b403\b|forbidden|permission_denied|access denied|region not supported/iu,
    zh: '无权访问该接口或模型（403），请检查账号权限或地区限制',
  },
  {
    pattern: /\b402\b|insufficient_quota|quota exceeded|insufficient balance|billing|payment required/iu,
    zh: '账户余额或配额不足，请检查供应商或中转站余额',
  },
  {
    pattern: /\b429\b|rate[_ ]?limit|resource_exhausted|too many requests/iu,
    zh: '触发接口限流（429），请稍后重试或降低请求频率',
  },
  {
    pattern: /\b503\b|overloaded|service unavailable|\bunavailable\b/iu,
    zh: '上游模型服务暂时过载或不可用（503），请稍后重试',
  },
  {
    pattern: /\b50[024]\b|bad gateway|gateway timeout|internal server error/iu,
    zh: '上游服务器或中转网关异常（5xx），请稍后重试',
  },
  {
    pattern: /\b404\b|model_not_found|not found|does not exist/iu,
    zh: '模型名称不存在或接口路径错误（404），请核对模型 ID 与 Base URL',
  },
  {
    pattern: /econnrefused|connection refused/iu,
    zh: '连接被拒绝，请检查目标服务是否已启动以及端口是否正确',
  },
  {
    pattern: /enotfound|getaddrinfo|dns/iu,
    zh: '域名解析失败，请检查网址拼写或网络连接',
  },
  {
    pattern: /etimedout|timed out|\btimeout\b|aborterror|the operation was aborted/iu,
    zh: '请求超时，请检查网络、代理或中转站响应速度',
  },
  {
    pattern: /econnreset|socket hang up|fetch failed|failed to fetch|networkerror|network error|und_err_socket/iu,
    zh: '网络连接中断或无法访问接口，请检查代理与网络状态',
  },
  {
    pattern: /cert_|self[- ]signed|unable to verify|ssl|tls/iu,
    zh: 'HTTPS/TLS 证书校验失败，请检查代理设置或系统时间',
  },
  {
    pattern: /context[_ ]length[_ ]exceeded|maximum context length|token limit|prompt is too long/iu,
    zh: '上下文长度超出模型上限，请压缩历史对话或新建会话',
  },
  {
    pattern: /prohibited_content|content_filter|\bsafety\b|blocked by safety/iu,
    zh: '内容触发上游安全策略拦截，请调整表述后重试',
  },
  {
    pattern: /\b400\b|bad request|invalid_argument/iu,
    zh: '请求参数不被上游接受（400），请检查模型配置或协议类型',
  },
]

const HAS_CJK_RE = /[\u4e00-\u9fff]/u

/**
 * Format a raw technical error string into user-friendly Chinese while keeping
 * a concise snippet of the original message for troubleshooting.
 * @param raw - Original error message from Core, SDK, or network layer.
 * @param fallback - Fallback text when `raw` is empty.
 */
export function formatFriendlyErrorZh(
  raw: string | null | undefined,
  fallback = '未知错误',
): string {
  const trimmed = raw?.trim() ?? ''
  if (trimmed.length === 0) return fallback
  for (const rule of FRIENDLY_ERROR_RULES) {
    if (rule.pattern.test(trimmed)) {
      const compact = trimmed.replace(/\s+/gu, ' ').slice(0, 120)
      return `${rule.zh}（${compact}）`
    }
  }
  if (HAS_CJK_RE.test(trimmed)) return trimmed
  return trimmed.slice(0, 200)
}
