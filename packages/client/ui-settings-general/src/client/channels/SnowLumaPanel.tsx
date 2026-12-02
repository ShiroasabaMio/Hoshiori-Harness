import { useState } from 'react'
import {
  IconCheckOutlineRegular,
  IconCopyOutlineRegular,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SnowLumaSnippet } from './onebot-api.ts'
import css from './CommunicationChannels.module.css'

export interface SnowLumaPanelProps {
  snippet: SnowLumaSnippet | null
  loading: boolean
}

/**
 * SnowLuma Configuration panel.
 * Displays backend-generated reverse WebSocket snippet with token placeholder only.
 * Never modifies SnowLuma or AstrBot files.
 */
export function SnowLumaPanel({ snippet, loading }: SnowLumaPanelProps) {
  const [copied, setCopied] = useState(false)

  const entryJson = snippet !== null && snippet.networks.wsClients.length > 0
    ? JSON.stringify(snippet.networks.wsClients[0], null, 2)
    : null

  const handleCopy = async (): Promise<void> => {
    if (entryJson === null) return
    await writeClipboard(entryJson)
    setCopied(true)
    setTimeout(() => { setCopied(false) }, 2000)
  }

  return (
    <section className={css.card} aria-label="SnowLuma 配置说明">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>SnowLuma Configuration</h3>
          <p className={css.cardDescription}>
            以下反向 WebSocket 片段基于当前已保存配置生成。本页面不会修改 SnowLuma 或 AstrBot 配置文件。
          </p>
        </div>
        <button
          type="button"
          className={css.buttonSecondary}
          disabled={entryJson === null}
          onClick={() => { void handleCopy() }}
        >
          {copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
          <span>{copied ? '已复制片段' : '复制配置片段'}</span>
        </button>
      </div>

      {loading ? (
        <p className={css.fieldHint}>正在加载 SnowLuma 配置片段…</p>
      ) : entryJson !== null ? (
        <pre className={css.codeBlock} data-snowluma-snippet="true">{entryJson}</pre>
      ) : (
        <p className={css.fieldHint}>保存配置后即可生成对应的 SnowLuma 反向 WebSocket 配置片段。</p>
      )}

      <ul className={css.noteList}>
        <li>
          将上方条目追加到目标 QQ 账号的 <code className={css.mono}>networks.wsClients</code> 数组中，保留原有条目不要覆盖。
        </li>
        <li>
          <strong>Access Token 提醒</strong>：片段中的{' '}
          <code className={css.mono}>{snippet?.tokenPlaceholder ?? 'REPLACE_WITH_YOUR_HOSHIORI_ONEBOT_TOKEN'}</code>{' '}
          仅为占位符，请在 SnowLuma 中手动替换为与 Hoshiori 保存一致的随机 Token。
        </li>
        <li>
          <strong>AstrBot 私聊过滤提醒</strong>：若同一 QQ 账号同时接入了 AstrBot，请自行在 AstrBot 侧检查私聊过滤或白名单规则，避免两个机器人重复回复同一好友。
        </li>
      </ul>
    </section>
  )
}
