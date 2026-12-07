import { useState } from 'react'
import clsx from 'clsx'
import { IconEyeOffOutlineRegular, IconEyeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { OneBotAuthInfo, OneBotConnectionConfig, OneBotHost } from './onebot-api.ts'
import css from './CommunicationChannels.module.css'

export interface ConnectionSettingsPanelProps {
  connection: OneBotConnectionConfig
  authentication: OneBotAuthInfo
  tokenInput: string
  fieldErrors: Readonly<Record<string, string>>
  disabled: boolean
  onChangeConnection: (patch: Partial<OneBotConnectionConfig>) => void
  onChangeTokenInput: (value: string) => void
}

const TOKEN_SOURCE_LABEL: Record<OneBotAuthInfo['token']['source'], string> = {
  managed: '已配置（托管凭据）',
  legacy: '已配置（旧版启动配置回退）',
  unset: '未设置',
}

/**
 * Connection Settings form.
 * Token is strictly write-only: existing backend token is never echoed back.
 */
export function ConnectionSettingsPanel({
  connection,
  authentication,
  tokenInput,
  fieldErrors,
  disabled,
  onChangeConnection,
  onChangeTokenInput,
}: ConnectionSettingsPanelProps) {
  const [revealDraftToken, setRevealDraftToken] = useState(false)

  return (
    <section className={css.card} aria-label="连接配置">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>连接配置（Connection Settings）</h3>
          <p className={css.cardDescription}>
            配置本机反向 WebSocket 监听地址、端口、路径、机器人 QQ 账号与鉴权 Token。
          </p>
        </div>
        <span className={clsx(css.badge, authentication.token.configured ? css.badgeInfo : css.badgeIdle)}>
          <span className={css.badgeDot} aria-hidden="true" />
          <span>Token：{TOKEN_SOURCE_LABEL[authentication.token.source]}</span>
        </span>
      </div>

      <div className={css.formGrid}>
        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-host">监听地址</label>
          <select
            id="ho-onebot-host"
            className={clsx(css.select, css.mono, fieldErrors['connection.host'] && css.inputError)}
            value={connection.host}
            disabled={disabled}
            onChange={(event) => { onChangeConnection({ host: event.target.value as OneBotHost }) }}
          >
            <option value="127.0.0.1">127.0.0.1 (IPv4 仅本机)</option>
            <option value="::1">::1 (IPv6 仅本机)</option>
          </select>
          {fieldErrors['connection.host']
            ? <p className={css.fieldError}>{fieldErrors['connection.host']}</p>
            : <p className={css.fieldHint}>仅允许回环地址，防止暴露到局域网或公网。</p>}
        </div>

        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-port">监听端口</label>
          <input
            id="ho-onebot-port"
            type="number"
            min={1}
            max={65535}
            step={1}
            className={clsx(css.input, css.mono, fieldErrors['connection.port'] && css.inputError)}
            value={Number.isFinite(connection.port) ? String(connection.port) : ''}
            disabled={disabled}
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10)
              onChangeConnection({ port: Number.isNaN(parsed) ? 0 : parsed })
            }}
          />
          {fieldErrors['connection.port']
            ? <p className={css.fieldError}>{fieldErrors['connection.port']}</p>
            : <p className={css.fieldHint}>范围 1–65535，默认 6200（6199 为保留端口不可用）。</p>}
        </div>

        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-path">WebSocket Path</label>
          <input
            id="ho-onebot-path"
            type="text"
            className={clsx(css.input, css.mono, fieldErrors['connection.websocketPath'] && css.inputError)}
            value={connection.websocketPath}
            placeholder="/hoshiori/onebot"
            disabled={disabled}
            onChange={(event) => { onChangeConnection({ websocketPath: event.target.value }) }}
          />
          {fieldErrors['connection.websocketPath']
            ? <p className={css.fieldError}>{fieldErrors['connection.websocketPath']}</p>
            : <p className={css.fieldHint}>以 / 开头，默认 /hoshiori/onebot。</p>}
        </div>

        <div className={css.field}>
          <label className={css.label} htmlFor="ho-onebot-selfid">机器人 QQ 账号（Self-ID）</label>
          <input
            id="ho-onebot-selfid"
            type="text"
            inputMode="numeric"
            className={clsx(css.input, css.mono, fieldErrors['connection.selfId'] && css.inputError)}
            value={connection.selfId ?? ''}
            placeholder="例如 123456789"
            disabled={disabled}
            onChange={(event) => {
              const trimmed = event.target.value.trim()
              onChangeConnection({ selfId: trimmed.length > 0 ? trimmed : null })
            }}
          />
          {fieldErrors['connection.selfId']
            ? <p className={css.fieldError}>{fieldErrors['connection.selfId']}</p>
            : <p className={css.fieldHint}>用于校验握手请求头 {authentication.selfIdHeader}，启用渠道时必填。</p>}
        </div>

        <div className={clsx(css.field, css.fieldFull)}>
          <label className={css.label} htmlFor="ho-onebot-token">
            <span>Access Token（只写 · 不回显已有明文）</span>
          </label>
          <div className={css.inputRow}>
            <input
              id="ho-onebot-token"
              type={revealDraftToken ? 'text' : 'password'}
              autoComplete="new-password"
              spellCheck={false}
              className={clsx(css.input, css.mono, fieldErrors.token && css.inputError)}
              value={tokenInput}
              placeholder={
                authentication.token.configured
                  ? '已安全保存，留空保持不变；输入新值即可轮换（16–256 位 ASCII）'
                  : '请输入 16–256 位不含空格的随机 ASCII Token'
              }
              disabled={disabled}
              onChange={(event) => { onChangeTokenInput(event.target.value) }}
            />
            <button
              type="button"
              className={css.iconButton}
              aria-label={revealDraftToken ? '隐藏输入中的 Token' : '显示输入中的 Token'}
              disabled={disabled || tokenInput.length === 0}
              onClick={() => { setRevealDraftToken(prev => !prev) }}
            >
              {revealDraftToken ? <IconEyeOffOutlineRegular size={16} /> : <IconEyeOutlineRegular size={16} />}
            </button>
          </div>
          {fieldErrors.token
            ? <p className={css.fieldError}>{fieldErrors.token}</p>
            : (
              <p className={css.fieldHint}>
                留空会保留现有 Token。保存新 Token 后，QQ 监听会重新启动，请在协议端使用新 Token 重新连接。
              </p>
            )}
        </div>
      </div>
    </section>
  )
}
