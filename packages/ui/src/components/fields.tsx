import { CircleAlert } from 'lucide-react'
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import {
  clampRound,
  type NumberFieldConfig,
  type NumberFieldEffect,
  type NumberFieldEvent,
  type NumberFieldState,
  stepMultiplier,
  transition,
} from '../numberField.machine.ts'
import { controlStyles as s } from './controls.tsx'

export function formatNumber(value: number, precision: number): string {
  const factor = 10 ** precision
  return String(Math.round(value * factor) / factor)
}

/** Repeated arrow presses within this window become one commit (one undo step). */
const ARROW_COMMIT_DELAY_MS = 500

export interface NumberFieldProps {
  /** Short visible handle: an axis letter ("X") or an icon. Dragging it scrubs. */
  handle: ReactNode
  /** Full accessible name, e.g. "X position". */
  label: string
  /** `'mixed'` when a multi-selection disagrees; null when there is no value. */
  value: number | 'mixed' | null
  /** May return a promise; if it rejects, the field shows the document value again. */
  onCommit: (value: number) => unknown
  onPreview?: (value: number) => void
  onCancel?: () => void
  /** Called with a short message when typed text is not a number. */
  onInvalid?: (message: string) => void
  step?: number
  min?: number
  max?: number
  precision?: number
  unit?: string
  disabled?: boolean
}

/**
 * Number input with drag-to-scrub on its handle, math ("12*2", "+10"), arrow-key stepping
 * (Shift ×10, Alt ×0.1), Enter/blur to commit, Escape to cancel. One commit per drag, edit or
 * burst of arrow presses.
 */
export function NumberField({
  handle,
  label,
  value,
  onCommit,
  onPreview,
  onCancel,
  onInvalid,
  step = 1,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  precision = 2,
  unit,
  disabled,
}: NumberFieldProps) {
  const id = useId()
  const config: NumberFieldConfig = { step, min, max, precision, pxPerStep: 2 }
  const [state, setState] = useState<NumberFieldState>({ kind: 'idle' })
  const stateRef = useRef(state)
  const [pending, setPending] = useState<number | null>(null)
  const [invalid, setInvalid] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const handleRef = useRef<HTMLSpanElement>(null)
  const arrowTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef({ onCommit, onPreview, onCancel, onInvalid, config })
  latest.current = { onCommit, onPreview, onCancel, onInvalid, config }

  // The committed value stands in until the document catches up, so the field never flickers back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: clearing on every new `value` is the point.
  useEffect(() => {
    setPending(null)
  }, [value])

  useEffect(
    () => () => {
      if (arrowTimer.current) clearTimeout(arrowTimer.current)
    },
    [],
  )

  const commit = useCallback((next: number) => {
    setPending(next)
    const result = latest.current.onCommit(next)
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      ;(result as Promise<unknown>).catch(() => setPending(null))
    }
  }, [])

  const run = useCallback(
    (effect: NumberFieldEffect | null, draft: string) => {
      if (!effect) return
      if (effect.type === 'preview') latest.current.onPreview?.(effect.value)
      else if (effect.type === 'commit') {
        setInvalid(false)
        commit(effect.value)
      } else if (effect.type === 'cancel') {
        setInvalid(false)
        latest.current.onCancel?.()
      } else {
        setInvalid(true)
        latest.current.onInvalid?.(`“${draft.trim().slice(0, 40)}” is not a number`)
      }
    },
    [commit],
  )

  const send = useCallback(
    (event: NumberFieldEvent) => {
      const before = stateRef.current
      const [next, effect] = transition(before, event, latest.current.config)
      stateRef.current = next
      setState(next)
      run(effect, before.kind === 'editing' ? before.draft : '')
      return effect
    },
    [run],
  )

  /** Commit a pending burst of arrow presses now (before Enter, blur, Escape or unmount). */
  const flushArrows = useCallback(() => {
    if (!arrowTimer.current) return
    clearTimeout(arrowTimer.current)
    arrowTimer.current = null
    send({ type: 'COMMIT' })
  }, [send])

  const numeric = pending ?? (typeof value === 'number' ? value : null)
  const canScrub = !disabled && numeric !== null

  // Escape cancels a scrub even though focus is not in the field.
  useEffect(() => {
    if (state.kind !== 'scrubbing' && state.kind !== 'pressed') return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        send({ type: 'ESCAPE' })
        if (document.pointerLockElement) document.exitPointerLock()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [state.kind, send])

  const onPointerDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (!canScrub || e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    send({ type: 'POINTER_DOWN', value: numeric })
  }
  const onPointerMove = (e: PointerEvent<HTMLSpanElement>) => {
    const kind = stateRef.current.kind
    if (kind !== 'pressed' && kind !== 'scrubbing') return
    if (kind === 'pressed' && !document.pointerLockElement) {
      // Lock the pointer once dragging starts so long scrubs never hit the screen edge.
      const lock = handleRef.current?.requestPointerLock?.() as Promise<void> | undefined
      lock?.catch?.(() => {})
    }
    send({
      type: 'POINTER_MOVE',
      movementX: e.movementX,
      modifiers: { shift: e.shiftKey, alt: e.altKey },
    })
  }
  const endPointer = (type: 'POINTER_UP' | 'POINTER_CANCEL') => {
    const kind = stateRef.current.kind
    if (kind !== 'pressed' && kind !== 'scrubbing') return
    send({ type })
    if (document.pointerLockElement) document.exitPointerLock()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (arrowTimer.current) flushArrows()
      else send({ type: 'COMMIT' })
      // Stay in the field, ready for the next edit.
      requestAnimationFrame(() => inputRef.current?.select())
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (arrowTimer.current) clearTimeout(arrowTimer.current)
      arrowTimer.current = null
      send({ type: 'ESCAPE' })
      setInvalid(false)
      inputRef.current?.blur()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const current = stateRef.current
      const base =
        current.kind === 'editing' ? (Number.parseFloat(current.draft) as number) : (numeric ?? 0)
      const from = Number.isFinite(base) ? base : (numeric ?? 0)
      const delta =
        (e.key === 'ArrowUp' ? 1 : -1) * step * stepMultiplier({ shift: e.shiftKey, alt: e.altKey })
      const next = clampRound(from + delta, latest.current.config)
      // Keep the original start value so the burst commits once, and only if it changed anything.
      const startValue = current.kind === 'editing' ? current.startValue : numeric
      stateRef.current = { kind: 'editing', draft: formatNumber(next, precision), startValue }
      setState(stateRef.current)
      setInvalid(false)
      if (arrowTimer.current) clearTimeout(arrowTimer.current)
      arrowTimer.current = setTimeout(() => {
        arrowTimer.current = null
        send({ type: 'COMMIT' })
        const after = stateRef.current
        if (document.activeElement === inputRef.current && after.kind === 'idle') {
          send({ type: 'FOCUS', value: next })
        }
      }, ARROW_COMMIT_DELAY_MS)
    }
  }

  let display: string
  if (state.kind === 'editing') display = state.draft
  else if (state.kind === 'scrubbing') display = formatNumber(state.value, precision)
  else display = numeric === null ? '' : formatNumber(numeric, precision)

  return (
    <div
      className={s.field}
      data-scrubbing={state.kind === 'scrubbing' || undefined}
      data-invalid={invalid || undefined}
      data-disabled={disabled || undefined}
    >
      <span
        ref={handleRef}
        className={s.handle}
        data-scrub={canScrub || undefined}
        aria-hidden
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => endPointer('POINTER_UP')}
        onPointerCancel={() => endPointer('POINTER_CANCEL')}
        onLostPointerCapture={() => endPointer('POINTER_CANCEL')}
      >
        {handle}
      </span>
      <input
        ref={inputRef}
        id={id}
        className={`${s.input} ${s.number}`}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        placeholder={value === 'mixed' ? 'Mixed' : undefined}
        value={display}
        onFocus={(e) => {
          if (stateRef.current.kind !== 'editing') send({ type: 'FOCUS', value: numeric })
          e.currentTarget.select()
        }}
        onChange={(e) => {
          if (stateRef.current.kind !== 'editing') send({ type: 'FOCUS', value: numeric })
          send({ type: 'TYPE', draft: e.currentTarget.value })
        }}
        onBlur={() => {
          if (arrowTimer.current) {
            flushArrows()
            return
          }
          if (stateRef.current.kind !== 'editing') return
          // Leaving the field with text that isn't a number: report it, then show the real value.
          const effect = send({ type: 'COMMIT' })
          if (effect?.type === 'invalid') {
            send({ type: 'ESCAPE' })
            setInvalid(false)
          }
        }}
        onKeyDown={onKeyDown}
      />
      {unit ? (
        <span className={s.unit} aria-hidden>
          {unit}
        </span>
      ) : null}
    </div>
  )
}

export interface TextFieldProps {
  label: string
  value: string
  /** May return a promise; if it rejects, the draft comes back with the error shown. */
  onCommit: (value: string) => unknown
  /** Rejects the draft (returns a reason) instead of committing it. */
  validate?: (value: string) => string | null
  placeholder?: string
  maxLength?: number
  disabled?: boolean
}

/**
 * Single-line text that commits on Enter or blur and restores on Escape. Empty input is never
 * committed. Problems are shown as visible text under the field, never only in a tooltip.
 */
export function TextField({
  label,
  value,
  onCommit,
  validate,
  placeholder,
  maxLength = 200,
  disabled,
}: TextFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  // The ref, not the render closure, is the source of truth: Enter right after typing, or the
  // blur that follows Escape, must see the latest draft (or none).
  const draftRef = useRef<string | null>(null)
  const updateDraft = (next: string | null) => {
    draftRef.current = next
    setDraft(next)
  }

  const commit = () => {
    const current = draftRef.current
    if (current === null) return
    const next = current.trim()
    if (next === '' || next === value) {
      updateDraft(null)
      setError(null)
      return
    }
    const problem = validate?.(next) ?? null
    if (problem) {
      // Keep the draft so it can be fixed.
      setError(problem)
      return
    }
    setError(null)
    updateDraft(null)
    const result = onCommit(next)
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      ;(result as Promise<unknown>).catch((failure: unknown) => {
        // Saving failed (e.g. offline): bring the text back instead of losing it.
        if (draftRef.current === null) updateDraft(current)
        setError(failure instanceof Error ? failure.message : 'Could not save')
      })
    }
  }

  return (
    <div className={s.fieldGroup}>
      <div
        className={s.field}
        data-invalid={error ? true : undefined}
        data-disabled={disabled || undefined}
      >
        <input
          className={s.input}
          type="text"
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          placeholder={placeholder}
          maxLength={maxLength}
          disabled={disabled}
          value={draft ?? value}
          onChange={(e) => updateDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              updateDraft(null)
              setError(null)
              e.currentTarget.blur()
            }
          }}
        />
      </div>
      {error ? (
        <p id={errorId} className={s.fieldError}>
          <CircleAlert size={14} aria-hidden />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  )
}
