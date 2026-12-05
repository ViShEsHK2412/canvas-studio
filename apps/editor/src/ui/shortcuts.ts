import { useEffect } from 'react'
import { create } from 'zustand'
import { cameraActions } from '../canvas/cameraActions.ts'
import { reorderOps } from '../canvas/dropTarget.ts'
import { removeSelectedGuide } from '../canvas/guideActions.ts'
import { editLocked, parentOf, sibling } from '../canvas/selection.ts'
import { editable } from '../canvas/structure.ts'
import { duplicateSelection, placeImages, requestPlainPaste } from '../clipboard/clipboard.ts'
import {
  copyProperties,
  deleteNodes,
  flipSelection,
  hasCopiedProperties,
  pasteProperties,
  reorderLayers,
  toggleSelection,
  undoRedo,
  ungroupSelection,
  wrapSelection,
  zOrder,
} from '../state/actions.ts'
import { type Services, type Tool, useServices, useUi } from '../state/app.ts'
import { announce } from './announce.tsx'
import {
  childrenOf,
  focusPanel,
  panBy,
  removePaints,
  selectInverse,
  setOpacityDigit,
  stepFrame,
  stepPage,
  swapFillStroke,
  useRenameRequest,
} from './figmaKeys.ts'
import { ALIGN_NAMES, DISTRIBUTE_NAMES, runAlign, runDistribute } from './inspector/align.ts'
import { removeAutoLayout, shiftA } from './inspector/autoLayout.ts'
import {
  chordMatches,
  inCanvas,
  isShortcutSurface,
  isTypingTarget,
  type KeyEventLike,
  parseChord,
} from './keys.ts'
import { useLayerSearch } from './layers/search.ts'
import { TEXT_KEY_COMMANDS } from './textKeys.ts'
import {
  hasTextSelected,
  TEXT_TOGGLES_READY,
  toggleSelectedList,
  toggleSelectedText,
} from './textToggles.ts'

export { isShortcutSurface, isTypingTarget }

/**
 * The command registry (PLAN 2f, FEEL.md §8): every editor shortcut, its label for the cheat
 * sheet, its keys (matched on `event.code`, see keys.ts) and what it does. One keydown listener
 * runs the first command whose chord and focus rules match.
 */

export type CommandGroup = 'Tools' | 'Edit' | 'Arrange' | 'Selection' | 'View' | 'Help'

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
  /** The key press; absent when the command runs from a menu or the command palette. */
  event?: KeyboardEvent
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
  /** Can it run now (menus and the palette grey it out / leave it out otherwise)? Default yes. */
  when?: (services: Services) => boolean
  /** Extra words the command palette matches ("z-order", "mirror"). */
  keywords?: string
}

const tool =
  (t: Tool) =>
  ({ services }: CommandContext) => {
    if (services.store.gestureActive) return
    useUi.getState().setTool(t)
  }

/** The tool in use before the hand: H again or Escape goes back to it (Excalidraw). */
let beforeHand: Tool = 'select'
useUi.subscribe((now, prev) => {
  if (now.tool === 'hand' && prev.tool !== 'hand') beforeHand = prev.tool
})

/** Excalidraw `actionToggleHandTool`: the hand tool toggles; leaving it restores the last tool. */
export function toggleHand(): void {
  const ui = useUi.getState()
  ui.setTool(ui.tool === 'hand' ? beforeHand : 'hand')
}

/** Something on the canvas that commands can change (not a page, not locked). */
const hasEditable = (services: Services) =>
  editable(getter(services), useUi.getState().selection).length > 0
const hasSelection = () => useUi.getState().selection.length > 0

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
    run: ({ services }) => {
      if (!services.store.gestureActive) toggleHand()
    },
  },
  {
    id: 'tool.frame',
    label: 'Frame',
    group: 'Tools',
    keys: ['KeyF', 'KeyA'],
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
      // A selected ruler guide goes first (research 20 §2.5).
      if (removeSelectedGuide(services)) return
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
  // Align (Figma help "Adjust alignment…": Alt+A/D/W/S/H/V; Penpot shortcuts.cljs the same).
  ...(
    [
      ['left', 'KeyA'],
      ['right', 'KeyD'],
      ['top', 'KeyW'],
      ['bottom', 'KeyS'],
      ['hcenter', 'KeyH'],
      ['vcenter', 'KeyV'],
    ] as const
  ).map(
    ([edge, key]): Command => ({
      id: `align.${edge}`,
      label: ALIGN_NAMES[edge],
      group: 'Edit',
      keys: [`Alt+${key}`],
      scope: 'surface',
      repeat: false,
      run: ({ services, flushed }) => {
        void flushed.then(() => runAlign(services, edge))
      },
    }),
  ),
  // Distribute (open-pencil commands/registry.ts: Alt+Shift+H / Alt+Shift+V off the Mac).
  ...(
    [
      ['horizontal', 'KeyH'],
      ['vertical', 'KeyV'],
    ] as const
  ).map(
    ([axis, key]): Command => ({
      id: `distribute.${axis}`,
      label: DISTRIBUTE_NAMES[axis],
      group: 'Edit',
      keys: [`Alt+Shift+${key}`],
      scope: 'surface',
      repeat: false,
      run: ({ services, flushed }) => {
        void flushed.then(() => runDistribute(services, axis))
      },
    }),
  ),
  {
    // Figma "Add auto layout" (Shift+A); open-pencil `selection.wrapInAutoLayout`. A short verb
    // phrase (review 2g #8; Figma lists "Add auto layout" / "Remove auto layout"); what it does
    // (wrap the selection, or toggle on one frame) is in the keywords the palette matches.
    id: 'autoLayout',
    label: 'Add or remove auto layout',
    group: 'Edit',
    keys: ['Shift+KeyA'],
    scope: 'surface',
    repeat: false,
    keywords: 'wrap toggle frame',
    run: ({ services }) => shiftA(services),
  },
  // Figma text shortcuts on selected text layers (break 2g L5). While typing, the text editor
  // handles them itself (text/textEdit.ts); here they style whole layers.
  ...(
    [
      ['bold', 'Bold', 'Mod+KeyB', 'weight strong'],
      ['italic', 'Italic', 'Mod+KeyI', 'slant oblique'],
      ['underline', 'Underline', 'Mod+KeyU', 'decoration'],
      ['strike', 'Strikethrough', 'Mod+Shift+KeyX', 'decoration line through'],
    ] as const
  ).map(
    ([kind, label, chord, keywords]): Command => ({
      id: `text.${kind}`,
      label,
      group: 'Edit',
      keys: [chord],
      // A Ctrl chord: also while a panel button has focus (typing fields never see it).
      scope: 'anywhere',
      repeat: false,
      keywords,
      when: (services) => TEXT_TOGGLES_READY && hasTextSelected(services),
      // No text layer selected (or not wired yet): the key stays with the browser.
      run: ({ services }) =>
        hasTextSelected(services) ? toggleSelectedText(services, kind) : false,
    }),
  ),
  // Figma list shortcuts on selected text layers (open-pencil text-edit/keyboard.ts Digit8 /
  // Digit7). While typing, the text editor handles them for the selected paragraphs.
  ...(
    [
      ['bullet', 'Bulleted list', 'Mod+Shift+Digit8', 'list bullets unordered'],
      ['number', 'Numbered list', 'Mod+Shift+Digit7', 'list numbers ordered'],
    ] as const
  ).map(
    ([kind, label, chord, keywords]): Command => ({
      id: `text.list.${kind}`,
      label,
      group: 'Edit',
      keys: [chord],
      scope: 'anywhere',
      repeat: false,
      keywords,
      when: hasTextSelected,
      run: ({ services }) =>
        hasTextSelected(services) ? toggleSelectedList(services, kind) : false,
    }),
  ),
  // Figma text keys on selected text layers (size, weight, line height, letter spacing, align).
  // While typing, the text editor handles the same keys itself (text/textEdit.ts).
  ...TEXT_KEY_COMMANDS,

  {
    id: 'copyProperties',
    label: 'Copy properties',
    group: 'Edit',
    keys: ['Mod+Alt+KeyC'],
    scope: 'anywhere',
    keywords: 'style look',
    when: (services) => {
      const id = sel().selectedId
      return !!id && getter(services)(id)?.type !== 'page'
    },
    run: ({ services }) => copyProperties(services),
  },
  {
    id: 'pasteProperties',
    label: 'Paste properties',
    group: 'Edit',
    keys: ['Mod+Alt+KeyV'],
    scope: 'anywhere',
    keywords: 'style look apply',
    when: (services) => hasCopiedProperties() && hasEditable(services),
    run: ({ services }) => pasteProperties(services),
  },

  // Arrange (Figma Object menu; open-pencil `OBJECT_MENU`, tldraw context-menu groups)
  {
    id: 'bringForward',
    label: 'Bring forward',
    group: 'Arrange',
    keys: ['Mod+BracketRight'],
    scope: 'anywhere',
    keywords: 'z-order layer up raise',
    when: hasEditable,
    run: ({ services }) => zOrder(services, 'forward'),
  },
  {
    id: 'bringToFront',
    label: 'Bring to front',
    group: 'Arrange',
    // Figma: ] (current) and Ctrl+Shift+] (older Windows lists); Ctrl+Alt+] kept.
    keys: ['BracketRight', 'Mod+Shift+BracketRight', 'Mod+Alt+BracketRight'],
    scope: 'surface',
    keywords: 'z-order layer top',
    when: hasEditable,
    run: ({ services }) => zOrder(services, 'front'),
  },
  {
    id: 'sendBackward',
    label: 'Send backward',
    group: 'Arrange',
    keys: ['Mod+BracketLeft'],
    scope: 'anywhere',
    keywords: 'z-order layer down lower',
    when: hasEditable,
    run: ({ services }) => zOrder(services, 'backward'),
  },
  {
    id: 'sendToBack',
    label: 'Send to back',
    group: 'Arrange',
    keys: ['BracketLeft', 'Mod+Shift+BracketLeft', 'Mod+Alt+BracketLeft'],
    scope: 'surface',
    keywords: 'z-order layer bottom',
    when: hasEditable,
    run: ({ services }) => zOrder(services, 'back'),
  },
  {
    id: 'frameSelection',
    label: 'Frame selection',
    group: 'Arrange',
    keys: ['Mod+Alt+KeyG'],
    scope: 'anywhere',
    keywords: 'wrap container',
    when: hasEditable,
    run: ({ services }) => wrapSelection(services, 'frame'),
  },
  {
    id: 'group',
    label: 'Group selection',
    group: 'Arrange',
    keys: ['Mod+KeyG'],
    scope: 'anywhere',
    keywords: 'wrap',
    when: hasEditable,
    run: ({ services }) => wrapSelection(services, 'group'),
  },
  {
    id: 'ungroup',
    label: 'Ungroup',
    group: 'Arrange',
    keys: ['Mod+Shift+KeyG', 'Mod+Backspace'],
    scope: 'anywhere',
    keywords: 'unwrap remove frame',
    when: (services) =>
      editable(getter(services), sel().selection).some(
        (id) => (getter(services)(id)?.children.length ?? 0) > 0,
      ),
    run: ({ services }) => ungroupSelection(services),
  },
  {
    id: 'flipHorizontal',
    label: 'Flip horizontal',
    group: 'Arrange',
    keys: ['Shift+KeyH'],
    scope: 'surface',
    keywords: 'mirror',
    when: hasEditable,
    run: ({ services }) => flipSelection(services, 'horizontal'),
  },
  {
    id: 'flipVertical',
    label: 'Flip vertical',
    group: 'Arrange',
    keys: ['Shift+KeyV'],
    scope: 'surface',
    keywords: 'mirror',
    when: hasEditable,
    run: ({ services }) => flipSelection(services, 'vertical'),
  },
  {
    id: 'toggleHidden',
    label: 'Show / hide',
    group: 'Arrange',
    keys: ['Mod+Shift+KeyH'],
    scope: 'anywhere',
    keywords: 'visibility visible eye',
    when: hasSelection,
    // The layers tree handles this key itself for its focused row.
    run: ({ services, event }) => {
      if (event?.defaultPrevented) return
      toggleSelection(services, 'hidden')
    },
  },
  {
    id: 'toggleLocked',
    label: 'Lock / unlock',
    group: 'Arrange',
    keys: ['Mod+Shift+KeyL'],
    scope: 'anywhere',
    when: hasSelection,
    run: ({ services, event }) => {
      if (event?.defaultPrevented) return
      toggleSelection(services, 'locked')
    },
  },

  {
    id: 'removeAutoLayout',
    label: 'Remove auto layout',
    group: 'Edit',
    keys: ['Alt+Shift+KeyA'],
    scope: 'surface',
    repeat: false,
    keywords: 'unwrap flex',
    when: (services) =>
      editable(getter(services), sel().selection).some((id) => !!getter(services)(id)?.layout),
    run: ({ services }) => {
      void removeAutoLayout(services).catch(() => {})
    },
  },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(
    (digit): Command => ({
      id: `opacity.${digit}`,
      label: digit === 0 ? 'Opacity 100%' : `Opacity ${digit * 10}%`,
      group: 'Edit',
      keys: [`Digit${digit}`, `Numpad${digit}`],
      scope: 'surface',
      repeat: false,
      keywords: 'transparency alpha',
      when: hasEditable,
      // Figma: two digits typed quickly set an exact value (5 5 → 55%, 0 0 → 0%).
      run: ({ services }) => setOpacityDigit(services, digit),
    }),
  ),
  {
    id: 'swapFillStroke',
    label: 'Swap fill and stroke',
    group: 'Edit',
    keys: ['Shift+KeyX'],
    scope: 'surface',
    repeat: false,
    keywords: 'paint border colour color',
    when: hasEditable,
    run: ({ services }) => swapFillStroke(services),
  },
  {
    id: 'removeFill',
    label: 'Remove fill',
    group: 'Edit',
    keys: ['Alt+Slash'],
    scope: 'surface',
    repeat: false,
    keywords: 'paint colour color clear',
    when: hasEditable,
    run: ({ services }) => removePaints(services, 'fills'),
  },
  {
    id: 'rename',
    label: 'Rename',
    group: 'Edit',
    keys: ['Mod+KeyR'],
    // Also blocks the browser's reload, as Figma does.
    scope: 'anywhere',
    repeat: false,
    keywords: 'name layer',
    when: hasSelection,
    run: () => {
      const id = sel().selectedId
      // Nothing selected: Ctrl+R stays the browser's reload.
      if (!id) return false
      useRenameRequest.getState().request(id)
    },
  },

  // Selection (FEEL.md §3)
  {
    id: 'selectInverse',
    label: 'Select inverse',
    group: 'Selection',
    keys: ['Mod+Shift+KeyA'],
    scope: 'surface',
    repeat: false,
    keywords: 'invert others',
    run: ({ services, pageId }) => selectInverse(services, pageId),
  },
  {
    id: 'nextFrame',
    label: 'Next frame',
    group: 'Selection',
    keys: ['KeyN'],
    scope: 'surface',
    keywords: 'zoom artboard',
    run: ({ services, pageId }) => stepFrame(services, pageId, 1),
  },
  {
    id: 'previousFrame',
    label: 'Previous frame',
    group: 'Selection',
    keys: ['Shift+KeyN'],
    scope: 'surface',
    keywords: 'zoom artboard',
    run: ({ services, pageId }) => stepFrame(services, pageId, -1),
  },
  {
    id: 'nextPage',
    label: 'Next page',
    group: 'View',
    keys: ['PageDown'],
    scope: 'surface',
    run: ({ services, pageId }) => stepPage(services, pageId, 1),
  },
  {
    id: 'previousPage',
    label: 'Previous page',
    group: 'View',
    keys: ['PageUp'],
    scope: 'surface',
    run: ({ services, pageId }) => stepPage(services, pageId, -1),
  },
  {
    id: 'focusLayers',
    label: 'Focus the layers panel',
    group: 'View',
    keys: ['Alt+Digit1'],
    scope: 'anywhere',
    repeat: false,
    run: () => focusPanel('layers'),
  },
  {
    id: 'focusProperties',
    label: 'Focus the properties panel',
    group: 'View',
    keys: ['Alt+Digit8'],
    scope: 'anywhere',
    repeat: false,
    run: () => focusPanel('properties'),
  },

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
      // Figma: Enter selects every child of the selection.
      const children = childrenOf(services, ui.selection)
      if (children.length) ui.setSelection(children)
      else return false
    },
  },
  {
    id: 'exit',
    label: 'Select parent',
    group: 'Selection',
    keys: ['Shift+Enter', 'Shift+NumpadEnter', 'Backslash'],
    scope: 'surface',
    when: (services) => {
      const id = sel().selectedId
      return !!id && !!parentOf(getter(services), id)
    },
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
      // Escape deselects a selected guide first (open-pencil GuideOverlayState.selected).
      if (ui.guide && !services.store.gestureActive) {
        ui.setGuide(null)
        return
      }
      if ((ui.tool !== 'select' || ui.toolLocked) && !services.store.gestureActive) {
        // Excalidraw: Escape leaves the hand tool for the tool used before it.
        ui.setTool(ui.tool === 'hand' ? beforeHand : 'select')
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
    // The canvas handles the keys; the palette runs it from here.
    run: ({ services }) => cameraActions(services).zoomIn(),
  },
  {
    id: 'zoomOut',
    label: 'Zoom out',
    group: 'View',
    keys: ['Mod+Minus', 'Minus'],
    scope: 'anywhere',
    external: true,
    // The canvas handles the keys; the palette runs it from here.
    run: ({ services }) => cameraActions(services).zoomOut(),
  },
  {
    id: 'zoom100',
    label: 'Zoom to 100%',
    group: 'View',
    keys: ['Shift+Digit0', 'Mod+Digit0'],
    scope: 'surface',
    external: true,
    // The canvas handles the keys; the palette runs it from here.
    run: ({ services }) => cameraActions(services).zoomTo100(),
  },
  {
    id: 'fitAll',
    label: 'Zoom to fit',
    group: 'View',
    keys: ['Shift+Digit1'],
    scope: 'surface',
    external: true,
    // The canvas handles the keys; the palette runs it from here.
    run: ({ services }) => cameraActions(services).fitAll(),
  },
  {
    id: 'fitSelection',
    label: 'Zoom to selection',
    group: 'View',
    keys: ['Shift+Digit2'],
    scope: 'surface',
    external: true,
    // The canvas handles the keys; the palette runs it from here.
    when: hasSelection,
    run: ({ services }) => cameraActions(services).fitSelection(),
  },
  {
    id: 'toggleRulers',
    label: 'Rulers',
    group: 'View',
    // Figma View → Rulers (Shift+R); open-pencil view commands. A preference, so no undo step.
    keys: ['Shift+KeyR'],
    scope: 'surface',
    repeat: false,
    duringGesture: true,
    keywords: 'show hide ruler measure',
    run: () => {
      const ui = useUi.getState()
      ui.toggleRulers()
      announce(ui.rulers ? 'Rulers hidden' : 'Rulers shown')
    },
  },
  {
    id: 'toggleLayoutGuides',
    label: 'Layout guides',
    group: 'View',
    // Figma (help "Create layout grids"): Shift+G shows or hides layout guides and ruler guides;
    // hidden ones still snap. A preference, so no undo step.
    keys: ['Shift+KeyG'],
    scope: 'surface',
    repeat: false,
    duringGesture: true,
    keywords: 'show hide grid columns rows guides',
    run: () => {
      const ui = useUi.getState()
      ui.toggleLayoutGuides()
      announce(ui.layoutGuides ? 'Layout guides hidden' : 'Layout guides shown')
    },
  },

  // Help
  {
    id: 'findLayers',
    label: 'Find layers',
    group: 'Help',
    keys: ['Mod+KeyF'],
    // Figma find / Penpot layers search: opens the search bar in the layers panel.
    scope: 'anywhere',
    repeat: false,
    keywords: 'search filter layer name',
    run: () => useLayerSearch.getState().show(),
  },
  {
    id: 'palette',
    label: 'Search commands and layers',
    group: 'Help',
    keys: ['Mod+KeyK', 'Mod+Slash'],
    // Figma Actions (Ctrl+K / Ctrl+/), doop CommandPalette.
    scope: 'anywhere',
    repeat: false,
    run: () => useCommandPalette.getState().setOpen(true),
  },
  {
    id: 'shortcuts',
    label: 'Keyboard shortcuts',
    group: 'Help',
    keys: ['Mod+Shift+Slash', 'Shift+Slash'],
    // Opening help is harmless from any focused control (text fields still type the "?").
    // Shift+/ is Figma's "Remove stroke" when something is selected (research 19 conflicts).
    scope: 'anywhere',
    run: ({ services, event }) => {
      if (event?.code === 'Slash' && !event.ctrlKey && !event.metaKey && hasEditable(services))
        return removePaints(services, 'strokes')
      useShortcutsHelp.getState().setOpen(true)
    },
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

/** The command palette (Ctrl+K / Ctrl+/). */
export const useCommandPalette = create<{ open: boolean; setOpen: (open: boolean) => void }>(
  (set) => ({ open: false, setOpen: (open) => set({ open }) }),
)

/** Run a command from a menu or the palette (no key press): flushes a pending nudge first. */
export function runCommand(services: Services, id: string): void {
  const command = COMMANDS.find((c) => c.id === id)
  if (!command?.run || services.store.gestureActive) return
  if (command.when && !command.when(services)) return
  const flushed = services.nudge.flush()
  command.run({ services, pageId: useUi.getState().pageId, flushed })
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
  // Figma: with nothing selected, the arrows pan the canvas.
  if (ui.selection.length === 0) {
    e.preventDefault()
    return panBy(services, Math.sign(dx), Math.sign(dy), e.shiftKey)
  }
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
      // A modal dialog owns the keyboard (it closes itself on Escape); so does an open menu.
      if (document.querySelector('dialog[open]')) return
      if ((e.target as Element | null)?.closest?.('[role="menu"], [role="dialog"]')) return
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
