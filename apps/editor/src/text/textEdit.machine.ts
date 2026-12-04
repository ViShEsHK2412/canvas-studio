/**
 * Inline text edit session (PLAN 2f). Pure; TextEditing runs the effects.
 *
 *          BEGIN(ok)                       CHANGE: preview (skipped while composing)
 *   idle ────────────▶ editing ◀─────────┐ REMOTE: keep the user's text, toast once
 *    ▲                  │  │ COMPOSITION_START ─▶ composing ─ COMPOSITION_END ─▶ preview
 *    │                  │  │
 *    │   COMMIT ────────┘  └── COMMIT while composing: wait for COMPOSITION_END, then end(save)
 *    │   (Escape, click outside, another BEGIN)
 *    ├── end(save) ◀── COMMIT
 *    ├── end(discard) ◀── CANCEL (even mid-composition: the text is thrown away anyway)
 *    └── end(discard) + toast ◀── GONE (the node was deleted elsewhere)
 *
 * One session = one `document.apply` (one undo step), sent by end(save).
 */

export type TextEditState =
  | { kind: 'idle' }
  | {
      kind: 'editing'
      id: string
      composing: boolean
      /** Content changed since the last preview (while composing, previews wait). */
      dirty: boolean
      /** A change from elsewhere touched the node during the session. */
      conflict: boolean
      /** COMMIT arrived mid-composition; end as soon as it finishes. */
      endPending: boolean
    }

export type TextEditEvent =
  | { type: 'BEGIN'; id: string }
  | { type: 'CHANGE' }
  | { type: 'COMPOSITION_START' }
  | { type: 'COMPOSITION_END' }
  | { type: 'COMMIT' }
  | { type: 'CANCEL' }
  | { type: 'REMOTE' }
  | { type: 'GONE' }

export type TextEditEffect =
  | { type: 'mount'; id: string }
  | { type: 'preview' }
  | { type: 'end'; id: string; save: boolean; conflict: boolean }
  | { type: 'notify'; message: 'conflict' | 'gone' }

export const IDLE: TextEditState = { kind: 'idle' }

export function transition(
  state: TextEditState,
  event: TextEditEvent,
): [TextEditState, TextEditEffect[]] {
  if (state.kind === 'idle') {
    if (event.type === 'BEGIN') return [editing(event.id), [{ type: 'mount', id: event.id }]]
    return [state, []]
  }
  const end = (save: boolean): TextEditEffect => ({
    type: 'end',
    id: state.id,
    save,
    conflict: state.conflict,
  })
  switch (event.type) {
    case 'BEGIN':
      if (event.id === state.id) return [state, []]
      // Starting another layer saves this one first (its own undo step).
      return [editing(event.id), [end(true), { type: 'mount', id: event.id }]]
    case 'CHANGE':
      if (state.composing) return [{ ...state, dirty: true }, []]
      return [{ ...state, dirty: false }, [{ type: 'preview' }]]
    case 'COMPOSITION_START':
      return [{ ...state, composing: true }, []]
    case 'COMPOSITION_END': {
      if (!state.composing) return [state, []]
      if (state.endPending) return [IDLE, [{ type: 'preview' }, end(true)]]
      const next = { ...state, composing: false, dirty: false }
      return [next, state.dirty ? [{ type: 'preview' }] : []]
    }
    case 'COMMIT':
      if (state.composing) return [{ ...state, endPending: true }, []]
      return [IDLE, state.dirty ? [{ type: 'preview' }, end(true)] : [end(true)]]
    case 'CANCEL':
      return [IDLE, [end(false)]]
    case 'REMOTE':
      if (state.conflict) return [state, []]
      return [{ ...state, conflict: true }, [{ type: 'notify', message: 'conflict' }]]
    case 'GONE':
      return [IDLE, [end(false), { type: 'notify', message: 'gone' }]]
  }
}

function editing(id: string): TextEditState {
  return { kind: 'editing', id, composing: false, dirty: false, conflict: false, endPending: false }
}
