import { evaluate } from './math.ts'

/**
 * NumberField state machine (pure; the component only renders it and runs effects).
 *
 *            pointerdown(handle)          move ≥ 3px
 *   idle ───────────────────────▶ pressed ───────────▶ scrubbing
 *    ▲  ▲                          │ up (no drag)        │ move: preview value
 *    │  │                          ▼                     │ up: COMMIT
 *    │  └──────────── focus ◀── (focus input)            │ Escape / lost capture: CANCEL
 *    │                                                    ▼
 *    │   focus / type          Enter · blur · Tab                idle
 *    └── editing ─────────────────────────────▶ COMMIT (if valid & changed) ─▶ idle
 *                 Escape ───────────────────▶ CANCEL ─▶ idle
 *
 *   idle + arrow keys (when the input is focused but not typing) → step and COMMIT.
 */

export type NumberFieldState =
  | { kind: 'idle' }
  | { kind: 'pressed'; startValue: number; dx: number }
  | { kind: 'scrubbing'; startValue: number; dx: number; value: number }
  | { kind: 'editing'; draft: string; startValue: number | null }

export type Modifiers = { shift: boolean; alt: boolean }

export type NumberFieldEvent =
  | { type: 'POINTER_DOWN'; value: number }
  | { type: 'POINTER_MOVE'; movementX: number; modifiers: Modifiers }
  | { type: 'POINTER_UP' }
  | { type: 'POINTER_CANCEL' }
  | { type: 'FOCUS'; value: number | null }
  | { type: 'TYPE'; draft: string }
  | { type: 'COMMIT' }
  | { type: 'ESCAPE' }

export type NumberFieldEffect =
  | { type: 'preview'; value: number }
  | { type: 'commit'; value: number }
  | { type: 'cancel' }
  | { type: 'invalid' }

export interface NumberFieldConfig {
  step: number
  min: number
  max: number
  /** Decimal places kept on commit. */
  precision: number
  /** Screen pixels per step while scrubbing. */
  pxPerStep: number
}

export const DRAG_THRESHOLD = 3

export function clampRound(value: number, config: NumberFieldConfig): number {
  const clamped = Math.min(config.max, Math.max(config.min, value))
  const factor = 10 ** config.precision
  const rounded = Math.round(clamped * factor) / factor
  return Object.is(rounded, -0) ? 0 : rounded
}

export function stepMultiplier(modifiers: Modifiers): number {
  if (modifiers.shift) return 10
  if (modifiers.alt) return 0.1
  return 1
}

export function transition(
  state: NumberFieldState,
  event: NumberFieldEvent,
  config: NumberFieldConfig,
): [NumberFieldState, NumberFieldEffect | null] {
  switch (state.kind) {
    case 'idle':
      if (event.type === 'POINTER_DOWN')
        return [{ kind: 'pressed', startValue: event.value, dx: 0 }, null]
      if (event.type === 'FOCUS') {
        return [
          {
            kind: 'editing',
            draft: event.value === null ? '' : String(event.value),
            startValue: event.value,
          },
          null,
        ]
      }
      return [state, null]

    case 'pressed':
    case 'scrubbing': {
      if (event.type === 'POINTER_MOVE') {
        const dx = state.dx + event.movementX * stepMultiplier(event.modifiers)
        if (state.kind === 'pressed' && Math.abs(dx) < DRAG_THRESHOLD)
          return [{ ...state, dx }, null]
        const value = clampRound(state.startValue + (dx / config.pxPerStep) * config.step, config)
        return [
          { kind: 'scrubbing', startValue: state.startValue, dx, value },
          { type: 'preview', value },
        ]
      }
      if (event.type === 'POINTER_UP') {
        if (state.kind === 'pressed') return [{ kind: 'idle' }, null]
        return [
          { kind: 'idle' },
          state.value === state.startValue
            ? { type: 'cancel' }
            : { type: 'commit', value: state.value },
        ]
      }
      if (event.type === 'ESCAPE' || event.type === 'POINTER_CANCEL') {
        return [{ kind: 'idle' }, state.kind === 'scrubbing' ? { type: 'cancel' } : null]
      }
      return [state, null]
    }

    case 'editing':
      if (event.type === 'TYPE') return [{ ...state, draft: event.draft }, null]
      if (event.type === 'ESCAPE') return [{ kind: 'idle' }, { type: 'cancel' }]
      if (event.type === 'COMMIT') {
        const parsed = evaluate(state.draft, state.startValue ?? undefined)
        if (parsed === null) {
          // Keep what the user typed so they can fix it; the component decides whether to revert.
          if (state.draft.trim() === '') return [{ kind: 'idle' }, { type: 'cancel' }]
          return [state, { type: 'invalid' }]
        }
        const value = clampRound(parsed, config)
        if (value === state.startValue) return [{ kind: 'idle' }, { type: 'cancel' }]
        return [{ kind: 'idle' }, { type: 'commit', value }]
      }
      return [state, null]
  }
}
