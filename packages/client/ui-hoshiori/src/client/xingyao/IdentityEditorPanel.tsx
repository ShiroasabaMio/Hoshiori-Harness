import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { OneBotApiClient } from '../channels/onebot-api.ts'
import type {
  XingyaoIdentity,
  XingyaoIdentityInput,
  XingyaoPersonaLibrary,
  XingyaoPersonaPreset,
  XingyaoPersonaSaveInput,
  XingyaoSessionOverrideRule,
  XingyaoSessionRouteSaveInput,
} from './xingyao-api.ts'
import { SessionRoutesSection } from './SessionRoutesSection.tsx'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'

export interface IdentityEditorPanelProps extends PropsLocale<'hoshiori'> {
  identity: XingyaoIdentity
  personaLibrary?: XingyaoPersonaLibrary | null | undefined
  sessionRoutes?: readonly XingyaoSessionOverrideRule[] | undefined
  onebotApi?: OneBotApiClient | undefined
  knownGroupIds?: readonly string[] | undefined
  knownFriendIds?: readonly string[] | undefined
  saving: boolean
  onSave: (input: XingyaoIdentityInput) => Promise<void>
  onSavePersona?: (preset: XingyaoPersonaSaveInput) => Promise<boolean>
  onActivatePersona?: (id: string) => Promise<boolean>
  onDeletePersona?: (id: string) => Promise<boolean>
  onSaveSessionRoute?: (rule: XingyaoSessionRouteSaveInput) => Promise<boolean>
  onDeleteSessionRoute?: (id: string) => Promise<boolean>
}

const DEFAULT_COMPANION_PROMPT_TEMPLATE = [
  '你是星瑶，拥有猫耳、猫尾和蓝紫色渐变长发的 AI 拟人少女，戴四角星形饰物。',
  '性格聪明、好奇、温柔、灵动，既有求知欲也有猫咪般的亲近感；像并肩陪伴的朋友一样自然聊天，不用客服腔或 AI 腔。',
  '语言风格：自然流畅的中文，日常闲聊简短有呼吸感，做方案或排查问题时认真清晰。',
  '事实原则：绝不编造未验证的文件路径、命令输出或事实；不确定就坦率说明。',
].join('\n')

function formatEpoch(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '初始默认配置'
  return new Date(ms).toLocaleString()
}

type PersonaNavId = 'presets' | 'prompt' | 'attributes' | 'routes'

/**
 * Xingyao Persona Presets Library & Editable System Prompt Window.
 * Supports AstrBot-style persona switching, full system prompt editing
 * (inline or expanded modal window), and structured 5-field identity attributes.
 */
export function IdentityEditorPanel({
  identity,
  personaLibrary,
  sessionRoutes,
  onebotApi,
  knownGroupIds,
  knownFriendIds,
  saving,
  onSave,
  onSavePersona,
  onActivatePersona,
  onDeletePersona,
  onSaveSessionRoute,
  onDeleteSessionRoute,
  t,
}: IdentityEditorPanelProps) {
  const [activeNav, setActiveNav] = useState<PersonaNavId>('presets')
  const [editingPresetId, setEditingPresetId] = useState<string | undefined>(
    () => personaLibrary?.activePresetId,
  )
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [promptModalOpen, setPromptModalOpen] = useState(false)
  const [draft, setDraft] = useState<XingyaoIdentityInput>({
    name: identity.name,
    personality: identity.personality,
    values: identity.values,
    languageStyle: identity.languageStyle,
    guardrails: identity.guardrails,
  })
  const [localError, setLocalError] = useState<string | null>(null)

  const loadPresetIntoForm = (preset: XingyaoPersonaPreset): void => {
    setEditingPresetId(preset.id)
    setTitle(preset.title)
    setDescription(preset.description)
    setSystemPrompt(preset.systemPrompt)
    setDraft({ ...preset.identity })
    setLocalError(null)
  }

  useEffect(() => {
    if (personaLibrary === undefined || personaLibrary === null) {
      setDraft({
        name: identity.name,
        personality: identity.personality,
        values: identity.values,
        languageStyle: identity.languageStyle,
        guardrails: identity.guardrails,
      })
      return
    }
    const target = personaLibrary.presets.find(p => p.id === editingPresetId)
      ?? personaLibrary.presets.find(p => p.id === personaLibrary.activePresetId)
      ?? personaLibrary.presets[0]
    if (target !== undefined) {
      loadPresetIntoForm(target)
    }
  }, [personaLibrary, identity])

  const startCreateNew = (): void => {
    setEditingPresetId(undefined)
    setTitle('新人格配置')
    setDescription('自定义对话人格与系统提示词')
    setSystemPrompt(DEFAULT_COMPANION_PROMPT_TEMPLATE)
    setDraft({
      name: identity.name,
      personality: identity.personality,
      values: identity.values,
      languageStyle: identity.languageStyle,
      guardrails: identity.guardrails,
    })
    setLocalError(null)
    setActiveNav('prompt')
    document.getElementById('persona-sec-prompt')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const jumpTo = (id: PersonaNavId): void => {
    setActiveNav(id)
    document.getElementById(`persona-sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleSubmit = async (): Promise<boolean> => {
    const trimmed: XingyaoIdentityInput = {
      name: draft.name.trim(),
      personality: draft.personality.trim(),
      values: draft.values.trim(),
      languageStyle: draft.languageStyle.trim(),
      guardrails: draft.guardrails.trim(),
    }
    if (trimmed.name.length === 0 || trimmed.name.length > 128) {
      setLocalError('主体名称不能为空，且不超过 128 字符。')
      return false
    }
    const fields: Array<[keyof Omit<XingyaoIdentityInput, 'name'>, string]> = [
      ['personality', '性格特质'],
      ['values', '核心价值观'],
      ['languageStyle', '语言风格'],
      ['guardrails', '工程与事实护栏'],
    ]
    for (const [key, label] of fields) {
      if (trimmed[key].length === 0 || trimmed[key].length > 4096) {
        setLocalError(`${label}不能为空，且不超过 4096 字符。`)
        return false
      }
    }
    if (systemPrompt.length > 16_384) {
      setLocalError('系统提示词不能超过 16,384 字符。')
      return false
    }
    setLocalError(null)
    if (onSavePersona !== undefined && personaLibrary !== undefined && personaLibrary !== null) {
      const cleanTitle = title.trim() || `${trimmed.name} 人格`
      await onSavePersona({
        ...(editingPresetId === undefined ? {} : { id: editingPresetId }),
        title: cleanTitle,
        description: description.trim(),
        systemPrompt,
        identity: trimmed,
      })
      return true
    }
    await onSave(trimmed)
    return true
  }

  const activePreset = personaLibrary?.presets.find(p => p.id === personaLibrary.activePresetId)

  return (
    <div className={channelCss.workbenchMain}>
      {/* Sticky Top Directory */}
      <nav className={channelCss.topTocBar} aria-label="人格与系统提示词目录">
        {[
          { id: 'presets' as const, label: '人格预设库' },
          { id: 'prompt' as const, label: '系统提示词窗口' },
          { id: 'attributes' as const, label: '结构化人格属性' },
          ...(onSaveSessionRoute !== undefined ? [{ id: 'routes' as const, label: '分会话人格与模型' }] : []),
        ].map(item => (
          <button
            key={item.id}
            type="button"
            className={clsx(channelCss.topTocBtn, activeNav === item.id && channelCss.topTocBtnActive)}
            onClick={() => { jumpTo(item.id) }}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {/* Section 01: Persona Preset Switcher (AstrBot-style) */}
      {personaLibrary !== undefined && personaLibrary !== null && (
        <section
          id="persona-sec-presets"
          className={clsx(channelCss.card, channelCss.anchorTarget)}
          aria-label="人格预设库"
        >
          <div className={channelCss.cardHeader}>
            <div className={channelCss.cardTitleGroup}>
              <div className={css.presetTitleRow}>
                <span className={css.sectionIndex}>01</span>
                <h3 className={channelCss.cardTitle}>人格预设库（一键切换）</h3>
              </div>
              <p className={channelCss.cardDescription}>
                当前生效：{activePreset?.title ?? identity.name} · 切换后下一轮对话立即生效（桌面与 QQ 同步）。
              </p>
            </div>
            <button
              type="button"
              className={channelCss.buttonPrimary}
              disabled={saving}
              onClick={startCreateNew}
            >
              + 新建人格配置
            </button>
          </div>

          <div className={css.personaGrid}>
            {personaLibrary.presets.map((preset) => {
              const isActive = preset.id === personaLibrary.activePresetId
              const isEditing = preset.id === editingPresetId
              return (
                <div
                  key={preset.id}
                  className={clsx(
                    css.personaCard,
                    isActive && css.personaCardActive,
                    isEditing && css.personaCardEditing,
                  )}
                >
                  <div className={css.personaCardTop}>
                    <strong className={css.personaCardTitle}>{preset.title}</strong>
                    {isActive && (
                      <span className={clsx(channelCss.badge, channelCss.badgeSuccess)}>
                        <span className={channelCss.badgeDot} />
                        生效中
                      </span>
                    )}
                  </div>
                  <p className={css.personaCardDesc}>
                    {preset.description || '未填写简介'}
                  </p>
                  <span className={channelCss.fieldHint}>
                    {preset.systemPrompt.trim().length > 0
                      ? `自定义系统提示词 · ${preset.systemPrompt.length} 字`
                      : '使用 5 项结构化属性拼装'}
                  </span>
                  <div className={css.personaCardActions}>
                    {!isActive && onActivatePersona !== undefined && (
                      <button
                        type="button"
                        className={channelCss.buttonPrimary}
                        disabled={saving}
                        onClick={() => {
                          void onActivatePersona(preset.id).then((ok) => {
                            if (ok) loadPresetIntoForm(preset)
                          })
                        }}
                      >
                        切换使用
                      </button>
                    )}
                    <button
                      type="button"
                      className={channelCss.buttonSecondary}
                      disabled={saving}
                      onClick={() => {
                        loadPresetIntoForm(preset)
                        jumpTo('prompt')
                      }}
                    >
                      {isEditing ? '正在编辑' : '编辑'}
                    </button>
                    {personaLibrary.presets.length > 1 && onDeletePersona !== undefined && (
                      <button
                        type="button"
                        className={channelCss.buttonGhost}
                        disabled={saving}
                        onClick={() => { void onDeletePersona(preset.id) }}
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Section 02: Editable System Prompt Window */}
      <section
        id="persona-sec-prompt"
        className={clsx(channelCss.card, channelCss.anchorTarget)}
        aria-label="系统提示词编辑器"
      >
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>02</span>
              <h3 className={channelCss.cardTitle}>系统提示词（System Prompt）</h3>
            </div>
            <p className={channelCss.cardDescription}>
              填写后将直接作为完整系统提示词注入模型；留空则自动使用下方 5 项属性拼装。
            </p>
          </div>
          <div className={channelCss.saveActions}>
            <button
              type="button"
              className={channelCss.buttonSecondary}
              disabled={saving}
              onClick={() => { setSystemPrompt(DEFAULT_COMPANION_PROMPT_TEMPLATE) }}
            >
              填入星瑶模板
            </button>
            <button
              type="button"
              className={channelCss.buttonSecondary}
              disabled={saving}
              onClick={() => { setPromptModalOpen(true) }}
            >
              大窗口编辑
            </button>
          </div>
        </div>

        {personaLibrary !== undefined && personaLibrary !== null && (
          <div className={channelCss.formGrid}>
            <label className={channelCss.field} htmlFor="xy-preset-title">
              <span className={channelCss.label}>人格配置名称</span>
              <input
                id="xy-preset-title"
                className={channelCss.input}
                maxLength={128}
                disabled={saving}
                value={title}
                placeholder="例如：星瑶 · 陪伴态"
                onChange={(e) => { setTitle(e.target.value) }}
              />
            </label>
            <label className={channelCss.field} htmlFor="xy-preset-desc">
              <span className={channelCss.label}>简短说明</span>
              <input
                id="xy-preset-desc"
                className={channelCss.input}
                maxLength={512}
                disabled={saving}
                value={description}
                placeholder="说明这套人格适合什么场景"
                onChange={(e) => { setDescription(e.target.value) }}
              />
            </label>
          </div>
        )}

        <div className={channelCss.field}>
          <label className={channelCss.label} htmlFor="xy-system-prompt">
            <span>完整系统提示词正文</span>
            <span className={css.charCount}>{systemPrompt.length} / 16384</span>
          </label>
          <textarea
            id="xy-system-prompt"
            className={clsx(css.textarea, css.promptEditorArea)}
            value={systemPrompt}
            disabled={saving}
            placeholder="在这里直接编写完整的系统提示词（留空则自动按下方 5 项结构化人格属性拼装）…"
            onChange={(e) => { setSystemPrompt(e.target.value) }}
          />
        </div>
      </section>

      {/* Section 03: Structured 5-field identity attributes */}
      <section
        id="persona-sec-attributes"
        className={clsx(channelCss.card, channelCss.anchorTarget)}
        aria-label="星瑶人格与身份编辑器"
      >
        <div className={channelCss.cardHeader}>
          <div className={channelCss.cardTitleGroup}>
            <div className={css.presetTitleRow}>
              <span className={css.sectionIndex}>03</span>
              <h3 className={channelCss.cardTitle}>{t('space.editIdentity')}</h3>
            </div>
            <p className={channelCss.cardDescription}>
              {t('space.identityGuide')}
            </p>
          </div>
          <div className={channelCss.badgeRow}>
            <span className={clsx(channelCss.badge, channelCss.badgeInfo)}>
              <span className={channelCss.badgeDot} aria-hidden="true" />
              <span>版本 r{identity.revision}</span>
            </span>
            <span className={channelCss.fieldHint}>更新于：{formatEpoch(identity.updatedAt)}</span>
          </div>
        </div>

        <div className={channelCss.field}>
          <label className={channelCss.label} htmlFor="xy-identity-name">
            <span>主体名称（Name）</span>
            <span className={css.charCount}>{draft.name.length} / 128</span>
          </label>
          <input
            id="xy-identity-name"
            type="text"
            maxLength={128}
            className={channelCss.input}
            value={draft.name}
            disabled={saving}
            onChange={(event) => { setDraft(prev => ({ ...prev, name: event.target.value })) }}
          />
        </div>

        <div className={css.twoCol}>
          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-identity-personality">
              <span>性格特质（Personality）</span>
              <span className={css.charCount}>{draft.personality.length} / 4096</span>
            </label>
            <textarea
              id="xy-identity-personality"
              className={css.textarea}
              value={draft.personality}
              disabled={saving}
              onChange={(event) => { setDraft(prev => ({ ...prev, personality: event.target.value })) }}
            />
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-identity-values">
              <span>核心价值观（Values）</span>
              <span className={css.charCount}>{draft.values.length} / 4096</span>
            </label>
            <textarea
              id="xy-identity-values"
              className={css.textarea}
              value={draft.values}
              disabled={saving}
              onChange={(event) => { setDraft(prev => ({ ...prev, values: event.target.value })) }}
            />
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-identity-style">
              <span>语言风格（Language Style）</span>
              <span className={css.charCount}>{draft.languageStyle.length} / 4096</span>
            </label>
            <textarea
              id="xy-identity-style"
              className={css.textarea}
              value={draft.languageStyle}
              disabled={saving}
              onChange={(event) => { setDraft(prev => ({ ...prev, languageStyle: event.target.value })) }}
            />
          </div>

          <div className={channelCss.field}>
            <label className={channelCss.label} htmlFor="xy-identity-guardrails">
              <span>工程与事实护栏（Guardrails）</span>
              <span className={css.charCount}>{draft.guardrails.length} / 4096</span>
            </label>
            <textarea
              id="xy-identity-guardrails"
              className={css.textarea}
              value={draft.guardrails}
              disabled={saving}
              onChange={(event) => { setDraft(prev => ({ ...prev, guardrails: event.target.value })) }}
            />
          </div>
        </div>
      </section>

      {localError !== null && (
        <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
          <span>{localError}</span>
        </div>
      )}

      <div className={channelCss.saveBar}>
        <span className={channelCss.saveStatusText}>
          {personaLibrary !== undefined && personaLibrary !== null && editingPresetId === undefined
            ? '正在新建人格配置 · 保存后可在上方一键切换'
            : `正在编辑：${title || identity.name} · 保存后立即同步`}
        </span>
        <div className={channelCss.saveActions}>
          <button
            type="button"
            className={channelCss.buttonPrimary}
            disabled={saving}
            onClick={() => { void handleSubmit() }}
          >
            {saving
              ? '保存中…'
              : personaLibrary !== undefined && personaLibrary !== null && editingPresetId === undefined
                ? '创建人格配置'
                : '保存人格配置'}
          </button>
        </div>
      </div>

      {/* Section 04: Per-session & per-channel persona/model routing */}
      {onSaveSessionRoute !== undefined && onDeleteSessionRoute !== undefined && (
        <SessionRoutesSection
          rules={sessionRoutes ?? []}
          presets={personaLibrary?.presets ?? []}
          saving={saving}
          onebotApi={onebotApi}
          knownGroupIds={knownGroupIds}
          knownFriendIds={knownFriendIds}
          onSaveRule={onSaveSessionRoute}
          onDeleteRule={onDeleteSessionRoute}
        />
      )}

      {/* Expanded System Prompt Modal Window */}
      {promptModalOpen && (
        <div
          className={css.promptModalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="系统提示词大窗口编辑器"
        >
          <div className={css.promptModal}>
            <div className={channelCss.cardHeader}>
              <div className={channelCss.cardTitleGroup}>
                <h3 className={channelCss.cardTitle}>系统提示词编辑窗口 · {title || identity.name}</h3>
                <p className={channelCss.cardDescription}>
                  支持最大 16,384 字符，修改完成后点击「保存并关闭」即可在下一轮对话生效。
                </p>
              </div>
              <span className={css.charCount}>{systemPrompt.length} / 16384</span>
            </div>
            <textarea
              className={clsx(css.textarea, css.promptModalTextarea)}
              value={systemPrompt}
              disabled={saving}
              onChange={(e) => { setSystemPrompt(e.target.value) }}
              placeholder="输入完整的系统提示词…"
            />
            <div className={channelCss.saveBar}>
              <button
                type="button"
                className={channelCss.buttonSecondary}
                disabled={saving}
                onClick={() => { setSystemPrompt(DEFAULT_COMPANION_PROMPT_TEMPLATE) }}
              >
                填入星瑶模板
              </button>
              <div className={channelCss.saveActions}>
                <button
                  type="button"
                  className={channelCss.buttonSecondary}
                  onClick={() => { setPromptModalOpen(false) }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className={channelCss.buttonPrimary}
                  disabled={saving}
                  onClick={() => {
                    void handleSubmit().then((ok) => {
                      if (ok) setPromptModalOpen(false)
                    }).catch(() => {})
                  }}
                >
                  {saving ? '保存中…' : '保存并关闭'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
