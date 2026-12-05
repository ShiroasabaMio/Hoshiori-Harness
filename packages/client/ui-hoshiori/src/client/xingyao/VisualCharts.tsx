/**
 * Reusable pure-SVG visualization primitives for Hoshiori Diagnostics & Space views.
 * Zero external chart dependencies; uses Hoshiori star-weave accent tokens.
 */

import clsx from 'clsx'
import css from './XingyaoSpace.module.css'

export interface LatencyBarItem {
  readonly id: string
  readonly label: string
  readonly ok: boolean
  readonly ttftMs: number | null
  readonly latencyMs: number
  readonly error?: string | null
}

/** Segmented horizontal bar chart comparing TTFT + generation time across APIs. */
export function LatencyBarChart({ items }: { readonly items: readonly LatencyBarItem[] }) {
  if (items.length === 0) return null
  const maxLatency = Math.max(500, ...items.map(item => item.latencyMs))

  return (
    <div className={css.vizCard}>
      <div className={css.vizHeader}>
        <strong className={css.vizTitle}>API 延迟对比柱状图</strong>
        <div className={css.vizLegend}>
          <span className={css.vizLegendItem}>
            <span className={clsx(css.vizDot, css.vizDotCyan)} />
            首字 TTFT
          </span>
          <span className={css.vizLegendItem}>
            <span className={clsx(css.vizDot, css.vizDotPurple)} />
            后续生成
          </span>
          <span className={css.vizLegendItem}>
            <span className={clsx(css.vizDot, css.vizDotRed)} />
            失败 / 超时
          </span>
        </div>
      </div>

      <div className={css.barChartList}>
        {items.map((item) => {
          const ttft = item.ok ? Math.min(item.ttftMs ?? item.latencyMs, item.latencyMs) : item.latencyMs
          const gen = item.ok ? Math.max(0, item.latencyMs - ttft) : 0
          const ttftPct = Math.max(2, (ttft / maxLatency) * 100)
          const genPct = gen > 0 ? Math.max(1.5, (gen / maxLatency) * 100) : 0
          const speedClass = !item.ok
            ? css.speedBad
            : item.latencyMs < 1200
              ? css.speedFast
              : item.latencyMs < 3500
                ? css.speedMid
                : css.speedBad
          return (
            <div key={item.id} className={css.barChartRow}>
              <div className={css.barChartMeta}>
                <span className={css.barChartLabel} title={item.label}>{item.label}</span>
                <span className={clsx(css.barChartValue, speedClass)}>
                  {item.ok ? `${item.latencyMs} ms` : `失败 (${item.latencyMs} ms)`}
                </span>
              </div>
              <div className={css.barChartTrack}>
                {item.ok
                  ? (
                    <>
                      <div
                        className={clsx(css.barSeg, css.barSegTtft)}
                        style={{ width: `${ttftPct}%` }}
                        title={`首字延迟 TTFT: ${ttft} ms`}
                      />
                      {gen > 0 && (
                        <div
                          className={clsx(css.barSeg, css.barSegGen)}
                          style={{ width: `${genPct}%` }}
                          title={`后续生成: ${gen} ms`}
                        />
                      )}
                    </>
                  )
                  : (
                    <div
                      className={clsx(css.barSeg, css.barSegErr)}
                      style={{ width: `${ttftPct}%` }}
                      title={item.error ?? '请求失败'}
                    />
                  )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export interface TokenDonutProps {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`
  return n.toLocaleString()
}

/** SVG Donut chart showing Input / Output / Cache Read token shares and cache hit rate. */
export function TokenDonutChart({ inputTokens, outputTokens, cacheReadTokens }: TokenDonutProps) {
  const total = Math.max(0, inputTokens + outputTokens + cacheReadTokens)
  const radius = 52
  const circumference = 2 * Math.PI * radius
  const segments = [
    { key: 'input', label: 'Input 输入', value: inputTokens, color: '#38bdf8' },
    { key: 'output', label: 'Output 输出', value: outputTokens, color: '#8b7cff' },
    { key: 'cache', label: 'Cache 命中', value: cacheReadTokens, color: '#34d399' },
  ]

  let offset = 0
  const cacheBase = inputTokens + cacheReadTokens
  const cacheRate = cacheBase > 0 ? Math.round((cacheReadTokens / cacheBase) * 100) : 0

  return (
    <div className={css.vizCard}>
      <div className={css.vizHeader}>
        <strong className={css.vizTitle}>Token 构成与缓存命中</strong>
        <span className={css.vizSub}>总计 {formatCompact(total)}</span>
      </div>
      <div className={css.donutLayout}>
        <svg className={css.donutSvg} viewBox="0 0 140 140" aria-label="Token 占比环形图">
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="var(--dsw-alias-border-l2)"
            strokeWidth="14"
            opacity="0.35"
          />
          {total > 0 && segments.map((seg) => {
            if (seg.value <= 0) return null
            const dash = (seg.value / total) * circumference
            const currentOffset = offset
            offset += dash
            return (
              <circle
                key={seg.key}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth="14"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-currentOffset}
                strokeLinecap="butt"
                transform="rotate(-90 70 70)"
              />
            )
          })}
          <text x="70" y="66" textAnchor="middle" className={css.donutCenterValue}>
            {cacheReadTokens > 0 ? `${cacheRate}%` : formatCompact(total)}
          </text>
          <text x="70" y="84" textAnchor="middle" className={css.donutCenterLabel}>
            {cacheReadTokens > 0 ? '缓存命中' : '总 Token'}
          </text>
        </svg>

        <div className={css.donutLegend}>
          {segments.map((seg) => {
            const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0
            return (
              <div key={seg.key} className={css.donutLegendRow}>
                <span className={css.vizLegendItem}>
                  <span className={css.vizDot} style={{ background: seg.color }} />
                  {seg.label}
                </span>
                <span className={css.donutLegendVal}>
                  <strong>{formatCompact(seg.value)}</strong>
                  <span className={css.donutLegendPct}>{pct}%</span>
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export interface SparklinePoint {
  readonly id: number
  readonly latencyMs: number
  readonly label: string
}

/** Gradient area chart tracking recent LLM response times with average reference line. */
export function LatencySparklineChart({ points }: { readonly points: readonly SparklinePoint[] }) {
  const ordered = [...points].reverse().slice(-24)
  if (ordered.length === 0) {
    return (
      <div className={css.vizCard}>
        <div className={css.vizHeader}>
          <strong className={css.vizTitle}>实时响应耗时趋势</strong>
          <span className={css.vizSub}>暂无调用样本</span>
        </div>
        <div className={css.vizEmptyHint}>发送一条桌面或 QQ 消息后，这里会自动绘制每次响应的耗时曲线。</div>
      </div>
    )
  }

  const width = 420
  const height = 136
  const padX = 14
  const padY = 16
  const maxVal = Math.max(500, ...ordered.map(p => p.latencyMs))
  const avgVal = Math.round(ordered.reduce((sum, p) => sum + p.latencyMs, 0) / ordered.length)
  const stepX = ordered.length > 1 ? (width - padX * 2) / (ordered.length - 1) : 0

  const coords = ordered.map((p, idx) => {
    const x = ordered.length === 1 ? width / 2 : padX + idx * stepX
    const y = height - padY - (p.latencyMs / maxVal) * (height - padY * 2)
    return { x, y, ...p }
  })

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
  const firstCoord = coords[0]
  const lastCoord = coords[coords.length - 1]
  const areaPath = firstCoord && lastCoord
    ? `${linePath} L ${lastCoord.x.toFixed(1)} ${(height - padY).toFixed(1)} L ${firstCoord.x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
    : ''
  const avgY = height - padY - (avgVal / maxVal) * (height - padY * 2)

  return (
    <div className={css.vizCard}>
      <div className={css.vizHeader}>
        <strong className={css.vizTitle}>最近 {ordered.length} 次响应耗时趋势</strong>
        <span className={css.vizSub}>均值 {avgVal} ms · 峰值 {maxVal} ms</span>
      </div>
      <svg className={css.sparkSvg} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-label="响应耗时折线图">
        <defs>
          <linearGradient id="xy-latency-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7c6cff" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={avgY}
          x2={width - padX}
          y2={avgY}
          stroke="#34d399"
          strokeDasharray="4 4"
          strokeWidth="1"
          opacity="0.7"
        />
        {areaPath && <path d={areaPath} fill="url(#xy-latency-grad)" />}
        {linePath && <path d={linePath} fill="none" stroke="#8b7cff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
        {coords.map(c => (
          <circle key={c.id} cx={c.x} cy={c.y} r="3.2" fill="#38bdf8" stroke="#10131a" strokeWidth="1.2">
            <title>{`${c.label}: ${c.latencyMs} ms`}</title>
          </circle>
        ))}
      </svg>
    </div>
  )
}

/** Tiny inline sparkline for KPI cards. */
export function MiniSparkline({ values }: { readonly values: readonly number[] }) {
  const slice = [...values].reverse().slice(-14)
  if (slice.length < 2) return null
  const w = 100
  const h = 24
  const max = Math.max(1, ...slice)
  const pts = slice
    .map((v, i) => `${((i / (slice.length - 1)) * w).toFixed(1)},${(h - 3 - (v / max) * (h - 6)).toFixed(1)}`)
    .join(' ')
  return (
    <svg className={css.miniSparkSvg} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline fill="none" stroke="#8b7cff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  )
}

export interface DistributionSegment {
  readonly key: string
  readonly label: string
  readonly value: number
  readonly color: string
}

/** Compact horizontal stacked distribution bar with proportional segments and legend. */
export function SegmentedDistributionBar({
  segments,
  ariaLabel,
}: {
  readonly segments: readonly DistributionSegment[]
  readonly ariaLabel: string
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0)
  return (
    <div className={css.distBarWrap} aria-label={ariaLabel}>
      <div className={css.distBarLegend}>
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0
          return (
            <span key={seg.key} className={css.distBarLegendItem}>
              <span className={css.distBarLegendDot} style={{ background: seg.color }} aria-hidden="true" />
              <span>{seg.label} {seg.value}{total > 0 ? ` (${pct}%)` : ''}</span>
            </span>
          )
        })}
      </div>
      <div className={css.distBarTrack}>
        {total === 0
          ? <div className={css.distBarEmpty} />
          : segments.map((seg) => {
            if (seg.value <= 0) return null
            const pct = Math.max(2, (seg.value / total) * 100)
            return (
              <div
                key={seg.key}
                className={css.distBarSeg}
                style={{ width: `${pct}%`, background: seg.color }}
                title={`${seg.label}: ${seg.value} (${Math.round((seg.value / total) * 100)}%)`}
              />
            )
          })}
      </div>
    </div>
  )
}
