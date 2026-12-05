import type { Vec } from '@canvas/geometry'
import {
  type CanvasNode,
  type CreateOp,
  type Font,
  MAX_TEXT_RUNS,
  type NodeProps,
  type Op,
} from '@canvas/schema'
import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import { registerPlainText } from '@lexical/plain-text'
import { $trimTextContentFromAnchor } from '@lexical/selection'
import { $restoreEditorState } from '@lexical/utils'
import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $setSelection,
  type BaseSelection,
  COMMAND_PRIORITY_HIGH,
  createEditor,
  DRAGOVER_COMMAND,
  DRAGSTART_COMMAND,
  DROP_COMMAND,
  type EditorState,
  HISTORY_MERGE_TAG,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
  type LexicalEditor,
  PASTE_COMMAND,
  RootNode,
} from 'lexical'
import { gestureLabel } from '../canvas/gestures.ts'
import { editLocked } from '../canvas/selection.ts'
import { describeFailure, type Services, useUi } from '../state/app.ts'
import { isTypingTarget } from '../ui/keys.ts'
import { applyTextKey, familyWeights } from '../ui/textKeys.ts'
import {
  $backspaceAtItemStart,
  $caretStyle,
  $enterOnEmptyItem,
  $hasRange,
  $indentList,
  $insertParagraphKeepingList,
  $patchSelection,
  $readLines,
  $readParagraphs,
  $selectionLink,
  $selectionList,
  $selectionStyles,
  $selectLinkAtCaret,
  $setCaretStyle,
  $setList,
  $toggleList,
  $writeLines,
  registerLinkEdges,
  registerListMarks,
  registerRunStyles,
} from './lexical.ts'
import { linkFromInput } from './links.ts'
import type { ListKind, ListValue } from './lists.ts'
import {
  type BaseStyle,
  type FormatKind,
  foldRuns,
  formatPatch,
  fromLines,
  linkPatch,
  nameFromText,
  normalText,
  patchStyle,
  planCommit,
  type RunStyle,
  type StylePatch,
  sameText,
  sanitizePaste,
  type TextContent,
  toLines,
} from './runs.ts'
import {
  IDLE,
  type TextEditEffect,
  type TextEditEvent,
  type TextEditState,
  transition,
} from './textEdit.machine.ts'
import { isRunKey, runPatch, type TextKey, textKeyOf } from './textSteps.ts'

/** TextContent.characters limit in the schema. */
const MAX_CHARS = 100_000
/** IME safety net: end a commit that waits on a composition that never reports its end. */
const COMPOSITION_TIMEOUT_MS = 1000

export interface BeginOptions {
  /** World point to put the caret at (double-click). */
  at?: Vec
  /** Select all text (a new layer from the Text tool, Enter on a selected text layer). */
  selectAll?: boolean
  /**
   * The layer isn't saved yet: it shows as this create op's local preview, and ending the session
   * sends the create with the typed text (one undo step for adding and typing; empty = nothing).
   */
  create?: CreateOp
  /** Start with this text instead of the stored text (typing kept after a refused save). */
  text?: TextContent
}

/**
 * Presses here don't end typing, so a property change applies to the text being typed (Excalidraw
 * `textWysiwyg` keeps its session open for the properties panel and its popovers).
 */
const PANEL =
  // Base UI lists and menus (font picker, weight, size presets) are portalled outside the panel.
  'aside[aria-label="Properties"], [popover], [role="listbox"], [role="menu"]'

const inPanel = (target: EventTarget | null) => target instanceof Element && !!target.closest(PANEL)

const inCanvas = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('[aria-roledescription="canvas"]')

const withText = (op: CreateOp, text: TextContent, font?: Font): CreateOp => {
  const node: CanvasNode = { ...op.node, text }
  if (font) {
    if (Object.keys(font).length) node.font = font
    else delete node.font
  }
  return { ...op, node }
}

/** What a run shows where it sets nothing: the node's font and its top solid fill's colour. */
export function baseStyleOf(node: CanvasNode | undefined): BaseStyle {
  const top = (node?.fills ?? []).filter((f) => f.visible !== false).at(-1)
  return { ...(node?.font ?? {}), color: top?.type === 'solid' ? top.color : undefined }
}

/** The styles under the selection, for the properties panel (TextEditing.range). */
export interface TextRange {
  id: string
  /** Characters are selected (styles apply to them); false = a caret (styles apply to all text). */
  selected: boolean
  /** Distinct run styles over the selection (or over all text for a caret); null = node style. */
  styles: readonly (RunStyle | null)[]
  /** The list kind of the paragraphs the selection touches. */
  list: ListValue
  /** Some paragraph of the text is a list item (List spacing applies). */
  anyList: boolean
}

/** The link popover's target: the selected characters of the text being typed. */
export interface LinkTarget {
  id: string
  /** The selection's box in the editor window (client px), for placing the popover. */
  rect: { left: number; top: number; width: number; height: number }
  /** Their link (null = none, or several different ones). */
  url: string | null
}

/**
 * The selection's box inside a frame, mapped to the editor window: frames are iframes scaled by
 * the canvas zoom, so iframe client px times the iframe's on-screen scale, plus its offset.
 */
function selectionRect(el: HTMLElement): LinkTarget['rect'] | null {
  const doc = el.ownerDocument
  const sel = doc.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const r = sel.getRangeAt(0).getBoundingClientRect()
  const iframe = doc.defaultView?.frameElement as HTMLIFrameElement | null
  if (!iframe) return { left: r.left, top: r.top, width: r.width, height: r.height }
  const f = iframe.getBoundingClientRect()
  const sx = f.width / (iframe.clientWidth || f.width || 1)
  const sy = f.height / (iframe.clientHeight || f.height || 1)
  return {
    left: f.left + r.left * sx,
    top: f.top + r.top * sy,
    width: r.width * sx,
    height: r.height * sy,
  }
}

/**
 * Figma text shortcuts while typing: Ctrl+B bold, Ctrl+I italic, Ctrl+U underline, Ctrl+Shift+X
 * strikethrough (research 02 §8). Matched on `code`, so they work in any keyboard layout.
 */
const FORMAT_KEYS: Record<string, FormatKind> = {
  KeyB: 'bold',
  KeyI: 'italic',
  KeyU: 'underline',
  'Shift+KeyX': 'strike',
}

/** Figma's list shortcuts while typing: Ctrl+Shift+8 bulleted, Ctrl+Shift+7 numbered. */
const LIST_KEYS: Record<string, ListKind> = { Digit8: 'bullet', Digit7: 'number' }

interface Session {
  id: string
  /** The layer's name, kept for messages after it is gone. */
  name: string
  frameId: string
  editor: LexicalEditor
  el: HTMLElement
  /** Text when the session started: decides whether ending it saves anything. */
  start: TextContent
  /** Last previewed text (null = preview must be (re)written). */
  last: TextContent | null
  /** Element-bound listeners; replaced when the element is (re)attached. */
  detach: () => void
  /** Editor-wide registrations (commands, listeners, history). */
  dispose: () => void
  /** Where keyboard focus goes back to once typing ends (normally the canvas). */
  restoreFocus: HTMLElement | null
  /** The unsaved layer this session creates (see BeginOptions.create), or null once saved. */
  create: CreateOp | null
  /** This session saved its own create (its echo is not a change from elsewhere). */
  ownCreate: boolean
  checkRaf: number
  /** Editor state before a style preview (a scrub in the panel), restored by cancelStyle. */
  styleBase: EditorState | null
}

/**
 * Inline text editing (PLAN 2f). While a session is active, Lexical owns the text node's element
 * inside the frame's iframe: the frame stays script-free (sandbox without allow-scripts), and
 * Lexical runs from the editor's realm against the same-origin frame document. The iframe takes
 * the pointer for the session so clicks and drags place the caret; wheel events are passed back to
 * the canvas.
 *
 * Every keystroke previews locally (`store.setPreview`, so hug sizes reflow and the overlay
 * follows); ending the session sends ONE `document.apply` (one undo step). Escape and a click
 * outside the text end it (Figma: Escape keeps the layer selected). Patches from elsewhere that
 * touch the node while you type never overwrite your text (soft lock; server lock is Phase 3).
 */
export class TextEditing {
  private readonly services: Services
  private state: TextEditState = IDLE
  private session: Session | null = null
  private pending: BeginOptions = {}
  private compositionTimer: ReturnType<typeof setTimeout> | null = null
  private previewing = false
  /** Name of the layer whose session ended last (the "deleted elsewhere" message needs it). */
  private endedName = ''
  private readonly listeners = new Set<() => void>()
  private rangeSnapshot: TextRange | null = null
  private linkSnapshot: LinkTarget | null = null
  /** The selection the link popover applies to (focus is in the popover meanwhile). */
  private linkSelection: BaseSelection | null = null

  constructor(services: Services) {
    this.services = services
  }

  /** The text node being typed in, or null. */
  get active(): string | null {
    return this.state.kind === 'editing' ? this.state.id : null
  }

  /** The selection inside the text being typed, for the panel (stable while it doesn't change). */
  get range(): TextRange | null {
    return this.rangeSnapshot
  }

  /**
   * Style the selected characters (or, with only a caret, all of the text) from the panel or a
   * shortcut, inside the session: one undo step with the typing. `patchFor` gets each run's
   * current style. `preview` shows it until `style` or `cancelStyle` (a scrub). False when idle.
   */
  style(patchFor: (style: RunStyle | null) => StylePatch, preview = false): boolean {
    const session = this.session
    if (!session) return false
    const { editor } = session
    const base = baseStyleOf(this.services.store.get(session.id))
    // A scrub's frames replace each other: back to where it started, then the next frame.
    if (session.styleBase) {
      const restore = session.styleBase
      editor.update(() => $restoreEditorState(editor, restore), {
        discrete: true,
        tag: HISTORY_MERGE_TAG,
      })
    }
    if (preview) session.styleBase ??= editor.getEditorState()
    else session.styleBase = null
    editor.update(
      () => {
        $patchSelection(patchFor, base, !$hasRange())
      },
      { discrete: true, ...(preview ? { tag: HISTORY_MERGE_TAG } : {}) },
    )
    return true
  }

  /** Drop a style preview (Escape during a scrub). */
  cancelStyle(): void {
    const session = this.session
    if (!session?.styleBase) return
    const restore = session.styleBase
    session.styleBase = null
    session.editor.update(() => $restoreEditorState(session.editor, restore), {
      discrete: true,
      tag: HISTORY_MERGE_TAG,
    })
  }

  private updateRange(): void {
    const session = this.session
    let next: TextRange | null = null
    if (session) {
      next = session.editor.getEditorState().read(() => {
        const selected = $hasRange()
        const { list, any } = $selectionList()
        return {
          id: session.id,
          selected,
          styles: $selectionStyles(!selected),
          list,
          anyList: any,
        }
      })
    }
    const prev = this.rangeSnapshot
    if (JSON.stringify(prev) === JSON.stringify(next)) return
    this.rangeSnapshot = next
    for (const l of this.listeners) l()
  }

  /**
   * Ctrl+B / I / U / Shift+X while typing (Figma): toggle over the selected characters. With only a
   * caret, the toggle applies to what is typed next (Figma; break 2g L6), not to the whole text.
   */
  private format(kind: FormatKind): void {
    const session = this.session
    if (!session) return
    const { editor } = session
    const base = baseStyleOf(this.services.store.get(session.id))
    const caret = editor.getEditorState().read(() => $caretStyle(editor))
    if (caret !== undefined) {
      const next = patchStyle(caret, formatPatch(kind, [caret], base), base)
      editor.update(() => void $setCaretStyle(editor, next), { discrete: true })
      this.updateRange()
      return
    }
    const styles = editor.getEditorState().read(() => $selectionStyles(false))
    const patch = formatPatch(kind, styles, base)
    this.style(() => patch)
  }

  /**
   * A text key while typing. Size, weight and letter spacing style the selected characters, or
   * with only a caret the whole text (as the panel does), each run stepping from its own value
   * (Figma). Line height and align belong to the paragraph, so they go to the layer.
   */
  private textKey(key: TextKey): void {
    const session = this.session
    if (!session) return
    if (!isRunKey(key)) {
      applyTextKey(this.services, key)
      return
    }
    const font = this.services.store.get(session.id)?.font ?? {}
    const weights = familyWeights(font.family)
    this.style((s) => runPatch(key, s, font, weights))
    this.updateRange()
  }

  /**
   * The panel's List control while typing: the paragraphs the selection touches take the kind
   * (null = plain), inside the session's one undo step. False when idle.
   */
  setList(kind: ListKind | null): boolean {
    const session = this.session
    if (!session) return false
    session.editor.update(() => $setList(kind), { discrete: true })
    return true
  }

  /** The open link popover (Ctrl+K while typing), or null. */
  get linkTarget(): LinkTarget | null {
    return this.linkSnapshot
  }

  /**
   * Ctrl+K while typing (open-pencil keyboard.ts `KeyK: addLink`): open the link popover for the
   * selected characters. A caret inside a link selects the whole link first; a caret elsewhere
   * has nothing to link, so nothing opens.
   */
  private openLink(): void {
    const session = this.session
    if (!session) return
    const { editor } = session
    let url: string | null | 'mixed' = null
    let saved: BaseSelection | null = null
    editor.update(
      () => {
        const found = $selectLinkAtCaret()
        if (!$hasRange()) return
        url = found ?? $selectionLink()
        saved = $getSelection()?.clone() ?? null
      },
      { discrete: true },
    )
    if (!saved) return
    const rect = selectionRect(session.el)
    if (!rect) return
    this.linkSelection = saved
    this.linkSnapshot = { id: session.id, rect, url: url === 'mixed' ? null : url }
    for (const l of this.listeners) l()
  }

  /** Close the link popover; focus and the selection go back to the text. */
  closeLink(): void {
    if (!this.linkSnapshot) return
    this.linkSnapshot = null
    for (const l of this.listeners) l()
    const session = this.session
    const saved = this.linkSelection
    this.linkSelection = null
    if (!session) return
    this.refocus()
    if (saved)
      session.editor.update(() => $setSelection(saved.clone()), {
        discrete: true,
        tag: HISTORY_MERGE_TAG,
      })
  }

  /**
   * Set (or, with null, remove) the link of the characters the popover was opened for, inside the
   * typing session (its one undo step). A new link underlines its range where it isn't already.
   */
  setLink(url: string | null): void {
    const session = this.session
    const saved = this.linkSelection
    if (!session || !saved) return
    const base = baseStyleOf(this.services.store.get(session.id))
    session.editor.update(
      () => {
        $setSelection(saved.clone())
        $patchSelection(linkPatch(url), base)
        // Styling split the text nodes; the selection was moved onto the pieces.
        this.linkSelection = $getSelection()?.clone() ?? null
      },
      { discrete: true },
    )
    if (this.linkSnapshot) this.linkSnapshot = { ...this.linkSnapshot, url }
    for (const l of this.listeners) l()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Start typing in text layer `id`. False when it isn't an editable text layer in a live frame. */
  begin(id: string, opts: BeginOptions = {}): boolean {
    if (this.active === id) return true
    const { store } = this.services
    const node = store.get(id)
    if (node?.type !== 'text' || editLocked((i) => store.get(i), id)) return false
    this.services.frames.flushAll()
    if (!this.elementFor(id)) return false
    this.pending = opts
    this.send({ type: 'BEGIN', id })
    return this.active === id
  }

  /** End the session and save it (one undo step). Waits for an IME composition to finish. */
  commit(): void {
    this.send({ type: 'COMMIT' })
    if (this.state.kind === 'editing' && this.state.endPending && !this.compositionTimer) {
      this.compositionTimer = setTimeout(() => {
        this.compositionTimer = null
        this.send({ type: 'COMPOSITION_END' })
      }, COMPOSITION_TIMEOUT_MS)
    }
  }

  /** End the session without saving; the layer shows its stored text again. */
  cancel(): void {
    this.send({ type: 'CANCEL' })
  }

  /** Put keyboard focus back in the text being typed (after a panel edit). False when idle. */
  refocus(): boolean {
    const el = this.session?.el
    if (!el?.isConnected) return false
    el.focus({ preventScroll: true })
    return true
  }

  // ---- machine ----

  private send(event: TextEditEvent): void {
    const before = this.active
    const [next, effects] = transition(this.state, event)
    this.state = next
    for (const effect of effects) {
      try {
        this.run(effect)
      } catch (error) {
        console.error(error)
        if (effect.type === 'mount') {
          this.state = IDLE
          this.teardown()
        }
      }
    }
    if (this.state.kind === 'idle' && this.compositionTimer) {
      clearTimeout(this.compositionTimer)
      this.compositionTimer = null
    }
    if (this.active !== before) for (const l of this.listeners) l()
  }

  private run(effect: TextEditEffect): void {
    switch (effect.type) {
      case 'mount':
        this.mount(effect.id)
        return
      case 'preview':
        this.preview()
        return
      case 'end':
        this.end(effect.id, effect.save, effect.conflict)
        return
      case 'notify': {
        if (effect.message === 'conflict') {
          const name = this.session?.name ?? 'This text layer'
          useUi.getState().toast({
            level: 'info',
            message: `${name} was changed elsewhere while you were typing. Your text is kept.`,
          })
          return
        }
        // Review 2f #10: typing was lost, so say so and how to get the layer back. An error, so
        // it stays until dismissed.
        useUi.getState().toast({
          level: 'error',
          message: `“${this.endedName || 'The text layer'}” was deleted elsewhere while you were typing, so your typing wasn't saved. Undo the deletion (Ctrl+Z) to bring the layer back, then type again.`,
        })
      }
    }
  }

  // ---- session ----

  private elementFor(id: string): HTMLElement | null {
    const { store, frames } = this.services
    const frameId = store.doc.frameOf(id)
    const el = frameId ? frames.renderer(frameId)?.element(id) : null
    return el?.isConnected ? el : null
  }

  private mount(id: string): void {
    const { store } = this.services
    const node = store.get(id)
    const el = this.elementFor(id)
    const frameId = store.doc.frameOf(id)
    if (!node || !el || !frameId) throw new Error(`text layer ${id} is not on screen`)
    const start = normalText(node.text)
    const opts = this.pending
    this.pending = {}
    const initial = opts.text ?? start

    const editor = createEditor({
      namespace: 'canvas-text',
      onError: (error) => console.error(error),
    })
    editor.update(
      () => {
        $writeLines(toLines(initial), initial.paragraphs)
        const paragraph = $getRoot().getFirstChild()
        if (!$isElementNode(paragraph)) return
        if (opts.selectAll) paragraph.select(0, paragraph.getChildrenSize())
        else paragraph.selectEnd()
      },
      { discrete: true },
    )

    // Said when typing or a paste hits the limit (repeats replace the same toast).
    const full = () =>
      queueMicrotask(() =>
        useUi.getState().toast({
          level: 'info',
          message: `Text layers hold up to ${MAX_CHARS.toLocaleString('en')} characters, so the rest wasn't added. Delete some text to make room.`,
        }),
      )
    const insert = (text: string) => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection)) return
      const room = MAX_CHARS - $getRoot().getTextContentSize() + selection.getTextContent().length
      if (text.length > room) full()
      if (!text || room <= 0) return
      // Each pasted line is a paragraph, as if typed with Enter.
      text
        .slice(0, room)
        .split('\n')
        .forEach((line, i) => {
          // Pasted lines continue the list item they land in (research 21 §1.6).
          if (i > 0) $insertParagraphKeepingList()
          const at = $getSelection()
          if (line && $isRangeSelection(at)) at.insertText(line)
        })
    }
    // Enter in a list item continues the list; on an empty item it steps out instead.
    const paragraph = () => {
      if (!$enterOnEmptyItem()) $insertParagraphKeepingList()
      return true
    }
    const block = (event: Event | null) => {
      event?.preventDefault()
      return true
    }
    const offs = [
      registerPlainText(editor),
      registerHistory(editor, createEmptyHistoryState(), 300),
      // Break 2f M2: typing stops at the schema's limit, so the save is never refused for it.
      registerMaxLength(editor, MAX_CHARS, full),
      registerRunStyles(editor, () => store.get(id)?.font),
      registerLinkEdges(editor),
      registerListMarks(editor),
      // Enter starts a paragraph (characters hold '\n'; Figma paragraph spacing goes between them).
      // Plain text would insert a <br>; Shift+Enter is a new paragraph too (no soft breaks yet).
      editor.registerCommand(INSERT_PARAGRAPH_COMMAND, paragraph, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(INSERT_LINE_BREAK_COMMAND, paragraph, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (event.isComposing) return false
          // Figma's text keys (text/textSteps.ts): size (also Ctrl+= / Ctrl+-, which would
          // otherwise zoom the whole page), weight, line height, letter spacing, align.
          const key = textKeyOf(event, true)
          if (key) {
            event.preventDefault()
            queueMicrotask(() => this.textKey(key))
            return true
          }
          if (!(event.ctrlKey || event.metaKey) || event.altKey) return false
          // Ctrl+K adds a link while typing. Outside typing it stays the command palette
          // (shortcuts.ts): the frame's iframe has the key first, and never passes it on.
          if (event.code === 'KeyK' && !event.shiftKey) {
            event.preventDefault()
            queueMicrotask(() => this.openLink())
            return true
          }
          // Figma Ctrl+Shift+8 / 7: bulleted / numbered list over the paragraphs in the selection.
          const list = event.shiftKey ? LIST_KEYS[event.code] : undefined
          if (list) {
            event.preventDefault()
            $toggleList(list)
            return true
          }
          const kind = FORMAT_KEYS[event.shiftKey ? `Shift+${event.code}` : event.code]
          if (!kind) return false
          event.preventDefault()
          // Outside this command's update: style() runs its own.
          queueMicrotask(() => this.format(kind))
          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
      // Plain text only, sanitized (no HTML, no control or bidi characters).
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          const data =
            (event as ClipboardEvent).clipboardData ?? (event as InputEvent).dataTransfer ?? null
          event.preventDefault()
          const text = sanitizePaste(data?.getData('text/plain') ?? '')
          // A link pasted over selected characters links them instead of replacing them
          // (research 21 §2.1 [verify]): one line that the link field would accept.
          const url = !text.includes('\n') && $hasRange() ? linkFromInput(text) : undefined
          if (url) {
            $patchSelection(linkPatch(url), baseStyleOf(this.services.store.get(id)))
            return true
          }
          insert(text)
          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_TAB_COMMAND,
        (event) => {
          event.preventDefault()
          // In a list item Tab nests it and Shift+Tab unnests it; elsewhere Tab types a tab
          // (open-pencil keyboard.ts).
          if (!$indentList(event.shiftKey ? -1 : 1)) insert('\t')
          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        (event) => {
          if (!$backspaceAtItemStart()) return false
          event.preventDefault()
          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(DROP_COMMAND, block, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(DRAGSTART_COMMAND, block, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(DRAGOVER_COMMAND, block, COMMAND_PRIORITY_HIGH),
      // Escape ends typing and keeps the layer selected (Figma). Mid-composition it belongs to the IME.
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (event) => {
          if (event.isComposing || editor.isComposing()) return false
          event.preventDefault()
          // Outside Lexical's update: ending the session unmounts the editor.
          queueMicrotask(() => {
            if (this.active !== id) return
            this.commit()
            if (this.services.store.get(id)) useUi.getState().setSelection([id])
          })
          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, tags }) => {
        if (this.session?.editor === editor) this.updateRange()
        if (tags.has('history-merge') && dirtyLeaves.size === 0) return
        if (dirtyElements.size === 0 && dirtyLeaves.size === 0) return
        if (this.session?.editor === editor) this.send({ type: 'CHANGE' })
      }),
      // Soft lock: a patch from elsewhere changing this node's text never replaces the text being
      // typed (the local preview stays on top of it), and the user is told once. Style changes
      // (the properties panel while typing) aren't a conflict.
      store.subscribePatches((ops) => {
        // Our own saved create coming back is not a change from elsewhere (it said "changed
        // elsewhere" on the first panel edit of a new text layer).
        const own = (op: Op) => op.op === 'create' && this.session?.ownCreate === true
        if (ops.some((op) => writesText(op, id) && !own(op))) this.send({ type: 'REMOTE' })
      }),
      store.subscribeTouched((touched) => {
        if (this.previewing) return
        const session = this.session
        if (touched === null && session) session.last = null // a resync dropped the preview
        // A panel edit replaced the typing preview (one preview at a time): show the typed text
        // again once nothing else is previewing.
        const node = store.get(id)
        if (session?.last && touched?.has(id) && !store.hasPreview && node)
          if (!sameText(node.text, session.last)) session.last = null
        if (touched === null || touched.has(id)) this.scheduleCheck()
      }),
    ]
    const onParentPointerDown = (e: PointerEvent) => {
      if (!inPanel(e.target)) {
        this.commit()
        return
      }
      // Excalidraw: a press in the properties panel keeps typing going. A layer that isn't saved
      // yet is saved first, so the panel's change has a layer to apply to.
      this.saveCreate()
      // Excalidraw `bindBlurEvent`: back to the text on release, unless the press was in a field.
      const onUp = (up: PointerEvent) => {
        window.removeEventListener('pointerup', onUp, true)
        if (this.session?.id !== id) return
        if (isTypingTarget(up.target) || isTypingTarget(document.activeElement)) return
        // A press that opened a popover hands focus to it; don't take it back.
        requestAnimationFrame(() => {
          const active = document.activeElement
          if (this.session?.id !== id || active?.closest?.('[popover]')) return
          if (isTypingTarget(active)) return
          this.refocus()
        })
      }
      window.addEventListener('pointerup', onUp, true)
    }
    // Focus moving to the canvas (not into the frame being typed in) ends typing.
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof HTMLIFrameElement) return
      if (inCanvas(e.target)) this.commit()
    }
    document.addEventListener('pointerdown', onParentPointerDown, true)
    document.addEventListener('focusin', onFocusIn)

    const session: Session = {
      id,
      name: node.name,
      frameId,
      editor,
      el,
      start,
      // Seeded text differs from the stored text: preview it straight away.
      last: opts.text ? null : start,
      detach: () => {},
      dispose: () => {
        document.removeEventListener('pointerdown', onParentPointerDown, true)
        document.removeEventListener('focusin', onFocusIn)
        for (const off of offs) off()
      },
      restoreFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      create: opts.create ?? null,
      ownCreate: false,
      checkRaf: 0,
      styleBase: null,
    }
    this.session = session
    if (session.last === null) this.preview()
    // A double-click puts the caret where it was (once Lexical has written its own selection).
    const at = opts.at && !opts.selectAll ? opts.at : null
    this.attach(session, el, () => {
      if (!at) return
      const frame = store.get(frameId)
      const doc = el.ownerDocument
      const pos = doc.caretPositionFromPoint?.(at.x - (frame?.x ?? 0), at.y - (frame?.y ?? 0))
      if (pos && el.contains(pos.offsetNode))
        doc.getSelection()?.collapse(pos.offsetNode, pos.offset)
    })
  }

  /** Hand `el` to Lexical: editable, focused, taking the pointer. */
  private attach(session: Session, el: HTMLElement, placeCaret?: () => void): void {
    const { editor, id } = session
    session.detach()
    session.el = el
    el.setAttribute('data-editing', '')
    el.contentEditable = 'true'
    el.spellcheck = false
    editor.setRootElement(el)
    // Lexical sets white-space etc. inline; the node's own styles win (no layout jump on enter).
    this.services.frames.renderer(session.frameId)?.refresh(id)

    const doc = el.ownerDocument
    const iframe = doc.defaultView?.frameElement as HTMLIFrameElement | null
    if (iframe) {
      iframe.style.pointerEvents = 'auto'
      iframe.dataset.textEditing = ''
    }
    // A press elsewhere in the frame ends typing (that press does nothing else).
    const onPointerDown = (e: PointerEvent) => {
      if (el.contains(e.target as Node | null)) return
      e.preventDefault()
      this.commit()
    }
    // The iframe now gets the wheel; give it back to the canvas (pan / zoom keep working).
    const onWheel = (e: WheelEvent) => {
      if (!iframe) return
      e.preventDefault()
      const r = iframe.getBoundingClientRect()
      const sx = r.width / (iframe.clientWidth || r.width || 1)
      const sy = r.height / (iframe.clientHeight || r.height || 1)
      iframe.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: r.left + e.clientX * sx,
          clientY: r.top + e.clientY * sy,
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaZ: e.deltaZ,
          deltaMode: e.deltaMode,
          ctrlKey: e.ctrlKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          metaKey: e.metaKey,
        }),
      )
    }
    // The caret must never scroll the frame's page (it is a fixed-size artboard).
    const onScroll = () => {
      const root = doc.scrollingElement
      if (root && (root.scrollTop || root.scrollLeft)) root.scrollTo(0, 0)
    }
    const onCompositionStart = () => this.send({ type: 'COMPOSITION_START' })
    // Lexical applies the final composed text in its own compositionend handler; read after it.
    const onCompositionEnd = () => setTimeout(() => this.send({ type: 'COMPOSITION_END' }), 0)
    doc.addEventListener('pointerdown', onPointerDown, true)
    doc.addEventListener('wheel', onWheel, { passive: false })
    doc.addEventListener('scroll', onScroll, true)
    el.addEventListener('compositionstart', onCompositionStart)
    el.addEventListener('compositionend', onCompositionEnd)
    session.detach = () => {
      doc.removeEventListener('pointerdown', onPointerDown, true)
      doc.removeEventListener('wheel', onWheel)
      doc.removeEventListener('scroll', onScroll, true)
      el.removeEventListener('compositionstart', onCompositionStart)
      el.removeEventListener('compositionend', onCompositionEnd)
      el.removeAttribute('data-editing')
      el.removeAttribute('contenteditable')
      el.removeAttribute('spellcheck')
      if (iframe) {
        iframe.style.removeProperty('pointer-events')
        delete iframe.dataset.textEditing
      }
    }
    el.focus({ preventScroll: true })
    // Focus came after the editor's first render: put its selection into the DOM now.
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) selection.dirty = true
      },
      placeCaret ? { onUpdate: placeCaret } : {},
    )
  }

  /** After a change touching the node: still there? Same element (a resync rebuilds the frame)? */
  private scheduleCheck(): void {
    const session = this.session
    if (!session || session.checkRaf) return
    session.checkRaf = requestAnimationFrame(() => {
      session.checkRaf = 0
      if (this.session !== session) return
      // An unsaved layer whose preview a resync dropped: show it again.
      if (!this.services.store.get(session.id) && session.create && session.last === null)
        this.preview()
      if (!this.services.store.get(session.id)) {
        this.send({ type: 'GONE' })
        return
      }
      this.services.frames.flushAll()
      const el = this.elementFor(session.id)
      // The frame left the screen (page switch, far zoom-out): keep what was typed.
      if (!el) {
        this.commit()
        return
      }
      if (el !== session.el) this.attach(session, el)
      if (session.last === null) this.preview()
    })
  }

  private read(session: Session): TextContent {
    return session.editor.getEditorState().read(() => fromLines($readLines(), $readParagraphs()))
  }

  private preview(): void {
    const session = this.session
    if (!session) return
    const text = this.read(session)
    if (session.last && sameText(text, session.last)) return
    session.last = text
    this.previewing = true
    try {
      this.services.store.setPreview(
        session.create
          ? [withText(session.create, text)]
          : [{ op: 'update', id: session.id, set: { text } }],
      )
    } finally {
      this.previewing = false
    }
  }

  /**
   * Save an unsaved layer now, with what has been typed so far (its own undo step); the session
   * goes on as an edit of the saved layer.
   */
  private saveCreate(): void {
    const session = this.session
    if (!session?.create) return
    const text = this.read(session)
    const op = named(withText(session.create, text), text)
    session.create = null
    session.ownCreate = true
    session.start = text
    session.last = text
    this.sendCreate(op)
  }

  private sendCreate(op: CreateOp): void {
    const { store, connection } = this.services
    store.setPreview([op])
    store.commitPending()
    connection
      .run('document.apply', { ops: [op], label: gestureLabel('Add', [op.node.name]) })
      .then(() => store.settlePending())
      .catch((error: unknown) => {
        store.clearPreview()
        const ui = useUi.getState()
        ui.setSelection(ui.selection.filter((s) => s !== op.node.id))
        ui.toast({ level: 'error', message: describeFailure(error) })
      })
  }

  private teardown(): Session | null {
    const session = this.session
    if (!session) return null
    this.session = null
    if (session.checkRaf) cancelAnimationFrame(session.checkRaf)
    session.dispose()
    session.detach()
    session.editor.setRootElement(null)
    const hadLink = this.linkSnapshot !== null
    this.linkSnapshot = null
    this.linkSelection = null
    if (hadLink) for (const l of this.listeners) l()
    this.updateRange()
    // Give keyboard focus back to the canvas if it is still inside the frame.
    if (session.el.ownerDocument.hasFocus()) session.restoreFocus?.focus({ preventScroll: true })
    return session
  }

  private end(id: string, save: boolean, conflict: boolean): void {
    if (this.session?.id !== id) return
    const text = this.read(this.session)
    const session = this.teardown() as Session
    const { store, connection, frames } = this.services
    this.endedName = session.name
    const node = store.get(id)
    const name = node?.name ?? session.name
    // Styling that covers every character becomes the layer's own font (Figma: bold over all the
    // text is a bold layer, not a bold range).
    const folded = foldRuns(text, (node ?? session.create?.node)?.font)
    if (session.create) {
      // tldraw / Excalidraw: a new text layer left empty is never added.
      if (save && text.characters.length > 0)
        this.sendCreate(named(withText(session.create, folded.text, folded.font), folded.text))
      else {
        store.clearPreview()
        const ui = useUi.getState()
        ui.setSelection(ui.selection.filter((s) => s !== id))
      }
      frames.renderer(session.frameId)?.refresh(id)
      return
    }
    const fontChanged = JSON.stringify(folded.font) !== JSON.stringify(node?.font ?? {})
    let plan = save ? planCommit(session.start, folded.text, conflict) : 'none'
    if (save && plan === 'none' && fontChanged) plan = 'update'
    if (plan === 'update' && folded.text.runs.length > MAX_TEXT_RUNS) {
      // Break 2g M3 backstop: the server would refuse this with a raw schema message. Say why in
      // plain words before sending, and keep the typing so the user can fix it and save again.
      store.clearPreview()
      queueMicrotask(() => {
        if (this.state.kind === 'idle') this.begin(id, { text })
      })
      useUi.getState().toast({
        level: 'error',
        message: `This text has more than ${MAX_TEXT_RUNS.toLocaleString()} separately styled parts, so it can't be saved. Give more of it one style (select it and pick one color or weight), then press Escape to save. Your typing is kept.`,
      })
      frames.renderer(session.frameId)?.refresh(id)
      return
    }
    if (plan === 'none') store.clearPreview()
    else {
      const set: Partial<NodeProps> = { text: folded.text }
      if (fontChanged) set.font = folded.font
      // Figma names a text layer after its text until it is renamed: the name follows the text
      // while it still matches the old text (or the default name).
      const auto = node && (node.name === 'Text' || node.name === nameFromText(session.start))
      const nextName = nameFromText(folded.text)
      if (auto && nextName && nextName !== node.name) set.name = nextName
      const ops: Op[] = plan === 'delete' ? [{ op: 'delete', id }] : [{ op: 'update', id, set }]
      if (plan === 'delete') {
        const ui = useUi.getState()
        ui.setSelection(ui.selection.filter((s) => s !== id))
      }
      store.setPreview(ops)
      store.commitPending()
      const label = gestureLabel(plan === 'delete' ? 'Delete' : 'Edit text of', [name])
      connection
        .run('document.apply', { ops, label })
        .then(() => store.settlePending())
        .catch((error: unknown) => {
          store.clearPreview()
          // Break 2f M2: a refused save keeps what was typed. Typing resumes with it when nothing
          // else is being typed, so the user can fix the problem and press Escape again.
          const kept = plan === 'update' && this.state.kind === 'idle' && this.begin(id, { text })
          useUi.getState().toast({
            level: 'error',
            message: kept
              ? `${describeFailure(error).replace(/ Try again\.$/, '')} Your typing is kept in the layer: press Escape to save it again.`
              : describeFailure(error),
          })
        })
    }
    // The renderer shows the stored (or previewed) text again.
    frames.renderer(session.frameId)?.refresh(id)
  }
}

/**
 * Keep the text at most `max` characters while typing (Lexical playground `MaxLengthPlugin`: a
 * root transform that trims what was just typed past the limit at the caret, or restores the
 * previous state when it was already full, so history stays clean).
 */
export function registerMaxLength(
  editor: LexicalEditor,
  max: number,
  onFull: () => void = () => {},
): () => void {
  let restored: EditorState | null = null
  return editor.registerNodeTransform(RootNode, (root) => {
    const selection = $getSelection()
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) return
    const previous = editor.getEditorState()
    const before = previous.read(() => $getRoot().getTextContentSize())
    const size = root.getTextContentSize()
    if (before === size) return
    const over = size - max
    if (over <= 0) return
    onFull()
    if (before === max && restored !== previous) {
      restored = previous
      $restoreEditorState(editor, previous)
    } else $trimTextContentFromAnchor(editor, selection.anchor, over)
  })
}

/** A new text layer is named after its text (Figma), when the text gives a usable name. */
function named(op: CreateOp, text: TextContent): CreateOp {
  const name = nameFromText(text)
  return name ? { ...op, node: { ...op.node, name } } : op
}

/** Does this op change node `id`'s text (not its style or place)? */
function writesText(op: Op, id: string): boolean {
  if (op.op === 'create') return op.node.id === id
  if (op.op !== 'update' || op.id !== id) return false
  return 'text' in op.set || !!op.unset?.includes('text')
}
