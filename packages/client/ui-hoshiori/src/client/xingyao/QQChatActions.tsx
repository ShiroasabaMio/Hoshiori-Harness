/** Controls for the currently selected QQ conversation. */
import { useCallback, useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { OneBotApiClient, OneBotChatPauses, OneBotReminder } from '../channels/onebot-api.ts'
import { spaceZh } from './space-copy.ts'
import css from '../channels/CommunicationChannels.module.css'
import type { XingyaoApiClient, XingyaoSessionSettingsPreview } from './xingyao-api.ts'

const remindState = {
  pending: 'space.qqReminderPending', cancelled: 'space.qqReminderCancelled',
  confirmed: 'space.qqConfirmed', failed: 'space.qqFailed', uncertain: 'space.qqUncertain', partial: 'space.qqPartial',
} as const

/** @param props - Active connection, selected QQ chat, and latest observed model route. */
export function QQChatActions({ api, xingyao, t, chat, lastRoute, session }: {
  api: OneBotApiClient
  xingyao: XingyaoApiClient
  t?: PropsLocale<'hoshiori'>['t'] | undefined
  chat: string
  lastRoute?: string | undefined
  session?: string | undefined
}) {
  const [pauses, setPauses] = useState<OneBotChatPauses>()
  const [reminders, setReminders] = useState<OneBotReminder[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [due, setDue] = useState('')
  const [message, setMessage] = useState('')
  const [settings, setSettings] = useState<XingyaoSessionSettingsPreview>()
  const copy = (key: keyof typeof spaceZh) => t?.(key) ?? spaceZh[key]
  const direct = chat.startsWith('friend:')
  const refresh = useCallback(async () => {
    const [paused, remindersResult, preview] = await Promise.all([
      api.getChatPauses?.(), direct ? api.listReminders?.() : undefined,
      session ? xingyao.inspectSessionSettings?.(session) : undefined,
    ])
    if (paused?.ok) setPauses(paused.data)
    if (remindersResult?.ok) setReminders(remindersResult.data.filter(row => row.chat === chat))
    if (preview?.ok) setSettings(preview.data)
  }, [api, chat, direct, session, xingyao])
  useEffect(() => { void refresh() }, [refresh])
  async function mutate<T>(operation: () => Promise<{ ok: true; data: T } | { ok: false; error: { message: string } }>) {
    setBusy(true)
    setError(undefined)
    try {
      const result = await operation()
      if (!result.ok) setError(result.error.message)
      await refresh()
      return result.ok
    } finally {
      setBusy(false)
    }
  }
  const pause = api.setChatPaused
  const create = api.createReminder
  const cancel = api.cancelReminder
  const paused = pauses?.pausedChats.includes(chat) ?? false
  return (
    <section className={css.qqChatActions} aria-label={chat}>
      <details className={css.qqDisclosure}>
        <summary><span>{copy('space.qqChatSettings')}</span>{paused && <span>{copy('space.qqPaused')}</span>}</summary>
        <div className={css.qqDisclosureBody}>
          <div className={css.badgeRow}>
            {lastRoute && <span>{copy('space.qqLastRoute')} <code>{lastRoute}</code></span>}
            {pause && pauses && <button className={css.buttonSecondary} type="button" disabled={busy}
              onClick={() => { void mutate(() => pause(chat, !paused, pauses.revision)) }}>
              {copy(paused ? 'space.qqResume' : 'space.qqPause')}
            </button>}
          </div>
          {settings && <dl className={css.qqSettingsSummary}>
            <dt>{copy('space.qqCurrentPersona')}</dt><dd>{settings.personaId} · {settings.personaRule ?? copy('space.qqDefaultRule')}</dd>
            {settings.model && <><dt>{copy('space.qqSavedModel')}</dt><dd>{settings.provider}/{settings.model} · {settings.modelRule}</dd></>}
          </dl>}
        </div>
      </details>
      {direct && create && <details className={css.qqDisclosure}>
        <summary><span>{copy('space.qqReminderPanel')}</span><span>{reminders.filter(row => row.state === 'pending').length || ''}</span></summary>
        <div className={css.qqDisclosureBody}>
          <form className={css.qqReminderForm} onSubmit={(event) => {
            event.preventDefault()
            void mutate(() => create(chat, Date.parse(due), message)).then((ok) => { if (ok) { setDue(''); setMessage('') } })
          }}>
            <label className={css.field}>
              <span className={css.label}>{copy('space.qqReminderTime')}</span>
              <input className={css.input} type="datetime-local" required value={due} onChange={(event) => { setDue(event.target.value) }} />
            </label>
            <label className={css.field}>
              <span className={css.label}>{copy('space.qqReminderText')}</span>
              <input
                className={css.input}
                required
                maxLength={400}
                value={message}
                onChange={(event) => { setMessage(event.target.value) }}
              />
            </label>
            <button className={css.buttonSecondary} disabled={busy}>{copy('space.qqReminderCreate')}</button>
          </form>
          {reminders.length > 0 && <ul className={css.activityRows}>
            {reminders.map(row => <li key={row.id}>
              <time dateTime={new Date(row.due).toISOString()}>{new Date(row.due).toLocaleString()}</time>
              <span>{row.text}</span>
              <strong>{copy(remindState[row.state])}</strong>
              {row.state === 'pending' && cancel && <button className={css.buttonSecondary} type="button" disabled={busy}
                onClick={() => { void mutate(() => cancel(row.id)) }}>{copy('space.qqReminderCancel')}</button>}
            </li>)}
          </ul>}
        </div>
      </details>}
      {error && <p role="alert" className={css.fieldError}>{error}</p>}
    </section>
  )
}
