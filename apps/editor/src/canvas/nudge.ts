import { rotate } from '@canvas/geometry'
import type { Op } from '@canvas/schema'
import { describeFailure, type Services, useUi } from '../state/app.ts'
import { gestureLabel, placeable } from './gestures.ts'
import { parentAngle } from './measure.ts'

/** FEEL.md §4: a run of nudges becomes one undo step after this pause (open-pencil NUDGE_COMMIT_DELAY). */
export const NUDGE_COMMIT_MS = 300

/**
 * Arrow-key nudges: previewed at once, committed as one step after a pause or before any other
 * command (call `flush()`). Auto-layout children don't nudge yet (they reorder in 2d).
 */
export class Nudger {
  private readonly services: Services
  private run: {
    ids: string[]
    starts: Map<string, { x: number; y: number; angle: number }>
    dx: number
    dy: number
    ops: Op[]
  } | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** A pointer gesture is pressed or running: arrow keys must not touch its preview. */
  pointerActive = false

  constructor(services: Services) {
    this.services = services
  }

  get active(): boolean {
    return this.run !== null
  }

  nudge(ids: readonly string[], dx: number, dy: number): boolean {
    const { store } = this.services
    if (this.pointerActive) return false
    const selection = ids.filter((id) => placeable(this.services, id))
    if (selection.length === 0) return false
    const same =
      this.run &&
      this.run.ids.length === selection.length &&
      this.run.ids.every((id, i) => id === selection[i])
    if (!same) {
      this.flush()
      const starts = new Map<string, { x: number; y: number; angle: number }>()
      for (const id of selection) {
        const node = store.get(id)
        if (node)
          starts.set(id, { x: node.x ?? 0, y: node.y ?? 0, angle: parentAngle(store, node) })
      }
      this.run = { ids: selection, starts, dx: 0, dy: 0, ops: [] }
    }
    const run = this.run as NonNullable<typeof this.run>
    run.dx += dx
    run.dy += dy
    run.ops = [...run.starts].map(([id, s]) => {
      // Screen-direction nudge, converted into the parent's (possibly rotated) space.
      const d = rotate({ x: run.dx, y: run.dy }, -s.angle)
      return {
        op: 'update' as const,
        id,
        set: { x: Math.round(s.x + d.x), y: Math.round(s.y + d.y) },
      }
    })
    store.setPreview(run.ops)
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), NUDGE_COMMIT_MS)
    return true
  }

  /** Commit the pending run now; resolves when the server has it (at once if there was none). */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const run = this.run
    this.run = null
    if (!run) return Promise.resolve()
    const { store, connection } = this.services
    if (run.dx === 0 && run.dy === 0) {
      store.clearPreview()
      return Promise.resolve()
    }
    store.commitPending()
    const first = store.get(run.ids[0] as string)
    const label = gestureLabel('Move', run.ids.length === 1 ? [first?.name ?? 'layer'] : run.ids)
    return connection
      .run('document.apply', { ops: run.ops, label })
      .then(() => store.settlePending())
      .catch((error: unknown) => {
        store.clearPreview()
        useUi.getState().toast({ level: 'error', message: describeFailure(error) })
      })
  }

  /** Drop the pending run without saving (Escape during a run isn't needed; used on page change). */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.run) this.services.store.clearPreview()
    this.run = null
  }
}
