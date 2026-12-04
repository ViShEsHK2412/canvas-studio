import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import {
  fractionOf,
  type SliderConfig,
  type SliderEffect,
  type SliderEvent,
  type SliderKey,
  type SliderState,
  sliderTransition,
  stepDecimals,
} from '../sliderRow.machine.ts'
import { useReadOnly } from './controls.tsx'
import { FieldError, formatNumber, whenRejected } from './fields.tsx'
import s from './slider.module.css'

export interface SliderRowProps {
  label: string
  /** `'mixed'` when a multi-selection disagrees. */
  value: number | 'mixed'
  min: number
  max: number
  step?: number
  /** Shown after the value, e.g. "%" or "px". */
  unit?: string
  disabled?: boolean
  onPreview?: (value: number) => void
  /** May return a promise; if it rejects, the row shows the document value again. */
  onCommit: (value: number) => unknown
  onCancel?: () => void
  /**
   * Track only: no label or value text inside, for a slider beside a number field that shows the
   * value (spec 17 §B Appearance: caption "Opacity", [field] + slider).
   */
  bare?: boolean
}

const KEYS: Record<string, SliderKey> = {
  ArrowUp: 'up',
  ArrowRight: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'down',
  PageUp: 'pageUp',
  PageDown: 'pageDown',
  Home: 'home',
  End: 'end',
}

/**
 * Bounded value as a filled row (DESIGN §9.2): drag to set (3px threshold), click to jump,
 * Escape restores, double-click the value or press Enter to type (math allowed), arrows step.
 */
export function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  disabled: disabledProp,
  onPreview,
  onCommit,
  onCancel,
  bare,
}: SliderRowProps) {
  // Edits paused (review 2f #7): readable (aria-readonly, focusable, full contrast), never editable.
  const readOnly = useReadOnly()
  const disabled = disabledProp || readOnly
  const dimmed = disabledProp && !readOnly
  const decimals = stepDecimals(step)
  const config: SliderConfig = { min, max, step, precision: decimals + 1 }
  const [state, setState] = useState<SliderState>({ kind: 'idle' })
  const stateRef = useRef(state)
  const [invalid, setInvalid] = useState(false)
  const errorId = useId()
  // The committed value stands in until the document catches up, so the fill never flickers back.
  const [pending, setPending] = useState<number | null>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)
  const valueRef = useRef<HTMLSpanElement>(null)
  const handleRef = useRef<HTMLSpanElement>(null)
  const latest = useRef({ onPreview, onCommit, onCancel, config })
  latest.current = { onPreview, onCommit, onCancel, config }

  // biome-ignore lint/correctness/useExhaustiveDependencies: clearing on every new `value` is the point.
  useEffect(() => {
    setPending(null)
  }, [value])

  const run = useCallback((effect: SliderEffect | null) => {
    if (!effect) return
    if (effect.type === 'invalid') return setInvalid(true)
    setInvalid(false)
    if (effect.type === 'preview') latest.current.onPreview?.(effect.value)
    else if (effect.type === 'cancel') latest.current.onCancel?.()
    else {
      setPending(effect.value)
      whenRejected(latest.current.onCommit(effect.value), () => setPending(null))
    }
  }, [])

  const send = useCallback(
    (event: SliderEvent) => {
      const [next, effect] = sliderTransition(stateRef.current, event, latest.current.config)
      stateRef.current = next
      setState(next)
      run(effect)
      return effect
    },
    [run],
  )

  const current = pending ?? (value === 'mixed' ? null : value)
  let shown = current
  if (state.kind === 'dragging' || state.kind === 'stepping') shown = state.value
  const fraction = shown === null ? 0 : fractionOf(shown, config)
  const active = state.kind === 'dragging' || state.kind === 'pressed' || state.kind === 'stepping'

  // Escape restores the start value even though the pointer, not focus, drives a drag.
  useEffect(() => {
    if (state.kind !== 'dragging' && state.kind !== 'pressed') return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      send({ type: 'ESCAPE' })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [state.kind, send])

  // Hide the handle where it would sit on top of the label or the value text (a bare track has none).
  useLayoutEffect(() => {
    const row = rowRef.current
    const handle = handleRef.current
    if (!row || !handle) return
    if (bare) {
      handle.dataset.overlap = ''
      return
    }
    const x = fraction * row.clientWidth
    const labelEnd = (labelRef.current?.offsetLeft ?? 0) + (labelRef.current?.offsetWidth ?? 0)
    const valueStart = valueRef.current?.offsetLeft ?? row.clientWidth
    handle.dataset.overlap = x < labelEnd + 4 || x > valueStart - 4 ? 'true' : ''
  })

  const fractionAt = (clientX: number) => {
    const rect = rowRef.current?.getBoundingClientRect()
    return rect && rect.width > 0 ? (clientX - rect.left) / rect.width : 0
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0 || stateRef.current.kind === 'editing') return
    e.currentTarget.setPointerCapture(e.pointerId)
    rowRef.current?.focus({ preventScroll: true })
    e.preventDefault()
    const onValue = valueRef.current?.contains(e.target as Node) ?? false
    send({ type: 'POINTER_DOWN', x: e.clientX, value: current, jump: !onValue })
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const kind = stateRef.current.kind
    if (kind !== 'pressed' && kind !== 'dragging') return
    send({ type: 'POINTER_MOVE', x: e.clientX, fraction: fractionAt(e.clientX) })
  }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const kind = stateRef.current.kind
    if (kind === 'pressed' || kind === 'dragging') {
      send({ type: 'POINTER_UP', fraction: fractionAt(e.clientX) })
      // tldraw: a pointer edit hands focus back to the page so single-key tools work.
      rowRef.current?.blur()
    }
  }
  const onPointerCancel = () => {
    const kind = stateRef.current.kind
    if (kind === 'pressed' || kind === 'dragging') send({ type: 'POINTER_CANCEL' })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || stateRef.current.kind === 'editing') return
    const key = KEYS[e.key]
    if (key) {
      e.preventDefault()
      send({ type: 'KEY', key, modifiers: { shift: e.shiftKey, alt: e.altKey }, value: current })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      send({ type: 'EDIT', value: current })
    } else if (e.key === 'Escape' && stateRef.current.kind === 'stepping') {
      e.preventDefault()
      send({ type: 'ESCAPE' })
    }
  }

  // Text that isn't a number stays open, with its message, so it can be fixed (Escape restores).
  const closeEdit = (event: SliderEvent, refocus: boolean) => {
    const effect = send(event)
    if (refocus && effect?.type !== 'invalid') rowRef.current?.focus()
  }

  const text = shown === null ? 'Mixed' : formatNumber(shown, config.precision)
  const ticks = Math.min(10, Math.round((max - min) / step))

  return (
    <>
      <div
        ref={rowRef}
        className={s.slider}
        role="slider"
        tabIndex={dimmed ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={shown ?? undefined}
        aria-valuetext={shown === null ? 'Mixed' : `${text}${unit ?? ''}`}
        aria-disabled={dimmed || undefined}
        aria-readonly={readOnly || undefined}
        data-active={active || undefined}
        data-editing={state.kind === 'editing' || undefined}
        data-bare={bare || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => {
          if (stateRef.current.kind === 'stepping' && KEYS[e.key]) send({ type: 'KEY_UP' })
        }}
        onBlur={(e) => {
          if (stateRef.current.kind === 'stepping' && e.target === e.currentTarget)
            send({ type: 'KEY_UP' })
        }}
        onDoubleClick={(e) => {
          if (!disabled && valueRef.current?.contains(e.target as Node))
            send({ type: 'EDIT', value: current })
        }}
      >
        <span className={s.fill} style={{ width: `${fraction * 100}%` }} aria-hidden />
        {active ? (
          <span className={s.ticks} aria-hidden>
            {Array.from({ length: Math.max(0, ticks - 1) }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: ticks are positional.
              <i key={i} style={{ left: `${((i + 1) / ticks) * 100}%` }} />
            ))}
          </span>
        ) : null}
        <span
          ref={handleRef}
          className={s.handle}
          hidden={shown === null}
          // Kept inside the track, so at 0% and 100% the 2px handle is a visible edge, not clipped.
          style={{ left: `clamp(1px, ${fraction * 100}%, calc(100% - 1px))` }}
          aria-hidden
        />
        {bare ? null : (
          <>
            <span ref={labelRef} className={s.label} aria-hidden>
              {label}
            </span>
            <span ref={valueRef} className={s.value} aria-hidden>
              {text}
              {unit && shown !== null ? <span className={s.unit}>{unit}</span> : null}
            </span>
          </>
        )}
        {state.kind === 'editing' ? (
          <input
            className={s.edit}
            // biome-ignore lint/a11y/noAutofocus: the edit box exists only because the user asked to type.
            autoFocus
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            aria-label={label}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            value={state.draft}
            onFocus={(e) => e.currentTarget.select()}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              setInvalid(false)
              send({ type: 'TYPE', draft: e.currentTarget.value })
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') {
                e.preventDefault()
                closeEdit({ type: 'COMMIT' }, true)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setInvalid(false)
                closeEdit({ type: 'ESCAPE' }, true)
              }
            }}
            onBlur={() => {
              if (stateRef.current.kind === 'editing') closeEdit({ type: 'COMMIT' }, false)
            }}
          />
        ) : null}
      </div>
      {invalid && state.kind === 'editing' ? (
        <FieldError id={errorId}>Enter a number, such as 50 or 100/2</FieldError>
      ) : null}
    </>
  )
}
