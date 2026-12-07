import { useCallback, useEffect, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  DEFAULT_ONEBOT_RHYTHM,
  type ModelOption,
  type OneBotAccessControlConfig,
  type OneBotApiClient,
  type OneBotGroupReplyMode,
  type OneBotRhythmConfig,
  type ProviderOption,
} from './onebot-api.ts'
import css from './CommunicationChannels.module.css'

export interface ChatRhythmPanelProps {
  rhythm: OneBotRhythmConfig | undefined
  accessControl: OneBotAccessControlConfig
  providers?: readonly ProviderOption[]
  api?: OneBotApiClient
  disabled: boolean
  onChangeRhythm: (patch: Partial<OneBotRhythmConfig>) => void
  onChangeAccessControl: (patch: Partial<OneBotAccessControlConfig>) => void
}

function clampInt(raw: string, fallback: number, min: number, max: number): number {
  const num = Number(raw)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.round(num)))
}

function parseList(raw: string): string[] {
  return [...new Set(raw.split(/[,，\s]+/u).map(item => item.trim()).filter(Boolean))]
}

function parseGroupIds(raw: string): string[] {
  return parseList(raw).filter(id => /^[1-9]\d{0,19}$/u.test(id))
}

/**
 * Editorial settings section for QQ chat rhythm (burst debouncing, multi-bubble
 * splitting, multimodal vision) and group chat allowlist & reply gating.
 */
export function ChatRhythmPanel({
  rhythm,
  accessControl,
  providers = [],
  api,
  disabled,
  onChangeRhythm,
  onChangeAccessControl,
}: ChatRhythmPanelProps) {
  const effective = rhythm ?? DEFAULT_ONEBOT_RHYTHM
  const activeMode = effective.groupReplyMode === 'active'
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ModelOption[]>>({})
  const [loadingProviders, setLoadingProviders] = useState<Record<string, boolean>>({})

  const propWakeText = effective.groupWakeNames.join(', ')
  const propGroupIdsText = (accessControl.allowGroupIds ?? []).join(', ')
  const propBotIdsText = (effective.botAccountIds ?? []).join(', ')
  const [wakeText, setWakeText] = useState(propWakeText)
  const [groupIdsText, setGroupIdsText] = useState(propGroupIdsText)
  const [botIdsText, setBotIdsText] = useState(propBotIdsText)

  useEffect(() => {
    setWakeText(prev => (parseList(prev).join(', ') === propWakeText ? prev : propWakeText))
  }, [propWakeText])

  useEffect(() => {
    setGroupIdsText(prev => (parseGroupIds(prev).join(', ') === propGroupIdsText ? prev : propGroupIdsText))
  }, [propGroupIdsText])

  useEffect(() => {
    setBotIdsText(prev => (parseGroupIds(prev).join(', ') === propBotIdsText ? prev : propBotIdsText))
  }, [propBotIdsText])

  const loadModelsFor = useCallback(async (providerId: string): Promise<ModelOption[]> => {
    if (api === undefined || providerId.trim().length === 0) return []
    setLoadingProviders(prev => ({ ...prev, [providerId]: true }))
    try {
      const res = await api.getModels(providerId)
      if (!res.ok) {
        setModelsByProvider(prev => ({ ...prev, [providerId]: [] }))
        return []
      }
      setModelsByProvider(prev => ({ ...prev, [providerId]: res.data.models }))
      return res.data.models
    } finally {
      setLoadingProviders(prev => ({ ...prev, [providerId]: false }))
    }
  }, [api])

  useEffect(() => {
    if (api === undefined || providers.length === 0) return
    for (const provider of providers) {
      if (modelsByProvider[provider.id] === undefined && loadingProviders[provider.id] !== true) {
        void loadModelsFor(provider.id)
      }
    }
  }, [api, providers, modelsByProvider, loadingProviders, loadModelsFor])

  const judgeProvider = (effective.groupJudgeProvider ?? '').trim()
  const judgeModel = effective.groupJudgeModel ?? ''
  const judgeModels = modelsByProvider[judgeProvider]
  const judgeLoading = loadingProviders[judgeProvider] === true

  const handleSelectJudgeProvider = (nextProvider: string): void => {
    if (nextProvider.length === 0) {
      onChangeRhythm({ groupJudgeProvider: '', groupJudgeModel: '' })
      return
    }
    const cached = modelsByProvider[nextProvider]
    onChangeRhythm({ groupJudgeProvider: nextProvider, groupJudgeModel: cached?.[0]?.id ?? '' })
    if (cached === undefined) {
      void loadModelsFor(nextProvider).then((loaded) => {
        if (loaded.length > 0) {
          onChangeRhythm({ groupJudgeProvider: nextProvider, groupJudgeModel: loaded[0]?.id ?? '' })
        }
      })
    }
  }

  return (
    <section className={css.card} aria-label="QQ 聊天气质与群聊门控">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>4. QQ 聊天气质与群聊门控</h3>
          <p className={css.cardDescription}>
            控制私聊连发合并、多气泡拆分、图片看图与群聊响应门控。
          </p>
        </div>
      </div>

      {/* Sub-group A: Private & general chat rhythm */}
      <div className={css.subGroupTitle}>私聊与通用节奏</div>

      <div className={css.toggleGrid}>
        <div className={css.toggleRow}>
          <div className={css.cardTitleGroup}>
            <span className={css.label}>语义多气泡拆分</span>
            <span className={css.fieldHint}>长回复拆成 2–3 条发送，代码/列表不拆</span>
          </div>
          <Switch
            checked={effective.bubbleSplitEnabled}
            label="启用语义多气泡拆分"
            disabled={disabled}
            onChange={(checked) => { onChangeRhythm({ bubbleSplitEnabled: checked }) }}
          />
        </div>

        <div className={css.toggleRow}>
          <div className={css.cardTitleGroup}>
            <span className={css.label}>QQ 图片直传看图</span>
            <span className={css.fieldHint}>通过多模态管线直接传给视觉模型</span>
          </div>
          <Switch
            checked={effective.visionEnabled}
            label="启用 QQ 图片多模态直传"
            disabled={disabled}
            onChange={(checked) => { onChangeRhythm({ visionEnabled: checked }) }}
          />
        </div>

        <div className={css.toggleRow}>
          <div className={css.cardTitleGroup}>
            <span className={css.label}>允许主人私聊调用工具</span>
            <span className={css.fieldHint}>开启后可在 QQ 私聊远程查资料/干活；群聊永远禁用</span>
          </div>
          <Switch
            checked={effective.privateToolsEnabled === true}
            label="允许主人私聊调用工具"
            disabled={disabled}
            onChange={(checked) => { onChangeRhythm({ privateToolsEnabled: checked }) }}
          />
        </div>

        <div className={css.toggleRow}>
          <div className={css.cardTitleGroup}>
            <span className={css.label}>群聊回复引用原消息</span>
            <span className={css.fieldHint}>群聊首条气泡自动附带 QQ 引用，上下文更清晰</span>
          </div>
          <Switch
            checked={effective.groupQuoteReplyEnabled ?? true}
            label="启用群聊回复引用原消息"
            disabled={disabled}
            onChange={(checked) => { onChangeRhythm({ groupQuoteReplyEnabled: checked }) }}
          />
        </div>
      </div>

      <div className={css.formGrid}>
        <label className={css.field} htmlFor="ob-bubble-max">
          <span className={css.label}>最多气泡数（1–3）</span>
          <input
            id="ob-bubble-max"
            type="number"
            min={1}
            max={3}
            className={css.input}
            disabled={disabled || !effective.bubbleSplitEnabled}
            value={effective.bubbleMaxCount}
            onChange={(e) => { onChangeRhythm({ bubbleMaxCount: clampInt(e.target.value, 3, 1, 3) }) }}
          />
        </label>

        <label className={css.field} htmlFor="ob-bubble-delay">
          <span className={css.label}>气泡间隔（毫秒）</span>
          <input
            id="ob-bubble-delay"
            type="number"
            min={0}
            max={5000}
            step={100}
            className={css.input}
            disabled={disabled || !effective.bubbleSplitEnabled}
            value={effective.bubbleDelayMs}
            onChange={(e) => { onChangeRhythm({ bubbleDelayMs: clampInt(e.target.value, 400, 0, 5000) }) }}
          />
        </label>

        <label className={css.field} htmlFor="ob-batch-window">
          <span className={css.label}>连发合并窗口（毫秒，0 关闭）</span>
          <input
            id="ob-batch-window"
            type="number"
            min={0}
            max={10000}
            step={100}
            className={css.input}
            disabled={disabled}
            value={effective.privateBatchWindowMs}
            onChange={(e) => { onChangeRhythm({ privateBatchWindowMs: clampInt(e.target.value, 1200, 0, 10000) }) }}
          />
        </label>

        <label className={css.field} htmlFor="ob-batch-max">
          <span className={css.label}>连发最长等待（毫秒）</span>
          <input
            id="ob-batch-max"
            type="number"
            min={0}
            max={30000}
            step={200}
            className={css.input}
            disabled={disabled || effective.privateBatchWindowMs === 0}
            value={effective.privateBatchMaxMs}
            onChange={(e) => { onChangeRhythm({ privateBatchMaxMs: clampInt(e.target.value, 3000, 0, 30000) }) }}
          />
        </label>
      </div>

      <div className={css.divider} />

      {/* Sub-group B: Group chat allowlist & reply gate */}
      <div className={css.subGroupTitle}>群聊白名单与响应门控</div>

      <div className={css.formGrid}>
        <label className={css.field} htmlFor="ob-group-mode">
          <span className={css.label}>群聊响应模式</span>
          <select
            id="ob-group-mode"
            className={css.select}
            disabled={disabled}
            value={effective.groupReplyMode}
            onChange={(e) => {
              const value = e.target.value
              const mode: OneBotGroupReplyMode = value === 'quiet' || value === 'active' ? value : 'mention_only'
              onChangeRhythm({ groupReplyMode: mode })
            }}
          >
            <option value="mention_only">仅 @ 或叫唤醒词回复（推荐）</option>
            <option value="quiet">静默旁听，仅 @星瑶 回复</option>
            <option value="active">主动接话（受冷却与上限保护）</option>
          </select>
        </label>

        <label className={css.field} htmlFor="ob-group-wake">
          <span className={css.label}>唤醒词（逗号分隔）</span>
          <input
            id="ob-group-wake"
            className={css.input}
            disabled={disabled || effective.groupReplyMode === 'quiet'}
            value={wakeText}
            placeholder="星瑶, 小星瑶, xingyao"
            onChange={(e) => {
              const raw = e.target.value
              setWakeText(raw)
              const names = parseList(raw)
              onChangeRhythm({ groupWakeNames: names.length > 0 ? names : ['星瑶'] })
            }}
          />
        </label>

        <label className={`${css.field} ${css.fieldFull}`} htmlFor="ob-group-ids">
          <span className={css.label}>群聊白名单群号（逗号或空格分隔）</span>
          <input
            id="ob-group-ids"
            className={css.input}
            disabled={disabled}
            value={groupIdsText}
            placeholder="例如：711587150, 881867482"
            onChange={(e) => {
              const raw = e.target.value
              setGroupIdsText(raw)
              onChangeAccessControl({ allowGroupIds: parseGroupIds(raw) })
            }}
          />
        </label>

        <label className={css.field} htmlFor="ob-group-cooldown">
          <span className={css.label}>主动接话冷却（秒 · 仅主动模式）</span>
          <input
            id="ob-group-cooldown"
            type="number"
            min={0}
            max={3600}
            className={css.input}
            disabled={disabled || !activeMode}
            value={effective.groupReplyCooldownSec}
            onChange={(e) => { onChangeRhythm({ groupReplyCooldownSec: clampInt(e.target.value, 60, 0, 3600) }) }}
          />
        </label>

        <label className={css.field} htmlFor="ob-group-daily">
          <span className={css.label}>每群每日上限（次 · 仅主动模式）</span>
          <input
            id="ob-group-daily"
            type="number"
            min={0}
            max={500}
            className={css.input}
            disabled={disabled || !activeMode}
            value={effective.groupDailyReplyLimit}
            onChange={(e) => { onChangeRhythm({ groupDailyReplyLimit: clampInt(e.target.value, 30, 0, 500) }) }}
          />
        </label>

        <div className={`${css.field} ${css.fieldFull}`}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span className={css.label}>
              群聊接话活跃度（仅主动模式）· {effective.groupActiveReplyProbability ?? 100}%
            </span>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {[
                { label: '安静潜水 15%', value: 15 },
                { label: '适度搭话 40%', value: 40 },
                { label: '热情活跃 75%', value: 75 },
                { label: '全听裁判 100%', value: 100 },
              ].map(preset => (
                <button
                  key={preset.value}
                  type="button"
                  className={css.button}
                  disabled={disabled || !activeMode}
                  style={{
                    padding: '4px 10px',
                    fontSize: '12px',
                    opacity: (effective.groupActiveReplyProbability ?? 100) === preset.value ? 1 : 0.75,
                  }}
                  onClick={() => { onChangeRhythm({ groupActiveReplyProbability: preset.value }) }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <input
            id="ob-group-activity"
            type="range"
            min={0}
            max={100}
            step={5}
            disabled={disabled || !activeMode}
            value={effective.groupActiveReplyProbability ?? 100}
            onChange={(e) => {
              onChangeRhythm({ groupActiveReplyProbability: clampInt(e.target.value, 100, 0, 100) })
            }}
          />
          <span className={css.fieldHint}>
            在主动接话模式下控制星瑶参与群聊插嘴的概率，调低可减少刷屏、只在有意思的话题时偶尔冒泡。
          </span>
        </div>

        <div className={`${css.toggleRow} ${css.fieldFull}`}>
          <div className={css.cardTitleGroup}>
            <span className={css.label}>去百科腔 / 口语化自然重写</span>
            <span className={css.fieldHint}>
              日常 QQ 聊天若滑出分点列表、标题或长篇说教腔（代码块自动豁免），发出前自动改写为简短自然的 QQ 口语。
            </span>
          </div>
          <Switch
            checked={effective.casualRewriteEnabled === true}
            disabled={disabled}
            label="去百科腔口语化重写"
            onChange={(checked) => { onChangeRhythm({ casualRewriteEnabled: checked }) }}
          />
        </div>

        {effective.casualRewriteEnabled === true && (
          <label className={css.field} htmlFor="ob-casual-rewrite-min">
            <span className={css.label}>去百科腔触发字数阈值（60–1000）</span>
            <input
              id="ob-casual-rewrite-min"
              type="number"
              min={60}
              max={1000}
              className={css.input}
              disabled={disabled}
              value={effective.casualRewriteMinChars ?? 140}
              onChange={(e) => {
                onChangeRhythm({ casualRewriteMinChars: clampInt(e.target.value, 140, 60, 1000) })
              }}
            />
          </label>
        )}

        <label className={css.field} htmlFor="ob-judge-provider">
          <span className={css.label}>主动插话判断模型 Provider（可选）</span>
          {providers.length === 0
            ? (
              <input
                id="ob-judge-provider"
                className={css.input}
                disabled={disabled || !activeMode}
                value={effective.groupJudgeProvider ?? ''}
                placeholder="例如 deepseek-account（留空不判）"
                onChange={(e) => { onChangeRhythm({ groupJudgeProvider: e.target.value }) }}
              />
            )
            : (
              <select
                id="ob-judge-provider"
                className={css.select}
                disabled={disabled || !activeMode}
                value={judgeProvider}
                onChange={(e) => { handleSelectJudgeProvider(e.target.value) }}
              >
                <option value="">不启用判断模型（按冷却直接接话）</option>
                {judgeProvider.length > 0 && !providers.some(p => p.id === judgeProvider) && (
                  <option value={judgeProvider}>{judgeProvider}（当前配置）</option>
                )}
                {providers.map(provider => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name} ({provider.id})
                  </option>
                ))}
              </select>
            )}
        </label>

        <label className={css.field} htmlFor="ob-judge-model">
          <span className={css.label}>主动插话判断模型 Model（可选）</span>
          {providers.length === 0 || (judgeProvider.length > 0 && judgeModels !== undefined && judgeModels.length === 0 && !judgeLoading)
            ? (
              <input
                id="ob-judge-model"
                className={css.input}
                disabled={disabled || !activeMode || judgeProvider.length === 0}
                value={judgeModel}
                placeholder={judgeProvider.length === 0 ? '请先选择 Provider' : '输入模型 ID，如 deepseek-flash'}
                onChange={(e) => { onChangeRhythm({ groupJudgeModel: e.target.value }) }}
              />
            )
            : (
              <select
                id="ob-judge-model"
                className={css.select}
                disabled={disabled || !activeMode || judgeProvider.length === 0 || judgeLoading}
                value={judgeModel}
                onChange={(e) => { onChangeRhythm({ groupJudgeModel: e.target.value }) }}
              >
                <option value="">
                  {judgeProvider.length === 0
                    ? '请先选择 Provider'
                    : judgeLoading
                      ? '正在加载模型列表…'
                      : '请选择模型'}
                </option>
                {judgeModel.length > 0 && !(judgeModels ?? []).some(m => m.id === judgeModel) && (
                  <option value={judgeModel}>{judgeModel}（当前配置）</option>
                )}
                {(judgeModels ?? []).map(model => (
                  <option key={model.id} value={model.id}>
                    {model.name !== model.id ? `${model.name} (${model.id})` : model.id}
                  </option>
                ))}
              </select>
            )}
        </label>

        <div className={`${css.toggleRow} ${css.fieldFull}`}>
          <div className={css.cardTitleGroup}>
            <span className={css.label}>防 Bot 互刷惰性守卫</span>
            <span className={css.fieldHint}>对下方标记的机器人 QQ 号最多连续回 2 次，之后静默 10 分钟</span>
          </div>
          <Switch
            checked={effective.botGuardEnabled ?? true}
            label="启用防 Bot 互刷惰性守卫"
            disabled={disabled}
            onChange={(checked) => { onChangeRhythm({ botGuardEnabled: checked }) }}
          />
        </div>

        <label className={`${css.field} ${css.fieldFull}`} htmlFor="ob-bot-ids">
          <span className={css.label}>群内其他机器人 QQ 号（逗号或空格分隔）</span>
          <input
            id="ob-bot-ids"
            className={css.input}
            disabled={disabled || !(effective.botGuardEnabled ?? true)}
            value={botIdsText}
            placeholder="例如：2854196310, 3889001234"
            onChange={(e) => {
              const raw = e.target.value
              setBotIdsText(raw)
              onChangeRhythm({ botAccountIds: parseGroupIds(raw) })
            }}
          />
        </label>
      </div>
    </section>
  )
}
