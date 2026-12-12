import { applyOps, Doc } from '@canvas/ops'
import type { CanvasNode, HistoryState, Op, ServerMessage } from '@canvas/schema'

type Welcome = Extract<ServerMessage, { t: 'welcome' }>
type Patch = Extract<ServerMessage, { t: 'patch' }>

const EMPTY_HISTORY: HistoryState = {
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
}

/**
 * Local gesture preview (FEEL.md: no lag). A drag shows its result immediately in the mirror;
 * the server never sees previews.
 *
 *   none ──setPreview──▶ active ──setPreview*──▶ active
 *                          │ clearPreview ─▶ none (document restored exactly)
 *                          │ commitPending ─▶ pending ──patch arrives──▶ none (patch replaces it, no flicker)
 *                                                 └─ abandonPending (command failed) ─▶ none
 */
type Preview = { ops: Op[]; revert: Op[]; touched: Set<string>; pending: boolean }

/**
 * The editor's mirror of the server document. Panels subscribe per node, so an edit to one
 * frame re-renders only what shows that frame. `version` changes on every update for list views.
 */
export class DocStore {
  doc = new Doc()
  rev = -1
  history: HistoryState = EMPTY_HISTORY
  project: Welcome['project'] | null = null
  version = 0
  private preview: Preview | null = null
  private readonly listeners = new Set<() => void>()
  private readonly nodeListeners = new Map<string, Set<() => void>>()
  private readonly touchedListeners = new Set<(touched: Set<string> | null) => void>()
  private readonly patchListeners = new Set<(ops: readonly Op[]) => void>()

  get ready(): boolean {
    return this.rev >= 0
  }

  reset(message: Welcome): void {
    const doc = Doc.fromNodes(message.nodes)
    doc.rootIds = [...message.rootIds]
    this.doc = doc
    this.preview = null
    this.rev = message.rev
    this.history = message.history
    this.project = message.project
    this.emit(null)
  }

  /** Returns false when the patch doesn't follow our revision; the caller must resync. */
  apply(patch: Patch): boolean {
    if (patch.rev <= this.rev) return true
    if (patch.rev !== this.rev + 1) return false
    const preview = this.preview
    const touched = new Set<string>()
    // Take the preview off so the patch applies to the real document state.
    if (preview) {
      applyOps(this.doc, preview.revert)
      for (const id of preview.touched) touched.add(id)
      this.preview = null
    }
    try {
      for (const id of applyOps(this.doc, patch.ops).touched) touched.add(id)
    } catch {
      if (preview) this.reapply(preview)
      return false
    }
    this.rev = patch.rev
    this.history = patch.history
    // A preview goes back on top: in progress always; committed until the document already shows
    // it (our own patch arrived). That way a change from elsewhere never makes a drop snap back.
    if (preview && !(preview.pending && this.satisfies(preview.ops))) this.reapply(preview)
    for (const l of this.patchListeners) l(patch.ops)
    this.emit(touched)
    return true
  }

  /** Does the document already hold every value these update ops would set? */
  private satisfies(ops: Op[]): boolean {
    return ops.every((op) => {
      if (op.op !== 'update') return true
      const node = this.doc.get(op.id) as Record<string, unknown> | undefined
      if (!node) return true
      return Object.entries(op.set).every(
        ([key, value]) => JSON.stringify(node[key]) === JSON.stringify(value),
      )
    })
  }

  /** The command for a committed preview finished: drop it (its own patch has already been applied). */
  settlePending(): void {
    if (this.preview?.pending) this.clearPreview()
  }

  /** A gesture is being previewed and has not been committed yet. */
  get gestureActive(): boolean {
    return this.preview !== null && !this.preview.pending
  }

  private reapply(preview: Preview): void {
    try {
      const { inverse } = applyOps(this.doc, preview.ops)
      this.preview = { ...preview, revert: inverse }
    } catch {
      this.preview = null
    }
  }

  /** Show `ops` locally, replacing any previous preview. Invalid previews are ignored. */
  setPreview(ops: Op[]): boolean {
    const old = this.preview
    const touched = new Set<string>(old?.touched ?? [])
    if (old) applyOps(this.doc, old.revert)
    try {
      const result = applyOps(this.doc, ops)
      for (const id of result.touched) touched.add(id)
      this.preview = { ops, revert: result.inverse, touched: result.touched, pending: false }
      this.emit(touched)
      return true
    } catch {
      this.preview = null
      if (old) this.reapply(old)
      return false
    }
  }

  /** Drop the preview and restore the document exactly. */
  clearPreview(): void {
    const old = this.preview
    if (!old) return
    applyOps(this.doc, old.revert)
    this.preview = null
    this.emit(old.touched)
  }

  /** The gesture was committed: keep showing it until the server's patch replaces it. */
  commitPending(): void {
    if (this.preview) this.preview.pending = true
  }

  get hasPreview(): boolean {
    return this.preview !== null
  }

  get(id: string): CanvasNode | undefined {
    return this.doc.get(id)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Like `subscribe`, but at most once per animation frame (FEEL.md §7: panels update in a later
   * task than the canvas, so a drag never waits for a panel render).
   */
  subscribeFrame = (listener: () => void): (() => void) => {
    let raf = 0
    const off = this.subscribe(() => {
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0
          listener()
        })
      }
    })
    return () => {
      off()
      if (raf) cancelAnimationFrame(raf)
    }
  }

  subscribeNode(id: string, listener: () => void): () => void {
    let set = this.nodeListeners.get(id)
    if (!set) {
      set = new Set()
      this.nodeListeners.set(id, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
      if (set.size === 0) this.nodeListeners.delete(id)
    }
  }

  /** Every change with the ids it touched (null = everything, after a reset). For renderers. */
  subscribeTouched(listener: (touched: Set<string> | null) => void): () => void {
    this.touchedListeners.add(listener)
    return () => this.touchedListeners.delete(listener)
  }

  /**
   * Every server patch's ops, before listeners hear about the change. Unlike `subscribeTouched`,
   * this never includes the local preview, so it tells changes from elsewhere apart (text editing).
   */
  subscribePatches(listener: (ops: readonly Op[]) => void): () => void {
    this.patchListeners.add(listener)
    return () => this.patchListeners.delete(listener)
  }

  private emit(touched: Set<string> | null): void {
    this.version++
    if (touched === null) {
      for (const set of this.nodeListeners.values()) for (const l of set) l()
    } else {
      for (const id of touched) for (const l of this.nodeListeners.get(id) ?? []) l()
    }
    for (const l of this.touchedListeners) l(touched)
    for (const l of this.listeners) l()
  }
}
