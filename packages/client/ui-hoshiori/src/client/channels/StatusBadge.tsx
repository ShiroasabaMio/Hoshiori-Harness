import clsx from 'clsx'
import type { RuntimeState } from './onebot-api.ts'
import css from './CommunicationChannels.module.css'

export interface StatusBadgeProps {
  state: RuntimeState
}

const STATE_META: Record<RuntimeState, { label: string; className: string | undefined }> = {
  disabled: { label: '未启用', className: css.badgeIdle },
  listening: { label: '等待连接', className: css.badgeWarn },
  connected: { label: '已连接', className: css.badgeSuccess },
  error: { label: '连接失败', className: css.badgeError },
}

/** Render the runtime connection state badge (gray / amber / green / red). */
export function StatusBadge({ state }: StatusBadgeProps) {
  const meta = STATE_META[state]
  return (
    <span className={clsx(css.badge, meta.className)} data-runtime-state={state}>
      <span className={css.badgeDot} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  )
}

/** Render a standalone yellow badge when saved settings differ from loaded runtime settings. */
export function RestartRequiredBadge() {
  return (
    <span className={clsx(css.badge, css.badgeWarn)} data-restart-required="true">
      <span className={css.badgeDot} aria-hidden="true" />
      <span>需要重启生效</span>
    </span>
  )
}

/** Format an ISO 8601 timestamp for compact local display. */
export function formatTimestamp(iso: string | null): string {
  if (iso === null || iso.length === 0) return '暂无记录'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString()
}
