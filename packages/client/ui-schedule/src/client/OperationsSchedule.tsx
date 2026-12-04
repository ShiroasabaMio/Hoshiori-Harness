/** Workbench projection of the same permission-scoped catalog as the task manager. */
import { useMemo } from 'react'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ScheduleCatalogEntry, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type { CatalogInjected } from './catalog-source.ts'
import { formatScheduleAbsolute, taskName } from './schedule-format.ts'
import { taskNextRunAt } from './task-record.ts'
import css from './OperationsSchedule.module.css'

type OperationsScheduleProps = PropsLocale<'schedule.manager'> & InjectFace<
  Pick<CatalogInjected<ScheduleCatalogEntry>, 'hooks' | 'onRetry'> & {
    openSchedules: () => void
    openTask?: (id: ScheduleId) => void
    openManualCreate?: () => void
  }
>

/** @param props - Authoritative catalog state and the existing task manager destination. */
export function OperationsSchedule({
  t, useCatalog, onRetry, openSchedules, openTask, openManualCreate,
}: OperationsScheduleProps) {
  const { records, status } = useCatalog(snapshot => snapshot)
  const active = useMemo(() => records.filter(record => record.status === 'active')
    .toSorted((left, right) => Date.parse(taskNextRunAt(left)) - Date.parse(taskNextRunAt(right))), [records])
  const next = active[0]
  const isEmpty = status === 'ready' && next === undefined
  const handlePrimary = (): void => {
    if (next !== undefined) {
      if (openTask) openTask(next.id)
      else openSchedules()
      return
    }
    if (openManualCreate) openManualCreate()
    else openSchedules()
  }
  return (
    <section className={css.summary} aria-label={t('panel')} data-hoshiori-schedule-summary
      data-empty={isEmpty || undefined}>
      {status === 'ready' ? (
        <div className={css.nextTask}>
          <span className={css.kicker}>{t(next === undefined ? 'panel' : 'detail.nextRun')}</span>
          <h2>{next === undefined ? t('list.emptyActive') : taskName(next)}</h2>
          {next !== undefined && (
            <time dateTime={taskNextRunAt(next)}>{formatScheduleAbsolute(taskNextRunAt(next), t('time.locale'))}</time>
          )}
        </div>
      ) : (
        <div className={css.status} role="status">
          {t(status === 'loading' ? 'list.loading' : 'list.error')}
          {status === 'error' && <button type="button" className={css.retry} onClick={() => { void onRetry() }}>
            {t('list.retry')}
          </button>}
        </div>
      )}
      <div className={css.actions}>
        {status === 'ready' && (
          <button type="button" className={css.primaryLink} onClick={handlePrimary}>
            {t(next !== undefined ? 'detail.label' : 'host.manualCreate')} <span aria-hidden="true">→</span>
          </button>
        )}
        <button type="button" className={css.catalogLink} onClick={openSchedules}>
          {t('panel')} <span aria-hidden="true">→</span>
        </button>
        {status === 'ready' && <span className={css.metric}>{t('status.active')} <strong>{active.length}</strong></span>}
      </div>
    </section>
  )
}
