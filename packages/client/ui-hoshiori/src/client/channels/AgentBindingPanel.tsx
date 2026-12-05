import clsx from 'clsx'
import { IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  ModelOption,
  OneBotAgentBindingConfig,
  PresetOption,
  ProfileOption,
  ProviderOption,
} from './onebot-api.ts'
import css from './CommunicationChannels.module.css'

export interface AgentBindingPanelProps {
  binding: OneBotAgentBindingConfig
  profiles: readonly ProfileOption[]
  presets: readonly PresetOption[]
  providers: readonly ProviderOption[]
  models: readonly ModelOption[]
  loadingModels: boolean
  checkingDir: boolean
  dirCheckResult: { ok: boolean; message: string } | null
  fieldErrors: Readonly<Record<string, string>>
  disabled: boolean
  onChangeBinding: (patch: Partial<OneBotAgentBindingConfig>) => void
  onSelectProvider: (providerId: string | null) => void
  onCheckWorkingDirectory: () => void
}

/**
 * Agent Binding panel.
 * All Profile, Preset, Provider, and Model options are populated strictly from backend APIs.
 */
export function AgentBindingPanel({
  binding,
  profiles,
  presets,
  providers,
  models,
  loadingModels,
  checkingDir,
  dirCheckResult,
  fieldErrors,
  disabled,
  onChangeBinding,
  onSelectProvider,
  onCheckWorkingDirectory,
}: AgentBindingPanelProps) {
  return (
    <section className={css.card} aria-label="Agent 绑定配置">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>Agent 绑定（Agent Binding）</h3>
          <p className={css.cardDescription}>
            指定收到 QQ 消息后交由哪个 Profile、Preset、模型与工作目录处理。全部选项来自宿主实时目录。
          </p>
        </div>
      </div>

      <div className={css.formGrid}>
        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-profile">DSH Profile</label>
          <select
            id="ho-onebot-profile"
            className={clsx(css.select, css.mono)}
            value={binding.profile}
            disabled
          >
            {profiles.length === 0 && (
              <option value={binding.profile}>{binding.profile}（当前宿主）</option>
            )}
            {profiles.map(profile => (
              <option key={profile.id} value={profile.id} disabled={!profile.editable}>
                {profile.id}{profile.active ? '（当前运行）' : '（只读）'}
              </option>
            ))}
          </select>
          <p className={css.fieldHint}>仅当前运行的 Profile 可写；切换 Profile 请通过 DSH 启动配置完成。</p>
        </div>

        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-preset">Agent Preset</label>
          <select
            id="ho-onebot-preset"
            className={clsx(css.select, fieldErrors['agentBinding.preset'] && css.inputError)}
            value={binding.preset ?? ''}
            disabled={disabled}
            onChange={(event) => {
              const val = event.target.value
              onChangeBinding({ preset: val.length > 0 ? val : null })
            }}
          >
            <option value="">请选择 Agent Preset…</option>
            {presets.map(preset => (
              <option key={preset.id} value={preset.id} disabled={!preset.available}>
                {preset.name}{!preset.available ? '（当前不可用）' : ''}
              </option>
            ))}
          </select>
          {fieldErrors['agentBinding.preset']
            ? <p className={css.fieldError}>{fieldErrors['agentBinding.preset']}</p>
            : <p className={css.fieldHint}>仅可选择当前 Profile 中处于可用状态的 Preset。</p>}
        </div>

        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-provider">模型 Provider</label>
          <select
            id="ho-onebot-provider"
            className={clsx(css.select, fieldErrors['agentBinding.provider'] && css.inputError)}
            value={binding.provider ?? ''}
            disabled={disabled}
            onChange={(event) => {
              const val = event.target.value
              onSelectProvider(val.length > 0 ? val : null)
            }}
          >
            <option value="">请选择 Provider…</option>
            {providers.map(provider => (
              <option key={provider.id} value={provider.id}>
                {provider.name} ({provider.id})
              </option>
            ))}
          </select>
          {fieldErrors['agentBinding.provider'] && (
            <p className={css.fieldError}>{fieldErrors['agentBinding.provider']}</p>
          )}
        </div>

        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-model">模型 Model</label>
          <select
            id="ho-onebot-model"
            className={clsx(css.select, css.mono, fieldErrors['agentBinding.model'] && css.inputError)}
            value={binding.model ?? ''}
            disabled={disabled || !binding.provider || loadingModels}
            onChange={(event) => {
              const val = event.target.value
              onChangeBinding({ model: val.length > 0 ? val : null })
            }}
          >
            <option value="">
              {!binding.provider
                ? '请先选择 Provider'
                : loadingModels
                  ? '正在加载模型列表…'
                  : '请选择支持文本输入的模型…'}
            </option>
            {models.map(model => (
              <option key={model.id} value={model.id} disabled={!model.acceptsText}>
                {model.name}{!model.acceptsText ? '（不支持文本输入）' : ''}
              </option>
            ))}
          </select>
          {fieldErrors['agentBinding.model']
            ? <p className={css.fieldError}>{fieldErrors['agentBinding.model']}</p>
            : <p className={css.fieldHint}>模型列表实时来自所选 Provider，不支持文本输入的模型已自动禁用。</p>}
        </div>

        <div className={clsx(css.field, css.fieldFull)}>
          <label className={css.label} htmlFor="ho-onebot-workdir">Working Directory（宿主绝对路径）</label>
          <div className={css.inputRow}>
            <input
              id="ho-onebot-workdir"
              type="text"
              className={clsx(css.input, css.mono, fieldErrors['agentBinding.workingDirectory'] && css.inputError)}
              value={binding.workingDirectory ?? ''}
              placeholder="例如 E:/Hoshiori-QQ 或 /home/user/hoshiori-qq"
              disabled={disabled}
              onChange={(event) => {
                const val = event.target.value
                onChangeBinding({ workingDirectory: val.length > 0 ? val : null })
              }}
            />
            <button
              type="button"
              className={css.buttonSecondary}
              disabled={disabled || checkingDir || !binding.workingDirectory || binding.workingDirectory.trim().length === 0}
              onClick={onCheckWorkingDirectory}
            >
              <IconCheckOutlineRegular size={14} />
              <span>{checkingDir ? '检查中…' : '检查目录'}</span>
            </button>
          </div>
          {fieldErrors['agentBinding.workingDirectory']
            ? <p className={css.fieldError}>{fieldErrors['agentBinding.workingDirectory']}</p>
            : dirCheckResult !== null
              ? <p className={dirCheckResult.ok ? css.fieldHint : css.fieldError}>{dirCheckResult.message}</p>
              : <p className={css.fieldHint}>必须指向宿主机器上已存在的绝对目录，保存前可点击“检查目录”核验。</p>}
        </div>
      </div>
    </section>
  )
}
