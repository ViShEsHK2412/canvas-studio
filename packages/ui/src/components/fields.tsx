import { CircleAlert } from 'lucide-react'
import {
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { evaluate } from '../math.ts'
import {
  clampRound,
  type NumberFieldConfig,
  type NumberFieldEffect,
  type NumberFieldEvent,
  type NumberFieldState,
  stepMultiplier,
  transition,
} from '../numberField.machine.ts'
import { cx, controlStyles as s, useReadOnly } from './controls.tsx'

export function formatNumber(value: number, precision: number): string {
  const factor = 10 ** precision
  return String(Math.round(value * factor) / factor)
}

/** A relative entry for mixed values: mentions "Mixed" or starts with + * / (a leading - is a number). */
const RELATIVE = /mixed|^\s*[+*/]/i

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
  /**
   * Mixed selections: a relative entry ("Mixed+10", "+10", "*2", "/2") is applied to each value on
   * its own. Receives the per-value function (already clamped and rounded).
   */
  onCommitEach?: (apply: (current: number) => number) => unknown
  onPreview?: (value: number) => void
  onCancel?: () => void
  step?: number
  min?: number
  max?: number
  precision?: number
  unit?: string
  disabled?: boolean
  /** Text shown when there is no value, e.g. "Auto" (a mixed value always shows "Mixed"). */
  placeholder?: string
  /**
   * Controls inside the field after the value, e.g. a Fixed / Hug / Fill menu
   * (open-pencil SizeAxisField: the sizing menu lives inside the W/H field).
   */
  trailing?: ReactNode
  /** The handle follows the value, as the scrubbable `%` of a paint's opacity (FigCraft paints.rs). */
  handleAfter?: boolean
  /** No box of its own: part of a larger field (the opacity part of a paint field). */
  bare?: boolean
  /**
   * Typed text the field understands besides numbers (Scootch SizeField: `fit-content`, `50%`,
   * `100px` in W/H). Return null to let the number parser read it, `{ commit }` to take it, or
   * `{ error }` to keep the text with that message.
   */
  parseText?: (text: string) => { commit: () => unknown } | { error: string } | null
  /** The message for text that isn't a number (default: "Enter a number, such as 24 or 12*2"). */
  invalidText?: string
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
  onCommitEach,
  onPreview,
  onCancel,
  step = 1,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  precision = 2,
  unit,
  disabled,
  placeholder,
  trailing,
  handleAfter,
  bare,
  parseText,
  invalidText = 'Enter a number, such as 24 or 12*2',
}: NumberFieldProps) {
  const id = useId()
  // Edits paused (review 2f #7): the value stays readable and copyable, nothing can change it.
  const readOnly = useReadOnly()
  const config: NumberFieldConfig = {
    step,
    min,
    max,
    precision,
    pxPerStep: 2,
    ...(unit ? { unit } : {}),
  }
  const [state, setState] = useState<NumberFieldState>({ kind: 'idle' })
  const stateRef = useRef(state)
  const [pending, setPending] = useState<number | null>(null)
  const [invalid, setInvalid] = useState(false)
  // A message from `parseText` replaces the default one while it applies.
  const [textError, setTextError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const handleRef = useRef<HTMLSpanElement>(null)
  /** clientX of the last pointer event of this scrub (deltas are taken from it). */
  const lastX = useRef(0)
  const arrowTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef({ onCommit, onCommitEach, onPreview, onCancel, config, value, parseText })
  latest.current = { onCommit, onCommitEach, onPreview, onCancel, config, value, parseText }
  const errorId = `${id}-error`

  // The committed value stands in until the document catches up, so the field never flickers back.
  // A new value also drops an invalid entry left behind in a field that no longer has focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: clearing on every new `value` is the point.
  useEffect(() => {
    setPending(null)
    if (stateRef.current.kind === 'editing' && document.activeElement !== inputRef.current) {
      stateRef.current = { kind: 'idle' }
      setState(stateRef.current)
      setInvalid(false)
    }
  }, [value])

  useEffect(
    () => () => {
      if (arrowTimer.current) clearTimeout(arrowTimer.current)
    },
    [],
  )

  const commit = useCallback((next: number) => {
    setPending(next)
    whenRejected(latest.current.onCommit(next), () => setPending(null))
  }, [])

  const run = useCallback(
    (effect: NumberFieldEffect | null) => {
      if (!effect) return
      if (effect.type === 'preview') latest.current.onPreview?.(effect.value)
      else if (effect.type === 'commit') {
        setInvalid(false)
        commit(effect.value)
      } else if (effect.type === 'cancel') {
        setInvalid(false)
        latest.current.onCancel?.()
      } else setInvalid(true)
    },
    [commit],
  )

  const send = useCallback(
    (event: NumberFieldEvent) => {
      const before = stateRef.current
      if (event.type === 'TYPE' || event.type === 'ESCAPE') setTextError(null)
      // Words and units the field understands itself (Scootch SizeField) come before the maths.
      const parsed =
        event.type === 'COMMIT' && before.kind === 'editing'
          ? (latest.current.parseText?.(before.draft.trim()) ?? null)
          : null
      if (parsed && 'error' in parsed) {
        setTextError(parsed.error)
        setInvalid(true)
        return { type: 'invalid' } as NumberFieldEffect
      }
      if (parsed) {
        stateRef.current = { kind: 'idle' }
        setState(stateRef.current)
        setInvalid(false)
        setTextError(null)
        whenRejected(parsed.commit(), () => {})
        return { type: 'commit', value: Number.NaN } as NumberFieldEffect
      }
      const each = latest.current.onCommitEach
      if (
        event.type === 'COMMIT' &&
        each &&
        latest.current.value === 'mixed' &&
        before.kind === 'editing' &&
        RELATIVE.test(before.draft)
      ) {
        const draft = before.draft
        const apply = (current: number) => {
          const text = draft.replace(/mixed/gi, String(current))
          const v = evaluate(text, current)
          const next = clampRound(v ?? current, latest.current.config)
          return Number.isFinite(next) ? next : current
        }
        if (evaluate(draft.replace(/mixed/gi, '1'), 1) !== null) {
          stateRef.current = { kind: 'idle' }
          setState(stateRef.current)
          setInvalid(false)
          whenRejected(each(apply), () => {})
          return { type: 'commit', value: Number.NaN } as NumberFieldEffect
        }
      }
      const [next, effect] = transition(before, event, latest.current.config)
      stateRef.current = next
      setState(next)
      run(effect)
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
  const canScrub = !disabled && !readOnly && numeric !== null

  // Escape cancels a scrub even though focus is not in the field.
  useEffect(() => {
    if (state.kind !== 'scrubbing' && state.kind !== 'pressed') return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        send({ type: 'ESCAPE' })
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [state.kind, send])

  // open-pencil / Penpot scrub: pointer capture only, no pointer lock, so the browser never shows
  // its "press Esc to show your cursor" banner. The cursor stays visible as ew-resize, set on the
  // root while scrubbing so it doesn't flicker as the pointer crosses other elements.
  const scrubbing = state.kind === 'scrubbing'
  useEffect(() => {
    if (!scrubbing) return
    const root = document.documentElement
    const before = root.style.cursor
    root.style.cursor = 'ew-resize'
    return () => {
      root.style.cursor = before
    }
  }, [scrubbing])

  const onPointerDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (!canScrub || e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    lastX.current = e.clientX
    send({ type: 'POINTER_DOWN', value: numeric })
  }
  const onPointerMove = (e: PointerEvent<HTMLSpanElement>) => {
    const kind = stateRef.current.kind
    if (kind !== 'pressed' && kind !== 'scrubbing') return
    const deltaX = e.clientX - lastX.current
    lastX.current = e.clientX
    if (deltaX === 0) return
    send({
      type: 'POINTER_MOVE',
      deltaX,
      modifiers: { shift: e.shiftKey, alt: e.altKey },
    })
  }
  const endPointer = (type: 'POINTER_UP' | 'POINTER_CANCEL') => {
    const kind = stateRef.current.kind
    if (kind !== 'pressed' && kind !== 'scrubbing') return
    send({ type })
  }
  /** Capture lost without a release (window switch, element removed): cancel the scrub. */
  const onLostCapture = () => endPointer('POINTER_CANCEL')

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (readOnly) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (arrowTimer.current) flushArrows()
      else send({ type: 'COMMIT' })
      // tldraw / Excalidraw (spec 17 §C): Enter hands focus back to the canvas, so single-key
      // tools work again. Text that isn't a number keeps focus so it can be fixed.
      if (stateRef.current.kind !== 'editing') inputRef.current?.blur()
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

  const handleEl = (
    <span
      ref={handleRef}
      className={s.handle}
      data-scrub={canScrub || undefined}
      aria-hidden
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => endPointer('POINTER_UP')}
      onPointerCancel={() => endPointer('POINTER_CANCEL')}
      onLostPointerCapture={onLostCapture}
    >
      {handle}
    </span>
  )

  return (
    <>
      <div
        className={cx(s.field, bare && s.bare)}
        data-scrubbing={state.kind === 'scrubbing' || undefined}
        data-invalid={invalid || undefined}
        data-disabled={(disabled && !readOnly) || undefined}
        data-readonly={readOnly || undefined}
      >
        {handleAfter ? null : handleEl}
        {/* open-pencil NumberField: value left-aligned after the handle, the unit glued to the
            number by an invisible copy of the text (so it never jumps while typing). */}
        <span className={s.value}>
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
            aria-describedby={invalid ? errorId : undefined}
            disabled={disabled && !readOnly}
            readOnly={readOnly}
            placeholder={value === 'mixed' ? 'Mixed' : placeholder}
            value={display}
            onFocus={(e) => {
              if (!readOnly && stateRef.current.kind !== 'editing')
                send({ type: 'FOCUS', value: numeric })
              e.currentTarget.select()
            }}
            onChange={(e) => {
              if (stateRef.current.kind !== 'editing') send({ type: 'FOCUS', value: numeric })
              send({ type: 'TYPE', draft: e.currentTarget.value })
            }}
            onBlur={() => {
              if (readOnly) return
              if (arrowTimer.current) {
                flushArrows()
                return
              }
              // Text that isn't a number stays, with its message, so it can be fixed (Escape restores).
              if (stateRef.current.kind === 'editing') send({ type: 'COMMIT' })
            }}
            onKeyDown={onKeyDown}
          />
          {unit && display !== '' ? (
            <span className={s.suffix} aria-hidden>
              <span className={s.mirror}>{display}</span>
              <span className={s.unit}>{unit}</span>
            </span>
          ) : null}
          {/* A trailing handle (a paint's scrubbable %) is placed like a unit: right after the
              number by the same mirror, not pinned to the field's right edge (open-pencil
              NumberField suffix; FigCraft paints.rs "100%"). Only the handle takes the pointer. */}
          {handleAfter ? (
            <span className={cx(s.suffix, s.suffixHandle)}>
              <span className={s.mirror} aria-hidden>
                {display === '' ? (value === 'mixed' ? 'Mixed' : (placeholder ?? '')) : display}
              </span>
              {handleEl}
            </span>
          ) : null}
        </span>
        {trailing}
      </div>
      {invalid ? <FieldError id={errorId}>{textError ?? invalidText}</FieldError> : null}
    </>
  )
}

/** Runs `onReject` if `result` is a promise that rejects (and keeps the rejection handled). */
export function whenRejected(result: unknown, onReject: () => void) {
  if (result && typeof (result as Promise<unknown>).catch === 'function')
    (result as Promise<unknown>).catch(onReject)
}

/**
 * A field's problem and how to fix it, under the field (DESIGN §3.4). The input points at it with
 * `aria-describedby`. In a grid row it takes the whole width, below the fields.
 */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className={s.fieldError}>
      <CircleAlert size={14} aria-hidden />
      <span>{children}</span>
    </p>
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
  /** Commit an emptied field as '' (e.g. "use the default") instead of restoring the value. */
  allowEmpty?: boolean
  /** Id of a `<datalist>` of suggestions. */
  list?: string
  onFocus?: () => void
  /**
   * Wrap long text over 2 to 5 lines (e.g. an image description). Still one paragraph: Enter
   * commits, and line breaks pasted in become spaces.
   */
  multiline?: boolean
}

/** The full value as a tooltip, only when the field is too small to show it all. */
function titleIfClipped(el: HTMLInputElement | HTMLTextAreaElement) {
  const clipped = el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight
  if (clipped && el.value) el.title = el.value
  else el.removeAttribute('title')
}

/**
 * Text that commits on Enter or blur and restores on Escape. Empty input is never committed.
 * Problems are shown as visible text under the field, never only in a tooltip. `dir="auto"` lets
 * right-to-left names read right to left; a clipped value shows in full as a tooltip on hover.
 */
export function TextField({
  label,
  value,
  onCommit,
  validate,
  placeholder,
  maxLength = 200,
  disabled,
  allowEmpty,
  list,
  onFocus,
  multiline,
}: TextFieldProps) {
  const readOnly = useReadOnly()
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const fieldRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  // A value that doesn't fit fades at its end (CSS) and carries its full text as the title, set
  // after every render and on hover (the panel can be resized), review 2f #13.
  useLayoutEffect(() => {
    if (fieldRef.current) titleIfClipped(fieldRef.current)
  })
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
    const next = (multiline ? current.replace(/\s*[\r\n]+\s*/g, ' ') : current).trim()
    if ((next === '' && !allowEmpty) || next === value) {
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

  const common = {
    'aria-label': label,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
    dir: 'auto',
    placeholder,
    maxLength,
    disabled: disabled && !readOnly,
    readOnly,
    onFocus,
    value: draft ?? value,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      updateDraft(e.currentTarget.value),
    onBlur: commit,
    onPointerEnter: (e: PointerEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      titleIfClipped(e.currentTarget),
    ref: fieldRef,
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      updateDraft(null)
      setError(null)
      e.currentTarget.blur()
    }
  }

  return (
    <div className={s.fieldGroup}>
      <div
        className={s.field}
        data-multiline={multiline || undefined}
        data-invalid={error ? true : undefined}
        data-disabled={(disabled && !readOnly) || undefined}
        data-readonly={readOnly || undefined}
      >
        {multiline ? (
          <textarea
            className={cx(s.input, s.multiline)}
            rows={2}
            {...common}
            onKeyDown={onKeyDown}
          />
        ) : (
          <input className={s.input} type="text" list={list} {...common} onKeyDown={onKeyDown} />
        )}
      </div>
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  )
}
