/**
 * All 8 interactive views of the Hoshiori SSS+ Unified Control Center:
 * 00 Home, 01 Appearance, 02 Models, 03 Persona, 04 Memory, 05 QQ, 06 Modules, 07 Diagnostics.
 */
import { useEffect, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  ControlCenterPageHeader,
  PrecisionSlider,
  SmartSwitchTile,
  SpecularPanel,
  TactileSwitch,
} from './ControlCenterControls.tsx'
import {
  ControlCenterIcon,
  LatencyAreaSparkline,
  OrbitalCoreEmblem,
} from './ControlCenterIcons.tsx'
import type {
  ControlCenterLogItem,
  ControlCenterPageId,
  ControlCenterPersonaCard,
  ControlCenterProviderRow,
  ControlCenterSceneId,
} from './control-center-types.ts'
import css from './ControlCenter.module.css'

type CSSVars = CSSProperties & Record<`--${string}`, string>

/** Aggregated state and action callbacks passed to all 8 Control Center views. */
export interface ControlCenterViewModel {
  readonly theme: 'day' | 'night'
  readonly scene: ControlCenterSceneId
  readonly flashCardId: string | null
  readonly coreOnline: boolean
  readonly memoryCount: number
  readonly sessionCount: number
  readonly fontSize: number
  readonly language: 'zh-CN' | 'en' | 'ja'
  readonly activePersonaId: string
  readonly activePersonaLabel: string
  readonly personas: readonly ControlCenterPersonaCard[]
  readonly ownerBindingLabel: string
  readonly qqEnabled: boolean
  readonly searchEnabled: boolean
  readonly searchProvider: 'tavily' | 'bocha' | 'brave' | 'serper' | 'exa' | 'searxng' | 'custom'
  readonly searchMaxResults: number
  readonly searchBaseUrl: string
  readonly searchApiKeyEnv: string
  readonly searchTimeoutMs: number
  readonly searchHasApiKey: boolean
  readonly searchApiKeyHint: string
  readonly searchSaving: boolean
  readonly searchTesting: boolean
  readonly searchTestResult: string | null
  readonly onebotHost: '127.0.0.1' | '::1'
  readonly onebotPort: number
  readonly onebotWsPath: string
  readonly onebotSelfId: string
  readonly onebotRuntimeState: 'disabled' | 'listening' | 'connected' | 'error'
  readonly onebotSaving: boolean
  readonly memoryConsolidation: boolean
  readonly ragReindexing: boolean
  readonly ragProgress: number
  readonly memesEnabled: boolean
  readonly memeCooldownSec: number
  readonly casualRewrite: boolean
  readonly visionEnabled: boolean
  readonly groupMode: 0 | 1 | 2 | 3
  readonly groupCooldownSec: number
  readonly retainTokens: number
  readonly compressThreshold: number
  readonly maxContext: number
  readonly idleMinutes: number
  readonly hedgeEnabled: boolean
  readonly hedgeWaitSec: number
  readonly raceRunning: boolean
  readonly raceMainPct: number
  readonly raceBackupPct: number
  readonly raceWinner: string | null
  readonly friends: readonly string[]
  readonly providers: readonly ControlCenterProviderRow[]
  readonly pinging: boolean
  readonly logFilter: 'ALL' | 'INFO' | 'WARN' | 'ERROR'
  readonly logs: readonly ControlCenterLogItem[]
  readonly tokenTotalLabel: string
  readonly tokenBreakdown: readonly { readonly label: string; readonly pct: number; readonly color: string }[]
  readonly onSetTheme: (theme: 'day' | 'night') => void
  readonly onApplyScene: (scene: ControlCenterSceneId) => void
  readonly onNavigate: (page: ControlCenterPageId, cardId?: string) => void
  readonly onToggleQq: (next: boolean) => void
  readonly onToggleSearch: (next: boolean) => void
  readonly onSelectSearchProvider: (provider: 'tavily' | 'bocha' | 'brave' | 'serper' | 'exa' | 'searxng' | 'custom') => void
  readonly onChangeSearchMaxResults: (value: number, commit?: boolean) => void
  readonly onSaveSearchCredentials: (patch: { apiKey?: string; baseUrl: string; apiKeyEnv: string; timeoutMs: number }) => void
  readonly onTestSearch: () => void
  readonly onSaveOneBotConnection: (patch: {
    host: '127.0.0.1' | '::1'
    port: number
    websocketPath: string
    selfId: string | null
  }) => void
  readonly onToggleMemoryConsolidation: (next: boolean) => void
  readonly onReindexRag: () => void
  readonly onToggleMemes: (next: boolean) => void
  readonly onChangeMemeCooldown: (value: number, commit?: boolean) => void
  readonly onSetFontSize: (value: number, commit?: boolean) => void
  readonly onSetLanguage: (lang: 'zh-CN' | 'en' | 'ja') => void
  readonly onSelectPersona: (id: string) => void
  readonly onToggleHedge: (next: boolean) => void
  readonly onChangeHedgeWait: (value: number, commit?: boolean) => void
  readonly onSimulateRace: () => void
  readonly onPingProviders: () => void
  readonly onChangeContextBudget: (retain: number, threshold: number, commit?: boolean) => void
  readonly onChangeIdleMinutes: (value: number, commit?: boolean) => void
  readonly onSelectGroupMode: (mode: 0 | 1 | 2 | 3) => void
  readonly onChangeGroupCooldown: (value: number, commit?: boolean) => void
  readonly onToggleCasualRewrite: (next: boolean) => void
  readonly onToggleVision: (next: boolean) => void
  readonly onAddFriend: (qq: string) => void
  readonly onRemoveFriend: (index: number) => void
  readonly onSetLogFilter: (filter: 'ALL' | 'INFO' | 'WARN' | 'ERROR') => void
  readonly renderHostSection?: (sectionId: string) => ReactNode
  readonly renderFullPersonaEditor?: () => ReactNode
  readonly renderFullRelationsPanel?: () => ReactNode
  readonly renderFullMemorySettings?: () => ReactNode
  readonly renderFullQQSection?: () => ReactNode
  readonly renderFullMemePacks?: () => ReactNode
  readonly renderFullDiagnostics?: () => ReactNode
}

const GROUP_MODES = [
  {
    label: '静默潜水',
    prob: '0%',
    daily: '0 次/日',
    sample: '「完全保持安静，只有被 @ 或叫到名字时才出现。」',
    bars: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    color: 'var(--ho-mute)',
  },
  {
    label: '轻度回应',
    prob: '12%',
    daily: '≈ 6 次/日',
    sample: '「大家聊到非常熟悉的话题时，偶尔简短附和一句。」',
    bars: [14, 28, 16, 14, 42, 18, 14, 34, 14, 22, 16, 30, 14, 18],
    color: 'var(--ho-teal)',
  },
  {
    label: '适度自然',
    prob: '30%',
    daily: '≈ 18 次/日',
    sample: '「像熟人一样自然融入群聊，不冷场也不抢话。」',
    bars: [28, 56, 34, 68, 44, 26, 62, 48, 36, 46, 54, 38, 60, 42],
    color: 'var(--ho-iris)',
  },
  {
    label: '活跃插嘴',
    prob: '62%',
    daily: '≈ 40 次/日',
    sample: '「高活跃陪伴模式，聊到新番或梗图时会积极接梗吐槽。」',
    bars: [70, 90, 62, 96, 74, 84, 58, 92, 76, 86, 72, 94, 68, 82],
    color: 'var(--ho-red)',
  },
] as const

function HostSectionDisclosure({
  title,
  sectionId,
  defaultOpen = false,
  renderHostSection,
}: {
  readonly title: string
  readonly sectionId: string
  readonly defaultOpen?: boolean
  readonly renderHostSection?: ((id: string) => ReactNode) | undefined
}): ReactElement | null {
  if (renderHostSection === undefined) return null
  return (
    <details className={css.hostDetails} open={defaultOpen || undefined}>
      <summary>
        <span>{title}</span>
        <span aria-hidden="true">▾</span>
      </summary>
      <div className={css.hostDetailsBody}>{renderHostSection(sectionId)}</div>
    </details>
  )
}

/** 00 Home overview page. */
export function HomeOverviewPage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const activeModules = [vm.qqEnabled, vm.searchEnabled, vm.memoryConsolidation, vm.memesEnabled].filter(Boolean).length
  const currentGroupMode = GROUP_MODES[vm.groupMode]
  const primaryLatency = vm.providers[0]?.latencyMs ?? 280

  return (
    <div className={css.stageContainer}>
      <ControlCenterPageHeader
        kicker="00 / HOSHIORI CONTROL CENTER"
        title="设置主页"
        description="一键切换陪伴场景，或在瑞士网格中精细调校每一项能力。"
        color="var(--ho-red)"
      />

      <SpecularPanel accent="var(--ho-red)" className={css.heroPanel}>
        <div className={css.heroInner}>
          <div className={css.heroLeft}>
            <OrbitalCoreEmblem />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '17px', fontWeight: 500, letterSpacing: '-0.015em' }}>
                  星瑶中枢 · Hoshiori Core
                </span>
                <span
                  className={css.pillTag}
                  style={{
                    background: 'var(--ho-teal-soft)',
                    color: vm.coreOnline ? 'var(--ho-status)' : 'var(--ho-warn)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <span
                    className={clsx(css.starDot, css.starDotSmall, vm.coreOnline && css.starDotLive)}
                    style={{ '--dot-color': vm.coreOnline ? 'var(--ho-status)' : 'var(--ho-warn)' } as CSSVars}
                  />
                  {vm.coreOnline ? '运行健康' : '离线预览'}
                </span>
              </div>
              <div style={{ fontSize: '12px', marginTop: '4px', color: 'var(--ho-secondary)' }}>
                当前人格 <strong>{vm.activePersonaLabel}</strong> · 主线延迟{' '}
                <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace' }}>
                  {primaryLatency > 0 ? `${primaryLatency}ms` : '待测速'}
                </span>{' '}
                · 已启用{' '}
                <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace' }}>
                  {activeModules}/4
                </span>{' '}
                项核心能力
              </div>

              <div className={css.sceneBar} role="group" aria-label="一键陪伴场景">
                <span className={css.sceneTag}>SCENE</span>
                {([
                  ['companion', '日常陪伴', 'var(--ho-pin)'],
                  ['focus', '专注协作', 'var(--ho-iris)'],
                  ['silent', '深夜勿扰', 'var(--ho-teal)'],
                ] as const).map(([id, label, color]) => (
                  <button
                    key={id}
                    type="button"
                    className={clsx(css.sceneChip, vm.scene === id && css.sceneChipActive)}
                    onClick={() => { vm.onApplyScene(id) }}
                  >
                    <span className={css.sceneDot} style={{ background: color }} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className={css.heroRight}>
            <button type="button" className={css.btnPrimary} onClick={() => { vm.onNavigate('diagnostics') }}>
              <span>进入运行诊断</span>
              <span aria-hidden="true">↗</span>
            </button>
            <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10.5px', color: 'var(--ho-mute)' }}>
              上次同步 · 刚刚
            </span>
          </div>
        </div>
      </SpecularPanel>

      <div className={css.bento12}>
        <div className={css.col7}>
          <SpecularPanel accent="var(--ho-iris)">
            <div className={css.panelHeadRow}>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-iris)' } as CSSVars}>01 / QUICK SWITCHES</div>
                <h2 className={css.panelTitle}>高频总控磁贴</h2>
              </div>
              <span className={css.pillTag} style={{ background: 'var(--ho-iris-soft)', color: 'var(--ho-iris)' }}>
                ✦ 拨动即刻生效
              </span>
            </div>

            <div className={css.grid2}>
              <SmartSwitchTile
                title="QQ 通信通道"
                subtitle={vm.qqEnabled ? `监听中 · ${vm.friends.length} 位白名单` : '当前已静音待机'}
                checked={vm.qqEnabled}
                color="var(--ho-status)"
                icon="chat"
                onChange={vm.onToggleQq}
              />
              <SmartSwitchTile
                title="第三方联网搜索"
                subtitle={vm.searchEnabled ? `${vm.searchProvider.toUpperCase()} · ${vm.searchMaxResults} 条/次` : '仅使用模型内建知识'}
                checked={vm.searchEnabled}
                color="var(--ho-iris)"
                icon="globe"
                onChange={vm.onToggleSearch}
              />
              <SmartSwitchTile
                title="海马体自动整理"
                subtitle={vm.memoryConsolidation ? `闲置 ${vm.idleMinutes} 分钟后提炼` : '仅手动录入记忆'}
                checked={vm.memoryConsolidation}
                color="var(--ho-foil)"
                icon="brain"
                onChange={vm.onToggleMemoryConsolidation}
              />
              <SmartSwitchTile
                title="表情包图库"
                subtitle={vm.memesEnabled ? `冷却 ${vm.memeCooldownSec}s · 防刷屏` : '纯文字回复模式'}
                checked={vm.memesEnabled}
                color="var(--ho-red)"
                icon="spark"
                onChange={vm.onToggleMemes}
              />
            </div>
          </SpecularPanel>

          <SpecularPanel accent="var(--ho-teal)">
            <div className={css.kicker} style={{ '--k-color': 'var(--ho-teal)' } as CSSVars}>02 / DIRECT ACCESS</div>
            <h2 className={css.panelTitle} style={{ marginBottom: '12px' }}>高频可视化调优</h2>
            <div className={css.jumpList}>
              <button type="button" className={css.jumpRow} onClick={() => { vm.onNavigate('qq', 'card-group-rhythm') }}>
                <div className={css.jumpRowLeft}>
                  <span className={css.icBox} style={{ '--ic-color': 'var(--ho-teal)' } as CSSVars}>
                    <ControlCenterIcon name="chat" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className={css.jumpTitle}>群聊接话活跃度与节奏</div>
                    <div className={css.jumpSub}>当前档位：{currentGroupMode.label} · 冷却 {vm.groupCooldownSec}s</div>
                  </div>
                </div>
                <span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--ho-teal)' }}>↗</span>
              </button>

              <button type="button" className={css.jumpRow} onClick={() => { vm.onNavigate('memory', 'card-context-budget') }}>
                <div className={css.jumpRowLeft}>
                  <span className={css.icBox} style={{ '--ic-color': 'var(--ho-foil)' } as CSSVars}>
                    <ControlCenterIcon name="brain" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className={css.jumpTitle}>上下文压缩与保留能量槽</div>
                    <div className={css.jumpSub}>
                      保留 {(vm.retainTokens / 1000).toFixed(0)}k / 触发 {(vm.compressThreshold / 1000).toFixed(0)}k
                      （约 {Math.round(vm.retainTokens / 500)} 轮）
                    </div>
                  </div>
                </div>
                <span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--ho-foil)' }}>↗</span>
              </button>

              <button type="button" className={css.jumpRow} onClick={() => { vm.onNavigate('models', 'card-hedge') }}>
                <div className={css.jumpRowLeft}>
                  <span className={css.icBox} style={{ '--ic-color': 'var(--ho-iris)' } as CSSVars}>
                    <ControlCenterIcon name="bolt" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className={css.jumpTitle}>极速对冲快回时间轴</div>
                    <div className={css.jumpSub}>
                      {vm.hedgeEnabled ? `主线超 ${vm.hedgeWaitSec.toFixed(1)}s 自动并发备用` : '当前关闭'}
                    </div>
                  </div>
                </div>
                <span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--ho-iris)' }}>↗</span>
              </button>
            </div>
          </SpecularPanel>
        </div>

        <div className={css.col5}>
          <SpecularPanel accent="var(--ho-pin)">
            <div className={css.kicker} style={{ '--k-color': 'var(--ho-pin)' } as CSSVars}>03 / ATMOSPHERE</div>
            <h2 className={css.panelTitle} style={{ marginBottom: '12px' }}>星光双主题预览</h2>

            <div className={css.grid2} style={{ marginBottom: '16px' }}>
              <button
                type="button"
                className={css.themeCard}
                onClick={() => { vm.onSetTheme('day') }}
                style={{
                  background: 'linear-gradient(148deg, #f5f4fb, #f8f8fc 56%, #eae5f0)',
                  border: vm.theme === 'day' ? '2px solid var(--ho-iris)' : '1px solid var(--ho-line-strong)',
                }}
              >
                <div
                  className={css.themeMiniCanvas}
                  style={{ background: 'rgba(255,255,255,0.88)', border: '1px solid rgba(139,130,143,0.22)' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: '#a63f52' }} />
                    <span style={{ width: 20, height: 6, borderRadius: 999, background: '#4d3582' }} />
                    <span style={{ width: 12, height: 6, borderRadius: 999, background: '#e2b857' }} />
                  </div>
                  <div style={{ height: 4, width: '75%', borderRadius: 999, background: '#dcd6e6' }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '12px', fontWeight: 500, color: '#221b2c' }}>Starlight Day</span>
                  {vm.theme === 'day' && <span className={clsx(css.starDot, css.starDotSmall)} style={{ '--dot-color': '#4d3582' } as CSSVars} />}
                </div>
              </button>

              <button
                type="button"
                className={css.themeCard}
                onClick={() => { vm.onSetTheme('night') }}
                style={{
                  background: 'linear-gradient(148deg, #252331, #1a1820 56%, #1b1d2c)',
                  border: vm.theme === 'night' ? '2px solid var(--ho-pin)' : '1px solid var(--ho-line-strong)',
                }}
              >
                <div
                  className={css.themeMiniCanvas}
                  style={{ background: 'rgba(35,32,44,0.92)', border: '1px solid rgba(186,169,228,0.20)' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: '#ffa4a8' }} />
                    <span style={{ width: 20, height: 6, borderRadius: 999, background: '#cdbaf1' }} />
                    <span style={{ width: 12, height: 6, borderRadius: 999, background: '#f0ce78' }} />
                  </div>
                  <div style={{ height: 4, width: '75%', borderRadius: 999, background: '#4e465c' }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '12px', fontWeight: 500, color: '#f6effa' }}>Operations Night</span>
                  {vm.theme === 'night' && <span className={clsx(css.starDot, css.starDotSmall)} style={{ '--dot-color': '#f0ce78' } as CSSVars} />}
                </div>
              </button>
            </div>

            <div style={{ paddingTop: '12px', borderTop: '1px solid var(--ho-line)' }}>
              <PrecisionSlider
                label="界面字号尺度"
                valueText={['紧凑 12px', '标准 13px', '舒适 14px'][vm.fontSize] ?? '标准 13px'}
                min={0}
                max={2}
                step={1}
                value={vm.fontSize}
                ticks={['12px', '13px', '14px']}
                onChange={(next) => { vm.onSetFontSize(next, true) }}
              />
            </div>
          </SpecularPanel>

          <SpecularPanel accent="var(--ho-warn)">
            <div className={css.panelHeadRow} style={{ marginBottom: '10px' }}>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-warn)' } as CSSVars}>04 / SYSTEM PULSE</div>
                <h2 className={css.panelTitle}>延迟波形与核心读数</h2>
              </div>
              <span
                className={css.tabular}
                style={{ fontFamily: 'ui-monospace, monospace', fontSize: '11px', color: 'var(--ho-status)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <span className={clsx(css.starDot, css.starDotSmall)} style={{ '--dot-color': 'var(--ho-status)' } as CSSVars} />
                99.2%
              </span>
            </div>

            <div
              className={css.well}
              style={{ padding: '10px 14px', marginBottom: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}
            >
              <div>
                <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10px', color: 'var(--ho-mute)' }}>AVG LATENCY</div>
                <div className={css.tabular} style={{ fontSize: '18px', fontWeight: 500 }}>
                  {primaryLatency}
                  <span style={{ fontSize: '11px', marginLeft: '2px' }}>ms</span>
                </div>
              </div>
              <LatencyAreaSparkline />
            </div>

            <div className={css.grid2} style={{ gap: '10px' }}>
              <div className={css.well} style={{ padding: '10px' }}>
                <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10px', color: 'var(--ho-mute)' }}>MEMORY VAULT</div>
                <div className={css.tabular} style={{ fontSize: '17px', fontWeight: 500, marginTop: '2px' }}>
                  {vm.memoryCount} <span style={{ fontSize: '11px', color: 'var(--ho-foil)' }}>✦ 向量同步</span>
                </div>
              </div>
              <div className={css.well} style={{ padding: '10px' }}>
                <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10px', color: 'var(--ho-mute)' }}>SESSIONS</div>
                <div className={css.tabular} style={{ fontSize: '17px', fontWeight: 500, marginTop: '2px' }}>
                  {vm.sessionCount} <span style={{ fontSize: '11px', color: 'var(--ho-iris)' }}>● 桌面+QQ</span>
                </div>
              </div>
            </div>
          </SpecularPanel>
        </div>
      </div>
    </div>
  )
}

/** 01 Appearance & Interface page. */
export function AppearancePage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const px = [12, 13, 14][vm.fontSize] ?? 13
  return (
    <div className={css.stageNarrow}>
      <ControlCenterPageHeader
        kicker="01 / APPEARANCE & INTERFACE"
        title="外观与交互"
        description="管理星光双主题、实时对话气泡排版预览与界面语言。"
        color="var(--ho-iris)"
      />

      <SpecularPanel id="card-theme" accent="var(--ho-iris)" flash={vm.flashCardId === 'card-theme'}>
        <div className={css.kicker} style={{ '--k-color': 'var(--ho-iris)', marginBottom: '4px' } as CSSVars}>
          01 / TYPOGRAPHY & LIVE PREVIEW
        </div>
        <h2 className={css.panelTitle} style={{ marginBottom: '16px' }}>字号与对话排版实时预览</h2>

        <div className={css.well} style={{ padding: '16px', marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <span
              style={{
                width: 24, height: 24, borderRadius: 5, display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 11, fontWeight: 500, flexShrink: 0, background: 'var(--ho-iris-soft)', color: 'var(--ho-iris)',
              }}
            >
              星
            </span>
            <div
              style={{
                padding: '8px 14px', borderRadius: 6, background: 'var(--ho-paper)',
                border: '1px solid var(--ho-line)', fontSize: `${px}px`, lineHeight: 1.6,
              }}
            >
              今天的光线刚刚好，我已经把模型线路和长期记忆都整理妥当啦。接下来想先推进哪件事？
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <div
              style={{
                padding: '8px 14px', borderRadius: 6, background: 'var(--ho-iris)',
                color: '#ffffff', fontSize: `${px}px`, lineHeight: 1.55,
              }}
            >
              帮我看看昨晚 QQ 群里提到的新方案。
            </div>
          </div>
        </div>

        <div className={css.grid2} style={{ gap: '24px' }}>
          <PrecisionSlider
            label="正文字号"
            valueText={`${px}px · ${['紧凑', '标准', '舒适'][vm.fontSize] ?? '标准'}`}
            min={0}
            max={2}
            step={1}
            value={vm.fontSize}
            ticks={['12px', '13px', '14px']}
            onChange={(next) => { vm.onSetFontSize(next, true) }}
          />
          <div>
            <div style={{ fontSize: '12.5px', color: 'var(--ho-secondary)', marginBottom: '8px' }}>界面语言</div>
            <div className={css.grid3} style={{ gap: '8px' }}>
              {([['zh-CN', '简体中文'], ['en', 'English'], ['ja', '日本語']] as const).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => { vm.onSetLanguage(code) }}
                  style={{
                    padding: '6px 0', borderRadius: 5, fontSize: 12, cursor: 'pointer', font: 'inherit',
                    background: vm.language === code ? 'var(--ho-ink)' : 'var(--ho-film-well)',
                    color: vm.language === code ? 'var(--ho-canvas)' : 'var(--ho-secondary)',
                    border: '1px solid var(--ho-line-strong)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </SpecularPanel>

      <HostSectionDisclosure title="展开宿主通用与系统偏好设置" sectionId="general" renderHostSection={vm.renderHostSection} />
    </div>
  )
}

/** 02 Models & Routing page. */
export function ModelsPage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const scaleSec = Math.max(8, Math.ceil(vm.hedgeWaitSec * 1.35))
  const triggerPct = Math.min(82, Math.max(12, Math.round((vm.hedgeWaitSec / scaleSec) * 100)))
  return (
    <div className={css.stageNarrow}>
      <ControlCenterPageHeader
        kicker="02 / MODELS & ROUTING"
        title="模型与线路"
        description="配置 API 服务商、测速探针、极速对冲模拟与模型覆盖优先级。"
        color="var(--ho-foil)"
      />

      <SpecularPanel id="card-hedge" accent="var(--ho-pin)" flash={vm.flashCardId === 'card-hedge'}>
        <div className={css.panelHeadRow}>
          <div className={css.panelHeadLeft}>
            <span className={css.icBox} style={{ '--ic-color': 'var(--ho-foil)' } as CSSVars}>
              <ControlCenterIcon name="bolt" />
            </span>
            <div>
              <div className={css.kicker} style={{ '--k-color': 'var(--ho-foil)' } as CSSVars}>01 / HEDGE RACE SIMULATOR</div>
              <h2 className={css.panelTitle}>极速对冲快回时间轴</h2>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <button
              type="button"
              className={css.btnGhost}
              disabled={!vm.hedgeEnabled || vm.raceRunning}
              onClick={vm.onSimulateRace}
            >
              <span style={{ color: 'var(--ho-foil)' }}>▶</span>
              <span>{vm.raceRunning ? '模拟竞速中…' : '模拟一次对冲'}</span>
            </button>
            <TactileSwitch
              checked={vm.hedgeEnabled}
              color="var(--ho-pin)"
              label="启用极速对冲快回"
              onChange={vm.onToggleHedge}
            />
          </div>
        </div>

        <div className={clsx(css.well, css.timelineBox)} style={!vm.hedgeEnabled ? { opacity: 0.45 } : undefined}>
          <div className={css.timelineTracks}>
            <div
              className={css.timelineGuide}
              style={{ left: `calc(108px + (100% - 160px) * ${triggerPct / 100})` }}
            >
              <span className={css.timelineGuideTag}>+{vm.hedgeWaitSec.toFixed(1)}s</span>
            </div>

            <div className={css.timelineRow}>
              <span className={css.timelineLabel}>主线 DeepSeek</span>
              <div className={css.timelineTrack}>
                <div style={{ height: '100%', borderRadius: 999, width: `${vm.raceMainPct}%`, background: 'var(--ho-iris)', transition: 'width 150ms linear' }} />
              </div>
              <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: '11px', width: '40px', textAlign: 'right', color: 'var(--ho-mute)' }}>0.0s</span>
            </div>

            <div className={css.timelineRow}>
              <span className={css.timelineLabel} style={{ color: 'var(--ho-foil)' }}>备用 Gemini</span>
              <div className={css.timelineTrack}>
                <div
                  style={{
                    height: '100%', borderRadius: 999, position: 'absolute', left: `${triggerPct}%`,
                    width: `${Math.max(0, (100 - triggerPct) * (vm.raceBackupPct / 100))}%`,
                    background: 'var(--ho-pin)', transition: 'left 140ms ease, width 150ms linear',
                  }}
                />
              </div>
              <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace', fontSize: '11px', width: '40px', textAlign: 'right', color: 'var(--ho-foil)' }}>
                +{vm.hedgeWaitSec.toFixed(1)}s
              </span>
            </div>
          </div>

          <div className={css.ruler} style={{ margin: '12px 0 8px' }} />
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '12px', color: 'var(--ho-secondary)' }}>
            <span>
              {vm.raceWinner !== null
                ? <strong style={{ color: 'var(--ho-status)' }}>✦ 模拟结果：{vm.raceWinner}</strong>
                : <>主线超过 <strong className={css.tabular}>{vm.hedgeWaitSec.toFixed(1)} 秒</strong> 无首字响应，自动并发呼叫备用线路，谁先回用谁。</>}
            </span>
            <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10.5px', color: 'var(--ho-mute)' }}>SCALE 0s – {scaleSec}s</span>
          </div>
        </div>

        <PrecisionSlider
          label="等待触发秒数"
          valueText={`${vm.hedgeWaitSec.toFixed(1)} 秒`}
          min={0.5}
          max={30}
          step={0.5}
          value={vm.hedgeWaitSec}
          color="var(--ho-pin)"
          disabled={!vm.hedgeEnabled}
          editable
          unit="秒"
          inputMin={0.1}
          onChange={(next) => { vm.onChangeHedgeWait(next, false) }}
          onCommit={(next) => { vm.onChangeHedgeWait(next, true) }}
        />
      </SpecularPanel>

      <SpecularPanel id="card-providers" accent="var(--ho-iris)" flash={vm.flashCardId === 'card-providers'}>
        <div className={css.panelHeadRow}>
          <div>
            <div className={css.kicker} style={{ '--k-color': 'var(--ho-iris)' } as CSSVars}>02 / MODEL PROVIDERS</div>
            <h2 className={css.panelTitle}>已接入模型服务商</h2>
          </div>
          <button type="button" className={css.btnPrimary} onClick={vm.onPingProviders}>
            <span>{vm.pinging ? '测速中…' : '⚡ 一键全部测速'}</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '20px' }}>
          {vm.providers.map((provider) => {
            const pct = Math.min(100, Math.round((provider.latencyMs / 1000) * 100))
            return (
              <div
                key={provider.id}
                className={css.well}
                style={{ padding: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                  <span className={css.starDot} style={{ '--dot-color': provider.color } as CSSVars} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '13px', fontWeight: 500 }}>{provider.name}</div>
                    <div style={{ fontSize: '11.5px', color: 'var(--ho-mute)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {provider.subtitle}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
                  <div style={{ width: '96px', height: '8px', borderRadius: 999, overflow: 'hidden', background: 'var(--ho-well)' }}>
                    <div style={{ height: '100%', borderRadius: 999, width: `${pct}%`, background: provider.color, transition: 'width 260ms ease' }} />
                  </div>
                  <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace', fontSize: '12px', width: '56px', textAlign: 'right', color: provider.color }}>
                    {provider.latencyMs} ms
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        <div className={css.well} style={{ padding: '14px' }}>
          <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10px', letterSpacing: '0.1em', color: 'var(--ho-mute)', marginBottom: '8px' }}>
            MODEL RESOLUTION PRIORITY
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
            <span className={css.pillTag} style={{ background: 'var(--ho-red-soft)', color: 'var(--ho-red)' }}>1. 指定好友/群覆盖</span>
            <span style={{ color: 'var(--ho-mute)' }}>→</span>
            <span className={css.pillTag} style={{ background: 'var(--ho-teal-soft)', color: 'var(--ho-teal)' }}>2. QQ 渠道默认模型</span>
            <span style={{ color: 'var(--ho-mute)' }}>→</span>
            <span className={css.pillTag} style={{ background: 'var(--ho-iris-soft)', color: 'var(--ho-iris)' }}>3. 全局主模型</span>
          </div>
        </div>
      </SpecularPanel>

      <HostSectionDisclosure title="模型 API Key、自定义服务商与高级参数管理" sectionId="models" defaultOpen renderHostSection={vm.renderHostSection} />
    </div>
  )
}

/** 03 Persona & Relations page. */
export function PersonaPage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const [subMode, setSubMode] = useState<'quick' | 'editor' | 'relations'>('quick')

  return (
    <div className={css.stageNarrow}>
      <ControlCenterPageHeader
        kicker="03 / PERSONA & RELATIONS"
        title="人格与关系"
        description="切换星瑶人格预设、自定义系统提示词与结构化人格属性、配置分会话路由与跨渠道关系绑定。"
        color="var(--ho-danger)"
      />

      {(vm.renderFullPersonaEditor !== undefined || vm.renderFullRelationsPanel !== undefined) && (
        <div className={css.hoSeg} role="tablist" aria-label="人格与关系视图">
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'quick'}
            className={clsx(css.hoSegBtn, subMode === 'quick' && css.hoSegBtnActive)}
            onClick={() => { setSubMode('quick') }}
          >
            <span>快捷切换</span>
          </button>
          {vm.renderFullPersonaEditor !== undefined && (
            <button
              type="button"
              role="tab"
              aria-selected={subMode === 'editor'}
              className={clsx(css.hoSegBtn, subMode === 'editor' && css.hoSegBtnActive)}
              onClick={() => { setSubMode('editor') }}
            >
              <span>人格与提示词编辑</span>
            </button>
          )}
          {vm.renderFullRelationsPanel !== undefined && (
            <button
              type="button"
              role="tab"
              aria-selected={subMode === 'relations'}
              className={clsx(css.hoSegBtn, subMode === 'relations' && css.hoSegBtnActive)}
              onClick={() => { setSubMode('relations') }}
            >
              <span>跨渠道关系绑定</span>
            </button>
          )}
        </div>
      )}

      {subMode === 'editor' && vm.renderFullPersonaEditor !== undefined ? (
        vm.renderFullPersonaEditor()
      ) : subMode === 'relations' && vm.renderFullRelationsPanel !== undefined ? (
        vm.renderFullRelationsPanel()
      ) : (
        <>

          <SpecularPanel id="card-persona" accent="var(--ho-danger)" flash={vm.flashCardId === 'card-persona'}>
            <div className={css.kicker} style={{ '--k-color': 'var(--ho-danger)', marginBottom: '4px' } as CSSVars}>
              01 / PERSONA PRESETS
            </div>
            <h2 className={css.panelTitle} style={{ marginBottom: '16px' }}>人格预设切换</h2>
            <div className={css.grid3}>
              {vm.personas.map((preset) => {
                const active = vm.activePersonaId === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={css.smartTile}
                    data-on={active ? 'true' : 'false'}
                    style={{ '--tile-color': preset.color, textAlign: 'left', cursor: 'pointer', font: 'inherit' } as CSSVars}
                    onClick={() => { vm.onSelectPersona(preset.id) }}
                  >
                    <div className={css.smartTileTop}>
                      <span className={clsx(css.starDot, active && css.starDotLive)} style={{ '--dot-color': preset.color } as CSSVars} />
                      <span
                        className={css.pillTag}
                        style={{ background: `color-mix(in srgb, ${preset.color} 13%, transparent)`, color: preset.color }}
                      >
                        {active ? '✦ 使用中' : preset.tag}
                      </span>
                    </div>
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: 500, color: 'var(--ho-ink)' }}>{preset.title}</div>
                      <div style={{ fontSize: '12px', marginTop: '4px', lineHeight: 1.55, color: 'var(--ho-secondary)' }}>{preset.description}</div>
                    </div>
                  </button>
                )
              })}
            </div>
          </SpecularPanel>

          <SpecularPanel accent="var(--ho-pin)">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span className={css.icBox} style={{ '--ic-color': 'var(--ho-foil)' } as CSSVars}>
                  <ControlCenterIcon name="shield" />
                </span>
                <div>
                  <div className={css.kicker} style={{ '--k-color': 'var(--ho-foil)' } as CSSVars}>02 / OWNER BINDING</div>
                  <div style={{ fontSize: '15px', fontWeight: 500, marginTop: '2px' }}>{vm.ownerBindingLabel}</div>
                  <div style={{ fontSize: '12px', marginTop: '2px', color: 'var(--ho-secondary)' }}>
                    私密长期记忆仅在桌面端与主人 QQ 私聊中可见，群聊自动隔离。
                  </div>
                </div>
              </div>
              <span className={css.pillTag} style={{ background: 'var(--ho-gold-soft)', color: 'var(--ho-foil)' }}>
                ✦ 隐私已隔离
              </span>
            </div>

            {(vm.renderFullPersonaEditor !== undefined || vm.renderFullRelationsPanel !== undefined) && (
              <div className={css.hoFormActions}>
                <span className={css.hoFieldHint}>需要自定义系统提示词、新建人格、配置分会话路由或绑定新的 QQ 好友关系？</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {vm.renderFullPersonaEditor !== undefined && (
                    <button type="button" className={css.btnGhost} onClick={() => { setSubMode('editor') }}>
                      编辑完整人格与提示词 →
                    </button>
                  )}
                  {vm.renderFullRelationsPanel !== undefined && (
                    <button type="button" className={css.btnGhost} onClick={() => { setSubMode('relations') }}>
                      管理跨渠道关系 →
                    </button>
                  )}
                </div>
              </div>
            )}
          </SpecularPanel>
        </>
      )}
    </div>
  )
}

/** 04 Memory & Knowledge page. */
export function MemoryPage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const [subMode, setSubMode] = useState<'visual' | 'advanced'>('visual')
  const retainPct = Math.round((vm.retainTokens / vm.maxContext) * 100)
  const bufferPct = Math.max(4, Math.round(((vm.compressThreshold - vm.retainTokens) / vm.maxContext) * 100))
  const freePct = Math.max(0, 100 - retainPct - bufferPct)
  const estTurns = Math.round(vm.retainTokens / 500)

  return (
    <div className={css.stageNarrow}>
      <ControlCenterPageHeader
        kicker="04 / MEMORY & KNOWLEDGE"
        title="记忆与知识"
        description="调节上下文能量槽、海马体整理模型、压缩样式、群聊记忆边界与语义向量 RAG。"
        color="var(--ho-foil)"
      />

      {vm.renderFullMemorySettings !== undefined && (
        <div className={css.hoSeg} role="tablist" aria-label="记忆设置视图">
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'visual'}
            className={clsx(css.hoSegBtn, subMode === 'visual' && css.hoSegBtnActive)}
            onClick={() => { setSubMode('visual') }}
          >
            <span>可视化能量槽</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'advanced'}
            className={clsx(css.hoSegBtn, subMode === 'advanced' && css.hoSegBtnActive)}
            onClick={() => { setSubMode('advanced') }}
          >
            <span>完整调参 · 模型与 RAG</span>
          </button>
        </div>
      )}

      {subMode === 'advanced' && vm.renderFullMemorySettings !== undefined ? (
        vm.renderFullMemorySettings()
      ) : (
        <>

          <SpecularPanel id="card-context-budget" accent="var(--ho-pin)" flash={vm.flashCardId === 'card-context-budget'}>
            <div className={css.panelHeadRow}>
              <div className={css.panelHeadLeft}>
                <span className={css.icBox} style={{ '--ic-color': 'var(--ho-foil)' } as CSSVars}>
                  <ControlCenterIcon name="brain" />
                </span>
                <div>
                  <div className={css.kicker} style={{ '--k-color': 'var(--ho-foil)' } as CSSVars}>01 / CONTEXT BUDGET GAUGE</div>
                  <h2 className={css.panelTitle}>上下文压缩与保留能量槽</h2>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button type="button" className={css.btnGhost} onClick={() => { vm.onChangeContextBudget(10000, 32000, true) }}>
                  ✦ 日常预设
                </button>
                <button type="button" className={css.btnGhost} onClick={() => { vm.onChangeContextBudget(18000, 48000, true) }}>
                  长文预设
                </button>
              </div>
            </div>

            <div className={clsx(css.well, css.gaugeBox)}>
              <div className={css.gaugeScale}>
                <span>0k</span>
                <span>{Math.round((vm.maxContext * 0.25) / 1000)}k</span>
                <span>{Math.round((vm.maxContext * 0.5) / 1000)}k</span>
                <span>{Math.round((vm.maxContext * 0.75) / 1000)}k</span>
                <span>{Math.round(vm.maxContext / 1000)}k</span>
              </div>
              <div className={css.gaugeTrack}>
                <div className={css.gaugeSeg} style={{ width: `${retainPct}%`, background: 'var(--ho-iris)', color: '#ffffff' }}>
                  保留 {(vm.retainTokens / 1000).toFixed(0)}k
                </div>
                <div className={clsx(css.gaugeSeg, css.stripeBuffer)} style={{ width: `${bufferPct}%` }}>
                  缓冲 {((vm.compressThreshold - vm.retainTokens) / 1000).toFixed(0)}k
                </div>
                <div className={css.gaugeSeg} style={{ width: `${freePct}%`, borderLeft: '2px solid var(--ho-red)', justifyContent: 'flex-start', paddingLeft: '8px', color: 'var(--ho-red)' }}>
                  压缩线
                </div>
              </div>
              <div className={css.ruler} style={{ margin: '8px 0 10px' }} />
              <div className={css.gaugeLegend}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ width: 10, height: 10, borderRadius: 999, background: 'var(--ho-iris)' }} />永久保留区
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ width: 10, height: 10, borderRadius: 999, background: 'var(--ho-pin)' }} />可压缩缓冲带
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ width: 10, height: 10, borderRadius: 999, background: 'var(--ho-red)' }} />触发压缩红线
                  </span>
                </div>
                <span style={{ fontWeight: 500, color: 'var(--ho-iris)' }}>≈ 完整保留最近 {estTurns} 轮对话原文</span>
              </div>
            </div>

            <div className={css.grid2} style={{ gap: '24px' }}>
              <PrecisionSlider
                label="保留最近对话预算"
                valueText={`${vm.retainTokens.toLocaleString()} tokens`}
                min={4000}
                max={64000}
                step={2000}
                value={vm.retainTokens}
                color="var(--ho-iris)"
                editable
                unit="tokens"
                inputMin={1000}
                onChange={(next) => {
                  const nextThreshold = vm.compressThreshold <= next + 4000 ? next + 4000 : vm.compressThreshold
                  vm.onChangeContextBudget(next, nextThreshold, false)
                }}
                onCommit={(next) => {
                  const nextThreshold = vm.compressThreshold <= next + 4000 ? next + 4000 : vm.compressThreshold
                  vm.onChangeContextBudget(next, nextThreshold, true)
                }}
              />
              <PrecisionSlider
                label="自动压缩触发上限"
                valueText={`${vm.compressThreshold.toLocaleString()} tokens`}
                min={8000}
                max={128000}
                step={2000}
                value={vm.compressThreshold}
                color="var(--ho-pin)"
                editable
                unit="tokens"
                inputMin={4000}
                onChange={(next) => {
                  const nextRetain = vm.retainTokens >= next - 4000 ? Math.max(1000, next - 4000) : vm.retainTokens
                  vm.onChangeContextBudget(nextRetain, next, false)
                }}
                onCommit={(next) => {
                  const nextRetain = vm.retainTokens >= next - 4000 ? Math.max(1000, next - 4000) : vm.retainTokens
                  vm.onChangeContextBudget(nextRetain, next, true)
                }}
              />
            </div>
          </SpecularPanel>

          <SpecularPanel id="card-hippocampus" accent="var(--ho-status)" flash={vm.flashCardId === 'card-hippocampus'}>
            <div className={css.panelHeadRow}>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-status)' } as CSSVars}>02 / HIPPOCAMPUS & VECTOR RAG</div>
                <h2 className={css.panelTitle}>海马体后台整理与向量检索</h2>
                <p className={css.panelDesc}>对话安静一段时间后，后台自动提炼长期事实并同步至 Voyage 语义向量库。</p>
              </div>
              <TactileSwitch
                checked={vm.memoryConsolidation}
                color="var(--ho-status)"
                label="启用海马体后台整理"
                onChange={vm.onToggleMemoryConsolidation}
              />
            </div>

            <div className={css.grid2} style={{ alignItems: 'end', gap: '20px' }}>
              <PrecisionSlider
                label="安静触发等待时长"
                valueText={`${vm.idleMinutes} 分钟`}
                min={0}
                max={120}
                step={5}
                value={vm.idleMinutes}
                color="var(--ho-status)"
                disabled={!vm.memoryConsolidation}
                editable
                unit="分钟"
                inputMin={0}
                onChange={(next) => { vm.onChangeIdleMinutes(next, false) }}
                onCommit={(next) => { vm.onChangeIdleMinutes(next, true) }}
              />

              <div className={css.well} style={{ padding: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', marginBottom: '4px' }}>
                    <span style={{ fontWeight: 500 }}>向量索引健康度</span>
                    <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--ho-status)' }}>{vm.ragProgress}%</span>
                  </div>
                  <div style={{ height: '6px', borderRadius: 999, overflow: 'hidden', background: 'var(--ho-well)' }}>
                    <div style={{ height: '100%', borderRadius: 999, width: `${vm.ragProgress}%`, background: 'var(--ho-status)', transition: 'width 180ms ease' }} />
                  </div>
                </div>
                <button type="button" className={css.btnGhost} disabled={vm.ragReindexing} onClick={vm.onReindexRag}>
                  {vm.ragReindexing ? '重建中…' : '重建索引'}
                </button>
              </div>
            </div>

            {vm.renderFullMemorySettings !== undefined && (
              <div className={css.hoFormActions}>
                <span className={css.hoFieldHint}>需要自定义整理模型、压缩模型、最少积累轮数、群聊 TTL 或 Embedding API Key？</span>
                <button type="button" className={css.btnGhost} onClick={() => { setSubMode('advanced') }}>
                  进入完整高级调参 →
                </button>
              </div>
            )}
          </SpecularPanel>
        </>
      )}
    </div>
  )
}

/** 05 QQ Channels page. */
export function QQChannelsPage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const [subMode, setSubMode] = useState<'visual' | 'advanced'>('visual')
  const cur = GROUP_MODES[vm.groupMode]
  const [hostDraft, setHostDraft] = useState<'127.0.0.1' | '::1'>(vm.onebotHost)
  const [portDraft, setPortDraft] = useState(String(vm.onebotPort))
  const [wsPathDraft, setWsPathDraft] = useState(vm.onebotWsPath)
  const [selfIdDraft, setSelfIdDraft] = useState(vm.onebotSelfId)

  useEffect(() => {
    setHostDraft(vm.onebotHost)
    setPortDraft(String(vm.onebotPort))
    setWsPathDraft(vm.onebotWsPath)
    setSelfIdDraft(vm.onebotSelfId)
  }, [vm.onebotHost, vm.onebotPort, vm.onebotWsPath, vm.onebotSelfId])

  const stateMeta: Record<ControlCenterViewModel['onebotRuntimeState'], { label: string; color: string }> = {
    connected: { label: '已连接', color: 'var(--ho-status)' },
    listening: { label: '监听等待中', color: 'var(--ho-iris)' },
    disabled: { label: '已关闭', color: 'var(--ho-mute)' },
    error: { label: '连接异常', color: 'var(--ho-danger)' },
  }
  const rt = stateMeta[vm.onebotRuntimeState]

  return (
    <div className={css.stageNarrow}>
      <ControlCenterPageHeader
        kicker="05 / COMMUNICATION · ONEBOT 11"
        title="QQ 通信渠道"
        description="调节群聊发言节奏、口语化重写、好友/群白名单、模型绑定、对冲备线与 SnowLuma 协议桥。"
        color="var(--ho-teal)"
      />

      {vm.renderFullQQSection !== undefined && (
        <div className={css.hoSeg} role="tablist" aria-label="QQ 渠道视图">
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'visual'}
            className={clsx(css.hoSegBtn, subMode === 'visual' && css.hoSegBtnActive)}
            onClick={() => { setSubMode('visual') }}
          >
            <span>快捷可视化控制</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'advanced'}
            className={clsx(css.hoSegBtn, subMode === 'advanced' && css.hoSegBtnActive)}
            onClick={() => { setSubMode('advanced') }}
          >
            <span>完整渠道与协议桥</span>
          </button>
        </div>
      )}

      {subMode === 'advanced' && vm.renderFullQQSection !== undefined ? (
        vm.renderFullQQSection()
      ) : (
        <>

          <SpecularPanel id="card-group-rhythm" accent={cur.color} flash={vm.flashCardId === 'card-group-rhythm'}>
            <div className={css.panelHeadRow}>
              <div className={css.panelHeadLeft}>
                <span className={css.icBox} style={{ '--ic-color': 'var(--ho-teal)' } as CSSVars}>
                  <ControlCenterIcon name="chat" />
                </span>
                <div>
                  <div className={css.kicker} style={{ '--k-color': cur.color } as CSSVars}>01 / GROUP RHYTHM</div>
                  <h2 className={css.panelTitle}>群聊接话活跃度与节奏</h2>
                </div>
              </div>
              <div className={clsx(css.well, css.tabular)} style={{ padding: '4px 12px', fontFamily: 'ui-monospace, monospace', fontSize: '11.5px', color: cur.color }}>
                概率 {cur.prob} · {cur.daily} · 冷却 {vm.groupCooldownSec}s
              </div>
            </div>

            <div className={clsx(css.well, css.eqWrap)}>
              <div style={{ maxWidth: '380px' }}>
                <div style={{ fontSize: '14px', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>{cur.label}</span>
                  <span className={clsx(css.starDot, css.starDotSmall, vm.groupMode > 0 && css.starDotLive)} style={{ '--dot-color': cur.color } as CSSVars} />
                </div>
                <div style={{ fontSize: '12px', marginTop: '4px', color: 'var(--ho-secondary)' }}>{cur.sample}</div>
              </div>
              <div className={css.eqBars} aria-hidden="true">
                {cur.bars.map((height, idx) => (
                  <span
                    key={idx}
                    className={clsx(css.eqBar, vm.groupMode > 0 && css.eqBarAnimated)}
                    style={{
                      height: `${Math.max(8, Math.round(height * 0.46))}px`,
                      background: idx % 3 === 0 ? cur.color : `color-mix(in srgb, ${cur.color} 42%, var(--ho-well))`,
                      '--dur': `${1.6 + (idx % 4) * 0.35}s`,
                      '--delay': `${(idx % 5) * 0.14}s`,
                    } as CSSVars}
                  />
                ))}
              </div>
            </div>

            <div className={css.hoSeg} style={{ marginBottom: '16px' }} role="radiogroup" aria-label="群聊接话活跃度">
              {GROUP_MODES.map((mode, idx) => (
                <button
                  key={mode.label}
                  type="button"
                  role="radio"
                  aria-checked={vm.groupMode === idx}
                  className={clsx(css.hoSegBtn, vm.groupMode === idx && css.hoSegBtnActive)}
                  onClick={() => { vm.onSelectGroupMode(idx as 0 | 1 | 2 | 3) }}
                >
                  <span>{mode.label}</span>
                  <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10.5px', color: vm.groupMode === idx ? mode.color : 'var(--ho-mute)' }}>
                    {mode.prob}
                  </span>
                </button>
              ))}
            </div>

            <PrecisionSlider
              label="单群连续插嘴冷却间隔"
              valueText={`${vm.groupCooldownSec} 秒`}
              min={0}
              max={300}
              step={5}
              value={vm.groupCooldownSec}
              color="var(--ho-teal)"
              editable
              unit="秒"
              inputMin={0}
              onChange={(next) => { vm.onChangeGroupCooldown(next, false) }}
              onCommit={(next) => { vm.onChangeGroupCooldown(next, true) }}
            />
          </SpecularPanel>

          <div className={css.grid2}>
            <SpecularPanel id="card-rewrite" flash={vm.flashCardId === 'card-rewrite'}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
                <div>
                  <div className={css.kicker} style={{ '--k-color': 'var(--ho-iris)' } as CSSVars}>02 / TONE FILTER</div>
                  <h3 className={css.panelTitle}>去百科腔 · 口语化重写</h3>
                  <p className={css.panelDesc}>自动把长篇分点列表和说教口吻改写成自然 QQ 短句。</p>
                </div>
                <TactileSwitch checked={vm.casualRewrite} color="var(--ho-iris)" label="去百科腔口语化重写" onChange={vm.onToggleCasualRewrite} />
              </div>
            </SpecularPanel>

            <SpecularPanel>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
                <div>
                  <div className={css.kicker} style={{ '--k-color': 'var(--ho-status)' } as CSSVars}>03 / MULTIMODAL</div>
                  <h3 className={css.panelTitle}>QQ 群/私聊看图能力</h3>
                  <p className={css.panelDesc}>允许星瑶识别好友发送的截图与图片内容。</p>
                </div>
                <TactileSwitch checked={vm.visionEnabled} color="var(--ho-status)" label="QQ 看图能力" onChange={vm.onToggleVision} />
              </div>
            </SpecularPanel>
          </div>

          <SpecularPanel id="card-acl" accent="var(--ho-iris)" flash={vm.flashCardId === 'card-acl'}>
            <div className={css.panelHeadRow} style={{ marginBottom: '12px' }}>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-iris)' } as CSSVars}>04 / ALLOWLIST</div>
                <h2 className={css.panelTitle}>好友私聊白名单</h2>
              </div>
              <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace', fontSize: '11.5px', color: 'var(--ho-iris)' }}>
                {vm.friends.length} 位好友
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
              {vm.friends.map((friend, idx) => (
                <span
                  key={friend}
                  className={css.well}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '6px 12px', fontSize: '12px' }}
                >
                  <span
                    className={clsx(css.starDot, css.starDotSmall)}
                    style={{ '--dot-color': idx === 0 ? 'var(--ho-pin)' : 'var(--ho-status)' } as CSSVars}
                  />
                  <span style={{ fontFamily: 'ui-monospace, monospace' }}>{friend}</span>
                  {idx > 0 && (
                    <button
                      type="button"
                      aria-label={`移出 ${friend}`}
                      onClick={() => { vm.onRemoveFriend(idx) }}
                      style={{ border: 0, background: 'transparent', cursor: 'pointer', padding: 0, color: 'var(--ho-mute)', fontSize: '13px' }}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              <button
                type="button"
                className={css.btnGhost}
                onClick={() => {
                  const candidate = window.prompt('请输入要加入白名单的 QQ 号：')
                  if (candidate !== null && candidate.trim().length > 0) vm.onAddFriend(candidate.trim())
                }}
              >
                + 添加好友 QQ
              </button>
            </div>
          </SpecularPanel>

          <SpecularPanel id="card-onebot-conn" accent="var(--ho-status)" flash={vm.flashCardId === 'card-onebot-conn'}>
            <div className={css.panelHeadRow}>
              <div className={css.panelHeadLeft}>
                <span className={css.icBox} style={{ '--ic-color': 'var(--ho-status)' } as CSSVars}>
                  <ControlCenterIcon name="shield" />
                </span>
                <div>
                  <div className={css.kicker} style={{ '--k-color': 'var(--ho-status)' } as CSSVars}>05 / ONEBOT 11 CONNECTION</div>
                  <h2 className={css.panelTitle}>本地反向 WebSocket 监听与账号绑定</h2>
                </div>
              </div>
              <span
                className={css.pillTag}
                style={{
                  background: `color-mix(in srgb, ${rt.color} 13%, transparent)`,
                  color: rt.color,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span
                  className={clsx(css.starDot, css.starDotSmall, vm.onebotRuntimeState === 'connected' && css.starDotLive)}
                  style={{ '--dot-color': rt.color } as CSSVars}
                />
                {rt.label}
              </span>
            </div>

            <div className={css.hoFormGrid}>
              <div className={css.hoField}>
                <span className={css.hoFieldLabel}>
                  <span>监听回环地址</span>
                  <span className={css.hoFieldHint}>仅本机回环安全监听</span>
                </span>
                <div className={css.hoSeg} role="radiogroup" aria-label="监听回环地址">
                  {(['127.0.0.1', '::1'] as const).map(addr => (
                    <button
                      key={addr}
                      type="button"
                      role="radio"
                      aria-checked={hostDraft === addr}
                      className={clsx(css.hoSegBtn, hostDraft === addr && css.hoSegBtnActive)}
                      onClick={() => { setHostDraft(addr) }}
                    >
                      <span style={{ fontFamily: 'ui-monospace, monospace' }}>{addr}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className={css.hoField}>
                <label className={css.hoFieldLabel} htmlFor="ho-ob-port">
                  <span>监听端口</span>
                  <span className={css.hoFieldHint}>1024 – 65535</span>
                </label>
                <input
                  id="ho-ob-port"
                  type="number"
                  min={1024}
                  max={65535}
                  className={clsx(css.hoInput, css.hoInputMono)}
                  value={portDraft}
                  onChange={(event) => { setPortDraft(event.target.value) }}
                />
              </div>

              <div className={css.hoField}>
                <label className={css.hoFieldLabel} htmlFor="ho-ob-wspath">
                  <span>WebSocket 路径</span>
                  <span className={css.hoFieldHint}>例如 /onebot/v11/ws</span>
                </label>
                <input
                  id="ho-ob-wspath"
                  type="text"
                  className={clsx(css.hoInput, css.hoInputMono)}
                  value={wsPathDraft}
                  onChange={(event) => { setWsPathDraft(event.target.value) }}
                />
              </div>

              <div className={css.hoField}>
                <label className={css.hoFieldLabel} htmlFor="ho-ob-selfid">
                  <span>机器人 QQ 号（Self ID）</span>
                  <span className={css.hoFieldHint}>留空自动识别</span>
                </label>
                <input
                  id="ho-ob-selfid"
                  type="text"
                  className={clsx(css.hoInput, css.hoInputMono)}
                  placeholder="例如 123456789"
                  value={selfIdDraft}
                  onChange={(event) => { setSelfIdDraft(event.target.value) }}
                />
              </div>
            </div>

            <div className={css.hoFormActions}>
              <span className={css.hoFieldHint} style={{ fontFamily: 'ui-monospace, monospace' }}>
                ws://{hostDraft === '::1' ? '[::1]' : hostDraft}:{portDraft || '6700'}{wsPathDraft.startsWith('/') ? wsPathDraft : `/${wsPathDraft}`}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {vm.renderFullQQSection !== undefined && (
                  <button type="button" className={css.btnGhost} onClick={() => { setSubMode('advanced') }}>
                    Token · 群白名单 · SnowLuma 完整配置 →
                  </button>
                )}
                <button
                  type="button"
                  className={css.btnPrimary}
                  disabled={vm.onebotSaving}
                  onClick={() => {
                    const parsedPort = Number.parseInt(portDraft, 10)
                    const safePort = Number.isFinite(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 ? parsedPort : vm.onebotPort
                    const cleanPath = wsPathDraft.trim() || '/onebot/v11/ws'
                    vm.onSaveOneBotConnection({
                      host: hostDraft,
                      port: safePort,
                      websocketPath: cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`,
                      selfId: selfIdDraft.trim() === '' ? null : selfIdDraft.trim(),
                    })
                  }}
                >
                  {vm.onebotSaving ? '保存中…' : '保存连接配置'}
                </button>
              </div>
            </div>
          </SpecularPanel>
        </>
      )}
    </div>
  )
}

/** 06 Capabilities & Plugins page. */
export function ModulesPage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const [subMode, setSubMode] = useState<'search' | 'memes'>('search')
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [baseUrlDraft, setBaseUrlDraft] = useState(vm.searchBaseUrl)
  const [apiKeyEnvDraft, setApiKeyEnvDraft] = useState(vm.searchApiKeyEnv)
  const [timeoutMsDraft, setTimeoutMsDraft] = useState(String(vm.searchTimeoutMs))

  useEffect(() => {
    setBaseUrlDraft(vm.searchBaseUrl)
    setApiKeyEnvDraft(vm.searchApiKeyEnv)
    setTimeoutMsDraft(String(vm.searchTimeoutMs))
  }, [vm.searchBaseUrl, vm.searchApiKeyEnv, vm.searchTimeoutMs])

  const providers = [
    { id: 'tavily', name: 'Tavily', hint: 'AI 搜索首选' },
    { id: 'bocha', name: '博查 Bocha', hint: '中文语料强' },
    { id: 'brave', name: 'Brave', hint: '隐私独立索引' },
    { id: 'serper', name: 'Serper', hint: 'Google 搜索 API' },
    { id: 'exa', name: 'Exa', hint: '语义神经检索' },
    { id: 'searxng', name: 'SearXNG', hint: '自建免 Key' },
    { id: 'custom', name: '自定义端点', hint: 'JSON API 接口' },
  ] as const

  return (
    <div className={css.stageNarrow}>
      <ControlCenterPageHeader
        kicker="06 / CAPABILITIES & PLUGINS"
        title="能力与插件"
        description="完整管理 7 家第三方联网搜索引擎与本地表情包图库，不再多处重复配置。"
        color="var(--ho-status)"
      />

      <div className={css.hoSeg} role="tablist" aria-label="能力与插件分区">
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'search'}
          className={clsx(css.hoSegBtn, subMode === 'search' && css.hoSegBtnActive)}
          onClick={() => { setSubMode('search') }}
        >
          <span>第三方联网搜索</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'memes'}
          className={clsx(css.hoSegBtn, subMode === 'memes' && css.hoSegBtnActive)}
          onClick={() => { setSubMode('memes') }}
        >
          <span>表情包图库管理</span>
        </button>
      </div>

      {subMode === 'search' ? (
        <SpecularPanel id="card-search" accent="var(--ho-iris)" flash={vm.flashCardId === 'card-search'}>
          <div className={css.panelHeadRow}>
            <div className={css.panelHeadLeft}>
              <span className={css.icBox} style={{ '--ic-color': 'var(--ho-iris)' } as CSSVars}>
                <ControlCenterIcon name="globe" />
              </span>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-iris)' } as CSSVars}>01 / WEB SEARCH ENGINE</div>
                <h2 className={css.panelTitle}>第三方联网搜索</h2>
              </div>
            </div>
            <TactileSwitch checked={vm.searchEnabled} color="var(--ho-iris)" label="启用第三方联网搜索" onChange={vm.onToggleSearch} />
          </div>

          <div className={css.grid4} style={{ marginBottom: '16px', opacity: vm.searchEnabled ? 1 : 0.45 }}>
            {providers.map((provider) => {
              const on = vm.searchProvider === provider.id
              return (
                <button
                  key={provider.id}
                  type="button"
                  className={css.smartTile}
                  data-on={on ? 'true' : 'false'}
                  style={{ '--tile-color': 'var(--ho-iris)', padding: '12px', textAlign: 'left', cursor: 'pointer', font: 'inherit' } as CSSVars}
                  onClick={() => { vm.onSelectSearchProvider(provider.id) }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 500, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span>{provider.name}</span>
                    {on && <span className={clsx(css.starDot, css.starDotSmall)} style={{ '--dot-color': 'var(--ho-iris)' } as CSSVars} />}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--ho-mute)' }}>{provider.hint}</div>
                </button>
              )
            })}
          </div>

          <div style={{ opacity: vm.searchEnabled ? 1 : 0.45, marginBottom: '16px' }}>
            <PrecisionSlider
              label="单次检索返回条数上限"
              valueText={`${vm.searchMaxResults} 条`}
              min={1}
              max={20}
              step={1}
              value={vm.searchMaxResults}
              disabled={!vm.searchEnabled}
              editable
              unit="条"
              inputMin={1}
              inputMax={100}
              onChange={(next) => { vm.onChangeSearchMaxResults(next, false) }}
              onCommit={(next) => { vm.onChangeSearchMaxResults(next, true) }}
            />
          </div>

          <div className={css.hoFormGrid} style={{ paddingTop: '16px', borderTop: '1px solid var(--ho-line)', opacity: vm.searchEnabled ? 1 : 0.45 }}>
            <div className={css.hoField}>
              <label className={css.hoFieldLabel} htmlFor="ho-search-key">
                <span>API Key</span>
                <span className={css.hoFieldHint} style={{ color: vm.searchHasApiKey ? 'var(--ho-status)' : 'var(--ho-mute)' }}>
                  {vm.searchHasApiKey ? `已配置 (${vm.searchApiKeyHint || '****'})` : '未配置'}
                </span>
              </label>
              <input
                id="ho-search-key"
                type="password"
                className={clsx(css.hoInput, css.hoInputMono)}
                disabled={!vm.searchEnabled}
                placeholder={vm.searchProvider === 'searxng' ? 'SearXNG 可留空' : '输入新 API Key（留空保持当前密钥）'}
                value={apiKeyDraft}
                onChange={(event) => { setApiKeyDraft(event.target.value) }}
              />
            </div>

            <div className={css.hoField}>
              <label className={css.hoFieldLabel} htmlFor="ho-search-url">
                <span>自定义端点 Base URL（可选）</span>
                <span className={css.hoFieldHint}>留空使用官方默认地址</span>
              </label>
              <input
                id="ho-search-url"
                type="url"
                className={clsx(css.hoInput, css.hoInputMono)}
                disabled={!vm.searchEnabled}
                placeholder="https://api.tavily.com/search"
                value={baseUrlDraft}
                onChange={(event) => { setBaseUrlDraft(event.target.value) }}
              />
            </div>

            <div className={css.hoField}>
              <label className={css.hoFieldLabel} htmlFor="ho-search-env">
                <span>环境变量名（可选）</span>
                <span className={css.hoFieldHint}>优先读取对应 Env 变量</span>
              </label>
              <input
                id="ho-search-env"
                type="text"
                className={clsx(css.hoInput, css.hoInputMono)}
                disabled={!vm.searchEnabled}
                placeholder="例如 TAVILY_API_KEY"
                value={apiKeyEnvDraft}
                onChange={(event) => { setApiKeyEnvDraft(event.target.value) }}
              />
            </div>

            <div className={css.hoField}>
              <label className={css.hoFieldLabel} htmlFor="ho-search-timeout">
                <span>请求超时（毫秒）</span>
                <span className={css.hoFieldHint}>2000 – 60000 ms</span>
              </label>
              <input
                id="ho-search-timeout"
                type="number"
                min={2000}
                max={60000}
                step={1000}
                className={clsx(css.hoInput, css.hoInputMono)}
                disabled={!vm.searchEnabled}
                value={timeoutMsDraft}
                onChange={(event) => { setTimeoutMsDraft(event.target.value) }}
              />
            </div>
          </div>

          <div className={css.hoFormActions} style={{ opacity: vm.searchEnabled ? 1 : 0.45 }}>
            <span style={{ fontSize: '12px', fontFamily: 'ui-monospace, monospace', color: vm.searchTestResult?.startsWith('×') ? 'var(--ho-danger)' : 'var(--ho-status)' }}>
              {vm.searchTestResult ?? '保存密钥后可立即一键测试连通性'}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                className={css.btnGhost}
                disabled={!vm.searchEnabled || vm.searchSaving}
                onClick={() => {
                  const parsedTimeout = Number.parseInt(timeoutMsDraft, 10)
                  const validTimeout = Number.isFinite(parsedTimeout) && parsedTimeout >= 2000 && parsedTimeout <= 60000
                  const safeTimeout = validTimeout ? parsedTimeout : vm.searchTimeoutMs
                  vm.onSaveSearchCredentials({
                    ...(apiKeyDraft.trim().length > 0 ? { apiKey: apiKeyDraft.trim() } : {}),
                    baseUrl: baseUrlDraft.trim(),
                    apiKeyEnv: apiKeyEnvDraft.trim(),
                    timeoutMs: safeTimeout,
                  })
                  setApiKeyDraft('')
                }}
              >
                {vm.searchSaving ? '保存中…' : '保存密钥与端点'}
              </button>
              <button type="button" className={css.btnPrimary} disabled={!vm.searchEnabled || vm.searchTesting} onClick={vm.onTestSearch}>
                {vm.searchTesting ? '测试连通中…' : '一键测试搜索'}
              </button>
            </div>
          </div>
        </SpecularPanel>
      ) : vm.renderFullMemePacks !== undefined ? (
        vm.renderFullMemePacks()
      ) : (
        <SpecularPanel accent="var(--ho-red)">
          <div className={css.panelHeadRow}>
            <div className={css.panelHeadLeft}>
              <span className={css.icBox} style={{ '--ic-color': 'var(--ho-red)' } as CSSVars}>
                <ControlCenterIcon name="spark" />
              </span>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-red)' } as CSSVars}>02 / MEME PACKS</div>
                <h2 className={css.panelTitle}>表情包图库与防刷屏</h2>
              </div>
            </div>
            <TactileSwitch checked={vm.memesEnabled} color="var(--ho-red)" label="启用表情包图库" onChange={vm.onToggleMemes} />
          </div>

          <PrecisionSlider
            label="单聊表情包防刷屏冷却"
            valueText={`${vm.memeCooldownSec} 秒`}
            min={0}
            max={300}
            step={15}
            value={vm.memeCooldownSec}
            color="var(--ho-red)"
            disabled={!vm.memesEnabled}
            editable
            unit="秒"
            inputMin={0}
            onChange={(next) => { vm.onChangeMemeCooldown(next, false) }}
            onCommit={(next) => { vm.onChangeMemeCooldown(next, true) }}
          />
        </SpecularPanel>
      )}
    </div>
  )
}

/** 07 Diagnostics & System page. */
export function DiagnosticsPage({ vm }: { readonly vm: ControlCenterViewModel }): ReactElement {
  const [subMode, setSubMode] = useState<'summary' | 'full'>('summary')
  const filtered = vm.logFilter === 'ALL' ? vm.logs : vm.logs.filter(item => item.level === vm.logFilter)
  const lvlColor: Record<ControlCenterLogItem['level'], string> = {
    INFO: 'var(--ho-iris)',
    WARN: 'var(--ho-warn)',
    ERROR: 'var(--ho-danger)',
  }

  return (
    <div className={css.stageNarrow}>
      <ControlCenterPageHeader
        kicker="07 / DIAGNOSTICS & SYSTEM"
        title="诊断与系统"
        description="实时分级运行日志、API 测速矩阵、Token 消耗遥测与 QQ 会话活动控制。"
        color="var(--ho-warn)"
      />

      {vm.renderFullDiagnostics !== undefined && (
        <div className={css.hoSeg} role="tablist" aria-label="诊断视图">
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'summary'}
            className={clsx(css.hoSegBtn, subMode === 'summary' && css.hoSegBtnActive)}
            onClick={() => { setSubMode('summary') }}
          >
            <span>今日概览与日志</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'full'}
            className={clsx(css.hoSegBtn, subMode === 'full' && css.hoSegBtnActive)}
            onClick={() => { setSubMode('full') }}
          >
            <span>完整诊断与测速</span>
          </button>
        </div>
      )}

      {subMode === 'full' && vm.renderFullDiagnostics !== undefined ? (
        vm.renderFullDiagnostics()
      ) : (
        <>

          <SpecularPanel accent="var(--ho-pin)">
            <div className={css.panelHeadRow} style={{ marginBottom: '12px' }}>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-foil)' } as CSSVars}>01 / TODAY TOKEN DISTRIBUTION</div>
                <h2 className={css.panelTitle}>今日 Token 消耗构成</h2>
              </div>
              <span className={css.tabular} style={{ fontFamily: 'ui-monospace, monospace', fontSize: '12px' }}>
                总计 {vm.tokenTotalLabel}
              </span>
            </div>

            <div style={{ height: '16px', width: '100%', display: 'flex', overflow: 'hidden', borderRadius: 4, background: 'var(--ho-well)', marginBottom: '10px' }}>
              {vm.tokenBreakdown.map(seg => (
                <div key={seg.label} style={{ width: `${seg.pct}%`, background: seg.color }} />
              ))}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', fontSize: '11.5px', color: 'var(--ho-secondary)' }}>
              {vm.tokenBreakdown.map(seg => (
                <span key={seg.label} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: 10, height: 10, borderRadius: 999, background: seg.color }} />
                  {seg.label} {seg.pct}%
                </span>
              ))}
            </div>
          </SpecularPanel>

          <SpecularPanel id="card-logs" accent="var(--ho-warn)" flash={vm.flashCardId === 'card-logs'}>
            <div className={css.panelHeadRow}>
              <div>
                <div className={css.kicker} style={{ '--k-color': 'var(--ho-warn)' } as CSSVars}>02 / LIVE RUNTIME LOGS</div>
                <h2 className={css.panelTitle}>分级运行日志</h2>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {(['ALL', 'INFO', 'WARN', 'ERROR'] as const).map(level => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => { vm.onSetLogFilter(level) }}
                    style={{
                      padding: '4px 10px', borderRadius: 5, fontFamily: 'ui-monospace, monospace', fontSize: '11px', cursor: 'pointer',
                      background: vm.logFilter === level ? 'var(--ho-ink)' : 'var(--ho-film-well)',
                      color: vm.logFilter === level ? 'var(--ho-canvas)' : 'var(--ho-secondary)',
                      border: '1px solid var(--ho-line)',
                    }}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontFamily: 'ui-monospace, monospace', fontSize: '12px' }}>
              {filtered.map((row, idx) => (
                <div key={`${row.time}-${idx}`} className={css.well} style={{ padding: '8px 12px', display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <span style={{ color: 'var(--ho-mute)', flexShrink: 0 }}>{row.time}</span>
                  <span
                    className={css.pillTag}
                    style={{ background: `color-mix(in srgb, ${lvlColor[row.level]} 14%, transparent)`, color: lvlColor[row.level], flexShrink: 0 }}
                  >
                    {row.level}
                  </span>
                  <span style={{ color: 'var(--ho-mute)', flexShrink: 0 }}>[{row.source}]</span>
                  <span style={{ minWidth: 0, wordBreak: 'break-word', color: 'var(--ho-ink)' }}>{row.message}</span>
                </div>
              ))}
            </div>
          </SpecularPanel>
        </>
      )}
    </div>
  )
}
