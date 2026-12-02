import clsx from 'clsx'
import { IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RuntimeStatus } from './onebot-api.ts'
import { formatTimestamp, RestartRequiredBadge, StatusBadge } from './StatusBadge.tsx'
import css from './CommunicationChannels.module.css'

export interface ConnectionStatusPanelProps {
  runtime: RuntimeStatus
  refreshing: boolean
  onRefresh: () => void
}

/**
 * Live Connection Status panel.
 * Displays runtime listening/connection state independently from saved config.
 */
export function ConnectionStatusPanel({ runtime, refreshing, onRefresh }: ConnectionStatusPanelProps) {
  return (
    <section className={css.card} aria-label="运行状态">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>运行与连接状态</h3>
          <p className={css.cardDescription}>
            实时反映当前进程的监听与 SnowLuma 连接状态，与下方草稿配置相互独立。
          </p>
        </div>
        <div className={css.badgeRow}>
          <StatusBadge state={runtime.state} />
          {runtime.restartRequired && <RestartRequiredBadge />}
          <button
            type="button"
            className={css.buttonSecondary}
            disabled={refreshing}
            onClick={onRefresh}
          >
            <IconRefreshOutlineRegular size={14} />
            <span>{refreshing ? '刷新中…' : '刷新'}</span>
          </button>
        </div>
      </div>

      {runtime.restartRequired && (
        <div className={clsx(css.banner, css.bannerWarn)} role="status">
          <span>
            已保存配置（版本 {runtime.savedRevision ?? '—'}）与当前已加载配置（版本 {runtime.appliedRevision ?? '未加载'}）不一致。
            启停、白名单撤销与 Token 轮换将在插件重载或重启 DSH 后生效。
          </span>
        </div>
      )}

      <div className={css.statusGrid}>
        <div className={css.statusCell}>
          <span className={css.metaLabel}>WebSocket 监听状态</span>
          <span className={css.metaValue}>{runtime.listening ? '正在监听' : '未监听'}</span>
        </div>
        <div className={css.statusCell}>
          <span className={css.metaLabel}>SnowLuma 连接状态</span>
          <span className={css.metaValue}>{runtime.connected ? '已建立鉴权连接' : '未连接'}</span>
        </div>
        <div className={css.statusCell}>
          <span className={css.metaLabel}>当前运行 Self-ID</span>
          <span className={clsx(css.metaValue, css.mono)}>{runtime.selfId ?? '未连接'}</span>
        </div>
        <div className={css.statusCell}>
          <span className={css.metaLabel}>最近收到事件时间</span>
          <span className={css.metaValue}>{formatTimestamp(runtime.lastMessageAt)}</span>
        </div>
      </div>

      {runtime.recentError !== null && (
        <div className={clsx(css.banner, css.bannerError)} role="alert">
          <div>
            <strong>最近错误（{runtime.recentError.code}）</strong>：{runtime.recentError.message}
            {' '}({formatTimestamp(runtime.recentError.at)})
          </div>
        </div>
      )}
    </section>
  )
}
