import { ChevronDown } from 'lucide-react'
import {
  type ComponentPropsWithRef,
  type CSSProperties,
  createContext,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from 'react'
import s from './controls.module.css'
import { mergeRefs, useTooltip } from './tooltip.tsx'

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

const ReadOnlyContext = createContext(false)

/**
 * Edits are paused for everything inside (the server is away), but the values are still worth
 * reading. Fields, sliders, checkboxes, segmented controls and menus inside render read-only at
 * their normal contrast instead of dimmed, and stay non-editable; actions (buttons) stay disabled.
 * The 50% dim is kept for controls that genuinely don't apply (phase-2f interface review #7).
 */
export function ReadOnly({ when, children }: { when: boolean; children: ReactNode }) {
  return <ReadOnlyContext value={when}>{children}</ReadOnlyContext>
}

/** True inside `<ReadOnly when>`: show the value, block every edit, don't dim. */
export const useReadOnly = () => useContext(ReadOnlyContext)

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
  /** Accessible name; also shown as the tooltip (DESIGN §9.13). Required: icon-only controls need a name. */
  label: string
  /** Shortcut shown as a Kbd in the tooltip, e.g. "Ctrl+Z". */
  shortcut?: string
  size?: 'default' | 'small'
  shape?: 'panel' | 'pill'
  /**
   * Why the action can't be used right now, e.g. "horizontal layouts only". The button then stays
   * focusable (`aria-disabled`, clicks ignored) so keyboard and screen-reader users get the reason
   * too: it is the button's description and shows in its tooltip (better-accessibility: never a
   * reason only on a natively disabled control; WCAG 1.3.1, 3.3.2).
   */
  unavailable?: string | undefined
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
  unavailable,
  ref,
  children,
  onClick,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onFocus,
  onBlur,
  'aria-describedby': describedBy,
  ...rest
}: IconButtonProps) {
  // One tooltip: ours replaces the native `title` (spec 17 §C); an explicit `title` overrides the text.
  const reasonId = useId()
  const name = title ?? label
  const { trigger, tooltip } = useTooltip({
    label: unavailable ? `${name} (${unavailable})` : name,
    shortcut,
  })
  return (
    <button
      type={type}
      aria-label={label}
      aria-disabled={unavailable ? true : undefined}
      aria-describedby={
        [describedBy, unavailable ? reasonId : null, trigger['aria-describedby']]
          .filter(Boolean)
          .join(' ') || undefined
      }
      className={cx(
        s.iconButton,
        size === 'small' && s.small,
        shape === 'pill' && s.pill,
        className,
      )}
      {...rest}
      ref={mergeRefs(ref, trigger.ref)}
      onClick={(e) => {
        if (unavailable) e.preventDefault()
        else onClick?.(e)
      }}
      onPointerEnter={(e) => {
        trigger.onPointerEnter(e)
        onPointerEnter?.(e)
      }}
      onPointerLeave={(e) => {
        trigger.onPointerLeave(e)
        onPointerLeave?.(e)
      }}
      onPointerDown={(e) => {
        trigger.onPointerDown(e)
        onPointerDown?.(e)
      }}
      onFocus={(e) => {
        trigger.onFocus(e)
        onFocus?.(e)
      }}
      onBlur={(e) => {
        trigger.onBlur(e)
        onBlur?.(e)
      }}
    >
      {children}
      {unavailable ? (
        <span id={reasonId} hidden>
          {unavailable}
        </span>
      ) : null}
      {tooltip}
    </button>
  )
}

/**
 * One row of the panel grid (spec 17 §A, Graphite / FigCraft / Penpot): `columns` equal field
 * columns, then a 28px trailing lane for a row action (lock, toggle). Children fill the columns in
 * order; a child after the last column sits in the lane. Wrap a control in `Wide` to span the
 * field columns.
 */
export function FieldsRow({
  columns = 2,
  children,
}: {
  columns?: number
  /** @deprecated Every row has the trailing lane now. */
  trailing?: boolean
  children: ReactNode
}) {
  return (
    <div className={s.fields} style={{ '--cols': columns } as CSSProperties}>
      {children}
    </div>
  )
}

/** A control spanning every field column of a FieldsRow, leaving the trailing lane. */
export function Wide({ children }: { children: ReactNode }) {
  return <div className={s.wide}>{children}</div>
}

/**
 * Caption on top of the rows it names (open-pencil PanelFieldGroup, FigCraft caption band, Figma
 * UI3): 11/500 `--fg-muted`, a 16px band, 4px above. The rows are a `group` named by the caption.
 */
export function FieldGroup({ caption, children }: { caption?: string; children: ReactNode }) {
  const id = useId()
  // No caption where the section title already names the rows (open-pencil PositionSection: X/Y
  // carry their own letters under the "Position" title, no sub-label).
  if (!caption) return <div className={s.group}>{children}</div>
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset legend cannot sit in a flex column with a 4px gap.
    <div className={s.group} role="group" aria-labelledby={id}>
      <span id={id} className={s.caption}>
        {caption}
      </span>
      {children}
    </div>
  )
}

/**
 * A caption over one control inside a row cell (open-pencil TypographySection: Weight | Size).
 * `htmlFor` makes it a real label; otherwise the cell is a group named by it.
 */
export function Captioned({
  caption,
  htmlFor,
  children,
}: {
  caption: string
  htmlFor?: string
  children: ReactNode
}) {
  const id = useId()
  if (htmlFor)
    return (
      <div className={s.stack}>
        <label className={s.caption} htmlFor={htmlFor}>
          {caption}
        </label>
        {children}
      </div>
    )
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset legend cannot sit in a flex column with a 4px gap.
    <div className={s.stack} role="group" aria-labelledby={id}>
      <span id={id} className={s.caption}>
        {caption}
      </span>
      {children}
    </div>
  )
}

/** Label on top of its control (formerly beside it in a 76px column; spec 17 §A drops that). */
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
    <div className={s.stack}>
      <span className={s.caption} id={labelId}>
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

/**
 * Native radios: arrow keys, Home/End and screen readers work without script. Mixed = nothing
 * selected (Penpot, Graphite). With `onPreview`, press and slide across the options previews each
 * one and the release commits once (tldraw StylePanelButtonPicker); a pointer choice then hands
 * focus back to the page so single-key tools work (tldraw).
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  onPreview,
  onCancel,
  hideLabel,
  disabled,
}: {
  label: string
  options: readonly SegmentOption<T>[]
  value: T | null
  onChange: (value: T) => void
  onPreview?: (value: T) => void
  onCancel?: () => void
  /** Keep the label for assistive tech only (the options say enough). */
  hideLabel?: boolean
  disabled?: boolean
}) {
  const name = useId()
  const labelId = `${name}-label`
  const readOnly = useReadOnly()
  // A press-and-slide gesture: the option under the pointer, and whether anything changed.
  const press = useRef<{ current: T; moved: boolean; done?: boolean } | null>(null)
  useEffect(() => {
    const end = () => {
      const p = press.current
      if (!p || p.done) return
      p.done = true
      if (p.current !== value || p.moved) onChange(p.current)
      else onCancel?.()
      // The click (and its focus) lands after pointerup: let it, then hand focus back (tldraw).
      setTimeout(() => {
        press.current = null
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.name === name) active.blur()
      })
    }
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  })
  const group = (
    <div
      className={s.segmented}
      data-readonly={readOnly || undefined}
      role="radiogroup"
      aria-labelledby={hideLabel ? undefined : labelId}
      aria-label={hideLabel ? label : undefined}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={s.segment}
          title={option.icon ? option.label : undefined}
          onPointerDown={(e) => {
            if (!onPreview || e.button !== 0 || disabled || readOnly || option.disabled) return
            press.current = { current: option.value, moved: false }
            onPreview(option.value)
          }}
          onPointerEnter={() => {
            const p = press.current
            if (!p || p.done || !onPreview || option.disabled || p.current === option.value) return
            press.current = { current: option.value, moved: true }
            onPreview(option.value)
          }}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            disabled={disabled || readOnly || option.disabled}
            aria-label={option.icon ? option.label : option.name}
            onChange={() => {
              // A pointer press commits on release (above); keys commit at once.
              if (!press.current) onChange(option.value)
            }}
          />
          {option.icon ?? option.label}
        </label>
      ))}
    </div>
  )
  if (hideLabel) return group
  return (
    <div className={s.stack}>
      <span className={s.caption} id={labelId}>
        {label}
      </span>
      {group}
    </div>
  )
}

/**
 * A boolean as a checkbox row (spec 17 §B: Clip content, Hidden, Locked; Graphite CheckboxInput).
 * The box leads and the label follows. `mixed`: the selection disagrees, shown as a dash
 * (indeterminate, read as "mixed"); checking it applies to every layer.
 */
export function Checkbox({
  label,
  checked,
  mixed = false,
  onChange,
  disabled,
}: {
  label: string
  checked: boolean
  mixed?: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  const readOnly = useReadOnly()
  return (
    <label className={s.checkRow} data-readonly={readOnly || undefined}>
      <input
        ref={(el) => {
          if (el) el.indeterminate = mixed
        }}
        className={s.check}
        type="checkbox"
        checked={mixed ? false : checked}
        // Read-only stays focusable and readable; the click is refused (native checkboxes have no
        // readonly state).
        disabled={disabled && !readOnly}
        aria-readonly={readOnly || undefined}
        onClick={(e) => {
          if (readOnly) e.preventDefault()
        }}
        onChange={(e) => {
          if (mixed) e.currentTarget.indeterminate = true
          onChange(mixed ? true : e.currentTarget.checked)
        }}
      />
      <span>{label}</span>
    </label>
  )
}

export interface FieldMenuOption {
  value: string
  label: string
  /** Starts a new group under a divider (e.g. "Add min width" after Fixed / Hug / Fill). */
  separated?: boolean
}

/**
 * A text trigger inside a field that opens a short list (open-pencil SizeAxisField: Fixed / Hug /
 * Fill, then add or remove min / max). A transparent native select sits over the trigger.
 */
export function FieldMenu({
  label,
  value,
  text,
  options,
  onChange,
  disabled,
}: {
  /** Accessible name, e.g. "Width sizing". */
  label: string
  value: string
  /**
   * What the trigger shows besides its chevron, e.g. "Hug". Empty for the default choice: the
   * trigger is then the 20px chevron slot of open-pencil's number field.
   */
  text?: string
  options: readonly FieldMenuOption[]
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const readOnly = useReadOnly()
  return (
    <span className={s.fieldMenu} data-readonly={readOnly || undefined}>
      {text ? <span aria-hidden>{text}</span> : null}
      <ChevronDown size={12} aria-hidden />
      <select
        aria-label={label}
        value={value}
        disabled={disabled || readOnly}
        onChange={(e) => onChange(e.currentTarget.value)}
      >
        {options.map((o) => (
          <Fragment key={o.value}>
            {o.separated ? <hr /> : null}
            <option value={o.value}>{o.label}</option>
          </Fragment>
        ))}
      </select>
    </span>
  )
}

/**
 * A boolean as a switch (DESIGN §9.5). `mixed`: the selected layers disagree. The control is then a
 * native checkbox in its indeterminate state (screen readers say "mixed"; ARIA switches can't),
 * the thumb sits in the middle, and turning it on applies to every layer.
 */
export function Switch({
  label,
  checked,
  mixed = false,
  onChange,
  disabled,
}: {
  label: string
  checked: boolean
  mixed?: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  const readOnly = useReadOnly()
  return (
    <label className={s.switchRow} data-readonly={readOnly || undefined}>
      <span>{label}</span>
      <input
        ref={(el) => {
          if (el) el.indeterminate = mixed
        }}
        className={s.switch}
        type="checkbox"
        role={mixed ? undefined : 'switch'}
        aria-checked={mixed ? undefined : checked}
        checked={mixed ? false : checked}
        disabled={disabled && !readOnly}
        aria-readonly={readOnly || undefined}
        onClick={(e) => {
          if (readOnly) e.preventDefault()
        }}
        onChange={(e) => {
          // The click clears `indeterminate`; it stays mixed until the document says otherwise.
          if (mixed) e.currentTarget.indeterminate = true
          onChange(mixed ? true : e.currentTarget.checked)
        }}
      />
    </label>
  )
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> {
  label: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
  /** Keep the label for assistive tech only (a caption above or the value says enough). */
  hideLabel?: boolean
}

const measure = (
  typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
) as CanvasRenderingContext2D

/** Native select; its label sits on top as a caption (open-pencil, Figma UI3), never beside it. */
export function Select({
  label,
  options,
  onChange,
  id,
  hideLabel,
  disabled,
  ...rest
}: SelectProps) {
  const readOnly = useReadOnly()
  const generated = useId()
  const selectId = id ?? generated
  const ref = useRef<HTMLSelectElement>(null)
  // A value too long for the box is shown in full as a tooltip (spec: nothing clipped without one).
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const text = el.selectedOptions[0]?.textContent ?? ''
    const cs = getComputedStyle(el)
    measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const room =
      el.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight)
    if (room > 0 && measure.measureText(text).width > room) el.title = text
    else el.removeAttribute('title')
  })
  return (
    <div className={s.stack}>
      <label className={hideLabel ? 'visually-hidden' : s.caption} htmlFor={selectId}>
        {label}
      </label>
      <div className={s.select}>
        {/* A native select has no read-only state: it stays disabled, drawn at full contrast. */}
        <select
          ref={ref}
          id={selectId}
          disabled={disabled || readOnly}
          onChange={(e) => onChange(e.currentTarget.value)}
          {...rest}
        >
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
  direction,
}: {
  label: string
  value: AnchorValue | null
  onChange: (value: AnchorValue) => void
  disabled?: boolean
  /** Auto layout flow: the active cell becomes a bar along it (FigCraft layout_panel.rs). */
  direction?: 'row' | 'column'
}) {
  const readOnly = useReadOnly()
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
    <div
      className={s.anchor}
      role="radiogroup"
      aria-label={label}
      aria-disabled={(disabled && !readOnly) || undefined}
      aria-readonly={readOnly || undefined}
      data-direction={direction}
    >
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
              disabled={disabled || readOnly}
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
