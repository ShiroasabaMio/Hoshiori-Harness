import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelOption, OneBotApiClient, ProviderOption } from '../channels/onebot-api.ts'
import type { XingyaoMemorySettings, XingyaoMemorySettingsInput } from './xingyao-api.ts'
import { MemoryRagSection } from './MemoryRagSection.tsx'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'

export interface MemorySettingsPanelProps {
  settings: XingyaoMemorySettings | null
  loading: boolean
  saving: boolean
  onebotApi?: OneBotApiClient | undefined
  onSave: (input: XingyaoMemorySettingsInput) => Promise<boolean>
}

type MemorySettingsSection = 'overview' | 'hippocampus' | 'compaction' | 'group' | 'rag'

const NAV_ITEMS: readonly { id: MemorySettingsSection; label: string }[] = [
  { id: 'overview', label: '总览与预设' },
  { id: 'hippocampus', label: '海马体整理' },
  { id: 'compaction', label: '上下文压缩' },
  { id: 'group', label: '群聊记忆边界' },
  { id: 'rag', label: '语义向量 RAG' },
]

interface DraftState {
  consolidationEnabled: boolean
  consolidationProvider: string
  consolidationModel: string
  idleConsolidationMinutes: string
  minTurnsToConsolidate: string
  obsidianWriteBack: boolean
  relationEpisodicTtlDays: string
  compactionMaxThresholdTokens: string
  compactionRetainTokens: string
  compactionSummaryStyle: 'companion' | 'coding'
  compactionProvider: string
  compactionModel: string
  groupBufferMaxMessages: string
  groupBufferWindowMinutes: string
}

function toDraft(settings: XingyaoMemorySettings): DraftState {
  return {
    consolidationEnabled: settings.consolidationEnabled,
    consolidationProvider: settings.consolidationProvider,
    consolidationModel: settings.consolidationModel,
    idleConsolidationMinutes: String(settings.idleConsolidationMinutes),
    minTurnsToConsolidate: String(settings.minTurnsToConsolidate),
    obsidianWriteBack: settings.obsidianWriteBack,
    relationEpisodicTtlDays: String(settings.relationEpisodicTtlDays),
    compactionMaxThresholdTokens: String(settings.compactionMaxThresholdTokens),
    compactionRetainTokens: String(settings.compactionRetainTokens),
    compactionSummaryStyle: settings.compactionSummaryStyle,
    compactionProvider: settings.compactionProvider,
    compactionModel: settings.compactionModel,
    groupBufferMaxMessages: String(settings.groupBufferMaxMessages),
    groupBufferWindowMinutes: String(settings.groupBufferWindowMinutes),
  }
}

function parseIntInRange(raw: string, min: number, max: number, label: string): number | string {
  const num = Number(raw.trim())
  if (!Number.isInteger(num) || num < min || num > max) {
    return `${label}必须是 ${min} 到 ${max} 之间的整数。`
  }
  return num
}

/**
 * Companion-style workbench with a sticky left directory and single-focus
 * right stage for Xingyao hippocampus consolidation, compaction, and group TTL.
 */
export function MemorySettingsPanel({
  settings,
  loading,
  saving,
  onebotApi,
  onSave,
}: MemorySettingsPanelProps) {
  const [section, setSection] = useState<MemorySettingsSection>('overview')
  const [draft, setDraft] = useState<DraftState | null>(() => (settings ? toDraft(settings) : null))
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
      for (const provider of res.data.providers) {
        void loadModelsFor(provider.id)
      }
    })
    return () => { active = false }
  }, [onebotApi, loadModelsFor])

  useEffect(() => {
    if (settings !== null) setDraft(toDraft(settings))
  }, [settings])

  const consolidationProviderKey = draft?.consolidationProvider.trim() ?? ''
  const compactionProviderKey = draft?.compactionProvider.trim() ?? ''

  useEffect(() => {
    if (consolidationProviderKey.length > 0 && modelsByProvider[consolidationProviderKey] === undefined) {
      void loadModelsFor(consolidationProviderKey)
    }
  }, [consolidationProviderKey, modelsByProvider, loadModelsFor])

  useEffect(() => {
    if (compactionProviderKey.length > 0 && modelsByProvider[compactionProviderKey] === undefined) {
      void loadModelsFor(compactionProviderKey)
    }
  }, [compactionProviderKey, modelsByProvider, loadModelsFor])

  if (loading && draft === null) {
    return <p className={css.runtimeNotice} role="status">正在读取上下文与记忆整理设置…</p>
  }

  if (draft === null) {
    return <p className={css.runtimeNotice}>当前运行环境未启用星瑶记忆设置接口。</p>
  }

  const updateField = <K extends keyof DraftState>(key: K, value: DraftState[K]): void => {
    setFormError(null)
    setDraft(prev => prev === null ? null : { ...prev, [key]: value })
  }

  const applyFlashPreset = (): void => {
    setFormError(null)
    setDraft(prev => prev === null ? null : {
      ...prev,
      consolidationEnabled: true,
      consolidationProvider: 'deepseek-account',
      consolidationModel: 'deepseek-flash',
      idleConsolidationMinutes: '15',
      minTurnsToConsolidate: '2',
      compactionMaxThresholdTokens: '32000',
      compactionRetainTokens: '10000',
      compactionSummaryStyle: 'companion',
      compactionProvider: 'deepseek-account',
      compactionModel: 'deepseek-flash',
      relationEpisodicTtlDays: '30',
      groupBufferMaxMessages: '40',
      groupBufferWindowMinutes: '30',
    })
  }

  const handleReset = (): void => {
    setFormError(null)
    if (settings !== null) setDraft(toDraft(settings))
  }

  const handleSubmit = async (): Promise<void> => {
    const idleMinutes = parseIntInRange(draft.idleConsolidationMinutes, 0, 240, '安静触发整理分钟数')
    if (typeof idleMinutes === 'string') { setFormError(idleMinutes); return }
    const minTurns = parseIntInRange(draft.minTurnsToConsolidate, 1, 20, '最少对话轮数')
    if (typeof minTurns === 'string') { setFormError(minTurns); return }
    const ttlDays = parseIntInRange(draft.relationEpisodicTtlDays, 0, 365, '群聊近况有效期')
    if (typeof ttlDays === 'string') { setFormError(ttlDays); return }
    const maxThreshold = parseIntInRange(draft.compactionMaxThresholdTokens, 4000, 500000, '压缩触发上限')
    if (typeof maxThreshold === 'string') { setFormError(maxThreshold); return }
    const retainTokens = parseIntInRange(draft.compactionRetainTokens, 1000, 128000, '保留最近对话预算')
    if (typeof retainTokens === 'string') { setFormError(retainTokens); return }
    if (retainTokens >= maxThreshold) {
      setFormError('保留最近对话的 Token 预算必须小于触发压缩的上限。')
      return
    }
    const maxMessages = parseIntInRange(draft.groupBufferMaxMessages, 5, 100, '单群滑动窗口条数')
    if (typeof maxMessages === 'string') { setFormError(maxMessages); return }
    const windowMinutes = parseIntInRange(draft.groupBufferWindowMinutes, 5, 240, '群聊滑动时间窗口')
    if (typeof windowMinutes === 'string') { setFormError(windowMinutes); return }

    const cProv = draft.consolidationProvider.trim()
    const cModel = draft.consolidationModel.trim()
    if ((cProv.length > 0) !== (cModel.length > 0)) {
      setFormError('后台整理模型的 Provider 与 Model 需要成对填写，或同时留空。')
      return
    }
    const sProv = draft.compactionProvider.trim()
    const sModel = draft.compactionModel.trim()
    if ((sProv.length > 0) !== (sModel.length > 0)) {
      setFormError('摘要专用模型的 Provider 与 Model 需要成对填写，或同时留空。')
      return
    }

    setFormError(null)
    await onSave({
      consolidationEnabled: draft.consolidationEnabled,
      consolidationProvider: cProv,
      consolidationModel: cModel,
      idleConsolidationMinutes: idleMinutes,
      minTurnsToConsolidate: minTurns,
      obsidianWriteBack: draft.obsidianWriteBack,
      relationEpisodicTtlDays: ttlDays,
      compactionMaxThresholdTokens: maxThreshold,
      compactionRetainTokens: retainTokens,
      compactionSummaryStyle: draft.compactionSummaryStyle,
      compactionProvider: sProv,
      compactionModel: sModel,
      groupBufferMaxMessages: maxMessages,
      groupBufferWindowMinutes: windowMinutes,
    })
  }

  const isDirty = settings !== null && JSON.stringify(draft) !== JSON.stringify(toDraft(settings))
  const hasConsolidationModel = draft.consolidationEnabled
    && draft.consolidationProvider.trim().length > 0
    && draft.consolidationModel.trim().length > 0
  const hasCompactionModel = draft.compactionProvider.trim().length > 0
    && draft.compactionModel.trim().length > 0
  const obsidianReady = Boolean(settings?.obsidianDir) && draft.obsidianWriteBack

  const handleSelectModelProvider = (
    providerKey: 'consolidationProvider' | 'compactionProvider',
    modelKey: 'consolidationModel' | 'compactionModel',
    nextProvider: string,
  ): void => {
    setFormError(null)
    if (nextProvider.length === 0) {
      setDraft(prev => prev === null ? null : { ...prev, [providerKey]: '', [modelKey]: '' })
      return
    }
    const cached = modelsByProvider[nextProvider]
    setDraft(prev => prev === null ? null : {
      ...prev,
      [providerKey]: nextProvider,
      [modelKey]: cached?.[0]?.id ?? '',
    })
    if (cached === undefined) {
      void loadModelsFor(nextProvider).then((loaded) => {
        if (loaded.length === 0) return
        setDraft((prev) => {
          if (prev === null || prev[providerKey] !== nextProvider || prev[modelKey].trim().length > 0) return prev
          return { ...prev, [modelKey]: loaded[0]?.id ?? '' }
        })
      })
    }
  }

  const renderProviderSelect = (
    id: string,
    value: string,
    emptyLabel: string,
    disabledField: boolean,
    onSelect: (nextProvider: string) => void,
  ) => {
    if (providers.length === 0) {
      return (
        <input
          id={id}
          className={channelCss.input}
          disabled={disabledField}
          value={value}
          placeholder="例如 deepseek-account"
          onChange={(e) => { onSelect(e.target.value) }}
        />
      )
    }
    const hasCurrent = value.length > 0 && providers.some(p => p.id === value)
    return (
      <select
        id={id}
        className={channelCss.select}
        disabled={disabledField}
        value={value}
        onChange={(e) => { onSelect(e.target.value) }}
      >
        <option value="">{emptyLabel}</option>
        {value.length > 0 && !hasCurrent && (
          <option value={value}>{value}（当前配置）</option>
        )}
        {providers.map(provider => (
          <option key={provider.id} value={provider.id}>
            {provider.name} ({provider.id})
          </option>
        ))}
      </select>
    )
  }

  const renderModelSelect = (
    id: string,
    providerValue: string,
    modelValue: string,
    disabledField: boolean,
    onSelect: (nextModel: string) => void,
  ) => {
    const trimmedProvider = providerValue.trim()
    const list = modelsByProvider[trimmedProvider]
    const isLoading = loadingProviders[trimmedProvider] === true

    if (providers.length === 0 || (trimmedProvider.length > 0 && list !== undefined && list.length === 0 && !isLoading)) {
      return (
        <input
          id={id}
          className={channelCss.input}
          disabled={disabledField || trimmedProvider.length === 0}
          value={modelValue}
          placeholder={trimmedProvider.length === 0 ? '请先在左侧选择 Provider' : '输入模型 ID，如 deepseek-flash'}
          onChange={(e) => { onSelect(e.target.value) }}
        />
      )
    }

    const options = list ?? []
    const hasCurrent = modelValue.length > 0 && options.some(m => m.id === modelValue)
    return (
      <select
        id={id}
        className={channelCss.select}
        disabled={disabledField || trimmedProvider.length === 0 || isLoading}
        value={modelValue}
        onChange={(e) => { onSelect(e.target.value) }}
      >
        <option value="">
          {trimmedProvider.length === 0
            ? '请先在左侧选择 Provider'
            : isLoading
              ? '正在加载模型列表…'
              : '请选择模型'}
        </option>
        {modelValue.length > 0 && !hasCurrent && (
          <option value={modelValue}>{modelValue}（当前配置）</option>
        )}
        {options.map(model => (
          <option key={model.id} value={model.id}>
            {model.name !== model.id ? `${model.name} (${model.id})` : model.id}
          </option>
        ))}
      </select>
    )
  }

  const jumpTo = (id: MemorySettingsSection): void => {
    setSection(id)
    document.getElementById(`mem-sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className={channelCss.workbenchMain}>
      {/* Top Sticky Directory */}
      <nav className={channelCss.topTocBar} aria-label="记忆与压缩目录">
        {NAV_ITEMS.map(item => (
          <button
            key={item.id}
            type="button"
            className={clsx(
              channelCss.topTocBtn,
              section === item.id && channelCss.topTocBtnActive,
            )}
            onClick={() => { jumpTo(item.id) }}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {/* Section: Overview & KPIs */}
      <div id="mem-sec-overview" className={clsx(channelCss.workbenchMain, channelCss.anchorTarget)}>
        <div className={channelCss.pageHead}>
          <div>
            <h2 className={channelCss.pageHeadTitle}>记忆与压缩总览</h2>
            <p className={channelCss.cardDescription}>
              一眼查看当前压缩阈值、海马体整理模型与 Obsidian 同步链路状态。
            </p>
          </div>
          <span className={clsx(channelCss.badge, channelCss.badgeSuccess)}>
            <span className={channelCss.badgeDot} />
            热生效已就绪
          </span>
        </div>

        <div className={channelCss.kpiGrid}>
          <div className={channelCss.kpiCard}>
            <span className={channelCss.kpiTag}>COMPACT / 01</span>
            <span className={channelCss.kpiValue}>{Number(draft.compactionMaxThresholdTokens).toLocaleString()}</span>
            <span className={channelCss.kpiSub}>触发上限（保留 {Number(draft.compactionRetainTokens).toLocaleString()} Token）</span>
          </div>
          <div className={channelCss.kpiCard}>
            <span className={channelCss.kpiTag}>MEMORY / 02</span>
            <span className={channelCss.kpiValue}>
              {draft.consolidationEnabled ? (draft.consolidationModel.trim() || '显式规则') : '已关闭'}
            </span>
            <span className={channelCss.kpiSub}>安静 {draft.idleConsolidationMinutes} 分钟自动整理</span>
          </div>
          <div className={channelCss.kpiCard}>
            <span className={channelCss.kpiTag}>GROUP / 03</span>
            <span className={channelCss.kpiValue}>
              {draft.relationEpisodicTtlDays === '0' ? '永久' : `${draft.relationEpisodicTtlDays} 天`}
            </span>
            <span className={channelCss.kpiSub}>群聊近况 TTL · 严禁读取 owner 记忆</span>
          </div>
        </div>

        <section className={channelCss.card} aria-label="记忆处理管线">
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <h3 className={channelCss.cardTitle}>实时记忆处理管线</h3>
              <p className={channelCss.cardDescription}>绿色指示灯表示该环节已开启并就绪</p>
            </div>
          </div>
          <div className={channelCss.flowStrip}>
            <div className={clsx(channelCss.flowNode, channelCss.flowNodeActive)}>
              <div className={channelCss.flowNodeTop}>
                <span>1. 对话流入</span>
                <span className={clsx(channelCss.flowLed, channelCss.flowLedOn)} />
              </div>
              <span className={channelCss.flowNodeSub}>桌面 + QQ 统一上下文</span>
            </div>
            <div className={clsx(channelCss.flowNode, channelCss.flowNodeActive)}>
              <div className={channelCss.flowNodeTop}>
                <span>2. 自动压缩</span>
                <span className={clsx(channelCss.flowLed, channelCss.flowLedOn)} />
              </div>
              <span className={channelCss.flowNodeSub}>
                {hasCompactionModel ? draft.compactionModel : '跟随主对话模型'}
              </span>
            </div>
            <div className={clsx(channelCss.flowNode, hasConsolidationModel && channelCss.flowNodeActive)}>
              <div className={channelCss.flowNodeTop}>
                <span>3. 海马体提炼</span>
                <span className={clsx(channelCss.flowLed, hasConsolidationModel && channelCss.flowLedOn)} />
              </div>
              <span className={channelCss.flowNodeSub}>
                {hasConsolidationModel ? draft.consolidationModel : '未指定小模型'}
              </span>
            </div>
            <div className={clsx(channelCss.flowNode, obsidianReady && channelCss.flowNodeActive)}>
              <div className={channelCss.flowNodeTop}>
                <span>4. Obsidian 写库</span>
                <span className={clsx(channelCss.flowLed, obsidianReady && channelCss.flowLedOn)} />
              </div>
              <span className={channelCss.flowNodeSub}>
                {obsidianReady ? '自动同步猫猫记忆' : '未开启自动写回'}
              </span>
            </div>
          </div>
        </section>

        <div className={css.presetStrip}>
          <div className={css.presetCopy}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>推荐</span>
              <h3 className={channelCss.cardTitle}>一键应用 DeepSeek Flash 后台方案</h3>
            </div>
            <p className={channelCss.cardDescription}>
              自动填好 deepseek-account / deepseek-flash + 32K 压缩 / 10K 保留 + 星瑶陪伴态前情提要
            </p>
          </div>
          <button
            type="button"
            className={channelCss.buttonSecondary}
            onClick={applyFlashPreset}
            disabled={saving}
          >
            一键填入推荐配置
          </button>
        </div>
      </div>

      {/* Section 01: Hippocampus */}
      <section id="mem-sec-hippocampus" className={clsx(channelCss.card, channelCss.anchorTarget)} aria-label="后台海马体记忆整理">
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>01</span>
              <h3 className={channelCss.cardTitle}>后台海马体整理</h3>
            </div>
            <p className={channelCss.cardDescription}>
              在压缩时或对话安静后，自动提炼长期事实、偏好与近况。
            </p>
          </div>
          <Switch
            checked={draft.consolidationEnabled}
            label="启用后台海马体记忆整理"
            disabled={saving}
            onChange={(checked) => { updateField('consolidationEnabled', checked) }}
          />
        </div>

        <div className={channelCss.formGrid}>
          <label className={channelCss.field} htmlFor="xy-consolidation-provider">
            <span className={channelCss.label}>整理模型 Provider</span>
            {renderProviderSelect(
              'xy-consolidation-provider',
              draft.consolidationProvider,
              '不指定（仅显式「记住」规则）',
              saving || !draft.consolidationEnabled,
              (next) => { handleSelectModelProvider('consolidationProvider', 'consolidationModel', next) },
            )}
          </label>
          <label className={channelCss.field} htmlFor="xy-consolidation-model">
            <span className={channelCss.label}>整理模型 Model</span>
            {renderModelSelect(
              'xy-consolidation-model',
              draft.consolidationProvider,
              draft.consolidationModel,
              saving || !draft.consolidationEnabled,
              (next) => { updateField('consolidationModel', next) },
            )}
          </label>
          <label className={channelCss.field} htmlFor="xy-idle-minutes">
            <span className={channelCss.label}>安静触发间隔（分钟，0 关闭定时）</span>
            <input
              id="xy-idle-minutes"
              type="number"
              min={0}
              max={240}
              className={channelCss.input}
              disabled={saving || !draft.consolidationEnabled}
              value={draft.idleConsolidationMinutes}
              onChange={(e) => { updateField('idleConsolidationMinutes', e.target.value) }}
            />
          </label>
          <label className={channelCss.field} htmlFor="xy-min-turns">
            <span className={channelCss.label}>最少积累轮数（1–20）</span>
            <input
              id="xy-min-turns"
              type="number"
              min={1}
              max={20}
              className={channelCss.input}
              disabled={saving || !draft.consolidationEnabled}
              value={draft.minTurnsToConsolidate}
              onChange={(e) => { updateField('minTurnsToConsolidate', e.target.value) }}
            />
          </label>
        </div>

        <div className={channelCss.toggleRow}>
          <div className={channelCss.cardTitleGroup}>
            <span className={channelCss.label}>自动写回 Obsidian 猫猫记忆库</span>
            <span className={channelCss.fieldHint}>
              {settings?.obsidianDir ? settings.obsidianDir : '当前 Profile 未配置 Obsidian 路径'}
            </span>
          </div>
          <Switch
            checked={draft.obsidianWriteBack}
            label="自动同步写入 Obsidian 猫猫记忆库"
            disabled={saving}
            onChange={(checked) => { updateField('obsidianWriteBack', checked) }}
          />
        </div>
      </section>

      {/* Section 02: Compaction */}
      <section id="mem-sec-compaction" className={clsx(channelCss.card, channelCss.anchorTarget)} aria-label="上下文自动压缩与前情提要">
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>02</span>
              <h3 className={channelCss.cardTitle}>上下文压缩与前情提要</h3>
            </div>
            <p className={channelCss.cardDescription}>
              防止大窗口越聊越慢越贵，达到上限自动压缩旧对话并保留最近原话。
            </p>
          </div>
        </div>

        <div className={channelCss.formGrid}>
          <label className={channelCss.field} htmlFor="xy-max-threshold">
            <span className={channelCss.label}>触发压缩上限（Token）</span>
            <input
              id="xy-max-threshold"
              type="number"
              min={4000}
              max={500000}
              step={1000}
              className={channelCss.input}
              disabled={saving}
              value={draft.compactionMaxThresholdTokens}
              onChange={(e) => { updateField('compactionMaxThresholdTokens', e.target.value) }}
            />
          </label>
          <label className={channelCss.field} htmlFor="xy-retain-tokens">
            <span className={channelCss.label}>保留最近原话（Token）</span>
            <input
              id="xy-retain-tokens"
              type="number"
              min={1000}
              max={128000}
              step={1000}
              className={channelCss.input}
              disabled={saving}
              value={draft.compactionRetainTokens}
              onChange={(e) => { updateField('compactionRetainTokens', e.target.value) }}
            />
          </label>
          <label className={channelCss.field} htmlFor="xy-summary-style">
            <span className={channelCss.label}>前情提要风格</span>
            <select
              id="xy-summary-style"
              className={channelCss.select}
              disabled={saving}
              value={draft.compactionSummaryStyle}
              onChange={(e) => {
                updateField('compactionSummaryStyle', e.target.value === 'coding' ? 'coding' : 'companion')
              }}
            >
              <option value="companion">星瑶陪伴态（中文 · 保留氛围与约定）</option>
              <option value="coding">工程交接报告（英文 · 保留路径与报错）</option>
            </select>
          </label>
          <label className={channelCss.field} htmlFor="xy-compaction-provider">
            <span className={channelCss.label}>摘要专用模型 Provider（可选）</span>
            {renderProviderSelect(
              'xy-compaction-provider',
              draft.compactionProvider,
              '沿用当前主对话模型',
              saving,
              (next) => { handleSelectModelProvider('compactionProvider', 'compactionModel', next) },
            )}
          </label>
          <label className={channelCss.field} htmlFor="xy-compaction-model">
            <span className={channelCss.label}>摘要专用模型 Model</span>
            {renderModelSelect(
              'xy-compaction-model',
              draft.compactionProvider,
              draft.compactionModel,
              saving,
              (next) => { updateField('compactionModel', next) },
            )}
          </label>
        </div>
      </section>

      {/* Section 03: Group */}
      <section id="mem-sec-group" className={clsx(channelCss.card, channelCss.anchorTarget)} aria-label="群聊记忆边界与滑动缓冲">
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>03</span>
              <h3 className={channelCss.cardTitle}>群聊记忆边界与缓冲</h3>
            </div>
            <p className={channelCss.cardDescription}>
              群聊强制隔离到独立作用域，主人的私聊与 Obsidian 私有记忆永不进入群聊。
            </p>
          </div>
        </div>

        <div className={css.formGridThree}>
          <label className={channelCss.field} htmlFor="xy-relation-ttl">
            <span className={channelCss.label}>近况有效期（天，0 不过期）</span>
            <input
              id="xy-relation-ttl"
              type="number"
              min={0}
              max={365}
              className={channelCss.input}
              disabled={saving}
              value={draft.relationEpisodicTtlDays}
              onChange={(e) => { updateField('relationEpisodicTtlDays', e.target.value) }}
            />
          </label>
          <label className={channelCss.field} htmlFor="xy-group-max-msgs">
            <span className={channelCss.label}>滑动上下文条数（5–100）</span>
            <input
              id="xy-group-max-msgs"
              type="number"
              min={5}
              max={100}
              className={channelCss.input}
              disabled={saving}
              value={draft.groupBufferMaxMessages}
              onChange={(e) => { updateField('groupBufferMaxMessages', e.target.value) }}
            />
          </label>
          <label className={channelCss.field} htmlFor="xy-group-window-min">
            <span className={channelCss.label}>滑动时间窗口（分钟）</span>
            <input
              id="xy-group-window-min"
              type="number"
              min={5}
              max={240}
              className={channelCss.input}
              disabled={saving}
              value={draft.groupBufferWindowMinutes}
              onChange={(e) => { updateField('groupBufferWindowMinutes', e.target.value) }}
            />
          </label>
        </div>
      </section>

      {formError !== null && (
        <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
          {formError}
        </div>
      )}

      <div className={channelCss.saveBar}>
        <span className={channelCss.saveStatusText}>
          {isDirty ? '有未保存的更改 · 保存后立即热生效' : '设置已同步'}
        </span>
        <div className={channelCss.saveActions}>
          <button
            type="button"
            className={channelCss.buttonSecondary}
            onClick={handleReset}
            disabled={!isDirty || saving}
          >
            放弃更改
          </button>
          <button
            type="button"
            className={channelCss.buttonPrimary}
            onClick={() => { void handleSubmit() }}
            disabled={saving}
          >
            {saving ? '保存中…' : '保存并立即生效'}
          </button>
        </div>
      </div>

      <div id="xy-mem-rag" className={channelCss.anchorTarget}>
        <MemoryRagSection />
      </div>
    </div>
  )
}
