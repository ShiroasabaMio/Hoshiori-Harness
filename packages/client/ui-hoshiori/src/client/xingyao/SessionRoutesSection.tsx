import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelOption, OneBotApiClient, ProviderOption } from '../channels/onebot-api.ts'
import type {
  XingyaoPersonaPreset,
  XingyaoSessionOverrideRule,
  XingyaoSessionRouteSaveInput,
  XingyaoSessionRouteScope,
} from './xingyao-api.ts'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'

export interface SessionRoutesSectionProps {
  rules: readonly XingyaoSessionOverrideRule[]
  presets: readonly XingyaoPersonaPreset[]
  saving: boolean
  onebotApi?: OneBotApiClient | undefined
  knownGroupIds?: readonly string[] | undefined
  knownFriendIds?: readonly string[] | undefined
  onSaveRule: (rule: XingyaoSessionRouteSaveInput) => Promise<boolean>
  onDeleteRule: (id: string) => Promise<boolean>
}

const SCOPE_OPTIONS: ReadonlyArray<{ value: XingyaoSessionRouteScope; label: string; hint: string }> = [
  { value: 'desktop_default', label: '桌面聊天（默认）', hint: '对所有桌面/网页对话生效，低于指定会话 ID' },
  { value: 'qq_friend_default', label: '所有 QQ 私聊（默认）', hint: '对所有 QQ 私聊生效，低于指定 QQ 好友' },
  { value: 'qq_group_default', label: '所有 QQ 群聊（默认）', hint: '对所有 QQ 群聊生效，低于指定 QQ 群' },
  { value: 'qq_group', label: '指定 QQ 群', hint: '仅对某一个 QQ 群号生效，未指定的字段自动继承「所有 QQ 群聊」' },
  { value: 'qq_friend', label: '指定 QQ 好友', hint: '仅对某一个 QQ 好友号生效，未指定的字段自动继承「所有 QQ 私聊」' },
  { value: 'session', label: '指定会话 ID', hint: '最高优先级，仅对精确匹配的会话 ID 生效' },
]

function scopeLabel(scope: XingyaoSessionRouteScope): string {
  return SCOPE_OPTIONS.find(item => item.value === scope)?.label ?? scope
}

/**
 * Per-session / per-channel persona & model routing workbench.
 */
export function SessionRoutesSection({
  rules,
  presets,
  saving,
  onebotApi,
  knownGroupIds = [],
  knownFriendIds = [],
  onSaveRule,
  onDeleteRule,
}: SessionRoutesSectionProps) {
  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  const [scope, setScope] = useState<XingyaoSessionRouteScope>('qq_group_default')
  const [targetId, setTargetId] = useState('')
  const [label, setLabel] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [personaId, setPersonaId] = useState('')
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [fallbackModels, setFallbackModels] = useState<Array<{ provider: string; model: string }>>([])
  const [formError, setFormError] = useState<string | null>(null)

  const [providers, setProviders] = useState<ProviderOption[]>([])
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ModelOption[]>>({})
  const [loadingProviders, setLoadingProviders] = useState<Record<string, boolean>>({})

  const loadModelsFor = useCallback(async (providerId: string): Promise<ModelOption[]> => {
    if (onebotApi === undefined || providerId.trim().length === 0) return []
    setLoadingProviders(prev => ({ ...prev, [providerId]: true }))
    try {
      const res = await onebotApi.getModels(providerId)
      if (!res.ok) {
        setModelsByProvider(prev => ({ ...prev, [providerId]: [] }))
        return []
      }
      if (res.data.providers.length > 0) setProviders(res.data.providers)
      setModelsByProvider(prev => ({ ...prev, [providerId]: res.data.models }))
      return res.data.models
    } finally {
      setLoadingProviders(prev => ({ ...prev, [providerId]: false }))
    }
  }, [onebotApi])

  useEffect(() => {
    if (onebotApi === undefined) return
    let active = true
    void onebotApi.getModels().then((res) => {
      if (!active || !res.ok) return
      setProviders(res.data.providers)
      for (const item of res.data.providers) {
        void loadModelsFor(item.id)
      }
    })
    return () => { active = false }
  }, [onebotApi, loadModelsFor])

  const isDefaultScope = scope.endsWith('_default')
  const activeModels = provider.length > 0 ? (modelsByProvider[provider] ?? []) : []
  const loadingCurrentModels = provider.length > 0 && loadingProviders[provider] === true
  const enabledCount = rules.filter(rule => rule.enabled).length

  const resetForm = (): void => {
    setEditingId(undefined)
    setScope('qq_group_default')
    setTargetId('')
    setLabel('')
    setEnabled(true)
    setPersonaId('')
    setProvider('')
    setModel('')
    setFallbackModels([])
    setFormError(null)
  }

  const editRule = (rule: XingyaoSessionOverrideRule): void => {
    setEditingId(rule.id)
    setScope(rule.scope)
    setTargetId(rule.targetId === '*' ? '' : rule.targetId)
    setLabel(rule.label)
    setEnabled(rule.enabled)
    setPersonaId(rule.personaId ?? '')
    setProvider(rule.provider ?? '')
    setModel(rule.model ?? '')
    setFallbackModels((rule.fallbackModels ?? []).map(item => ({ provider: item.provider, model: item.model })))
    setFormError(null)
  }

  const addFallbackModel = (): void => {
    if (fallbackModels.length >= 8) return
    const firstProvider = providers[0]?.id ?? provider
    const firstModel = firstProvider ? (modelsByProvider[firstProvider]?.[0]?.id ?? '') : ''
    setFallbackModels(prev => [...prev, { provider: firstProvider, model: firstModel }])
  }

  const updateFallbackModel = (index: number, patch: Partial<{ provider: string; model: string }>): void => {
    setFallbackModels(prev => prev.map((item, i) => {
      if (i !== index) return item
      const nextProvider = patch.provider ?? item.provider
      let nextModel = patch.model ?? item.model
      if (patch.provider !== undefined && patch.model === undefined) {
        const list = modelsByProvider[nextProvider]
        nextModel = list && list.length > 0 ? (list[0]?.id ?? '') : ''
        if (list === undefined && nextProvider.length > 0) {
          void loadModelsFor(nextProvider)
        }
      }
      return { provider: nextProvider, model: nextModel }
    }))
  }

  const moveFallbackModel = (index: number, delta: -1 | 1): void => {
    setFallbackModels((prev) => {
      const target = index + delta
      if (target < 0 || target >= prev.length) return prev
      const copy = [...prev]
      const current = copy[index]
      const other = copy[target]
      if (current === undefined || other === undefined) return prev
      copy[index] = other
      copy[target] = current
      return copy
    })
  }

  const removeFallbackModel = (index: number): void => {
    setFallbackModels(prev => prev.filter((_, i) => i !== index))
  }

  const handleProviderChange = (nextProvider: string): void => {
    setProvider(nextProvider)
    if (nextProvider.length === 0) {
      setModel('')
      return
    }
    const existing = modelsByProvider[nextProvider]
    if (existing !== undefined && existing.length > 0) {
      if (!existing.some(item => item.id === model)) {
        setModel(existing[0]?.id ?? '')
      }
      return
    }
    void loadModelsFor(nextProvider).then((list) => {
      if (list.length > 0) setModel(prev => (list.some(item => item.id === prev) ? prev : (list[0]?.id ?? '')))
    })
  }

  const handleSave = async (): Promise<void> => {
    const cleanTarget = isDefaultScope ? '*' : targetId.trim()
    if (!isDefaultScope && cleanTarget.length === 0) {
      setFormError('请填写目标 QQ 群号、好友 QQ 号或会话 ID。')
      return
    }
    const cleanPersona = personaId.trim().length > 0 ? personaId.trim() : null
    const cleanProvider = provider.trim().length > 0 ? provider.trim() : null
    const cleanModel = model.trim().length > 0 ? model.trim() : null
    if ((cleanProvider === null) !== (cleanModel === null)) {
      setFormError('模型提供商和具体模型需要成对选择，或者都保持「跟随默认模型」。')
      return
    }
    const cleanFallbacks = fallbackModels
      .map(item => ({ provider: item.provider.trim(), model: item.model.trim() }))
      .filter(item => item.provider.length > 0 && item.model.length > 0)
    if (fallbackModels.some(item => (item.provider.trim().length > 0) !== (item.model.trim().length > 0))) {
      setFormError('每条备用模型都需要同时填写服务商和模型 ID，或者先移除未填完的条目。')
      return
    }
    if (cleanPersona === null && cleanProvider === null && cleanFallbacks.length === 0) {
      setFormError('请至少指定一项人格、主模型或备用模型覆盖，否则规则不会产生效果。')
      return
    }
    setFormError(null)
    const ok = await onSaveRule({
      ...(editingId === undefined ? {} : { id: editingId }),
      scope,
      targetId: cleanTarget,
      label: label.trim(),
      enabled,
      personaId: cleanPersona,
      provider: cleanProvider,
      model: cleanModel,
      fallbackModels: cleanFallbacks,
    })
    if (ok) resetForm()
  }

  const presetTitleOf = (id: string | null): string => {
    if (id === null) return '跟随全局生效人格'
    return presets.find(item => item.id === id)?.title ?? `未知人格（${id}）`
  }

  const quickTargets = scope === 'qq_group' ? knownGroupIds : scope === 'qq_friend' ? knownFriendIds : []

  return (
    <section
      id="persona-sec-routes"
      className={clsx(channelCss.card, channelCss.anchorTarget)}
      aria-label="分会话人格与模型配置"
    >
      <div className={channelCss.cardHeader}>
        <div className={channelCss.cardTitleGroup}>
          <div className={css.presetTitleRow}>
            <span className={css.sectionIndex}>04</span>
            <h3 className={channelCss.cardTitle}>分会话人格与模型配置</h3>
          </div>
          <p className={channelCss.cardDescription}>
            按会话或频道覆盖默认人格与模型（热生效，无需重启）。优先级：指定会话 ID &gt; 指定 QQ 群/好友 &gt; 频道默认 &gt; 全局默认；未覆盖字段自动向下继承。
          </p>
        </div>
        <div className={channelCss.badgeRow}>
          <span className={clsx(channelCss.badge, enabledCount > 0 ? channelCss.badgeSuccess : channelCss.badgeNeutral)}>
            <span className={channelCss.badgeDot} aria-hidden="true" />
            <span>{enabledCount} 条规则生效中</span>
          </span>
        </div>
      </div>

      {/* Existing rules list */}
      {rules.length === 0
        ? (
          <div className={css.routeEmptyState}>
            还没有配置分会话规则。现在所有桌面聊天、QQ 私聊和 QQ 群聊都使用全局生效人格与各自默认模型；在下方添加规则即可按群、按好友或按会话独立切换。
          </div>
        )
        : (
          <div className={css.personaGrid}>
            {rules.map((rule) => {
              const isEditing = editingId === rule.id
              return (
                <div
                  key={rule.id}
                  className={clsx(
                    css.personaCard,
                    rule.enabled && css.personaCardActive,
                    isEditing && css.personaCardEditing,
                  )}
                >
                  <div className={css.personaCardTop}>
                    <div className={css.presetTitleRow}>
                      <strong className={css.personaCardTitle}>{rule.label || scopeLabel(rule.scope)}</strong>
                      <span className={clsx(channelCss.badge, rule.enabled ? channelCss.badgeSuccess : channelCss.badgeNeutral)}>
                        {rule.enabled ? '生效中' : '已停用'}
                      </span>
                    </div>
                    <span className={channelCss.fieldHint}>
                      {scopeLabel(rule.scope)}{rule.targetId !== '*' ? ` · ${rule.targetId}` : ''}
                    </span>
                  </div>
                  <div className={channelCss.badgeRow}>
                    <span className={clsx(channelCss.badge, rule.personaId !== null ? channelCss.badgeInfo : channelCss.badgeNeutral)}>
                      人格：{presetTitleOf(rule.personaId)}
                    </span>
                    <span className={clsx(channelCss.badge, rule.provider !== null ? channelCss.badgeInfo : channelCss.badgeNeutral)}>
                      模型：{rule.provider !== null && rule.model !== null ? `${rule.provider} / ${rule.model}` : '跟随默认模型'}
                    </span>
                  </div>
                  <div className={css.personaCardActions}>
                    <button
                      type="button"
                      className={channelCss.buttonSecondary}
                      disabled={saving}
                      onClick={() => { editRule(rule) }}
                    >
                      {isEditing ? '正在编辑' : '编辑'}
                    </button>
                    <button
                      type="button"
                      className={channelCss.buttonSecondary}
                      disabled={saving}
                      onClick={() => {
                        void onSaveRule({
                          id: rule.id,
                          scope: rule.scope,
                          targetId: rule.targetId,
                          label: rule.label,
                          enabled: !rule.enabled,
                          personaId: rule.personaId,
                          provider: rule.provider,
                          model: rule.model,
                          fallbackModels: rule.fallbackModels ?? [],
                        })
                      }}
                    >
                      {rule.enabled ? '停用' : '启用'}
                    </button>
                    <button
                      type="button"
                      className={channelCss.buttonDanger}
                      disabled={saving}
                      onClick={() => { void onDeleteRule(rule.id) }}
                    >
                      删除
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

      {/* Add / Edit Rule Form */}
      <div className={css.routeFormBox}>
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <strong>{editingId === undefined ? '新增分会话规则' : '编辑分会话规则'}</strong>
            <span className={channelCss.fieldHint}>
              {SCOPE_OPTIONS.find(item => item.value === scope)?.hint}
            </span>
          </div>
          {editingId !== undefined && (
            <button
              type="button"
              className={channelCss.buttonSecondary}
              disabled={saving}
              onClick={resetForm}
            >
              取消编辑
            </button>
          )}
        </div>

        <div className={channelCss.formGrid}>
          <label className={channelCss.field} htmlFor="xy-route-scope">
            <span className={channelCss.label}>生效范围</span>
            <select
              id="xy-route-scope"
              className={channelCss.select}
              disabled={saving}
              value={scope}
              onChange={(e) => {
                const next = e.target.value as XingyaoSessionRouteScope
                setScope(next)
                if (next.endsWith('_default')) setTargetId('')
              }}
            >
              {SCOPE_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>

          {!isDefaultScope && (
            <label className={channelCss.field} htmlFor="xy-route-target">
              <span className={channelCss.label}>
                {scope === 'qq_group' ? 'QQ 群号' : scope === 'qq_friend' ? 'QQ 好友号' : '会话 ID'}
              </span>
              <input
                id="xy-route-target"
                className={channelCss.input}
                disabled={saving}
                value={targetId}
                placeholder={scope === 'qq_group' ? '例如：711587150' : scope === 'qq_friend' ? '例如：1718128168' : '输入精确会话 ID'}
                onChange={(e) => { setTargetId(e.target.value) }}
              />
              {quickTargets.length > 0 && (
                <div className={css.quickChipRow}>
                  {quickTargets.map(id => (
                    <button
                      key={id}
                      type="button"
                      className={css.quickChip}
                      disabled={saving}
                      onClick={() => { setTargetId(id) }}
                    >
                      {id}
                    </button>
                  ))}
                </div>
              )}
            </label>
          )}

          <label className={channelCss.field} htmlFor="xy-route-label">
            <span className={channelCss.label}>备注名称（可选）</span>
            <input
              id="xy-route-label"
              className={channelCss.input}
              maxLength={128}
              disabled={saving}
              value={label}
              placeholder="例如：摸鱼大群 / 技术群 / 专属私聊"
              onChange={(e) => { setLabel(e.target.value) }}
            />
          </label>

          <label className={channelCss.field} htmlFor="xy-route-persona">
            <span className={channelCss.label}>指定人格配置</span>
            <select
              id="xy-route-persona"
              className={channelCss.select}
              disabled={saving}
              value={personaId}
              onChange={(e) => { setPersonaId(e.target.value) }}
            >
              <option value="">跟随全局生效人格</option>
              {presets.map(preset => (
                <option key={preset.id} value={preset.id}>{preset.title}</option>
              ))}
            </select>
          </label>

          <label className={channelCss.field} htmlFor="xy-route-provider">
            <span className={channelCss.label}>指定模型提供商</span>
            {providers.length > 0
              ? (
                <select
                  id="xy-route-provider"
                  className={channelCss.select}
                  disabled={saving}
                  value={provider}
                  onChange={(e) => { handleProviderChange(e.target.value) }}
                >
                  <option value="">跟随默认模型</option>
                  {providers.map(item => (
                    <option key={item.id} value={item.id}>{item.name || item.id}</option>
                  ))}
                  {provider.length > 0 && !providers.some(item => item.id === provider) && (
                    <option value={provider}>{provider}</option>
                  )}
                </select>
              )
              : (
                <input
                  id="xy-route-provider"
                  className={channelCss.input}
                  disabled={saving}
                  value={provider}
                  placeholder="留空则跟随默认模型，如 commandcode"
                  onChange={(e) => { setProvider(e.target.value) }}
                />
              )}
          </label>

          <label className={channelCss.field} htmlFor="xy-route-model">
            <span className={channelCss.label}>指定模型 ID</span>
            {provider.length === 0
              ? (
                <input
                  id="xy-route-model"
                  className={channelCss.input}
                  disabled
                  value=""
                  placeholder="先选择模型提供商，或留空跟随默认"
                />
              )
              : activeModels.length > 0
                ? (
                  <select
                    id="xy-route-model"
                    className={channelCss.select}
                    disabled={saving || loadingCurrentModels}
                    value={model}
                    onChange={(e) => { setModel(e.target.value) }}
                  >
                    {activeModels.map(item => (
                      <option key={item.id} value={item.id}>{item.name || item.id}</option>
                    ))}
                    {model.length > 0 && !activeModels.some(item => item.id === model) && (
                      <option value={model}>{model}</option>
                    )}
                  </select>
                )
                : (
                  <input
                    id="xy-route-model"
                    className={channelCss.input}
                    disabled={saving}
                    value={model}
                    placeholder={loadingCurrentModels ? '正在加载模型列表…' : '输入模型 ID，如 deepseek/deepseek-v4.1-flash'}
                    onChange={(e) => { setModel(e.target.value) }}
                  />
                )}
          </label>
        </div>

        <div className={channelCss.field} style={{ marginTop: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span className={channelCss.label}>备用模型列表（按优先级排序，可选）</span>
            <button
              type="button"
              className={channelCss.button}
              disabled={saving || fallbackModels.length >= 8}
              onClick={addFallbackModel}
            >
              + 添加备用模型
            </button>
          </div>
          <span className={channelCss.fieldHint}>
            主模型超时或故障时按顺序自动对冲/切换，支持用 ↑ / ↓ 调整优先级。
          </span>
          {fallbackModels.length > 0 && (
            <div style={{ display: 'grid', gap: '8px', marginTop: '8px' }}>
              {fallbackModels.map((entry, index) => {
                const entryModels = entry.provider.length > 0 ? (modelsByProvider[entry.provider] ?? []) : []
                return (
                  <div
                    key={`fb-${String(index)}`}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'auto minmax(140px, 1fr) minmax(160px, 1fr) auto',
                      gap: '8px',
                      alignItems: 'center',
                    }}
                  >
                    <span className={channelCss.fieldHint}>#{index + 1}</span>
                    {providers.length > 0
                      ? (
                        <select
                          className={channelCss.select}
                          disabled={saving}
                          aria-label={`备用模型 ${index + 1} 提供商`}
                          value={entry.provider}
                          onChange={(e) => { updateFallbackModel(index, { provider: e.target.value }) }}
                        >
                          <option value="">选择提供商</option>
                          {providers.map(item => (
                            <option key={item.id} value={item.id}>{item.name || item.id}</option>
                          ))}
                          {entry.provider.length > 0 && !providers.some(item => item.id === entry.provider) && (
                            <option value={entry.provider}>{entry.provider}</option>
                          )}
                        </select>
                      )
                      : (
                        <input
                          className={channelCss.input}
                          disabled={saving}
                          value={entry.provider}
                          placeholder="服务商 ID"
                          onChange={(e) => { updateFallbackModel(index, { provider: e.target.value }) }}
                        />
                      )}
                    {entryModels.length > 0
                      ? (
                        <select
                          className={channelCss.select}
                          disabled={saving}
                          aria-label={`备用模型 ${index + 1} ID`}
                          value={entry.model}
                          onChange={(e) => { updateFallbackModel(index, { model: e.target.value }) }}
                        >
                          {entryModels.map(item => (
                            <option key={item.id} value={item.id}>{item.name || item.id}</option>
                          ))}
                          {entry.model.length > 0 && !entryModels.some(item => item.id === entry.model) && (
                            <option value={entry.model}>{entry.model}</option>
                          )}
                        </select>
                      )
                      : (
                        <input
                          className={channelCss.input}
                          disabled={saving}
                          value={entry.model}
                          placeholder="模型 ID"
                          onChange={(e) => { updateFallbackModel(index, { model: e.target.value }) }}
                        />
                      )}
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        className={channelCss.button}
                        disabled={saving || index === 0}
                        title="上移优先级"
                        onClick={() => { moveFallbackModel(index, -1) }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={channelCss.button}
                        disabled={saving || index === fallbackModels.length - 1}
                        title="下移优先级"
                        onClick={() => { moveFallbackModel(index, 1) }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className={channelCss.button}
                        disabled={saving}
                        title="删除备用模型"
                        onClick={() => { removeFallbackModel(index) }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className={channelCss.saveBar}>
          <div className={channelCss.badgeRow}>
            <span className={channelCss.fieldHint}>启用此分会话规则</span>
            <Switch
              checked={enabled}
              disabled={saving}
              label="启用此分会话规则"
              onChange={(checked) => { setEnabled(checked) }}
            />
          </div>
          <div className={channelCss.saveActions}>
            <button
              type="button"
              className={channelCss.buttonPrimary}
              disabled={saving}
              onClick={() => { void handleSave() }}
            >
              {saving ? '保存中…' : editingId === undefined ? '添加分会话规则' : '更新分会话规则'}
            </button>
          </div>
        </div>

        {formError !== null && (
          <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
            <span>{formError}</span>
          </div>
        )}
      </div>
    </section>
  )
}
