import { evaluate } from './math.ts'
import {
  clampRound,
  DRAG_THRESHOLD,
  type Modifiers,
  stepMultiplier,
} from './numberField.machine.ts'

/**
 * SliderRow state machine (pure; the component renders it and runs the effects).
 *
 *            pointerdown            move ≥ 3px
 *   idle ─────────────────▶ pressed ───────────▶ dragging ── move: preview
 *    ▲                        │ up: jump + COMMIT    │ up: COMMIT · Escape / lost capture: CANCEL
 *    │                        ▼                      ▼
 *    ├──────────────────── idle ◀────────────────── idle
 *    │  arrow / Page / Home / End: preview
 *    ├── stepping ── key up · blur: COMMIT · Escape: CANCEL
 *    │  Enter / double-click
 *    └── editing ── Enter · blur · Tab: COMMIT (math allowed) · Escape: CANCEL
 *
 * One commit per drag, click, key hold or edit; nothing is committed when the value is unchanged.
 */

export type SliderState =
  | { kind: 'idle' }
  | { kind: 'pressed'; startValue: number | null; startX: number; jump: boolean }
  | { kind: 'dragging'; startValue: number | null; value: number }
  | { kind: 'stepping'; startValue: number | null; value: number }
  | { kind: 'editing'; startValue: number | null; draft: string }

export type SliderKey = 'up' | 'down' | 'pageUp' | 'pageDown' | 'home' | 'end'

export type SliderEvent =
  /** `jump: false` when pressing on the value text (a double-click there edits, not jumps). */
  | { type: 'POINTER_DOWN'; x: number; value: number | null; jump: boolean }
  /** `fraction` is the pointer position across the track, 0..1 (may overshoot; it is clamped). */
  | { type: 'POINTER_MOVE'; x: number; fraction: number }
  | { type: 'POINTER_UP'; fraction: number }
  | { type: 'POINTER_CANCEL' }
  | { type: 'KEY'; key: SliderKey; modifiers: Modifiers; value: number | null }
  | { type: 'KEY_UP' }
  | { type: 'EDIT'; value: number | null }
  | { type: 'TYPE'; draft: string }
  | { type: 'COMMIT' }
  | { type: 'ESCAPE' }

export type SliderEffect =
  | { type: 'preview'; value: number }
  | { type: 'commit'; value: number }
  | { type: 'cancel' }
  | { type: 'invalid' }

export interface SliderConfig {
  min: number
  max: number
  step: number
  /** Decimal places kept (one more than the step has, so Alt ×0.1 survives). */
  precision: number
}

/** Decimal places in a step: 1 → 0, 0.5 → 1, 0.01 → 2. */
export function stepDecimals(step: number): number {
  const text = String(step)
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : text.length - dot - 1
}

const clamp01 = (f: number) => Math.min(1, Math.max(0, f))
const round = (value: number, c: SliderConfig) => clampRound(value, { ...c, pxPerStep: 1 })

export function fractionOf(value: number, c: SliderConfig): number {
  return c.max === c.min ? 0 : clamp01((value - c.min) / (c.max - c.min))
}

/** Value under the pointer, snapped to the step grid. */
export function valueAt(fraction: number, c: SliderConfig): number {
  const raw = c.min + clamp01(fraction) * (c.max - c.min)
  return round(c.min + Math.round((raw - c.min) / c.step) * c.step, c)
}

/** Click target (DialKit): the nearest step when there are ≤10 steps, else a decile within 3.125%. */
export function clickValue(fraction: number, c: SliderConfig): number {
  const steps = (c.max - c.min) / c.step
  if (steps <= 10) return valueAt(fraction, c)
  const f = clamp01(fraction)
  const decile = Math.round(f * 10) / 10
  if (Math.abs(f - decile) <= 0.03125) return round(c.min + decile * (c.max - c.min), c)
  return valueAt(f, c)
}

function keyValue(base: number | null, key: SliderKey, mods: Modifiers, c: SliderConfig) {
  if (key === 'home') return c.min
  if (key === 'end') return c.max
  const from = base ?? c.min
  const sign = key === 'up' || key === 'pageUp' ? 1 : -1
  const steps = key === 'pageUp' || key === 'pageDown' ? 10 : stepMultiplier(mods)
  return round(from + sign * steps * c.step, c)
}

const finish = (start: number | null, value: number): SliderEffect | null =>
  value === start ? null : { type: 'commit', value }

export function sliderTransition(
  state: SliderState,
  event: SliderEvent,
  c: SliderConfig,
): [SliderState, SliderEffect | null] {
  switch (state.kind) {
    case 'idle':
    case 'stepping': {
      const start = state.kind === 'stepping' ? state.startValue : null
      if (event.type === 'KEY') {
        const base = state.kind === 'stepping' ? state.value : event.value
        const value = keyValue(base, event.key, event.modifiers, c)
        const startValue = state.kind === 'stepping' ? start : event.value
        return [
          { kind: 'stepping', startValue, value },
          { type: 'preview', value },
        ]
      }
      if (state.kind === 'stepping') {
        if (event.type === 'KEY_UP' || event.type === 'COMMIT')
          return [{ kind: 'idle' }, finish(start, state.value) ?? { type: 'cancel' }]
        if (event.type === 'ESCAPE') return [{ kind: 'idle' }, { type: 'cancel' }]
        return [state, null]
      }
      if (event.type === 'POINTER_DOWN')
        return [
          { kind: 'pressed', startValue: event.value, startX: event.x, jump: event.jump },
          null,
        ]
      if (event.type === 'EDIT') {
        const draft = event.value === null ? '' : String(event.value)
        return [{ kind: 'editing', startValue: event.value, draft }, null]
      }
      return [state, null]
    }

    case 'pressed':
    case 'dragging': {
      if (event.type === 'POINTER_MOVE') {
        if (state.kind === 'pressed' && Math.abs(event.x - state.startX) < DRAG_THRESHOLD)
          return [state, null]
        const value = valueAt(event.fraction, c)
        return [
          { kind: 'dragging', startValue: state.startValue, value },
          { type: 'preview', value },
        ]
      }
      if (event.type === 'POINTER_UP') {
        if (state.kind === 'dragging')
          return [{ kind: 'idle' }, finish(state.startValue, state.value) ?? { type: 'cancel' }]
        if (!state.jump) return [{ kind: 'idle' }, null]
        return [{ kind: 'idle' }, finish(state.startValue, clickValue(event.fraction, c))]
      }
      if (event.type === 'ESCAPE' || event.type === 'POINTER_CANCEL')
        return [{ kind: 'idle' }, state.kind === 'dragging' ? { type: 'cancel' } : null]
      return [state, null]
    }

    case 'editing':
      if (event.type === 'TYPE') return [{ ...state, draft: event.draft }, null]
      if (event.type === 'ESCAPE') return [{ kind: 'idle' }, { type: 'cancel' }]
      if (event.type === 'COMMIT') {
        if (state.draft.trim() === '') return [{ kind: 'idle' }, { type: 'cancel' }]
        const parsed = evaluate(state.draft, state.startValue ?? undefined)
        if (parsed === null) return [state, { type: 'invalid' }]
        return [{ kind: 'idle' }, finish(state.startValue, round(parsed, c)) ?? { type: 'cancel' }]
      }
      return [state, null]
  }
}
