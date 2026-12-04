import { Pipette } from 'lucide-react'
import {
  type CSSProperties,
  createContext,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import {
  alphaOf,
  CHANNELS,
  type ColorFormat,
  type ColorValue,
  channelsOf,
  formatOf,
  fromChannels,
  fromHsv,
  hexOf,
  hsvOf,
  inSrgb,
  parseColor,
  parseColorInput,
} from '../color.ts'
import { stepMultiplier } from '../numberField.machine.ts'
import s from './color.module.css'
import { controlStyles as cs, cx, IconButton, Segmented, useReadOnly } from './controls.tsx'
import { FieldError, NumberField } from './fields.tsx'
import { Popover } from './popover.tsx'

export type { ColorFormat, ColorValue } from '../color.ts'

const FORMATS = [
  { value: 'hex', label: 'Hex' },
  { value: 'rgb', label: 'RGB' },
  { value: 'hsl', label: 'HSL' },
  { value: 'oklch', label: 'OKLCH' },
] as const

const NAV_KEYS: Record<string, number> = {
  ArrowRight: 1,
  ArrowUp: 1,
  ArrowLeft: -1,
  ArrowDown: -1,
  PageUp: 10,
  PageDown: -10,
  Home: 0,
  End: 0,
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const sameValue = (a: ColorValue, b: ColorValue) => a.color === b.color && a.opacity === b.opacity

/**
 * The colours already used in the document, most used first (Excalidraw "top picks", Penpot file
 * colours, Figma "On this page"). A getter, read when a picker opens, so a closed picker costs
 * nothing.
 */
export const DocumentColorsContext = createContext<(() => readonly ColorValue[]) | null>(null)

/** Two rows of 9 in the 240px picker (Excalidraw shows its most used colours, not all of them). */
const MAX_SWATCHES = 18

/** Rounded share for names: "#4F46E5, 40%". */
const swatchName = (v: ColorValue) =>
  `${v.color}${v.opacity < 1 ? `, ${Math.round(v.opacity * 100)}%` : ''}`

/**
 * One row of chips (a toolbar: one Tab stop, arrows move between chips, as Excalidraw's top
 * picks). Clicking a chip applies its colour and opacity in one step.
 */
function DocumentSwatches({
  current,
  onPick,
}: {
  current: ColorValue
  onPick: (value: ColorValue) => void
}) {
  const getColors = useContext(DocumentColorsContext)
  // Read once when the picker opens: the list doesn't reshuffle under the pointer while editing.
  const [colors] = useState(() => (getColors?.() ?? []).slice(0, MAX_SWATCHES))
  const [focus, setFocus] = useState(0)
  const captionId = useId()
  const readOnly = useReadOnly()
  if (colors.length === 0) return null
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = colors.length - 1
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? Math.min(last, i + 1)
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? Math.max(0, i - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null
    if (next === null) return
    e.preventDefault()
    setFocus(next)
    e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
  }
  return (
    <div className={s.documentColors}>
      <span id={captionId} className={cs.caption}>
        Document colors
      </span>
      <div className={s.swatches} role="toolbar" aria-labelledby={captionId}>
        {colors.map((v, i) => (
          <button
            key={`${v.color}|${v.opacity}`}
            type="button"
            className={s.chip}
            aria-label={swatchName(v)}
            aria-pressed={sameValue(v, current)}
            title={swatchName(v)}
            tabIndex={i === focus ? 0 : -1}
            disabled={readOnly}
            onFocus={() => setFocus(i)}
            onKeyDown={(e) => move(e, i)}
            onClick={() => onPick(v)}
          >
            <span style={{ background: v.color, opacity: v.opacity }} />
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Hex text input in a field box, after `prefix` (the swatch or "#"): upper-case, selects all on
 * focus, takes #rgb / #rrggbb / #rrggbbaa or any CSS color. Text it can't read stays, with a message.
 *
 * A color hex can't say exactly (outside sRGB, or with its own alpha such as #ff000080 or
 * `transparent`) is shown as written, never as a lossy hex: an untouched field writes nothing, and
 * the opacity field next to it keeps editing only the paint's opacity. Its accessible name then
 * says "color" rather than "hex".
 */
function HexInput({
  label,
  color,
  onCommit,
  disabled,
  prefix,
  bare,
}: {
  /** Accessible name for a hex value and for any other color, e.g. "Fill hex" / "Fill color". */
  label: { hex: string; other: string }
  color: string | 'mixed'
  onCommit: (value: { color: string; opacity?: number }) => void
  disabled?: boolean | undefined
  prefix?: ReactNode
  /** Only the input: it sits in a larger field (a paint field). */
  bare?: boolean
}) {
  const readOnly = useReadOnly()
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const draftRef = useRef<string | null>(null)
  const errorId = useId()
  const isHex = color === 'mixed' || (!!parseColor(color) && inSrgb(color) && alphaOf(color) >= 1)
  let display = ''
  if (color !== 'mixed') display = isHex ? hexOf(color).slice(1) : color
  const update = (next: string | null) => {
    draftRef.current = next
    setDraft(next)
  }
  const commit = () => {
    const text = draftRef.current
    if (text === null || text.trim() === '' || text.trim() === display) {
      update(null)
      setInvalid(false)
      return
    }
    const parsed = parseColorInput(text)
    if (!parsed) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    update(null)
    onCommit(parsed)
  }
  const input = (
    <input
      className={cx(cs.input, s.hex)}
      type="text"
      autoComplete="off"
      spellCheck={false}
      aria-label={isHex ? label.hex : label.other}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? errorId : undefined}
      disabled={disabled && !readOnly}
      readOnly={readOnly}
      title={isHex ? undefined : display}
      placeholder={color === 'mixed' ? 'Mixed' : undefined}
      value={draft ?? display}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setInvalid(false)
        update(e.currentTarget.value)
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
          // tldraw / Excalidraw (spec 17 §C): Enter hands focus back to the canvas; text that
          // isn't a color stays focused so it can be fixed.
          const el = e.currentTarget
          if (draftRef.current === null) el.blur()
        } else if (e.key === 'Escape' && draftRef.current !== null) {
          // First Escape drops the edit; the next one may close a surrounding popover.
          e.preventDefault()
          update(null)
          setInvalid(false)
        }
      }}
    />
  )
  return (
    <>
      {bare ? (
        input
      ) : (
        <div
          className={cs.field}
          data-disabled={(disabled && !readOnly) || undefined}
          data-readonly={readOnly || undefined}
          data-invalid={invalid || undefined}
        >
          {prefix}
          {input}
        </div>
      )}
      {invalid ? (
        <FieldError id={errorId}>
          {isHex
            ? 'Enter a hex color, such as 1A2B3C'
            : 'Enter a hex or CSS color, such as 1A2B3C or oklch(0.7 0.1 200)'}
        </FieldError>
      ) : null}
    </>
  )
}

/**
 * Pointer + keyboard plumbing shared by the plane and the tracks: pointer capture, primary button,
 * Escape cancels a drag, keys preview while held and commit on release.
 */
function useSurface(handlers: {
  point: (fx: number, fy: number) => void
  key: (e: KeyboardEvent<HTMLDivElement>) => boolean
  end: () => void
  /** Returns true when there was a gesture to cancel. */
  cancel: () => boolean
}) {
  const [dragging, setDragging] = useState(false)
  const latest = useRef(handlers)
  latest.current = handlers

  useEffect(() => {
    if (!dragging) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setDragging(false)
      latest.current.cancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [dragging])

  const pointAt = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    latest.current.point(
      clamp01((e.clientX - r.left) / (r.width || 1)),
      clamp01((e.clientY - r.top) / (r.height || 1)),
    )
  }
  const stop = (commit: boolean) => {
    if (!dragging) return
    setDragging(false)
    if (commit) latest.current.end()
    else latest.current.cancel()
  }
  return {
    'data-dragging': dragging || undefined,
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.currentTarget.focus({ preventScroll: true })
      e.currentTarget.setPointerCapture(e.pointerId)
      setDragging(true)
      pointAt(e)
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      if (dragging) pointAt(e)
    },
    onPointerUp: () => stop(true),
    onPointerCancel: () => stop(false),
    onLostPointerCapture: () => stop(true),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      // Escape cancels a key hold; with nothing to cancel it is left to close the popover.
      if (e.key === 'Escape' ? latest.current.cancel() : latest.current.key(e)) e.preventDefault()
    },
    onKeyUp: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key in NAV_KEYS) latest.current.end()
    },
    onBlur: () => latest.current.end(),
  }
}

export interface ColorPickerProps {
  /** Any CSS color string the schema allows. */
  color: string
  /** 0..1, kept beside the color (the color strings this writes are opaque). */
  opacity: number
  onPreview?: (value: ColorValue) => void
  onCommit: (value: ColorValue) => void
  onCancel?: () => void
}

/**
 * Saturation/value plane, hue and alpha tracks, and per-channel fields in Hex · RGB · HSL · OKLCH.
 * Edits are written in the chosen format (`#rrggbb`, `rgb()`, `hsl()`, `oklch(L C H)`). Live
 * preview while dragging; one commit per drag, key hold or field edit; Escape cancels a drag.
 */
export function ColorPicker({ color, opacity, onPreview, onCommit, onCancel }: ColorPickerProps) {
  const [draft, setDraft] = useState<ColorValue | null>(null)
  const [format, setFormat] = useState<ColorFormat>(() => formatOf(color))
  const [hue, setHue] = useState(() => hsvOf(color).h)
  const session = useRef<{ start: ColorValue; last: ColorValue } | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new document value replaces the draft.
  useEffect(() => {
    if (!session.current) setDraft(null)
  }, [color, opacity])

  const shown = draft ?? { color, opacity }
  const derived = hsvOf(shown.color, hue)
  // While showing our own edit, keep the hue we wrote: hex rounding must not make it drift.
  const hsv = draft ? { ...derived, h: hue } : derived

  const preview = (next: ColorValue, h = hsvOf(next.color, hsv.h).h) => {
    if (session.current) session.current.last = next
    else session.current = { start: shown, last: next }
    setHue(h)
    setDraft(next)
    onPreview?.(next)
  }
  const end = () => {
    const current = session.current
    session.current = null
    if (!current) return
    if (sameValue(current.start, current.last)) {
      setDraft(null)
      onCancel?.()
    } else onCommit(current.last)
  }
  const cancel = () => {
    if (!session.current) return false
    session.current = null
    setDraft(null)
    onCancel?.()
    return true
  }
  const commit = (next: ColorValue) => {
    session.current = null
    setHue(hsvOf(next.color, hsv.h).h)
    setDraft(next)
    onCommit(next)
  }

  const setHsv = (h: number, sat: number, v: number) =>
    preview({ color: fromHsv({ h, s: sat, v }, format), opacity: shown.opacity }, h)
  const big = (e: KeyboardEvent) => stepMultiplier({ shift: e.shiftKey, alt: e.altKey })

  const plane = useSurface({
    point: (fx, fy) => setHsv(hsv.h, fx, 1 - fy),
    key: (e) => {
      const d = 0.01 * big(e) * (NAV_KEYS[e.key] ?? 0)
      const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
      if (!d || !e.key.startsWith('Arrow')) return false
      if (horizontal) setHsv(hsv.h, clamp01(hsv.s + d), hsv.v)
      else setHsv(hsv.h, hsv.s, clamp01(hsv.v + d))
      return true
    },
    end,
    cancel,
  })
  const hueTrack = useSurface({
    point: (fx) => setHsv(fx * 360, hsv.s, hsv.v),
    key: (e) => {
      const next = trackKey(e, hsv.h, 360, big(e))
      if (next === null) return false
      setHsv(next, hsv.s, hsv.v)
      return true
    },
    end,
    cancel,
  })
  const alphaTrack = useSurface({
    point: (fx) => preview({ color: shown.color, opacity: Math.round(fx * 100) / 100 }),
    key: (e) => {
      const next = trackKey(e, shown.opacity * 100, 100, big(e))
      if (next === null) return false
      preview({ color: shown.color, opacity: Math.round(next) / 100 })
      return true
    },
    end,
    cancel,
  })

  const solid = hexOf(shown.color)
  const pure = fromHsv({ h: hsv.h, s: 1, v: 1 }, 'hex')
  const outside = !inSrgb(shown.color)

  return (
    <div className={s.picker}>
      <div
        className={s.plane}
        style={{ '--hue': pure } as CSSProperties}
        role="slider"
        tabIndex={0}
        data-autofocus
        aria-label="Saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        {...plane}
      >
        <span
          className={s.marker}
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: solid }}
          aria-hidden
        />
      </div>
      <div
        className={cx(s.track, s.hue)}
        role="slider"
        tabIndex={0}
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        aria-valuetext={`${Math.round(hsv.h)}°`}
        {...hueTrack}
      >
        <span className={s.thumb} style={{ left: `${(hsv.h / 360) * 100}%` }} aria-hidden />
      </div>
      <div
        className={cx(s.track, s.alpha)}
        style={{ '--solid': solid } as CSSProperties}
        role="slider"
        tabIndex={0}
        aria-label="Opacity"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shown.opacity * 100)}
        aria-valuetext={`${Math.round(shown.opacity * 100)}%`}
        {...alphaTrack}
      >
        <span className={s.thumb} style={{ left: `${shown.opacity * 100}%` }} aria-hidden />
      </div>
      <Segmented
        label="Color format"
        hideLabel
        options={FORMATS}
        value={format}
        onChange={setFormat}
      />
      {format === 'hex' ? (
        <HexInput
          label={{ hex: 'Hex', other: 'Color' }}
          color={shown.color}
          prefix={
            <span className={cs.handle} aria-hidden>
              #
            </span>
          }
          onCommit={(v) => commit({ color: v.color, opacity: v.opacity ?? shown.opacity })}
        />
      ) : (
        <ChannelFields
          format={format}
          color={shown.color}
          hue={hsv.h}
          onPreview={(c) => preview({ color: c, opacity: shown.opacity })}
          onCommit={(c) => commit({ color: c, opacity: shown.opacity })}
          onCancel={cancel}
        />
      )}
      {outside ? (
        <p className={s.note}>Outside sRGB: the plane shows the nearest sRGB color.</p>
      ) : null}
      <DocumentSwatches current={shown} onPick={commit} />
    </div>
  )
}

function ChannelFields({
  format,
  color,
  hue,
  onPreview,
  onCommit,
  onCancel,
}: {
  format: Exclude<ColorFormat, 'hex'>
  color: string
  hue: number
  onPreview: (color: string) => void
  onCommit: (color: string) => void
  onCancel: () => void
}) {
  const values = channelsOf(color, format, hue)
  const withChannel = (i: number, v: number) => fromChannels(values.with(i, v), format)
  return (
    <div className={s.channels}>
      {CHANNELS[format].map((ch, i) => (
        <NumberField
          key={ch.label}
          handle={ch.handle}
          label={ch.label}
          value={values[i] ?? 0}
          min={ch.min}
          max={ch.max}
          step={ch.step}
          precision={ch.precision}
          onPreview={(v) => onPreview(withChannel(i, v))}
          onCommit={(v) => onCommit(withChannel(i, v))}
          onCancel={onCancel}
        />
      ))}
    </div>
  )
}

/** Arrow / Page / Home / End on a 0..max track; null for other keys. */
function trackKey(e: KeyboardEvent, value: number, max: number, mult: number): number | null {
  if (e.key === 'Home') return 0
  if (e.key === 'End') return max
  const step = NAV_KEYS[e.key]
  if (step === undefined) return null
  return Math.min(max, Math.max(0, value + step * (e.key.startsWith('Arrow') ? mult : 1)))
}

export interface ColorFieldValue {
  /** `'mixed'` is passed through untouched when the edit didn't change it. */
  color: string | 'mixed'
  opacity: number | 'mixed'
}

export interface ColorFieldProps {
  /** Accessible name of the group, e.g. "Fill". */
  label: string
  color: string | 'mixed'
  /** 0..1 */
  opacity: number | 'mixed'
  onPreview?: (value: ColorFieldValue) => void
  onCommit: (value: ColorFieldValue) => void
  onCancel?: () => void
  disabled?: boolean
  /** Row actions after the opacity field (e.g. hide and remove), each in a 28px column. */
  trailing?: ReactNode
  /** Shown above the picker in the popover (e.g. the paint type). */
  pickerTop?: ReactNode
  /** A paint that isn't one colour (a gradient): the swatch shows this background instead. */
  swatch?: string
  /** With `swatch`: the read-only text shown where the hex would be, e.g. "Linear". */
  valueLabel?: string
  /** With `swatch`: the popover content replacing the colour picker (e.g. a gradient editor). */
  panel?: ReactNode
  /** False inside another popover: the swatch only shows the colour (no nested picker). */
  pickable?: boolean
}

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> }
const EyeDropper =
  typeof window === 'undefined'
    ? undefined
    : (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper

/**
 * One field per paint (FigCraft paints.rs, open-pencil paint field): swatch 16 · value · 1px divider
 * · opacity 48px with a scrubbable `%`, then the row actions (eye, minus) in the trailing lane. The
 * paint type and the eyedropper live in the picker (Penpot colorpicker, open-pencil FillPicker).
 */
export function ColorField({
  label,
  color,
  opacity,
  onPreview,
  onCommit,
  onCancel,
  disabled,
  trailing,
  pickerTop,
  swatch,
  valueLabel,
  panel,
  pickable = true,
}: ColorFieldProps) {
  // Edits paused (review 2f #7): colour and opacity stay readable at full contrast.
  const readOnly = useReadOnly()
  const [open, setOpen] = useState(false)
  const swatchRef = useRef<HTMLButtonElement>(null)
  const pickerColor = color === 'mixed' ? '#ffffff' : color
  const pickerOpacity = opacity === 'mixed' ? 1 : opacity
  // Picker edits leave a mixed part alone unless they actually changed it.
  const fromPicker = (v: ColorValue): ColorFieldValue => ({
    color: color === 'mixed' && v.color === pickerColor ? 'mixed' : v.color,
    opacity: opacity === 'mixed' && v.opacity === pickerOpacity ? 'mixed' : v.opacity,
  })

  const fill = swatch ? (
    <span style={{ background: swatch }} />
  ) : color === 'mixed' ? null : (
    <span style={{ background: color, opacity: opacity === 'mixed' ? 1 : opacity }} />
  )
  const swatchButton = !pickable ? (
    <span className={s.swatch} aria-hidden>
      {fill}
    </span>
  ) : (
    <button
      ref={swatchRef}
      type="button"
      className={s.swatch}
      aria-label={`${label}: open color settings`}
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={disabled || readOnly}
      onClick={() => setOpen(!open)}
    >
      {fill}
    </button>
  )
  return (
    <div className={s.line}>
      <fieldset
        className={s.paint}
        disabled={(disabled && !readOnly) || undefined}
        data-readonly={readOnly || undefined}
        aria-label={label}
      >
        {swatchButton}
        {swatch ? (
          <span className={s.valueLabel} title={valueLabel}>
            {valueLabel}
          </span>
        ) : (
          <HexInput
            bare
            label={{ hex: `${label} hex`, other: `${label} color` }}
            color={color}
            disabled={disabled}
            onCommit={(v) => onCommit({ color: v.color, opacity: v.opacity ?? opacity })}
          />
        )}
        <i className={s.divider} aria-hidden />
        <NumberField
          bare
          handleAfter
          handle="%"
          label={`${label} opacity`}
          value={opacity === 'mixed' ? 'mixed' : opacity * 100}
          min={0}
          max={100}
          precision={0}
          disabled={disabled ?? false}
          onPreview={(v) => onPreview?.({ color, opacity: v / 100 })}
          onCommit={(v) => onCommit({ color, opacity: v / 100 })}
          {...(onCancel ? { onCancel } : {})}
        />
      </fieldset>
      {trailing ? <div className={s.trailing}>{trailing}</div> : null}
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={swatchRef}
        label={`${label} color`}
      >
        <div className={s.pickerHead}>
          <div className={s.pickerTop}>{pickerTop}</div>
          {EyeDropper && !swatch ? (
            <IconButton
              label="Pick a color from the screen"
              disabled={disabled}
              onClick={async () => {
                try {
                  const { sRGBHex } = await new EyeDropper().open()
                  onCommit({ color: sRGBHex, opacity })
                } catch {
                  // Cancelled with Escape.
                }
              }}
            >
              <Pipette size={16} aria-hidden />
            </IconButton>
          ) : null}
        </div>
        {swatch ? (
          panel
        ) : (
          <ColorPicker
            color={pickerColor}
            opacity={pickerOpacity}
            onPreview={(v) => onPreview?.(fromPicker(v))}
            onCommit={(v) => onCommit(fromPicker(v))}
            {...(onCancel ? { onCancel } : {})}
          />
        )}
      </Popover>
    </div>
  )
}
