import { useEffect } from 'react'
import { create } from 'zustand'
import { reorderOps } from '../canvas/dropTarget.ts'
import { editLocked, firstChild, parentOf, sibling } from '../canvas/selection.ts'
import { duplicateSelection, placeImages, requestPlainPaste } from '../clipboard/clipboard.ts'
import { deleteNodes, reorderLayers, undoRedo } from '../state/actions.ts'
import { type Services, type Tool, useServices, useUi } from '../state/app.ts'
import { announce } from './announce.tsx'
import {
  chordMatches,
  inCanvas,
  isShortcutSurface,
  isTypingTarget,
  type KeyEventLike,
  parseChord,
} from './keys.ts'

export { isShortcutSurface, isTypingTarget }

/**
 * The command registry (PLAN 2f, FEEL.md §8): every editor shortcut, its label for the cheat
 * sheet, its keys (matched on `event.code`, see keys.ts) and what it does. One keydown listener
 * runs the first command whose chord and focus rules match.
 */

export type CommandGroup = 'Tools' | 'Edit' | 'Selection' | 'View' | 'Help'

/**
 * Where the key works. Typing in a text field never triggers anything.
 *  - anywhere: also while a button or panel control has focus (Ctrl chords, Esc)
 *  - surface:  only when focus is on the page or inside the canvas (bare keys; WCAG 2.1.4)
 *  - canvas:   only while the canvas itself has focus (Tab walks layers; elsewhere it moves focus)
 */
export type Scope = 'anywhere' | 'surface' | 'canvas'

export interface CommandContext {
  services: Services
  pageId: string | null
  event: KeyboardEvent
  /** Resolves once a pending nudge is saved (undo must take back the right step). */
  flushed: Promise<void>
}

export interface Command {
  id: string
  label: string
  group: CommandGroup
  /** Chords such as `Mod+Shift+KeyZ`; the first is the one the cheat sheet shows. */
  keys: readonly string[]
  scope: Scope
  /** Fire on auto-repeat while the key is held (default true). */
  repeat?: boolean
  /** Still runs while a pointer gesture is in progress (everything else waits for it). */
  duringGesture?: boolean
  /** Key caps shown instead of the first chord. */
  display?: readonly string[]
  /** Handled by another listener (the canvas camera keys): listed in the cheat sheet only. */
  external?: boolean
  /**
   * Returns false to leave the key to the browser (no preventDefault): Ctrl+C / X / V go on to
   * the native copy, cut and paste events, which carry the clipboard.
   */
  run?: (ctx: CommandContext) => unknown
}

const tool =
  (t: Tool) =>
  ({ services }: CommandContext) => {
    if (services.store.gestureActive) return
    useUi.getState().setTool(t)
  }

const sel = () => useUi.getState()
const getter = (services: Services) => (id: string) => services.store.get(id)

type TextEditing = { begin: (id: string, options: { selectAll?: boolean }) => void }

export const COMMANDS: readonly Command[] = [
  // Tools (FEEL.md §8)
  {
    id: 'tool.select',
    label: 'Move',
    group: 'Tools',
    keys: ['KeyV'],
    scope: 'surface',
    repeat: false,
    run: tool('select'),
  },
  {
    id: 'tool.hand',
    label: 'Hand',
    group: 'Tools',
    keys: ['KeyH'],
    scope: 'surface',
    repeat: false,
    run: tool('hand'),
  },
  {
    id: 'tool.frame',
    label: 'Frame',
    group: 'Tools',
    keys: ['KeyF'],
    scope: 'surface',
    repeat: false,
    run: tool('frame'),
  },
  {
    id: 'tool.rect',
    label: 'Rectangle',
    group: 'Tools',
    keys: ['KeyR'],
    scope: 'surface',
    repeat: false,
    run: tool('rect'),
  },
  {
    id: 'tool.ellipse',
    label: 'Ellipse',
    group: 'Tools',
    keys: ['KeyO'],
    scope: 'surface',
    repeat: false,
    run: tool('ellipse'),
  },
  {
    id: 'tool.text',
    label: 'Text',
    group: 'Tools',
    keys: ['KeyT'],
    scope: 'surface',
    repeat: false,
    run: tool('text'),
  },
  {
    id: 'tool.lock',
    label: 'Keep the tool after drawing',
    group: 'Tools',
    keys: ['KeyQ'],
    scope: 'surface',
    repeat: false,
    // tldraw / Excalidraw: Q locks the tool, so draw tools don't return to Move after one layer.
    run: () => {
      const ui = sel()
      ui.setToolLocked(!ui.toolLocked)
      announce(ui.toolLocked ? 'Tool unlocked' : 'Tool locked')
    },
  },
  {
    id: 'placeImage',
    label: 'Place image…',
    group: 'Tools',
    keys: ['Mod+Shift+KeyK'],
    scope: 'anywhere',
    repeat: false,
    run: ({ services }) => placeImages(services),
  },
  {
    id: 'hand',
    label: 'Hand (hold)',
    group: 'Tools',
    keys: ['Space'],
    scope: 'surface',
    external: true,
  },

  // Edit
  {
    id: 'undo',
    label: 'Undo',
    group: 'Edit',
    keys: ['Mod+KeyZ'],
    scope: 'anywhere',
    run: ({ services, flushed }) => {
      void flushed.then(() => undoRedo(services, 'undo'))
    },
  },
  {
    id: 'redo',
    label: 'Redo',
    group: 'Edit',
    keys: ['Mod+Shift+KeyZ', 'Mod+KeyY'],
    scope: 'anywhere',
    run: ({ services, flushed }) => {
      void flushed.then(() => undoRedo(services, 'redo'))
    },
  },
  // Copy, cut and paste run in the browser's clipboard events (clipboard.ts, useClipboard).
  {
    id: 'copy',
    label: 'Copy',
    group: 'Edit',
    keys: ['Mod+KeyC'],
    scope: 'anywhere',
    run: () => false,
  },
  {
    id: 'cut',
    label: 'Cut',
    group: 'Edit',
    keys: ['Mod+KeyX'],
    scope: 'anywhere',
    run: () => false,
  },
  {
    id: 'paste',
    label: 'Paste',
    group: 'Edit',
    keys: ['Mod+KeyV'],
    scope: 'anywhere',
    run: () => false,
  },
  {
    id: 'pastePlain',
    label: 'Paste as plain text',
    group: 'Edit',
    keys: ['Mod+Shift+KeyV'],
    scope: 'anywhere',
    // tldraw / Excalidraw: the browser's paste event that follows uses only its plain text.
    run: () => {
      requestPlainPaste()
      return false
    },
  },
  {
    id: 'duplicate',
    label: 'Duplicate',
    group: 'Edit',
    keys: ['Mod+KeyD'],
    scope: 'anywhere',
    run: ({ services }) => duplicateSelection(services),
  },
  {
    id: 'delete',
    label: 'Delete',
    group: 'Edit',
    keys: ['Delete', 'Backspace'],
    scope: 'surface',
    repeat: false,
    run: ({ services }) => {
      const get = getter(services)
      const ids = sel().selection.filter((id) => {
        const node = get(id)
        return node && node.type !== 'page' && !editLocked(get, id)
      })
      if (ids.length === 0) return false
      deleteNodes(services, ids)
    },
  },
  {
    id: 'nudge',
    label: 'Nudge (Shift: 10 px); reorder in auto layout',
    group: 'Edit',
    keys: [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Shift+ArrowLeft',
      'Shift+ArrowRight',
      'Shift+ArrowUp',
      'Shift+ArrowDown',
    ],
    display: ['←', '↑', '→', '↓'],
    scope: 'surface',
    duringGesture: true,
  },

  // Selection (FEEL.md §3)
  {
    id: 'selectAll',
    label: 'Select all in the parent',
    group: 'Selection',
    keys: ['Mod+KeyA'],
    scope: 'surface',
    run: ({ services, pageId }) => {
      // Ctrl+A selects the selection's siblings, or every frame on the page (Figma).
      const get = getter(services)
      const ui = sel()
      const parentId = ui.selectedId ? get(ui.selectedId)?.parentId : pageId
      const parent = parentId ? get(parentId) : undefined
      if (!parent) return
      ui.setSelection(
        parent.children.filter((id) => {
          const node = get(id)
          return node && !node.hidden && !node.locked
        }),
      )
    },
  },
  {
    id: 'enter',
    label: 'Select children / edit text',
    group: 'Selection',
    keys: ['Enter', 'NumpadEnter'],
    scope: 'surface',
    run: ({ services }) => {
      const ui = sel()
      const primary = ui.selectedId
      if (!primary) return false
      const get = getter(services)
      if (get(primary)?.type === 'text') {
        const textEdit = (services as Services & { textEdit?: TextEditing }).textEdit
        if (editLocked(get, primary) || !textEdit) return false
        textEdit.begin(primary, { selectAll: true })
        return
      }
      const child = firstChild(get, primary)
      if (child) ui.setSelection([child])
    },
  },
  {
    id: 'exit',
    label: 'Select parent',
    group: 'Selection',
    keys: ['Shift+Enter', 'Shift+NumpadEnter'],
    scope: 'surface',
    run: ({ services }) => toParent(services),
  },
  {
    id: 'deselect',
    label: 'Back to Move tool, then select parent, then clear',
    group: 'Selection',
    keys: ['Escape'],
    scope: 'anywhere',
    duringGesture: true,
    run: ({ services }) => {
      const ui = sel()
      if ((ui.tool !== 'select' || ui.toolLocked) && !services.store.gestureActive) {
        ui.setTool('select')
        // Escape also ends a tool lock (Q).
        if (ui.toolLocked) {
          ui.setToolLocked(false)
          announce('Tool unlocked')
        }
        return
      }
      return toParent(services)
    },
  },
  {
    id: 'next',
    label: 'Next layer',
    group: 'Selection',
    keys: ['Tab'],
    scope: 'canvas',
    run: ({ services }) => walk(services, 1),
  },
  {
    id: 'previous',
    label: 'Previous layer',
    group: 'Selection',
    keys: ['Shift+Tab'],
    scope: 'canvas',
    run: ({ services }) => walk(services, -1),
  },

  // View (handled by the canvas; listed here for the cheat sheet)
  {
    id: 'zoomIn',
    label: 'Zoom in',
    group: 'View',
    keys: ['Mod+Equal', 'Equal'],
    scope: 'anywhere',
    external: true,
  },
  {
    id: 'zoomOut',
    label: 'Zoom out',
    group: 'View',
    keys: ['Mod+Minus', 'Minus'],
    scope: 'anywhere',
    external: true,
  },
  {
    id: 'zoom100',
    label: 'Zoom to 100%',
    group: 'View',
    keys: ['Shift+Digit0', 'Mod+Digit0'],
    scope: 'surface',
    external: true,
  },
  {
    id: 'fitAll',
    label: 'Zoom to fit',
    group: 'View',
    keys: ['Shift+Digit1'],
    scope: 'surface',
    external: true,
  },
  {
    id: 'fitSelection',
    label: 'Zoom to selection',
    group: 'View',
    keys: ['Shift+Digit2'],
    scope: 'surface',
    external: true,
  },

  // Help
  {
    id: 'shortcuts',
    label: 'Keyboard shortcuts',
    group: 'Help',
    keys: ['Shift+Slash', 'Mod+Shift+Slash'],
    // Opening help is harmless from any focused control (text fields still type the "?").
    scope: 'anywhere',
    run: () => useShortcutsHelp.getState().setOpen(true),
  },
]

/** FEEL.md §3: Esc / Shift+Enter go up to the parent, then clear. */
function toParent(services: Services): false | undefined {
  const ui = sel()
  if (!ui.selectedId) return false
  const parent = parentOf(getter(services), ui.selectedId)
  ui.setSelection(parent ? [parent] : [])
}

/** Tab walks siblings while something is selected; past the last layer focus moves on. */
function walk(services: Services, direction: 1 | -1): false | undefined {
  const ui = sel()
  if (!ui.selectedId) return false
  const next = sibling(getter(services), ui.selectedId, direction)
  if (!next) return false
  ui.setSelection([next])
}

const PARSED = COMMANDS.map((command) => ({ command, chords: command.keys.map(parseChord) }))

/** Controls that take no typing: after a pointer press on one, the canvas keys still work. */
const NON_TEXT_CONTROL =
  'button, [role="button"], [role="slider"], [role="switch"], [role="radio"], [role="checkbox"], input[type="checkbox"], input[type="radio"], input[type="range"], input[type="color"]'

/** Keys such a control uses itself (activate, step, move between options). */
const CONTROL_KEYS = new Set([
  'Space',
  'Enter',
  'NumpadEnter',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

/** The control focused by the last pointer press (cleared once the keyboard moves focus). */
let pointerControl: Element | null = null

/** Call on pointer presses and Tab presses (useShortcuts does); exported for tests. */
export function notePointerFocus(target: EventTarget | null): void {
  const el = target as Element | null
  pointerControl = typeof el?.closest === 'function' ? el.closest(NON_TEXT_CONTROL) : null
}

/**
 * tldraw: single-key shortcuts ignore focus on a control that takes no typing (a button or slider
 * clicked in a panel), so R, T or Delete still work after a pointer edit. Only when the pointer put
 * focus there: a keyboard user's focus on a control keeps WCAG 2.1.4's rule (no character keys).
 */
function pointerFocusedControl(target: EventTarget | null, code: string): boolean {
  if (!pointerControl || CONTROL_KEYS.has(code)) return false
  const el = target as Element | null
  return (
    el === pointerControl || (typeof el?.contains === 'function' && el.contains(pointerControl))
  )
}

function scopeAllows(scope: Scope, e: KeyEventLike): boolean {
  if (scope === 'canvas') return inCanvas(e.target)
  if (scope === 'surface')
    return isShortcutSurface(e.target) || pointerFocusedControl(e.target, e.code)
  return true
}

/** The command a key press runs, if any (handled-elsewhere commands never match). */
export function findCommand(e: KeyEventLike): Command | null {
  if (isTypingTarget(e.target)) return null
  for (const { command, chords } of PARSED) {
    if (command.external) continue
    if (!chords.some((c) => chordMatches(c, e))) continue
    if (e.repeat && command.repeat === false) continue
    if (!scopeAllows(command.scope, e)) continue
    return command
  }
  return null
}

/** Fields in the properties panel and its popovers (number, hex, text). */
const PANEL_FIELD = 'aside[aria-label="Properties"] input, [popover] input'

/**
 * tldraw: Enter in a panel field hands focus back to the canvas, so single-key tools work next
 * (Excalidraw: back to the text being typed, if a text session is open). Runs after the field's
 * own Enter handler has committed; an invalid value keeps focus in the field.
 */
function returnFocusAfterEnter(services: Services, e: KeyboardEvent): void {
  if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return
  const field = e.target as Element | null
  if (!isTypingTarget(field) || !field?.matches?.(PANEL_FIELD)) return
  requestAnimationFrame(() => {
    const active = document.activeElement
    if (active !== field && active !== document.body && active !== null) return
    if (field.getAttribute('aria-invalid') === 'true') return
    if (services.textEdit?.refocus()) return
    document
      .querySelector<HTMLElement>('[aria-roledescription="canvas"]')
      ?.focus({ preventScroll: true })
  })
}

/** FEEL.md §4: Arrow 1, Shift+Arrow 10 (design px). */
export const NUDGE_SMALL = 1
export const NUDGE_BIG = 10
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

export type ShortcutAction = string | { nudge: { dx: number; dy: number } }

/** Layout-independent (event.code) matching: a command id, or a nudge. */
export function matchShortcut(e: KeyEventLike): ShortcutAction | null {
  const command = findCommand(e)
  if (!command) return null
  if (command.id !== 'nudge') return command.id
  const [x, y] = ARROWS[e.code] ?? [0, 0]
  const step = e.shiftKey ? NUDGE_BIG : NUDGE_SMALL
  return { nudge: { dx: x * step, dy: y * step } }
}

/** The keyboard shortcuts dialog (cheat sheet). */
export const useShortcutsHelp = create<{ open: boolean; setOpen: (open: boolean) => void }>(
  (set) => ({ open: false, setOpen: (open) => set({ open }) }),
)

function nudge(
  services: Services,
  e: KeyboardEvent,
  dx: number,
  dy: number,
  queue: { reorders: Promise<void> },
) {
  const ui = sel()
  // Nudges keep previewing as one run; everything else commits the run first.
  if (ui.selection.length === 0) return
  e.preventDefault()
  const get = getter(services)
  // Auto-layout children move one slot along the layout instead (2d keyboard path).
  const reorder = reorderOps(get, ui.selection, dx, dy)
  if (reorder) {
    const free = ui.selection.every((id) => !editLocked(get, id))
    if (!free || services.store.gestureActive) return
    // One press at a time: each reads the order the previous one left (held keys repeat).
    const { selection } = ui
    queue.reorders = queue.reorders.then(async () => {
      const ops = reorderOps(get, selection, dx, dy)
      if (!ops) return
      if (ops.length > 0) return reorderLayers(services, ops)
      const parent = get(get(selection[0] as string)?.parentId ?? '')
      announce(`Already ${dx + dy < 0 ? 'first' : 'last'} in “${parent?.name}”`)
    })
    return
  }
  if (!services.store.gestureActive || services.nudge.active)
    services.nudge.nudge(ui.selection, dx, dy)
}

export function useShortcuts(pageId: string | null) {
  const services = useServices()
  useEffect(() => {
    const queue = { reorders: Promise.resolve() }
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return
      // A modal dialog owns the keyboard (it closes itself on Escape).
      if (document.querySelector('dialog[open]')) return
      const action = matchShortcut(e)
      if (!action) return
      if (typeof action === 'object')
        return nudge(services, e, action.nudge.dx, action.nudge.dy, queue)
      const command = COMMANDS.find((c) => c.id === action) as Command
      const flushed = services.nudge.flush()
      // Mid-drag, history and structure must not change under the gesture (Escape cancels it).
      if (!command.duringGesture && services.store.gestureActive) {
        e.preventDefault()
        return
      }
      const handled = command.run?.({ services, pageId, event: e, flushed })
      if (handled !== false) e.preventDefault()
    }
    const onPointerDown = (e: PointerEvent) => notePointerFocus(e.target)
    const onKeyFocus = (e: KeyboardEvent) => {
      if (e.key === 'Tab') notePointerFocus(null)
    }
    const onEnter = (e: KeyboardEvent) => returnFocusAfterEnter(services, e)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onEnter)
    window.addEventListener('keydown', onKeyFocus, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onEnter)
      window.removeEventListener('keydown', onKeyFocus, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [services, pageId])
}
