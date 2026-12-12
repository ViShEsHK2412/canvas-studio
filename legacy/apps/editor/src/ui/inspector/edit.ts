import {
  type CanvasNode,
  MAX_OPS_PER_TX,
  type NodeProps,
  type Op,
  type PropKey,
} from '@canvas/schema'
import { useSyncExternalStore } from 'react'
import { gestureLabel } from '../../canvas/gestures.ts'
import { describeFailure, type Services, useServices, useUi } from '../../state/app.ts'

/**
 * Editing a selection from the properties panel (PLAN 2e). Every control edits all selected layers
 * at once: a drag or scrub previews locally and commits one undo step; a typed value commits at
 * once. Values that differ across the selection read as 'mixed'.
 */

export type Mixed<T> = T | 'mixed'

/** The selected layers (pages excluded), re-rendering when any of them changes. */
export function useSelectedNodes(): readonly CanvasNode[] {
  const { store } = useServices()
  const ids = useUi((u) => u.selection)
  return useSyncExternalStore(store.subscribeFrame, () => snapshot(store.get.bind(store), ids))
}

let last: { ids: readonly string[]; nodes: CanvasNode[] } | null = null
/** Same array while the same node objects are selected, so React sees a stable snapshot. */
function snapshot(get: (id: string) => CanvasNode | undefined, ids: readonly string[]) {
  const nodes = ids.map(get).filter((n): n is CanvasNode => !!n && n.type !== 'page')
  if (last && last.ids === ids && last.nodes.length === nodes.length) {
    if (last.nodes.every((n, i) => n === nodes[i])) return last.nodes
  }
  last = { ids, nodes }
  return nodes
}

/** One value for all nodes, or 'mixed'. Compared structurally, so equal objects count as equal. */
export function shared<T>(nodes: readonly CanvasNode[], read: (n: CanvasNode) => T): Mixed<T> {
  if (nodes.length === 0) return 'mixed'
  const first = read(nodes[0] as CanvasNode)
  const key = JSON.stringify(first)
  for (let i = 1; i < nodes.length; i++) {
    if (JSON.stringify(read(nodes[i] as CanvasNode)) !== key) return 'mixed'
  }
  return first
}

/** Builds the change for one node: props to set and props to remove (null = leave it alone). */
export type Change = (node: CanvasNode) => { set?: Partial<NodeProps>; unset?: PropKey[] } | null

/** More ops that go with a change (children following constraints). Gets the nodes before it. */
export type Extra = (nodes: readonly CanvasNode[]) => Op[]

export function opsFor(nodes: readonly CanvasNode[], change: Change, extra?: Extra): Op[] {
  const ops: Op[] = []
  for (const node of nodes) {
    const c = change(node)
    if (!c) continue
    // Values that are already there change nothing: no op, so no empty undo step.
    const same = (k: string, v: unknown) =>
      JSON.stringify((node as Record<string, unknown>)[k]) === JSON.stringify(v)
    const set = Object.fromEntries(Object.entries(c.set ?? {}).filter(([k, v]) => !same(k, v)))
    const unset = (c.unset ?? []).filter((k) => k in node && !(k in set))
    if (Object.keys(set).length === 0 && unset.length === 0) continue
    ops.push({ op: 'update', id: node.id, set, ...(unset.length ? { unset } : {}) } as Op)
  }
  if (extra && ops.length > 0) ops.push(...extra(nodes))
  return ops
}

export interface Editor {
  /**
   * Show the change locally (drag, scrub, picker); nothing is saved. `deep`: the change also goes
   * to every layer inside the selected ones (selection colours).
   */
  preview: (change: Change, extra?: Extra, deep?: boolean) => void
  /** Save the change as one undo step (replacing any preview). `what` names it in the undo label. */
  commit: (change: Change, what: string, extra?: Extra, deep?: boolean) => Promise<void>
  /** Drop the preview. */
  cancel: () => void
}

const editors = new WeakMap<Services, Editor>()

/**
 * Editing helpers bound to the current selection. One per services object, so the saved base of
 * a scrub survives the re-renders its own previews cause.
 */
export function editorFor(services: Services): Editor {
  let editor = editors.get(services)
  if (!editor) {
    editor = createEditor(services)
    editors.set(services, editor)
  }
  return editor
}

function createEditor(services: Services): Editor {
  const { store, connection } = services
  const selected = () =>
    useUi
      .getState()
      .selection.map((id) => store.get(id))
      .filter((n): n is CanvasNode => !!n && n.type !== 'page')
  /** The selected layers, and with `deep` everything inside them too (each once). */
  const current = (deep?: boolean) => {
    const top = selected()
    if (!deep) return top
    const seen = new Set<string>()
    return top
      .flatMap((n) => store.doc.subtree(n.id))
      .filter((n) => !seen.has(n.id) && seen.add(n.id))
  }
  // A preview's base: the nodes as saved, so a scrub always starts from the real value.
  let base: CanvasNode[] | null = null
  return {
    preview(change, extra, deep) {
      if (connection.state.kind !== 'open') return
      const now = current(deep)
      // A new selection mid-scrub starts a new base.
      if (base && (base.length !== now.length || base.some((n, i) => n.id !== now[i]?.id)))
        base = null
      if (!base) {
        base = now
        void services.nudge.flush()
      }
      // Extra ops are computed from the saved document, not the previous frame of this preview.
      if (extra) store.clearPreview()
      store.setPreview(opsFor(base, change, extra))
    },
    async commit(change, what, extra, deep) {
      const nodes = base ?? current(deep)
      base = null
      // Extra ops read the document as saved, never a preview of this same edit.
      if (extra) store.clearPreview()
      const ops = opsFor(nodes, change, extra)
      if (ops.length === 0) {
        store.clearPreview()
        return
      }
      if (ops.length > MAX_OPS_PER_TX) {
        store.clearPreview()
        const limit = MAX_OPS_PER_TX.toLocaleString('en')
        const message = `This edit changes more than ${limit} layers at once. Select fewer layers and try again.`
        useUi.getState().toast({ level: 'info', message })
        throw new Error(message)
      }
      await services.nudge.flush()
      store.setPreview(ops)
      store.commitPending()
      const names = (deep ? selected() : nodes).map((n) => n.name)
      const label = gestureLabel(`Change ${what} of`, names)
      try {
        await connection.run('document.apply', { ops, label })
        store.settlePending()
      } catch (error) {
        store.clearPreview()
        useUi.getState().toast({ level: 'error', message: describeFailure(error) })
        throw error
      }
    },
    cancel() {
      base = null
      store.clearPreview()
    },
  }
}

/** A number edit that may be relative per node ("Mixed+10", "*2") or absolute. */
export type NumberEdit = number | ((current: number) => number)

export const resolve = (edit: NumberEdit, current: number) =>
  typeof edit === 'function' ? edit(current) : edit
