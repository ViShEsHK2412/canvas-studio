import { applyOps, Doc } from '@canvas/ops'
import type { CanvasNode, HistoryState, ServerMessage } from '@canvas/schema'

type Welcome = Extract<ServerMessage, { t: 'welcome' }>
type Patch = Extract<ServerMessage, { t: 'patch' }>

const EMPTY_HISTORY: HistoryState = {
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
}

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
  private readonly listeners = new Set<() => void>()
  private readonly nodeListeners = new Map<string, Set<() => void>>()

  get ready(): boolean {
    return this.rev >= 0
  }

  reset(message: Welcome): void {
    const doc = Doc.fromNodes(message.nodes)
    doc.rootIds = [...message.rootIds]
    this.doc = doc
    this.rev = message.rev
    this.history = message.history
    this.project = message.project
    this.emit(null)
  }

  /** Returns false when the patch doesn't follow our revision; the caller must resync. */
  apply(patch: Patch): boolean {
    if (patch.rev <= this.rev) return true
    if (patch.rev !== this.rev + 1) return false
    try {
      const { touched } = applyOps(this.doc, patch.ops)
      this.rev = patch.rev
      this.history = patch.history
      this.emit(touched)
      return true
    } catch {
      return false
    }
  }

  get(id: string): CanvasNode | undefined {
    return this.doc.get(id)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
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

  private emit(touched: Set<string> | null): void {
    this.version++
    if (touched === null) {
      for (const set of this.nodeListeners.values()) for (const l of set) l()
    } else {
      for (const id of touched) for (const l of this.nodeListeners.get(id) ?? []) l()
    }
    for (const l of this.listeners) l()
  }
}
