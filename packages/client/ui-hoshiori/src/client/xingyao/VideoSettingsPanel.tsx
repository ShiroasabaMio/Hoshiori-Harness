/**
 * Dedicated video understanding settings panel for Hoshiori.
 * Configures the auxiliary vision model (default: `commandcode / deepseek/deepseek-v4.1-flash`),
 * FFmpeg contact-sheet grid parameters, and size/duration limits without touching the main model.
 */
import { useCallback, useEffect, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import clsx from 'clsx'
import css from '../channels/CommunicationChannels.module.css'
import { formatFriendlyErrorZh } from '../error-i18n.ts'

interface FfmpegAvailability {
  readonly available: boolean
  readonly ffmpegVersion: string | null
  readonly ffprobeVersion: string | null
  readonly error: string | null
}

interface VideoConfig {
  readonly enabled: boolean
  readonly provider: string
  readonly model: string
  readonly enableAudioTranscription: boolean
  readonly maxFileBytes: number
  readonly maxDurationSec: number
  readonly gridColumns: number
  readonly gridRows: number
  readonly tileWidth: number
  readonly timeoutMs: number
  readonly ffmpegPath: string
  readonly ffprobePath: string
}

export interface VideoStatus {
  readonly available: boolean
  readonly config: VideoConfig
  readonly ffmpeg: FfmpegAvailability
  readonly cacheSize: number
}

interface VideoTestResult {
  readonly ok: boolean
  readonly ffmpeg: FfmpegAvailability
  readonly provider: string
  readonly model: string
  readonly latencyMs: number
  readonly preview: string
  readonly error: string | null
}

interface Envelope<T> {
  readonly ok: boolean
  readonly data?: T
  readonly error?: { readonly code?: string; readonly message?: string }
}

export const VIDEO_API_BASE = '/api/hoshiori/video'

/**
 * Settings panel for the standalone Hoshiori video analyzer.
 * @param props - Hoshiori locale props and optional save callback.
 */
export function VideoSettingsPanel({ t, onSaved }: PropsLocale<'hoshiori'> & { onSaved?: () => void }) {
  const [status, setStatus] = useState<VideoStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [enabled, setEnabled] = useState(true)
  const [provider, setProvider] = useState('commandcode')
  const [model, setModel] = useState('deepseek/deepseek-v4.1-flash')
  const [enableAudioTranscription, setEnableAudioTranscription] = useState(true)
  const [maxFileMb, setMaxFileMb] = useState('50')
  const [maxDurationSec, setMaxDurationSec] = useState('300')
  const [gridColumns, setGridColumns] = useState('3')
  const [gridRows, setGridRows] = useState('3')
  const [ffmpegPath, setFfmpegPath] = useState('')
  const [ffprobePath, setFfprobePath] = useState('')

  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null)

  const hydrate = useCallback((next: VideoStatus) => {
    setStatus(next)
    setEnabled(next.config.enabled)
    setProvider(next.config.provider)
    setModel(next.config.model)
    setEnableAudioTranscription(next.config.enableAudioTranscription !== false)
    setMaxFileMb(String(Math.max(1, Math.round(next.config.maxFileBytes / (1024 * 1024)))))
    setMaxDurationSec(String(next.config.maxDurationSec))
    setGridColumns(String(next.config.gridColumns))
    setGridRows(String(next.config.gridRows))
    setFfmpegPath(next.config.ffmpegPath)
    setFfprobePath(next.config.ffprobePath)
  }, [])

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const resp = await fetch(`${VIDEO_API_BASE}/status`, { cache: 'no-store' })
      if (resp.status === 404) {
        setUnavailable(true)
        setLoading(false)
        return
      }
      const env = await resp.json() as Envelope<VideoStatus>
      if (!env.ok || !env.data) {
        setLoadError(formatFriendlyErrorZh(env.error?.message || t('space.videoLoadFailed')))
      } else {
        hydrate(env.data)
      }
    } catch (error) {
      setLoadError(formatFriendlyErrorZh(error instanceof Error ? error.message : String(error)))
    } finally {
      setLoading(false)
    }
  }, [hydrate, t])

  useEffect(() => {
    void load()
  }, [load])

  const handleSave = async () => {
    setSaving(true)
    setFeedback(null)
    try {
      const parsedMb = Math.max(1, Math.min(200, Number(maxFileMb) || 50))
      const parsedDuration = Math.max(5, Math.min(1800, Number(maxDurationSec) || 300))
      const parsedCols = Math.max(1, Math.min(4, Number(gridColumns) || 3))
      const parsedRows = Math.max(1, Math.min(4, Number(gridRows) || 3))
      const resp = await fetch(`${VIDEO_API_BASE}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled,
          provider: provider.trim(),
          model: model.trim(),
          enableAudioTranscription,
          maxFileBytes: parsedMb * 1024 * 1024,
          maxDurationSec: parsedDuration,
          gridColumns: parsedCols,
          gridRows: parsedRows,
          ffmpegPath: ffmpegPath.trim(),
          ffprobePath: ffprobePath.trim(),
        }),
      })
      const env = await resp.json() as Envelope<VideoStatus>
      if (!env.ok || !env.data) {
        setFeedback({ kind: 'error', message: formatFriendlyErrorZh(env.error?.message || t('space.videoSaveFailed')) })
      } else {
        hydrate(env.data)
        onSaved?.()
        setFeedback({ kind: 'success', message: t('space.videoSaved') })
      }
    } catch (error) {
      setFeedback({ kind: 'error', message: formatFriendlyErrorZh(error instanceof Error ? error.message : String(error)) })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setFeedback({ kind: 'info', message: t('space.videoTesting') })
    try {
      const resp = await fetch(`${VIDEO_API_BASE}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const env = await resp.json() as Envelope<VideoTestResult>
      if (!env.ok || !env.data) {
        setFeedback({ kind: 'error', message: formatFriendlyErrorZh(env.error?.message || t('space.videoTestFailed')) })
      } else if (env.data.ok) {
        setFeedback({
          kind: 'success',
          message: t('space.videoTestOk', {
            route: `${env.data.provider}/${env.data.model}`,
            ms: String(env.data.latencyMs),
          }),
        })
      } else {
        setFeedback({
          kind: 'error',
          message: formatFriendlyErrorZh(env.data.error || t('space.videoTestFailed')),
        })
      }
    } catch (error) {
      setFeedback({ kind: 'error', message: formatFriendlyErrorZh(error instanceof Error ? error.message : String(error)) })
    } finally {
      setTesting(false)
    }
  }

  if (loading) {
    return (
      <section className={css.card}>
        <p className={css.muted}>{t('space.videoLoading')}</p>
      </section>
    )
  }

  if (unavailable) {
    return (
      <section className={css.card}>
        <p className={css.muted}>{t('space.videoUnavailable')}</p>
      </section>
    )
  }

  return (
    <section className={css.card}>
      <div className={css.cardHeader}>
        <div>
          <h3 className={css.cardTitle}>{t('space.videoSettings')}</h3>
          <p className={css.cardSubtitle}>{t('space.videoSubtitle')}</p>
        </div>
        <div className={css.statusRow}>
          <span className={clsx(css.badge, status?.available ? css.badgeSuccess : css.badgeIdle)}>
            {status?.available ? t('space.moduleActive') : t('space.moduleIdle')}
          </span>
          <Switch
            checked={enabled}
            onChange={setEnabled}
            label={t('space.moduleSwitchLabel', { title: t('space.videoSettings'), action: t('space.moduleEnable') })}
          />
        </div>
      </div>

      {loadError && <p className={css.errorText}>{loadError}</p>}

      <div className={css.fieldGrid}>
        <label className={css.field}>
          <span className={css.label}>{t('space.videoProviderLabel')}</span>
          <input
            className={css.input}
            value={provider}
            onChange={(event) => { setProvider(event.target.value) }}
            placeholder="commandcode"
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('space.videoModelLabel')}</span>
          <input
            className={css.input}
            value={model}
            onChange={(event) => { setModel(event.target.value) }}
            placeholder="deepseek/deepseek-v4.1-flash"
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('space.videoMaxFileMbLabel')}</span>
          <input
            className={css.input}
            type="number"
            min={1}
            max={200}
            value={maxFileMb}
            onChange={(event) => { setMaxFileMb(event.target.value) }}
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('space.videoMaxDurationLabel')}</span>
          <input
            className={css.input}
            type="number"
            min={5}
            max={1800}
            value={maxDurationSec}
            onChange={(event) => { setMaxDurationSec(event.target.value) }}
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('space.videoGridColsLabel')}</span>
          <input
            className={css.input}
            type="number"
            min={1}
            max={4}
            value={gridColumns}
            onChange={(event) => { setGridColumns(event.target.value) }}
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('space.videoGridRowsLabel')}</span>
          <input
            className={css.input}
            type="number"
            min={1}
            max={4}
            value={gridRows}
            onChange={(event) => { setGridRows(event.target.value) }}
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('space.videoFfmpegPathLabel')}</span>
          <input
            className={css.input}
            value={ffmpegPath}
            onChange={(event) => { setFfmpegPath(event.target.value) }}
            placeholder="ffmpeg"
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('space.videoFfprobePathLabel')}</span>
          <input
            className={css.input}
            value={ffprobePath}
            onChange={(event) => { setFfprobePath(event.target.value) }}
            placeholder="ffprobe"
          />
        </label>
      </div>

      <div className={css.statusRow}>
        <Switch
          checked={enableAudioTranscription}
          onChange={setEnableAudioTranscription}
          label={t('space.videoAudioSttLabel')}
        />
        <span className={css.muted}>{t('space.videoAudioSttHint')}</span>
      </div>

      <p className={css.muted}>
        {status?.ffmpeg.available
          ? t('space.videoFfmpegReady', { version: status.ffmpeg.ffmpegVersion ?? 'ffmpeg' })
          : t('space.videoFfmpegMissing', { reason: status?.ffmpeg.error ?? '' })}
      </p>

      {feedback && (
        <p className={feedback.kind === 'error' ? css.errorText : css.muted}>
          {feedback.message}
        </p>
      )}

      <div className={css.actions}>
        <button type="button" className={css.primaryBtn} disabled={saving} onClick={() => { void handleSave() }}>
          {saving ? t('space.videoSaving') : t('space.videoSave')}
        </button>
        <button type="button" className={css.secondaryBtn} disabled={testing} onClick={() => { void handleTest() }}>
          {testing ? t('space.videoTesting') : t('space.videoTest')}
        </button>
      </div>
    </section>
  )
}
