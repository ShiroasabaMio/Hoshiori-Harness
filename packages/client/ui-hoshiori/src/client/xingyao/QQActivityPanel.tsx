/** Owner's recent QQ messages and their delivery results. */
import { useCallback, useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { OneBotActivityRow, OneBotApiClient } from '../channels/onebot-api.ts'
import { spaceZh } from './space-copy.ts'
import css from '../channels/CommunicationChannels.module.css'
import { QQChatActions } from './QQChatActions.tsx'
import type { XingyaoApiClient } from './xingyao-api.ts'

const states = {
  received: 'space.qqReceived', merged: 'space.qqMerged', ignored: 'space.qqIgnored',
  generating: 'space.qqGenerating', 'no-reply': 'space.qqNoReply', confirmed: 'space.qqConfirmed',
  failed: 'space.qqFailed', uncertain: 'space.qqUncertain', partial: 'space.qqPartial',
} as const

const reasons = new Map<string, keyof typeof spaceZh>([
  ['chat-paused', 'space.qqChatPausedReason'], ['silent-listen', 'space.qqListeningReason'],
  ['cooldown', 'space.qqCooldownReason'], ['timeout', 'space.qqTimeoutReason'],
  ['delivery-failed', 'space.qqDeliveryFailReason'], ['daily-limit', 'space.qqGroupLimitReason'],
  ['bot-guard', 'space.qqGuardReason'], ['judge-declined', 'space.qqJudgeReason'],
  ['judge-not-configured', 'space.qqJudgeMissingReason'], ['transport', 'space.qqTransportReason'],
])

const recentLimit = 8

/** @param props - Owner-facing QQ API and active locale. */
export function QQActivityPanel({ api, xingyao, t }: {
  api: OneBotApiClient
  xingyao: XingyaoApiClient
  t?: PropsLocale<'hoshiori'>['t'] | undefined
}) {
  const [rows, setRows] = useState<OneBotActivityRow[]>([])
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [chat, setChat] = useState('')
  const [showAll, setShowAll] = useState(false)
  const copy = (key: keyof typeof spaceZh) => t?.(key) ?? spaceZh[key]
  const chatLabel = (value: string): string => {
    const [kind, id] = value.split(':')
    const key = kind === 'group' ? 'space.qqGroupName' : 'space.qqFriendName'
    return t?.(key, { id: id ?? value }) ?? spaceZh[key].replace('{id}', id ?? value)
  }
  const load = useCallback(async () => {
    const result = await api.getActivity?.()
    if (result?.ok) {
      setRows(result.data)
      setError(undefined)
    } else {
      setError(result?.error.message ?? t?.('space.qqUnavailable') ?? spaceZh['space.qqUnavailable'])
    }
    setLoading(false)
  }, [api, t])
  useEffect(() => { void load() }, [load])
  const visible = rows.filter(row => chat === '' || row.chat === chat)
  return (
    <section className={css.card} aria-label={t?.('space.qqActivity') ?? spaceZh['space.qqActivity']}>
      <div className={css.qqActivityToolbar}>
        <label className={css.field}>
          <span className={css.label}>{t?.('space.qqChatFilter') ?? spaceZh['space.qqChatFilter']}</span>
          <select className={css.select} value={chat} onChange={(event) => { setChat(event.target.value); setShowAll(false) }}>
            <option value="">{t?.('space.qqAllChats') ?? spaceZh['space.qqAllChats']}</option>
            {[...new Set(rows.map(row => row.chat))].map(id => <option key={id} value={id}>{chatLabel(id)}</option>)}
          </select>
        </label>
        <button className={css.buttonSecondary} type="button" onClick={() => { void load() }}>
          {t?.('space.qqRefresh') ?? spaceZh['space.qqRefresh']}
        </button>
      </div>
      {error && <p role="alert" className={css.fieldError}>{error}</p>}
      {loading && <p>{t?.('space.loading') ?? spaceZh['space.loading']}</p>}
      {!loading && !error && visible.length === 0 && <p>{t?.('space.qqActivityEmpty') ?? spaceZh['space.qqActivityEmpty']}</p>}
      {chat !== '' && <QQChatActions key={chat} api={api} xingyao={xingyao} t={t} chat={chat}
        lastRoute={visible.find(row => row.route)?.route} session={visible.find(row => row.sessionId)?.sessionId} />}
      {visible.length > 0 && <h3 className={css.qqActivityHeading}>{copy('space.qqRecent')}</h3>}
      <ul className={css.activityRows}>
        {(showAll ? visible : visible.slice(0, recentLimit)).map((row) => {
          const reason = reasons.get(row.reason ?? '')
          return <li className={css.qqActivityRow} key={row.key}>
            <time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleTimeString()}</time>
            <span>{chatLabel(row.chat)}</span>
            <strong className={css.qqActivityState} data-state={row.state}>{copy(states[row.state])}</strong>
            {(row.route || reason) && <span className={css.qqActivityDetail}>
              {row.route && <code>{row.route}</code>}
              {reason && <span>{copy(reason)}</span>}
            </span>}
          </li>
        })}
      </ul>
      {visible.length > recentLimit && (
        <button className={`${css.buttonSecondary} ${css.qqActivityMore}`} type="button" aria-expanded={showAll}
          onClick={() => { setShowAll(value => !value) }}>
          {showAll ? copy('space.qqShowLess') : t?.('space.qqShowAll', { count: visible.length })
            ?? spaceZh['space.qqShowAll'].replace('{count}', String(visible.length))}
        </button>
      )}
    </section>
  )
}
