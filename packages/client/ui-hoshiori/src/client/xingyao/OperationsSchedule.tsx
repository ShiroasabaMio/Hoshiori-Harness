/** Read-only schedule summary rendered inside Hoshiori's Operations home. */
import { useMemo } from 'react'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ScheduleCatalogEntry } from '@deepseek-ai/dsh-schedule/client'
import css from './OperationsSchedule.module.css'

/** Live snapshot of the permission-scoped Host schedule catalog. */
export interface OperationsScheduleSnapshot {
  readonly status: 'loading' | 'ready' | 'error'
  readonly records: readonly ScheduleCatalogEntry[]
}

/** Injected schedule catalog source and navigation actions. */
export interface OperationsScheduleInjected {
  hooks: {
    catalog: HostObservable<OperationsScheduleSnapshot>
  }
  onRetry: () => Promise<void>
  openSchedules: () => void
}

type OperationsScheduleProps = PropsLocale<'hoshiori'> & InjectFace<OperationsScheduleInjected>

function nextRunAt(task: Pick<ScheduleCatalogEntry, 'scheduledAt' | 'deliveryFloorEndsAt'>): string {
  return task.deliveryFloorEndsAt !== undefined
    && Date.parse(task.deliveryFloorEndsAt) > Date.parse(task.scheduledAt)
    ? task.deliveryFloorEndsAt : task.scheduledAt
}

function formatRunTime(iso: string, locale: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

/**
 * Operations workbench schedule summary backed directly by the Host schedule catalog API.
 * @param props - Localized translator, live catalog observable, and navigation callback.
 */
export function OperationsSchedule({ t, useCatalog, onRetry, openSchedules }: OperationsScheduleProps) {
  const { records, status } = useCatalog(snapshot => snapshot)
  const active = useMemo(() => records.filter(record => record.status === 'active')
    .toSorted((left, right) => Date.parse(nextRunAt(left)) - Date.parse(nextRunAt(right))), [records])
  const next = active[0]
  const isEmpty = status === 'ready' && next === undefined

  return (
    <section
      className={css.summary}
      aria-label={t('schedule.summary.panel')}
      data-hoshiori-schedule-summary
      data-empty={isEmpty || undefined}
    >
      {status === 'ready' ? (
        <div className={css.nextTask}>
          <span className={css.kicker}>
            {t(next === undefined ? 'schedule.summary.panel' : 'schedule.summary.nextRun')}
          </span>
          <h2>{next === undefined ? t('schedule.summary.emptyActive') : next.title.trim()}</h2>
          {next !== undefined && (
            <time dateTime={nextRunAt(next)}>
              {formatRunTime(nextRunAt(next), t('schedule.summary.timeLocale'))}
            </time>
          )}
        </div>
      ) : (
        <div className={css.status} role="status">
          {t(status === 'loading' ? 'schedule.summary.loading' : 'schedule.summary.error')}
          {status === 'error' && (
            <button type="button" className={css.retry} onClick={() => { void onRetry() }}>
              {t('schedule.summary.retry')}
            </button>
          )}
        </div>
      )}
      <div className={css.actions}>
        {status === 'ready' && (
          <button type="button" className={css.primaryLink} onClick={openSchedules}>
            {t(next !== undefined ? 'schedule.summary.openDetail' : 'schedule.summary.create')} <span aria-hidden="true">→</span>
          </button>
        )}
        <button type="button" className={css.catalogLink} onClick={openSchedules}>
          {t('schedule.summary.panel')} <span aria-hidden="true">→</span>
        </button>
        {status === 'ready' && (
          <span className={css.metric}>
            {t('schedule.summary.active')} <strong>{active.length}</strong>
          </span>
        )}
      </div>
    </section>
  )
}
