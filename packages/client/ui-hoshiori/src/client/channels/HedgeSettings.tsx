/** Staggered response settings for the QQ channel draft. */
import { useEffect, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelOption, OneBotApiClient, OneBotHedging, ProviderOption } from './onebot-api.ts'
import css from './CommunicationChannels.module.css'

type Props = PropsLocale<'hoshiori'> & {
  api: OneBotApiClient
  value: OneBotHedging
  providers: readonly ProviderOption[]
  disabled: boolean
  error: string | undefined
  onChange: (next: OneBotHedging) => void
}

function BackupModels({ t, api, route, disabled, onSelect }: Pick<Props, 't' | 'api' | 'disabled'> & {
  route: OneBotHedging['backups'][number]
  onSelect: (model: string) => void
}) {
  const [models, setModels] = useState<readonly ModelOption[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  useEffect(() => {
    if (!route.provider) return
    let current = true
    void api.getModels(route.provider).then((result) => {
      if (!current) return
      if (result.ok) {
        setModels(result.data.models.filter(item => item.acceptsText))
        setLoadError(null)
      } else setLoadError(result.error.message)
    })
    return () => { current = false }
  }, [api, route.provider])
  const savedModel = route.model && !models.some(model => model.id === route.model)
  return (
    <label className={css.field}>
      <span className={css.label}>{t('space.hedgeModel')}</span>
      <select className={css.select} aria-label={t('space.hedgeModel')} value={route.model} disabled={disabled || !route.provider}
        onChange={(event) => { onSelect(event.target.value) }}>
        <option value="">{t('space.hedgeChooseModel')}</option>
        {savedModel && <option value={route.model}>{route.model}</option>}
        {models.map(model => <option key={model.id} value={model.id}>{model.name || model.id}</option>)}
      </select>
      {loadError && <span className={css.fieldError}>{loadError}</span>}
    </label>
  )
}

/** @param props - Current draft, available catalog and edit callback. */
export function HedgeSettings({ t, api, value, providers, disabled, error, onChange }: Props) {
  const edit = (index: number, patch: Partial<OneBotHedging['backups'][number]>): void => {
    onChange({ ...value, backups: value.backups.map((route, position) => position === index ? { ...route, ...patch } : route) })
  }
  const move = (index: number, delta: -1 | 1): void => {
    const route = value.backups[index]
    if (!route) return
    const backups = value.backups.filter((_route, position) => position !== index)
    backups.splice(index + delta, 0, route)
    onChange({ ...value, backups })
  }
  return (
    <section className={css.card} aria-label={t('space.hedgeTitle')}>
      <div className={css.toggleRow}>
        <div className={css.toggleInfo}>
          <h3 className={css.toggleTitle}>{t('space.hedgeTitle')}</h3>
          <p className={css.toggleDesc}>{t('space.hedgeHint')}</p>
        </div>
        <Switch label={t('space.hedgeTitle')} checked={value.enabled} disabled={disabled}
          onChange={(enabled) => { onChange({ ...value, enabled }) }} />
      </div>
      {value.enabled && (
        <>
          <label className={css.field}>
            <span className={css.label}>{t('space.hedgeWait')}</span>
            <input className={css.input} type="number" min={5} max={120} step={1}
              value={value.waitSeconds || ''} disabled={disabled}
              onChange={(event) => { onChange({ ...value, waitSeconds: Number(event.target.value) }) }} />
          </label>
          {value.backups.map((route, index) => (
            <div className={css.hedgeRoute} key={JSON.stringify([route.provider, route.model, index])}>
              <label className={css.field}>
                <span className={css.label}>{t('space.hedgeProvider')}</span>
                <select className={css.select} aria-label={t('space.hedgeProvider')} value={route.provider} disabled={disabled}
                  onChange={(event) => { edit(index, { provider: event.target.value, model: '' }) }}>
                  <option value="">{t('space.hedgeChooseProvider')}</option>
                  {route.provider && !providers.some(item => item.id === route.provider) && <option>{route.provider}</option>}
                  {providers.map(item => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}
                </select>
              </label>
              <BackupModels t={t} api={api} route={route} disabled={disabled}
                onSelect={(model) => { edit(index, { model }) }} />
              <div className={css.badgeRow}>
                <button type="button" className={css.buttonSecondary} disabled={disabled || index === 0}
                  onClick={() => { move(index, -1) }}>{t('space.hedgeUp')}</button>
                <button type="button" className={css.buttonSecondary} disabled={disabled || index === value.backups.length - 1}
                  onClick={() => { move(index, 1) }}>{t('space.hedgeDown')}</button>
                <button type="button" className={css.buttonDanger} disabled={disabled}
                  onClick={() => { onChange({ ...value, backups: value.backups.filter((_item, position) => position !== index) }) }}>
                  {t('space.hedgeRemove')}
                </button>
              </div>
            </div>
          ))}
          <button className={css.buttonSecondary} type="button"
            disabled={disabled || value.backups.length >= 12 || value.backups.some(route => !route.provider || !route.model)}
            onClick={() => { onChange({ ...value, backups: [...value.backups, { provider: '', model: '' }] }) }}>
            {t('space.hedgeAdd')}
          </button>
        </>
      )}
      {error && <p className={css.fieldError} role="alert">{error}</p>}
    </section>
  )
}
