/**
 * Reusable SSS+ precision primitives for the Hoshiori Control Center:
 * pointer-tracked SpecularPanel, ambient-glow SmartSwitchTile, TactileSwitch,
 * filled-track PrecisionSlider, and Swiss PageHeader.
 */
import { useCallback, useEffect, useState, type CSSProperties, type PointerEvent, type ReactElement, type ReactNode } from 'react'
import clsx from 'clsx'
import { ControlCenterIcon, type ControlCenterIconName } from './ControlCenterIcons.tsx'
import css from './ControlCenter.module.css'

type CSSVars = CSSProperties & Record<`--${string}`, string>

/**
 * Frosted Swiss panel with pointer-tracked specular sheen and optional top accent strip.
 * @param props - Panel id, accent color, flash state, and children.
 * @returns Styled section element.
 */
export function SpecularPanel({
  id,
  accent,
  flash = false,
  className,
  style,
  children,
}: {
  readonly id?: string | undefined
  readonly accent?: string | undefined
  readonly flash?: boolean | undefined
  readonly className?: string | undefined
  readonly style?: CSSProperties | undefined
  readonly children: ReactNode
}): ReactElement {
  const handleMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    event.currentTarget.style.setProperty('--mx', `${event.clientX - rect.left}px`)
    event.currentTarget.style.setProperty('--my', `${event.clientY - rect.top}px`)
  }, [])

  const handleLeave = useCallback((event: PointerEvent<HTMLElement>) => {
    event.currentTarget.style.setProperty('--mx', '-300px')
    event.currentTarget.style.setProperty('--my', '-300px')
  }, [])

  const mergedStyle: CSSVars = {
    ...style,
    ...(accent !== undefined ? { '--p-accent': accent } : {}),
  }

  return (
    <section
      id={id}
      className={clsx(
        css.panel,
        accent !== undefined && css.panelAccentTop,
        flash && css.panelFlash,
        className,
      )}
      style={mergedStyle}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
    >
      {children}
    </section>
  )
}

/**
 * Tactile capsule switch matching the SSS+ Flagship preview.
 * @param props - Switch checked state, semantic color, aria label, and toggle callback.
 * @returns Accessible switch button.
 */
export function TactileSwitch({
  checked,
  color = 'var(--ho-iris)',
  label,
  disabled = false,
  onChange,
}: {
  readonly checked: boolean
  readonly color?: string
  readonly label: string
  readonly disabled?: boolean
  readonly onChange: (next: boolean) => void
}): ReactElement {
  const style: CSSVars = { '--sw-color': color }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={css.hoSwitch}
      style={style}
      onClick={() => { onChange(!checked) }}
    />
  )
}

/**
 * Smart appliance switch tile with radial corner ambient glow when active.
 * @param props - Tile title, subtitle, active state, color, icon, and change callback.
 * @returns Tile element.
 */
export function SmartSwitchTile({
  title,
  subtitle,
  checked,
  color,
  icon,
  disabled = false,
  onChange,
}: {
  readonly title: string
  readonly subtitle: string
  readonly checked: boolean
  readonly color: string
  readonly icon: ControlCenterIconName
  readonly disabled?: boolean
  readonly onChange: (next: boolean) => void
}): ReactElement {
  const tileStyle: CSSVars = { '--tile-color': color }
  const iconStyle: CSSVars = { '--ic-color': checked ? color : 'var(--ho-mute)' }
  const dotStyle: CSSVars = { '--dot-color': color }
  return (
    <div className={css.smartTile} data-on={checked ? 'true' : 'false'} style={tileStyle}>
      <div className={css.smartTileTop}>
        <span className={css.icBox} style={iconStyle}>
          <ControlCenterIcon name={icon} />
        </span>
        <TactileSwitch
          checked={checked}
          color={color}
          label={title}
          disabled={disabled}
          onChange={onChange}
        />
      </div>
      <div>
        <div className={css.smartTileTitle}>
          <span>{title}</span>
          {checked && <span className={clsx(css.starDot, css.starDotSmall)} style={dotStyle} />}
        </div>
        <div className={css.smartTileSub}>{subtitle}</div>
      </div>
    </div>
  )
}

/**
 * Precision range slider with dynamically filled color track, optional dashed inline numeric input,
 * and optional tick labels.
 * @param props - Numeric bounds, current value, display text, editable config, semantic color, and handlers.
 * @returns Labeled slider block.
 */
export function PrecisionSlider({
  label,
  valueText,
  min,
  max,
  step,
  value,
  color = 'var(--ho-iris)',
  ticks,
  disabled = false,
  editable = false,
  unit,
  inputMin,
  inputMax,
  onChange,
  onCommit,
}: {
  readonly label: string
  readonly valueText: string
  readonly min: number
  readonly max: number
  readonly step: number
  readonly value: number
  readonly color?: string
  readonly ticks?: readonly string[]
  readonly disabled?: boolean
  readonly editable?: boolean
  readonly unit?: string
  readonly inputMin?: number
  readonly inputMax?: number
  readonly onChange: (value: number) => void
  readonly onCommit?: (value: number) => void
}): ReactElement {
  const [draft, setDraft] = useState(String(value))
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (!editing) {
      setDraft(String(value))
    }
  }, [editing, value])

  const clampedForBar = Math.min(max, Math.max(min, value))
  const pct = max > min ? Math.max(0, Math.min(100, Math.round(((clampedForBar - min) / (max - min)) * 100))) : 0
  const sliderStyle: CSSVars = {
    '--sl-color': color,
    '--pct': `${pct}%`,
  }

  const commitDraft = (): void => {
    setEditing(false)
    const parsed = Number(draft.trim())
    if (!Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    const lower = inputMin ?? 0
    let next = Math.max(lower, parsed)
    if (inputMax !== undefined) next = Math.min(inputMax, next)
    setDraft(String(next))
    onChange(next)
    onCommit?.(next)
  }

  return (
    <div className={css.sliderRow} style={disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined}>
      <div className={css.sliderLabelRow}>
        <span className={css.sliderLabel}>{label}</span>
        {editable ? (
          <label className={css.sliderEditableBox} style={{ '--sl-color': color } as CSSVars} title="点击可直接输入自定义数值">
            <input
              type="text"
              inputMode="decimal"
              className={css.sliderEditableInput}
              aria-label={`${label}自定义数值`}
              disabled={disabled}
              value={editing ? draft : String(value)}
              onFocus={(event) => {
                setEditing(true)
                setDraft(String(value))
                event.currentTarget.select()
              }}
              onChange={(event) => { setDraft(event.target.value) }}
              onBlur={commitDraft}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.currentTarget.blur()
                } else if (event.key === 'Escape') {
                  setEditing(false)
                  setDraft(String(value))
                  event.currentTarget.blur()
                }
              }}
            />
            {unit !== undefined && <span className={css.sliderEditableUnit}>{unit}</span>}
          </label>
        ) : (
          <span className={css.sliderValue} style={{ color }}>{valueText}</span>
        )}
      </div>
      <input
        type="range"
        className={css.hoSlider}
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={clampedForBar}
        disabled={disabled}
        style={sliderStyle}
        onChange={(event) => { onChange(Number(event.target.value)) }}
        onMouseUp={(event) => { onCommit?.(Number(event.currentTarget.value)) }}
        onTouchEnd={(event) => { onCommit?.(Number(event.currentTarget.value)) }}
        onKeyUp={(event) => { onCommit?.(Number(event.currentTarget.value)) }}
      />
      {ticks !== undefined && (
        <div className={css.sliderTicks}>
          {ticks.map(tick => <span key={tick}>{tick}</span>)}
        </div>
      )}
    </div>
  )
}

/**
 * Editorial Swiss section header with kicker square, title, description, and ruler strip.
 * @param props - Kicker string, title, description, and accent color.
 * @returns Header block.
 */
export function ControlCenterPageHeader({
  kicker,
  title,
  description,
  color,
}: {
  readonly kicker: string
  readonly title: string
  readonly description: string
  readonly color: string
}): ReactElement {
  const kickerStyle: CSSVars = { '--k-color': color }
  return (
    <header className={css.pageHeader}>
      <div>
        <div className={css.kicker} style={{ ...kickerStyle, marginBottom: '6px' }}>{kicker}</div>
        <h1 className={css.pageTitle}>{title}</h1>
        <p className={css.pageDesc}>{description}</p>
      </div>
      <div className={css.headerRulerBox} aria-hidden="true">
        <div className={css.headerRulerMeta}>
          <span>SWISS 12·COL</span>
          <span style={{ color }}>✦</span>
        </div>
        <div className={css.ruler} />
      </div>
    </header>
  )
}
