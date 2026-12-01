import type { Op } from '@canvas/schema'
import { applyOps } from './apply.ts'
import type { Doc } from './doc.ts'

/**
 * Gesture transaction state machine.
 *
 *   idle ──begin──▶ active ──preview*──▶ active
 *                     │ commit ─▶ idle (returns final ops for ONE transaction)
 *                     │ cancel ─▶ idle (document restored exactly)
 *
 * Previews are applied to a local document only and never enter history.
 * Each preview replaces the previous one (revert, then apply).
 */
export type GestureState =
  | { kind: 'idle' }
  | { kind: 'active'; id: string; ops: Op[]; revert: Op[] }

export class GestureError extends Error {
  override name = 'GestureError'
}

export class Gesture {
  state: GestureState = { kind: 'idle' }

  private readonly doc: Doc

  constructor(doc: Doc) {
    this.doc = doc
  }

  begin(id: string): void {
    if (this.state.kind !== 'idle') throw new GestureError('a gesture is already active')
    this.state = { kind: 'active', id, ops: [], revert: [] }
  }

  /** Replace the current preview with `ops`. Invalid previews leave the last good one in place. */
  preview(ops: Op[]): void {
    const state = this.requireActive()
    this.revertPreview(state)
    try {
      const { inverse } = applyOps(this.doc, ops)
      this.state = { ...state, ops, revert: inverse }
    } catch (error) {
      if (state.ops.length > 0) {
        const { inverse } = applyOps(this.doc, state.ops)
        this.state = { ...state, revert: inverse }
      } else {
        this.state = { ...state, revert: [] }
      }
      throw error
    }
  }

  /** Restore the document and return the ops to send as one real transaction (may be empty). */
  commit(): Op[] {
    const state = this.requireActive()
    this.revertPreview(state)
    this.state = { kind: 'idle' }
    return state.ops
  }

  cancel(): void {
    if (this.state.kind !== 'active') return
    this.revertPreview(this.state)
    this.state = { kind: 'idle' }
  }

  private requireActive() {
    if (this.state.kind !== 'active') throw new GestureError('no active gesture')
    return this.state
  }

  private revertPreview(state: Extract<GestureState, { kind: 'active' }>): void {
    if (state.revert.length > 0) applyOps(this.doc, state.revert)
    state.revert = []
  }
}
