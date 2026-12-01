import { ChevronDown } from 'lucide-react'
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
  type SelectHTMLAttributes,
  useId,
} from 'react'
import s from './controls.module.css'

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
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

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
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
  label: string
  disabled?: boolean
}

/** Native radios: arrow keys, Home/End and screen readers work without script. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly SegmentOption<T>[]
  value: T | null
  onChange: (value: T) => void
}) {
  const name = useId()
  const labelId = `${name}-label`
  return (
    <LabeledRow label={label} labelId={labelId}>
      <div className={s.segmented} role="radiogroup" aria-labelledby={labelId}>
        {options.map((option) => (
          <label key={option.value} className={s.segment}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={option.disabled}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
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

export { cx, s as controlStyles }
