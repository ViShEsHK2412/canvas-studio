import { ChevronDown } from 'lucide-react'
import {
  type ComponentPropsWithRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  useId,
} from 'react'
import s from './controls.module.css'

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: 'panel' | 'primary' | 'secondary' | 'ghost'
}

export function Button({ variant = 'panel', className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(s.button, variant !== 'panel' && s[variant], className)}
      {...rest}
    />
  )
}

export interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'aria-label'> {
  /** Accessible name; also shown as the native tooltip. Required: icon-only controls need a name. */
  label: string
  /** Shortcut appended to the tooltip, e.g. "Ctrl+Z". */
  shortcut?: string
  size?: 'default' | 'small'
  shape?: 'panel' | 'pill'
  children: ReactNode
}

export function IconButton({
  label,
  shortcut,
  size = 'default',
  shape = 'panel',
  className,
  type = 'button',
  title,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? (shortcut ? `${label} (${shortcut})` : label)}
      className={cx(
        s.iconButton,
        size === 'small' && s.small,
        shape === 'pill' && s.pill,
        className,
      )}
      {...rest}
    />
  )
}

export function FieldsRow({
  columns = 2,
  trailing,
  children,
}: {
  columns?: number
  trailing?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={s.fields}
      data-trailing={trailing || undefined}
      style={{ '--cols': columns } as CSSProperties}
    >
      {children}
    </div>
  )
}

export function LabeledRow({
  label,
  labelId,
  children,
}: {
  label: string
  labelId?: string
  children: ReactNode
}) {
  return (
    <div className={s.row}>
      <span className={s.rowLabel} id={labelId}>
        {label}
      </span>
      {children}
    </div>
  )
}

export interface SegmentOption<T extends string> {
  value: T
  /** Visible text, or the accessible name and tooltip when `icon` is shown instead. */
  label: string
  /** An icon in place of the text (DESIGN §9.4), for options whose words don't fit. */
  icon?: ReactNode
  /** Accessible name when the visible text is a glyph ("AB" → "Uppercase"). */
  name?: string
  disabled?: boolean
}

/** Native radios: arrow keys, Home/End and screen readers work without script. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  hideLabel,
  disabled,
}: {
  label: string
  options: readonly SegmentOption<T>[]
  value: T | null
  onChange: (value: T) => void
  /** Drop the visible label column (the label stays as the group's accessible name). */
  hideLabel?: boolean
  disabled?: boolean
}) {
  const name = useId()
  const labelId = `${name}-label`
  const group = (
    <div
      className={s.segmented}
      role="radiogroup"
      aria-labelledby={hideLabel ? undefined : labelId}
      aria-label={hideLabel ? label : undefined}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={s.segment}
          title={option.icon ? option.label : undefined}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            disabled={disabled || option.disabled}
            aria-label={option.icon ? option.label : option.name}
            onChange={() => onChange(option.value)}
          />
          {option.icon ?? option.label}
        </label>
      ))}
    </div>
  )
  if (hideLabel) return group
  return (
    <LabeledRow label={label} labelId={labelId}>
      {group}
    </LabeledRow>
  )
}

export function Switch({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className={s.switchRow}>
      <span>{label}</span>
      <input
        className={s.switch}
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
    </label>
  )
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> {
  label: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
}

export function Select({ label, options, onChange, id, ...rest }: SelectProps) {
  const generated = useId()
  const selectId = id ?? generated
  return (
    <div className={s.row}>
      <label className={s.rowLabel} htmlFor={selectId}>
        {label}
      </label>
      <div className={s.select}>
        <select id={selectId} onChange={(e) => onChange(e.currentTarget.value)} {...rest}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden />
      </div>
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={s.kbd}>{children}</kbd>
}

export type StatusKind = 'connected' | 'connecting' | 'stopped'

/** State is carried by shape (solid / hollow / dim) and by the text label, never by color. */
export function StatusDot({
  kind,
  label,
  hideLabel,
}: {
  kind: StatusKind
  label: string
  hideLabel?: boolean
}) {
  return (
    <span className={s.status} role="status">
      <span className={s.dot} data-kind={kind} aria-hidden />
      <span className={hideLabel ? 'visually-hidden' : undefined}>{label}</span>
    </span>
  )
}

export type AnchorAxis = 'start' | 'center' | 'end'
export interface AnchorValue {
  x: AnchorAxis
  y: AnchorAxis
}

const AXES: readonly AnchorAxis[] = ['start', 'center', 'end']
const ROW_NAMES = { start: 'Top', center: 'Center', end: 'Bottom' } as const
const COL_NAMES = { start: 'left', center: 'center', end: 'right' } as const
const ARROW_X: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 }
const ARROW_Y: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 }
const anchorName = (x: AnchorAxis, y: AnchorAxis) =>
  x === 'center' && y === 'center' ? 'Center' : `${ROW_NAMES[y]} ${COL_NAMES[x]}`

/**
 * 3×3 alignment picker (DESIGN §9.9). A radiogroup with roving focus; arrow keys move in 2D and
 * selection follows focus. `null` means mixed (nothing selected; the center cell takes Tab).
 */
export function AnchorGrid({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string
  value: AnchorValue | null
  onChange: (value: AnchorValue) => void
  disabled?: boolean
}) {
  const focusX = value?.x ?? 'center'
  const focusY = value?.y ?? 'center'
  const move = (e: KeyboardEvent<HTMLButtonElement>, x: AnchorAxis, y: AnchorAxis) => {
    const dx = ARROW_X[e.key] ?? 0
    const dy = ARROW_Y[e.key] ?? 0
    if (!dx && !dy) return
    e.preventDefault()
    const nx = AXES[Math.min(2, Math.max(0, AXES.indexOf(x) + dx))] ?? x
    const ny = AXES[Math.min(2, Math.max(0, AXES.indexOf(y) + dy))] ?? y
    const grid = e.currentTarget.parentElement
    grid?.querySelector<HTMLButtonElement>(`[data-x="${nx}"][data-y="${ny}"]`)?.focus()
    if (nx !== value?.x || ny !== value?.y) onChange({ x: nx, y: ny })
  }
  return (
    <div className={s.anchor} role="radiogroup" aria-label={label} aria-disabled={disabled}>
      {AXES.flatMap((y) =>
        AXES.map((x) => {
          const checked = value?.x === x && value?.y === y
          return (
            // biome-ignore lint/a11y/useSemanticElements: native radios only move in 1D; this grid needs 2D arrows.
            <button
              key={`${x}-${y}`}
              type="button"
              role="radio"
              className={s.anchorCell}
              data-x={x}
              data-y={y}
              aria-checked={checked}
              aria-label={anchorName(x, y)}
              title={anchorName(x, y)}
              disabled={disabled}
              tabIndex={x === focusX && y === focusY ? 0 : -1}
              onClick={() => !checked && onChange({ x, y })}
              onKeyDown={(e) => move(e, x, y)}
            >
              <span aria-hidden />
            </button>
          )
        }),
      )}
    </div>
  )
}

export { cx, s as controlStyles }
