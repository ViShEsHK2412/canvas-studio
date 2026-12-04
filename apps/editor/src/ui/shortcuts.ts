import { useEffect } from 'react'
import { reorderOps } from '../canvas/dropTarget.ts'
import { editLocked, firstChild, parentOf, sibling } from '../canvas/selection.ts'
import {
  createFrame,
  deleteNodes,
  duplicateFrame,
  reorderLayers,
  undoRedo,
} from '../state/actions.ts'
import { useServices, useUi } from '../state/app.ts'
import { announce } from './announce.tsx'

const NON_TEXT_INPUTS = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
])

type TargetLike = {
  tagName?: unknown
  isContentEditable?: boolean
  type?: string
  closest?: (selector: string) => unknown
} | null

export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as TargetLike
  if (!el || typeof el.tagName !== 'string') return false
  if (el.isContentEditable) return true
  const tag = el.tagName.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  return tag === 'INPUT' && !NON_TEXT_INPUTS.has(el.type ?? 'text')
}

/**
 * Single-key shortcuts (F, Delete) fire only when focus is on the page itself or inside the canvas
 * (WCAG 2.1.4): never while a button, list or panel control has focus.
 */
export function isShortcutSurface(target: EventTarget | null): boolean {
  const el = target as TargetLike
  if (!el || typeof el.tagName !== 'string') return true
  const tag = el.tagName.toUpperCase()
  if (tag === 'BODY' || tag === 'HTML') return true
  return !!el.closest?.('[data-shortcut-scope]')
}

/** Focus is on the canvas viewport (not the page body or a panel). */
function inCanvas(target: EventTarget | null): boolean {
  const el = target as TargetLike
  return !!el?.closest?.('[aria-roledescription="canvas"]')
}

export type ShortcutAction =
  | 'undo'
  | 'redo'
  | 'newFrame'
  | 'delete'
  | 'deselect'
  | 'duplicate'
  | 'selectAll'
  | 'enter'
  | 'exit'
  | 'next'
  | 'previous'
  | { nudge: { dx: number; dy: number } }

/** FEEL.md §4: Arrow 1, Shift+Arrow 10 (design px). */
export const NUDGE_SMALL = 1
export const NUDGE_BIG = 10
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** Layout-independent (event.code) matching. Typing in a field never triggers shortcuts. */
export function matchShortcut(
  e: Pick<
    KeyboardEvent,
    'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat' | 'target'
  >,
): ShortcutAction | null {
  const mod = e.ctrlKey || e.metaKey
  if (isTypingTarget(e.target)) return null
  if (mod && !e.altKey && e.code === 'KeyZ') return e.shiftKey ? 'redo' : 'undo'
  if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyY') return 'redo'
  if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyD') return 'duplicate'
  if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyA' && isShortcutSurface(e.target))
    return 'selectAll'
  if (mod || e.altKey) return null
  if (e.code === 'Escape') return 'deselect'
  if (!isShortcutSurface(e.target)) return null
  if (e.code === 'Enter' || e.code === 'NumpadEnter') return e.shiftKey ? 'exit' : 'enter'
  // Tab walks siblings only while the canvas itself has focus; elsewhere it moves focus as usual.
  if (e.code === 'Tab') return inCanvas(e.target) ? (e.shiftKey ? 'previous' : 'next') : null
  const arrow = ARROWS[e.code]
  if (arrow) {
    const step = e.shiftKey ? NUDGE_BIG : NUDGE_SMALL
    return { nudge: { dx: arrow[0] * step, dy: arrow[1] * step } }
  }
  if (e.code === 'KeyF' && !e.shiftKey && !e.repeat) return 'newFrame'
  if ((e.code === 'Delete' || e.code === 'Backspace') && !e.repeat) return 'delete'
  return null
}

export function useShortcuts(pageId: string | null) {
  const services = useServices()
  useEffect(() => {
    let reorders: Promise<void> = Promise.resolve()
    const onKey = (e: KeyboardEvent) => {
      const action = matchShortcut(e)
      if (!action) return
      const ui = useUi.getState()
      const get = (id: string) => services.store.get(id)
      if (typeof action === 'object') {
        // Nudges keep previewing as one run; everything else commits the run first.
        if (ui.selection.length === 0) return
        e.preventDefault()
        // Auto-layout children move one slot along the layout instead (2d keyboard path).
        const reorder = reorderOps(get, ui.selection, action.nudge.dx, action.nudge.dy)
        if (reorder) {
          const free = ui.selection.every((id) => !editLocked(get, id))
          if (!free || services.store.gestureActive) return
          // One press at a time: each reads the order the previous one left (held keys repeat).
          const { selection } = ui
          const { dx, dy } = action.nudge
          reorders = reorders.then(async () => {
            const ops = reorderOps(get, selection, dx, dy)
            if (!ops) return
            if (ops.length > 0) return reorderLayers(services, ops)
            const parent = get(get(selection[0] as string)?.parentId ?? '')
            announce(`Already ${dx + dy < 0 ? 'first' : 'last'} in “${parent?.name}”`)
          })
          return
        }
        if (!services.store.gestureActive || services.nudge.active)
          services.nudge.nudge(ui.selection, action.nudge.dx, action.nudge.dy)
        return
      }
      const flushed = services.nudge.flush()
      // Mid-drag, history and structure must not change under the gesture (Escape cancels it).
      if (action !== 'deselect' && services.store.gestureActive) {
        e.preventDefault()
        return
      }
      const primary = ui.selectedId
      switch (action) {
        case 'undo':
        case 'redo':
          e.preventDefault()
          // A nudge still being saved must land first, so undo takes back the right step.
          void flushed.then(() => undoRedo(services, action))
          return
        case 'newFrame':
          e.preventDefault()
          createFrame(services, pageId)
          return
        case 'delete': {
          const ids = ui.selection.filter((id) => {
            const node = get(id)
            return node && node.type !== 'page' && !editLocked(get, id)
          })
          if (ids.length === 0) return
          e.preventDefault()
          deleteNodes(services, ids)
          return
        }
        case 'duplicate': {
          e.preventDefault()
          if (primary) duplicateFrame(services, primary)
          return
        }
        case 'selectAll': {
          // Ctrl+A selects the selection's siblings, or every frame on the page (Figma).
          e.preventDefault()
          const parentId = primary ? get(primary)?.parentId : pageId
          const parent = parentId ? get(parentId) : undefined
          if (!parent) return
          ui.setSelection(
            parent.children.filter((id) => {
              const node = get(id)
              return node && !node.hidden && !node.locked
            }),
          )
          return
        }
        case 'enter': {
          if (!primary) return
          e.preventDefault()
          const child = firstChild(get, primary)
          if (child) ui.setSelection([child])
          return
        }
        case 'exit':
        case 'deselect': {
          // FEEL.md §3: up to the parent, then clear.
          if (!primary) return
          e.preventDefault()
          const parent = parentOf(get, primary)
          ui.setSelection(parent ? [parent] : [])
          return
        }
        case 'next':
        case 'previous': {
          // Tab moves between siblings only while something is selected; otherwise focus moves on.
          if (!primary) return
          const next = sibling(get, primary, action === 'next' ? 1 : -1)
          if (!next) return // past the last layer: Tab moves focus out of the canvas
          e.preventDefault()
          ui.setSelection([next])
          return
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [services, pageId])
}
