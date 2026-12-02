import {
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconLinkOutlineRegular,
  IconRefreshOutlineRegular,
  Switch,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { OneBotConfig, RuntimeStatus } from './onebot-api.ts'
import { formatTimestamp, RestartRequiredBadge, StatusBadge } from './StatusBadge.tsx'
import css from './CommunicationChannels.module.css'

export interface ChannelOverviewProps {
  config: OneBotConfig
  runtime: RuntimeStatus
  expanded: boolean
  refreshing: boolean
  busy: boolean
  onToggleEnabled: (enabled: boolean) => void
  onToggleExpanded: () => void
  onRefreshStatus: () => void
}

/**
 * Channel Overview card for OneBot 11.
 * Clearly separates configured toggle state from live runtime connection state.
 */
export function ChannelOverview({
  config,
  runtime,
  expanded,
  refreshing,
  busy,
  onToggleEnabled,
  onToggleExpanded,
  onRefreshStatus,
}: ChannelOverviewProps) {
  const displayQq = runtime.selfId ?? config.connection.selfId ?? '未配置'

  return (
    <section className={css.card} aria-label="OneBot 11 渠道概览">
      <div className={css.overviewTop}>
        <div className={css.channelIdentity}>
          <span className={css.channelIcon} aria-hidden="true">
            <IconLinkOutlineRegular size={18} />
          </span>
          <div className={css.cardTitleGroup}>
            <div className={css.badgeRow}>
              <h3 className={css.cardTitle}>OneBot 11</h3>
              <StatusBadge state={runtime.state} />
              {runtime.restartRequired && <RestartRequiredBadge />}
            </div>
            <p className={css.cardDescription}>
              通过反向 WebSocket 接入 QQ（SnowLuma），由 Hoshiori 独立路由至指定 Agent。
            </p>
          </div>
        </div>

        <div className={css.headerActions}>
          <Switch
            checked={config.connection.enabled}
            disabled={busy}
            label="启用 OneBot 11 渠道"
            onChange={onToggleEnabled}
          />
          <button
            type="button"
            className={css.buttonSecondary}
            disabled={refreshing}
            onClick={onRefreshStatus}
          >
            <IconRefreshOutlineRegular size={14} />
            <span>{refreshing ? '刷新中…' : '刷新状态'}</span>
          </button>
          <button
            type="button"
            className={css.buttonPrimary}
            aria-expanded={expanded}
            onClick={onToggleExpanded}
          >
            <span>{expanded ? '收起配置' : '进入配置'}</span>
            {expanded ? <IconChevronDownOutlineRegular size={14} /> : <IconChevronRightOutlineRegular size={14} />}
          </button>
        </div>
      </div>

      <div className={css.channelMetaGrid}>
        <div className={css.metaItem}>
          <span className={css.metaLabel}>配置启用状态</span>
          <span className={css.metaValue}>{config.connection.enabled ? '已开启（配置）' : '已禁用（配置）'}</span>
        </div>
        <div className={css.metaItem}>
          <span className={css.metaLabel}>当前 QQ 账号</span>
          <span className={`${css.metaValue} ${css.mono}`}>{displayQq}</span>
        </div>
        <div className={css.metaItem}>
          <span className={css.metaLabel}>最近消息时间</span>
          <span className={css.metaValue}>{formatTimestamp(runtime.lastMessageAt)}</span>
        </div>
      </div>
    </section>
  )
}
