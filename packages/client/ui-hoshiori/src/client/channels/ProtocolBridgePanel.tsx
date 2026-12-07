import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './CommunicationChannels.module.css'
import { formatFriendlyErrorZh } from '../error-i18n.ts'

type BridgePresetKind = 'snowluma' | 'napcat' | 'lagrange' | 'custom'
type BridgeRuntimeState = 'online' | 'conflict' | 'offline' | 'unconfigured'

interface BridgeProfileConfig {
  readonly preset: BridgePresetKind
  readonly label: string
  readonly executable: string
  readonly args: readonly string[]
  readonly workingDir: string
  readonly probeHost: string
  readonly probePort: number
  readonly webUiUrl: string
  readonly checkProcessConflict: boolean
  readonly conflictProcessNames: readonly string[]
  readonly autoStartWithCore: boolean
}

interface BridgePresetTemplate {
  readonly id: BridgePresetKind
  readonly label: string
  readonly description: string
  readonly defaults: BridgeProfileConfig
}

export interface BridgeStatusSnapshot {
  readonly config: BridgeProfileConfig
  readonly presets: readonly BridgePresetTemplate[]
  readonly probe: {
    readonly state: BridgeRuntimeState
    readonly portListening: boolean
    readonly conflictProcesses: readonly string[]
    readonly checkedAt: number
  }
  readonly lastLaunch: {
    readonly at: number
    readonly pid: number | null
    readonly logFile: string
  } | null
  readonly recentLogs: readonly string[]
}

interface BridgeApiEnvelope<T> {
  readonly ok: boolean
  readonly data?: T
  readonly error?: { readonly code: string; readonly message: string }
}

export const BRIDGE_BASE = '/api/hoshiori/onebot-bridge'

function stateBadge(state: BridgeRuntimeState, port: number): { label: string; className: string | undefined } {
  switch (state) {
    case 'online':
      return { label: `运行中（:${port} 已监听）`, className: css.badgeSuccess }
    case 'conflict':
      return { label: 'QQ 进程占用冲突', className: css.badgeWarn }
    case 'offline':
      return { label: '未启动', className: css.badgeIdle }
    case 'unconfigured':
      return { label: '未配置路径', className: css.badgeIdle }
  }
}

function formatArgList(args: readonly string[]): string {
  return args
    .map(arg => (/[\s"']/u.test(arg) ? `"${arg.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"` : arg))
    .join(' ')
}

function parseArgList(raw: string): string[] {
  const result: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaping = false
  let hasToken = false
  for (const ch of raw) {
    if (escaping) {
      current += ch
      escaping = false
      hasToken = true
      continue
    }
    if (ch === '\\' && quote === '"') {
      escaping = true
      continue
    }
    if (quote !== null) {
      if (ch === quote) quote = null
      else {
        current += ch
        hasToken = true
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
      continue
    }
    if (/\s/u.test(ch)) {
      if (hasToken) {
        result.push(current)
        current = ''
        hasToken = false
      }
      continue
    }
    current += ch
    hasToken = true
  }
  if (hasToken) result.push(current)
  return result
}

export function ProtocolBridgePanel() {
  const [snapshot, setSnapshot] = useState<BridgeStatusSnapshot | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null)

  const [label, setLabel] = useState('SnowLuma')
  const [executable, setExecutable] = useState('')
  const [argsText, setArgsText] = useState('')
  const [workingDir, setWorkingDir] = useState('')
  const [probeHost, setProbeHost] = useState('127.0.0.1')
  const [probePort, setProbePort] = useState('18199')
  const [webUiUrl, setWebUiUrl] = useState('')
  const [checkConflict, setCheckConflict] = useState(true)
  const [autoStart, setAutoStart] = useState(false)

  const hydrateDraft = useCallback((cfg: BridgeProfileConfig) => {
    setLabel(cfg.label)
    setExecutable(cfg.executable)
    setArgsText(formatArgList(cfg.args))
    setWorkingDir(cfg.workingDir)
    setProbeHost(cfg.probeHost)
    setProbePort(String(cfg.probePort))
    setWebUiUrl(cfg.webUiUrl)
    setCheckConflict(cfg.checkProcessConflict)
    setAutoStart(cfg.autoStartWithCore)
  }, [])

  const loadStatus = useCallback(async (syncDraft: boolean) => {
    setLoadError(null)
    try {
      const resp = await fetch(`${BRIDGE_BASE}/status`, { cache: 'no-store' })
      if (resp.status === 404) {
        setUnavailable(true)
        setLoading(false)
        return
      }
      const body = (await resp.json().catch(() => null)) as BridgeApiEnvelope<BridgeStatusSnapshot> | null
      if (resp.ok && body?.ok && body.data) {
        setSnapshot(body.data)
        setUnavailable(false)
        setLoadError(null)
        if (syncDraft) hydrateDraft(body.data.config)
      } else {
        setLoadError(formatFriendlyErrorZh(body?.error?.message, `读取协议端状态失败（HTTP ${resp.status}）`))
      }
    } catch (error) {
      setLoadError(formatFriendlyErrorZh(error instanceof Error ? error.message : undefined, '读取协议端状态失败，请检查 Core 连接。'))
    } finally {
      setLoading(false)
    }
  }, [hydrateDraft])

  useEffect(() => {
    void loadStatus(true)
  }, [loadStatus])

  const handleSelectPreset = async (preset: BridgePresetKind): Promise<void> => {
    setSaving(true)
    setFeedback(null)
    try {
      const resp = await fetch(`${BRIDGE_BASE}/preset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset }),
      })
      const body = (await resp.json()) as BridgeApiEnvelope<BridgeStatusSnapshot>
      if (resp.ok && body.ok && body.data) {
        setSnapshot(body.data)
        hydrateDraft(body.data.config)
        setFeedback({ kind: 'info', message: `已切换至 ${body.data.config.label} 模板，请确认启动路径后保存。` })
      } else {
        setFeedback({ kind: 'error', message: body.error?.message ?? '切换模板失败。' })
      }
    } catch (error) {
      setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '切换模板失败。' })
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async (): Promise<void> => {
    const portNum = Number.parseInt(probePort, 10)
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setFeedback({ kind: 'error', message: '探测端口必须是 1 到 65535 之间的整数。' })
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      const args = parseArgList(argsText)
      const resp = await fetch(`${BRIDGE_BASE}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: label.trim() || 'OneBot 协议端',
          executable: executable.trim(),
          args,
          workingDir: workingDir.trim(),
          probeHost: probeHost.trim() || '127.0.0.1',
          probePort: portNum,
          webUiUrl: webUiUrl.trim(),
          checkProcessConflict: checkConflict,
          autoStartWithCore: autoStart,
        }),
      })
      const body = (await resp.json()) as BridgeApiEnvelope<BridgeStatusSnapshot>
      if (resp.ok && body.ok && body.data) {
        setSnapshot(body.data)
        hydrateDraft(body.data.config)
        setFeedback({ kind: 'success', message: '协议端启动配置已保存。' })
      } else {
        setFeedback({ kind: 'error', message: body.error?.message ?? '保存配置失败。' })
      }
    } catch (error) {
      setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '保存配置失败。' })
    } finally {
      setSaving(false)
    }
  }

  const handleLaunch = async (): Promise<void> => {
    setLaunching(true)
    setFeedback(null)
    try {
      const resp = await fetch(`${BRIDGE_BASE}/launch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = (await resp.json()) as BridgeApiEnvelope<{
        readonly outcome: 'launched' | 'already_running' | 'starting' | 'conflict'
        readonly message: string
        readonly status: BridgeStatusSnapshot
      }>
      if (resp.ok && body.ok && body.data) {
        setSnapshot(body.data.status)
        const kind = body.data.outcome === 'conflict'
          ? 'error'
          : body.data.outcome === 'starting'
            ? 'info'
            : 'success'
        setFeedback({ kind, message: body.data.message })
      } else {
        setFeedback({ kind: 'error', message: body.error?.message ?? '启动协议端失败。' })
      }
    } catch (error) {
      setFeedback({ kind: 'error', message: error instanceof Error ? error.message : '启动协议端失败。' })
    } finally {
      setLaunching(false)
    }
  }

  if (unavailable || loading) return null
  if (!snapshot) {
    return (
      <section className={css.card} aria-label="协议端侦测与一键启动">
        <div className={css.cardHeader}>
          <div className={css.cardTitleGroup}>
            <h3 className={css.cardTitle}>协议端侦测与一键启动（可插拔）</h3>
            <p className={css.cardDescription}>{loadError ?? '暂时无法获取协议端状态。'}</p>
          </div>
          <div className={css.headerActions}>
            <button
              type="button"
              className={css.buttonSecondary}
              onClick={() => { void loadStatus(true) }}
            >
              重试
            </button>
          </div>
        </div>
      </section>
    )
  }

  const { probe, config, presets, recentLogs } = snapshot
  const badge = stateBadge(probe.state, config.probePort)

  return (
    <section className={css.card} aria-label="协议端侦测与一键启动">
      <div className={css.cardHeader}>
        <div className={css.cardTitleGroup}>
          <h3 className={css.cardTitle}>协议端侦测与一键启动（可插拔）</h3>
          <p className={css.cardDescription}>
            独立于 OneBot 通信核心；支持 SnowLuma、NapCat、Lagrange 或任意自定义协议端，更换协议端只需切换模板或路径。
          </p>
        </div>
        <div className={css.headerActions}>
          <span className={clsx(css.badge, badge.className)}>
            <span className={css.badgeDot} />
            {badge.label}
          </span>
          <button
            type="button"
            className={css.buttonSecondary}
            disabled={launching || saving}
            onClick={() => { void loadStatus(false) }}
          >
            刷新状态
          </button>
          {config.webUiUrl && (
            <a
              href={config.webUiUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={css.buttonSecondary}
            >
              打开管理页
            </a>
          )}
          <button
            type="button"
            className={css.buttonPrimary}
            disabled={launching || probe.state === 'online' || config.executable.trim().length === 0}
            onClick={() => { void handleLaunch() }}
          >
            {launching ? '拉起中…' : probe.state === 'online' ? '运行中' : `一键启动 ${config.label}`}
          </button>
        </div>
      </div>

      {probe.state === 'conflict' && (
        <div className={clsx(css.banner, css.bannerWarn)} role="alert">
          检测到 {probe.conflictProcesses.join(', ')} 正在运行。请先从系统托盘正常退出 QQ，再点击「一键启动 {config.label}」。
        </div>
      )}

      {feedback && (
        <div
          className={clsx(
            css.banner,
            feedback.kind === 'error'
              ? css.bannerError
              : feedback.kind === 'success'
                ? css.bannerSuccess
                : css.bannerInfo,
          )}
          role="status"
        >
          {feedback.message}
        </div>
      )}

      <div className={css.field}>
        <span className={css.label}>协议端预设模板</span>
        <div className={css.headerActions}>
          {presets.map(preset => (
            <button
              key={preset.id}
              type="button"
              className={config.preset === preset.id ? css.buttonPrimary : css.buttonSecondary}
              disabled={saving}
              onClick={() => { void handleSelectPreset(preset.id) }}
              title={preset.description}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className={css.formGrid}>
        <label className={css.field}>
          <span className={css.label}>显示名称</span>
          <input
            type="text"
            className={css.input}
            value={label}
            onChange={e => setLabel(e.target.value)}
            placeholder="SnowLuma"
          />
        </label>
        <label className={css.field}>
          <span className={css.label}>探测端口（127.0.0.1）</span>
          <input
            type="number"
            className={css.input}
            value={probePort}
            min={1}
            max={65535}
            onChange={e => setProbePort(e.target.value)}
          />
        </label>

        <label className={clsx(css.field, css.fieldFull)}>
          <span className={css.label}>启动程序路径（Executable）</span>
          <input
            type="text"
            className={css.input}
            value={executable}
            onChange={e => setExecutable(e.target.value)}
            placeholder="例如 C:\...\SnowLuma-staged\package\node.exe"
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>启动参数（空格分隔）</span>
          <input
            type="text"
            className={css.input}
            value={argsText}
            onChange={e => setArgsText(e.target.value)}
            placeholder="例如 index.mjs"
          />
        </label>
        <label className={css.field}>
          <span className={css.label}>工作目录（可选，默认程序所在目录）</span>
          <input
            type="text"
            className={css.input}
            value={workingDir}
            onChange={e => setWorkingDir(e.target.value)}
            placeholder="例如 C:\...\SnowLuma-staged\package"
          />
        </label>

        <label className={clsx(css.field, css.fieldFull)}>
          <span className={css.label}>管理页地址（仅允许本机回环地址，可选）</span>
          <input
            type="text"
            className={css.input}
            value={webUiUrl}
            onChange={e => setWebUiUrl(e.target.value)}
            placeholder="http://127.0.0.1:18199/"
          />
        </label>
      </div>

      <div className={css.toggleList}>
        <div className={css.toggleRow}>
          <div className={css.toggleInfo}>
            <span className={css.toggleTitle}>启动前检测 QQ 进程占用</span>
            <span className={css.toggleDesc}>SnowLuma / NapCat 等需挂载 QQ 的协议端建议开启，避免重复挂载。</span>
          </div>
          <Switch
            checked={checkConflict}
            disabled={saving}
            label="启动前检测 QQ 进程占用"
            onChange={(checked) => { setCheckConflict(checked) }}
          />
        </div>
        <div className={css.toggleRow}>
          <div className={css.toggleInfo}>
            <span className={css.toggleTitle}>随 Hoshiori 启动时自动尝试拉起</span>
            <span className={css.toggleDesc}>启动桌面端时若协议端未在线且无 QQ 冲突，则自动后台拉起。</span>
          </div>
          <Switch
            checked={autoStart}
            disabled={saving}
            label="随 Hoshiori 启动时自动尝试拉起"
            onChange={(checked) => { setAutoStart(checked) }}
          />
        </div>
      </div>

      <div className={css.saveBar}>
        <button
          type="button"
          className={css.buttonSecondary}
          onClick={() => setShowLogs(prev => !prev)}
        >
          {showLogs ? '收起启动日志' : `查看最近启动日志（${recentLogs.length} 行）`}
        </button>
        <div className={css.saveActions}>
          <button
            type="button"
            className={css.buttonPrimary}
            disabled={saving}
            onClick={() => { void handleSave() }}
          >
            {saving ? '保存中…' : '保存协议端配置'}
          </button>
        </div>
      </div>

      {showLogs && (
        <pre className={css.codeBlock}>
          {recentLogs.length > 0 ? recentLogs.join('\n') : '暂无本次会话的启动日志。'}
        </pre>
      )}
    </section>
  )
}
