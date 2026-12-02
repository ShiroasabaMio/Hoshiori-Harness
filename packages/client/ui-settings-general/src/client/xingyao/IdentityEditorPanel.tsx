import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { XingyaoIdentity, XingyaoIdentityInput } from './xingyao-api.ts'
import channelCss from '../channels/CommunicationChannels.module.css'
import css from './XingyaoSpace.module.css'

export interface IdentityEditorPanelProps {
  identity: XingyaoIdentity
  saving: boolean
  onSave: (input: XingyaoIdentityInput) => Promise<void>
}

function formatEpoch(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '初始默认配置'
  return new Date(ms).toLocaleString()
}

/**
 * Structured Xingyao Identity Editor.
 * Maps 1:1 to `GET/POST /api/hoshiori/xingyao/identity`.
 */
export function IdentityEditorPanel({ identity, saving, onSave }: IdentityEditorPanelProps) {
  const [draft, setDraft] = useState<XingyaoIdentityInput>({
    name: identity.name,
    personality: identity.personality,
    values: identity.values,
    languageStyle: identity.languageStyle,
    guardrails: identity.guardrails,
  })
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    setDraft({
      name: identity.name,
      personality: identity.personality,
      values: identity.values,
      languageStyle: identity.languageStyle,
      guardrails: identity.guardrails,
    })
  }, [identity])

  const isDirty = draft.name !== identity.name
    || draft.personality !== identity.personality
    || draft.values !== identity.values
    || draft.languageStyle !== identity.languageStyle
    || draft.guardrails !== identity.guardrails

  const handleSubmit = async (): Promise<void> => {
    const trimmed: XingyaoIdentityInput = {
      name: draft.name.trim(),
      personality: draft.personality.trim(),
      values: draft.values.trim(),
      languageStyle: draft.languageStyle.trim(),
      guardrails: draft.guardrails.trim(),
    }
    if (trimmed.name.length === 0 || trimmed.name.length > 128) {
      setLocalError('主体名称不能为空，且不超过 128 字符。')
      return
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
        return
      }
    }
    setLocalError(null)
    await onSave(trimmed)
  }

  return (
    <section className={channelCss.card} aria-label="星瑶人格与身份编辑器">
      <div className={channelCss.cardHeader}>
        <div className={channelCss.cardTitleGroup}>
          <h3 className={channelCss.cardTitle}>人格与身份（Identity Profile）</h3>
          <p className={channelCss.cardDescription}>
            定义星瑶在所有渠道（WebUI、QQ、定时任务）中保持一致的主体人格、语言风格与事实护栏。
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

      {localError !== null && (
        <div className={clsx(channelCss.banner, channelCss.bannerError)} role="alert">
          <span>{localError}</span>
        </div>
      )}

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
            <span>语言与交流风格（Language Style）</span>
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

      <div className={channelCss.saveBar}>
        <span className={channelCss.saveStatusText}>
          {isDirty ? '有未保存的人格修改' : `人格配置已同步（subjectId: ${identity.subjectId}）`}
        </span>
        <div className={channelCss.saveActions}>
          <button
            type="button"
            className={channelCss.buttonSecondary}
            disabled={!isDirty || saving}
            onClick={() => {
              setDraft({
                name: identity.name,
                personality: identity.personality,
                values: identity.values,
                languageStyle: identity.languageStyle,
                guardrails: identity.guardrails,
              })
              setLocalError(null)
            }}
          >
            放弃更改
          </button>
          <button
            type="button"
            className={channelCss.buttonPrimary}
            disabled={!isDirty || saving}
            onClick={() => { void handleSubmit() }}
          >
            {saving ? '保存中…' : '保存人格配置'}
          </button>
        </div>
      </div>
    </section>
  )
}
