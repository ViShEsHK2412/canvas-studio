import { type CanvasNode, MAX_OPS_PER_TX, type Op } from '@canvas/schema'
import { IconButton, Section, useTooltip } from '@canvas/ui'
import {
  ChevronDown,
  ChevronRight,
  Circle,
  CircleAlert,
  Columns3,
  Eye,
  EyeOff,
  Frame,
  Image,
  LayoutGrid,
  Lock,
  LockOpen,
  Plus,
  Rows3,
  Search,
  Square,
  Type,
} from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { gestureLabel } from '../../canvas/gestures.ts'
import { reparentOps } from '../../canvas/reparent.ts'
import { editLocked, toggle } from '../../canvas/selection.ts'
import {
  createFrame,
  deleteNodes,
  layerNames,
  moveLayers,
  tooManyLayers,
} from '../../state/actions.ts'
import { useConnectionState, useNode, useRun, useServices, useUi } from '../../state/app.ts'
import { announce } from '../announce.tsx'
import { SelectionContextMenu } from '../ContextMenu.tsx'
import { useRenameRequest } from '../figmaKeys.ts'
import { Highlighted, LayerSearchBar } from './LayerSearch.tsx'
import s from './layers.module.css'
import { revealOnCanvas, searching, useLayerSearch } from './search.ts'
import {
  ancestorsBelowPage,
  type DropIndicator,
  type DropTarget,
  dragOrder,
  dropTarget,
  indentOf,
  isNoopMove,
  keyMove,
  type LayerRow,
  type MoveKey,
  ROW_HEIGHT,
  rangeIds,
} from './tree.ts'
import { useLayerRows, useSearchRows } from './useLayerRows.ts'

/** Rows rendered above and below the viewport. */
const OVERSCAN = 8
/** Pointer travel before a press becomes a drag (FEEL: 3px). */
const DRAG_THRESHOLD = 3
/** Distance from the viewport edge where a drag scrolls the list. */
const EDGE = ROW_HEIGHT
const ROW_PAD = 4
/** Drag-hover over a collapsed frame this long opens it (spec 17 §F, FigCraft auto-expand). */
const EXPAND_DELAY = 600
const MOVE_KEYS: Record<string, MoveKey> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'out',
  ArrowRight: 'in',
}

/** Wraps the left panel's sections so the Layers tree takes the remaining height and scrolls alone. */
export function NavigatorColumn({ children }: { children: ReactNode }) {
  return <div className={s.column}>{children}</div>
}

/**
 * The current page's layer tree (DESIGN 9.16): virtualized fixed-height rows, selection synced with
 * the canvas, rename, hide/lock, drag to reorder or reparent.
 */
export function LayersPanel({ pageId }: { pageId: string | null }) {
  const services = useServices()
  const busy = useUi((u) => u.busy)
  const online = useConnectionState().kind === 'open'
  const searchOpen = useLayerSearch((x) => x.open)
  return (
    <div className={s.layers}>
      <Section
        title="Layers"
        actions={
          <>
            {/* Penpot layers `toggle-search`; Ctrl+F opens it too (Figma find). */}
            <IconButton
              label="Search layers"
              shortcut="Ctrl+F"
              size="small"
              aria-pressed={searchOpen}
              onClick={() =>
                searchOpen ? useLayerSearch.getState().close() : useLayerSearch.getState().show()
              }
            >
              <Search size={14} aria-hidden />
            </IconButton>
            <IconButton
              label="New frame"
              shortcut="F"
              size="small"
              disabled={!online || !pageId || busy !== null}
              aria-busy={busy === 'frame.create' || undefined}
              onClick={() => createFrame(services, pageId)}
            >
              <Plus size={14} aria-hidden />
            </IconButton>
          </>
        }
      >
        <LayerTree pageId={pageId} />
      </Section>
    </div>
  )
}

interface DragState {
  id: string
  pointerId: number
  startX: number
  startY: number
  lastX: number
  lastY: number
  shift: boolean
  ctrl: boolean
  active: boolean
  ids: string[]
  target: DropTarget | null
  raf: number
  cleanup: () => void
}

type Toggleable = 'hidden' | 'locked'

/** An eye/lock press being swept across rows (spec 17 §F, FigCraft/Graphite sweep-toggle). */
interface Sweep {
  prop: Toggleable
  value: boolean
  ids: ReadonlySet<string>
}

function scrollRowIntoView(el: HTMLElement | null, index: number) {
  if (!el) return
  const top = index * ROW_HEIGHT
  if (top < el.scrollTop) el.scrollTop = top
  else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight)
    el.scrollTop = top + ROW_HEIGHT - el.clientHeight
}

const sameIds = (a: readonly string[], b: readonly string[] | null) =>
  !!b && a.length === b.length && a.every((id, i) => id === b[i])

function LayerTree({ pageId }: { pageId: string | null }) {
  const services = useServices()
  const { store } = services
  const run = useRun()
  const selection = useUi((u) => u.selection)
  const setSelection = useUi((u) => u.setSelection)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const treeRows = useLayerRows(pageId, expanded)
  const search = useLayerSearch()
  const isSearching = searching(search)
  const found = useSearchRows(pageId, isSearching ? search : null)
  // While searching, the rows are the matches with their ancestors (tree.ts searchTree); the
  // user's own open/closed state comes back when the search is cleared.
  const rows = found ? found.rows : treeRows
  const searchingRef = useRef(isSearching)
  searchingRef.current = isSearching
  const [focusId, setFocusId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const [indicator, setIndicator] = useState<DropIndicator | null>(null)
  const [dragging, setDragging] = useState(false)
  /** Rows being dragged, drawn at 30% (spec 17 §F, open-pencil `useLayerDrag`). */
  const [draggedIds, setDraggedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [sweep, setSweep] = useState<Sweep | null>(null)
  /** Pending auto-expand while drag-hovering a collapsed frame. */
  const expandRef = useRef<{ id: string; timer: number } | null>(null)

  const viewportRef = useRef<HTMLDivElement>(null)
  /** Range-selection anchor (last plain or Ctrl click). */
  const anchorRef = useRef<string | null>(null)
  /** A row to scroll into view once it appears. */
  const revealRef = useRef<string | null>(null)
  /** Move DOM focus to the tabbable row after the next render (keyboard navigation). */
  const focusDomRef = useRef(false)
  /** The selection this tree set itself, so the sync effect can tell it from canvas changes. */
  const ownSelectionRef = useRef<readonly string[] | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const rowsRef = useRef(rows)
  const helpId = useId()
  const get = (id: string) => store.get(id)

  const selected = new Set(selection)
  const indexOf = new Map(rows.map((r, i) => [r.id, i]))
  const firstSelected = rows.find((r) => selected.has(r.id))?.id
  const tabId =
    focusId !== null && indexOf.has(focusId) ? focusId : (firstSelected ?? rows[0]?.id ?? null)

  useEffect(() => {
    rowsRef.current = rows
  })

  // Keep the viewport height current (rows outside it are not rendered).
  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    // Capped at the window height, so an unconstrained container can't render every row.
    const measure = () => setViewportHeight(Math.min(el.clientHeight, window.innerHeight))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const scrollToIndex = (index: number) => scrollRowIntoView(viewportRef.current, index)

  // Canvas selection → open the ancestors and scroll the primary row into view.
  useEffect(() => {
    if (sameIds(selection, ownSelectionRef.current)) {
      ownSelectionRef.current = null
      return
    }
    ownSelectionRef.current = null
    const lookup = (id: string) => store.get(id)
    const open = new Set<string>()
    for (const id of selection) for (const a of ancestorsBelowPage(lookup, id)) open.add(a)
    if (open.size > 0) {
      setExpanded((prev) => {
        for (const id of open) if (!prev.has(id)) return new Set([...prev, ...open])
        return prev
      })
    }
    const primary = selection.at(-1) ?? null
    revealRef.current = primary
    if (primary) setFocusId(primary)
  }, [selection, store])

  // Finish a pending reveal once its row exists (right away, or after its ancestors opened).
  useEffect(() => {
    const id = revealRef.current
    if (!id) return
    const index = rowsRef.current.findIndex((r) => r.id === id)
    if (index === -1) return
    revealRef.current = null
    scrollRowIntoView(viewportRef.current, index)
  })

  // Keyboard navigation moved focus to a row that may have just been rendered.
  useEffect(() => {
    if (!focusDomRef.current || !tabId) return
    focusDomRef.current = false
    viewportRef.current
      ?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(tabId)}"]`)
      ?.focus({ preventScroll: true })
  })

  // A drag in progress is abandoned if the tree unmounts.
  useEffect(() => () => dragRef.current?.cleanup(), [])

  // Ctrl+R (Figma Rename, ui/figmaKeys.ts): rename the layer once its row exists (the canvas
  // selection effect above opens its ancestors first).
  const renameRequest = useRenameRequest((r) => r.id)
  useEffect(() => {
    if (!renameRequest || !indexOf.has(renameRequest)) return
    useRenameRequest.getState().request(null)
    scrollRowIntoView(viewportRef.current, indexOf.get(renameRequest) as number)
    startRename(renameRequest)
  })

  const selectOwn = (ids: readonly string[]) => {
    ownSelectionRef.current = [...new Set(ids)]
    if (sameIds(ownSelectionRef.current, useUi.getState().selection)) ownSelectionRef.current = null
    setSelection(ids)
  }

  const clickSelect = (id: string, shift: boolean, ctrl: boolean) => {
    const current = useUi.getState().selection
    if (shift) {
      const ids = rangeIds(rowsRef.current, anchorRef.current ?? current.at(-1) ?? null, id)
      selectOwn(ids.length > 0 ? ids : [id])
    } else if (ctrl) {
      anchorRef.current = id
      selectOwn(toggle(current, id))
    } else {
      anchorRef.current = id
      selectOwn([id])
    }
    setFocusId(id)
  }

  const setOpen = (id: string, open: boolean) =>
    setExpanded((prev) => {
      if (prev.has(id) === open) return prev
      const next = new Set(prev)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })

  const moveFocus = (index: number, extend: boolean) => {
    const list = rowsRef.current
    const clamped = Math.max(0, Math.min(list.length - 1, index))
    const row = list[clamped]
    if (!row) return
    if (extend) {
      if (!anchorRef.current && tabId) anchorRef.current = tabId
      selectOwn(rangeIds(list, anchorRef.current, row.id))
    }
    scrollToIndex(clamped)
    focusDomRef.current = true
    setFocusId(row.id)
  }

  const startRename = (id: string) => {
    setFocusId(id)
    setRenamingId(id)
  }

  const finishRename = (id: string, value: string | null, keyboard: boolean) => {
    setRenamingId(null)
    if (keyboard) focusDomRef.current = true
    const node = store.get(id)
    const name = value?.trim() ?? ''
    if (!node || !name || name === node.name) return
    void run('node.update', { id, set: { name }, label: gestureLabel('Rename', [node.name]) })
  }

  const toggleProp = (id: string, prop: Toggleable) => {
    const node = store.get(id)
    if (!node) return
    const value = !node[prop]
    const current = useUi.getState().selection
    const targets = (current.includes(id) ? current : [id]).filter((t) => {
      const n = store.get(t)
      return !!n && n.type !== 'page' && !!n[prop] !== value
    })
    if (targets.length === 0) return
    const ops: Op[] = targets.map((t) =>
      value
        ? { op: 'update', id: t, set: { [prop]: true } }
        : { op: 'update', id: t, set: {}, unset: [prop] },
    )
    const verb = prop === 'hidden' ? (value ? 'Hide' : 'Show') : value ? 'Lock' : 'Unlock'
    const names = targets.map((t) => store.get(t)?.name ?? t)
    void run('document.apply', { ops, label: gestureLabel(verb, names) })
  }

  const deleteFrom = (row: LayerRow, index: number) => {
    const current = useUi.getState().selection
    const ids = (current.includes(row.id) ? current : [row.id]).filter((id) => {
      const node = get(id)
      return !!node && node.type !== 'page' && !editLocked(get, id)
    })
    if (ids.length === 0) return
    const gone = new Set(ids)
    const survives = (r: LayerRow) =>
      !gone.has(r.id) && !ancestorsBelowPage(get, r.id).some((a) => gone.has(a))
    const list = rowsRef.current
    let next: string | null = null
    for (let j = index + 1; j < list.length && !next; j++)
      if (survives(list[j] as LayerRow)) next = (list[j] as LayerRow).id
    for (let j = index - 1; j >= 0 && !next; j--)
      if (survives(list[j] as LayerRow)) next = (list[j] as LayerRow).id
    setFocusId(next)
    focusDomRef.current = true
    deleteNodes(services, ids)
  }

  /** Ctrl+arrows: the keyboard path for reorder and reparent (WCAG 2.1.1, 2.5.7). */
  const moveByKey = (row: LayerRow, key: MoveKey) => {
    if (store.gestureActive) return
    const current = useUi.getState().selection
    const ids = current.includes(row.id) ? current : [row.id]
    const parent = get(get(row.id)?.parentId ?? '')
    if (ids.some((id) => editLocked(get, id))) return announce('Unlock the layer to move it')
    const move = keyMove(get, ids, key)
    if (!move) {
      if (ids.some((id) => get(id)?.parentId !== parent?.id))
        return announce('Select layers in one frame to move them together')
      return announce(
        key === 'in'
          ? 'No frame above to move into'
          : key === 'out'
            ? 'Already at the top level'
            : `Already at the ${key === 'up' ? 'top' : 'bottom'} of “${parent?.name}”`,
      )
    }
    const ops =
      key === 'up' || key === 'down'
        ? // Same parent: only the order changes, so the layers keep their position mode.
          move.ids.map(
            (id): Op => ({ op: 'move', id, parentId: move.parentId, beforeId: move.beforeId }),
          )
        : reparentOps(services, move.ids, move.parentId, move.beforeId)
    if (ops.length === 0) return announce('These layers can’t go there')
    const names = move.ids.map((id) => get(id)?.name ?? id)
    const where = { up: 'above', down: 'below', in: 'into', out: 'out of' }[key]
    if (key === 'in') setOpen(move.parentId, true)
    void moveLayers(
      services,
      ops,
      gestureLabel('Move', names),
      () => `Moved ${layerNames(names)} ${where} “${get(move.targetId)?.name}”`,
    ).then(() => {
      // Keep the moved row in view at its new place (it keeps focus: same element).
      const index = rowsRef.current.findIndex((r) => r.id === row.id)
      if (index !== -1) scrollToIndex(index)
    })
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (renamingId || (e.target as HTMLElement).tagName === 'INPUT') return
    if (rows.length === 0 || dragRef.current?.active) return
    const index = tabId ? (indexOf.get(tabId) ?? 0) : 0
    const row = rows[index] as LayerRow
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.shiftKey && (e.code === 'KeyH' || e.code === 'KeyL')) {
      toggleProp(row.id, e.code === 'KeyH' ? 'hidden' : 'locked')
      e.preventDefault()
      return
    }
    const moveKey = MOVE_KEYS[e.key]
    if (mod && !e.shiftKey && !e.altKey && moveKey) {
      moveByKey(row, moveKey)
      e.preventDefault()
      return
    }
    if (mod && e.key !== ' ' && e.key !== 'Enter') return
    switch (e.key) {
      case 'ArrowDown':
        moveFocus(index + 1, e.shiftKey)
        break
      case 'ArrowUp':
        moveFocus(index - 1, e.shiftKey)
        break
      case 'Home':
        moveFocus(0, e.shiftKey)
        break
      case 'End':
        moveFocus(rows.length - 1, e.shiftKey)
        break
      case 'ArrowLeft':
        if (row.expanded) setOpen(row.id, false)
        else {
          const parent = indexOf.get(row.parentId)
          if (parent === undefined) return
          moveFocus(parent, false)
        }
        break
      case 'ArrowRight':
        if (row.hasChildren && !row.expanded) setOpen(row.id, true)
        else if (row.expanded) moveFocus(index + 1, false)
        else return
        break
      case ' ':
        clickSelect(row.id, e.shiftKey, mod)
        break
      case 'Enter':
        if (selected.has(row.id) && !mod && !e.shiftKey) startRename(row.id)
        else clickSelect(row.id, e.shiftKey, mod)
        break
      case 'F2':
        startRename(row.id)
        break
      case 'Delete':
      case 'Backspace':
        if (e.repeat) return
        deleteFrom(row, index)
        break
      default:
        return
    }
    e.preventDefault()
  }

  /** Content-space y of the pointer, and whether it is over the panel horizontally. */
  const pointerTarget = (drag: DragState): DropTarget | null => {
    const el = viewportRef.current
    if (!el || !pageId) return null
    const rect = el.getBoundingClientRect()
    if (drag.lastX < rect.left || drag.lastX > rect.right) return null
    const y = drag.lastY - rect.top + el.scrollTop
    return dropTarget(get, rowsRef.current, pageId, drag.ids, y)
  }

  const updateTarget = (drag: DragState) => {
    drag.target = pointerTarget(drag)
    const indicator = drag.target?.indicator ?? null
    setIndicator(indicator)
    // Hovering "into" a collapsed frame for 600ms opens it (FigCraft auto-expand).
    const row = indicator?.kind === 'inside' ? rowsRef.current[indicator.rowIndex] : undefined
    const closed = row?.hasChildren && !row.expanded ? row.id : null
    if (expandRef.current?.id === closed) return
    if (expandRef.current) window.clearTimeout(expandRef.current.timer)
    expandRef.current = closed
      ? {
          id: closed,
          timer: window.setTimeout(() => {
            expandRef.current = null
            if (dragRef.current?.active) setOpen(closed, true)
          }, EXPAND_DELAY),
        }
      : null
  }

  const autoScroll = (drag: DragState) => {
    const el = viewportRef.current
    if (el && drag.active) {
      const rect = el.getBoundingClientRect()
      let dy = 0
      if (drag.lastY < rect.top + EDGE) dy = -(rect.top + EDGE - drag.lastY) / 3
      else if (drag.lastY > rect.bottom - EDGE) dy = (drag.lastY - (rect.bottom - EDGE)) / 3
      dy = Math.max(-24, Math.min(24, dy))
      if (Math.abs(dy) >= 1) {
        const before = el.scrollTop
        el.scrollTop += dy
        if (el.scrollTop !== before) updateTarget(drag)
      }
    }
    drag.raf = requestAnimationFrame(() => autoScroll(drag))
  }

  const commitDrop = (drag: DragState) => {
    const target = drag.target
    if (!target || !pageId) return
    if (isNoopMove(get, drag.ids, target.parentId, target.beforeId)) return
    const ops = reparentOps(services, drag.ids, target.parentId, target.beforeId)
    if (ops.length === 0) return
    if (target.parentId !== pageId) setOpen(target.parentId, true)
    const names = drag.ids.map((id) => store.get(id)?.name ?? id)
    void run('document.apply', { ops, label: gestureLabel('Move', names) })
  }

  const onRowPointerDown = (e: ReactPointerEvent<HTMLDivElement>, row: LayerRow) => {
    if (e.button !== 0 || renamingId === row.id || dragRef.current) return
    const drag: DragState = {
      id: row.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      shift: e.shiftKey,
      ctrl: e.ctrlKey || e.metaKey,
      active: false,
      ids: [],
      target: null,
      raf: 0,
      cleanup: () => {},
    }
    const finish = () => {
      cancelAnimationFrame(drag.raf)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      dragRef.current = null
      if (expandRef.current) window.clearTimeout(expandRef.current.timer)
      expandRef.current = null
      setIndicator(null)
      setDragging(false)
      setDraggedIds(new Set())
    }
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== drag.pointerId) return
      drag.lastX = ev.clientX
      drag.lastY = ev.clientY
      if (!drag.active) {
        // No reordering while searching: the rows aren't the whole tree (Penpot `:is-sortable`).
        if (searchingRef.current) return
        if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < DRAG_THRESHOLD) return
        const current = useUi.getState().selection
        const carried = current.includes(drag.id) ? current : [drag.id]
        if (!current.includes(drag.id)) {
          anchorRef.current = drag.id
          selectOwn([drag.id])
        }
        drag.ids = dragOrder(get, rowsRef.current, carried)
        if (drag.ids.length === 0) return finish()
        drag.active = true
        setDragging(true)
        setDraggedIds(new Set(drag.ids))
        drag.raf = requestAnimationFrame(() => autoScroll(drag))
      }
      updateTarget(drag)
    }
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== drag.pointerId) return
      const wasActive = drag.active
      finish()
      if (wasActive) commitDrop(drag)
      else clickSelect(drag.id, drag.shift, drag.ctrl)
    }
    const onCancel = () => finish()
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      // Escape cancels the drag only; it must not also clear the selection.
      ev.preventDefault()
      ev.stopImmediatePropagation()
      finish()
    }
    drag.cleanup = finish
    dragRef.current = drag
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
  }

  /**
   * Press on an eye or lock and drag down the rows: every row passed gets the value the first one
   * flips to, committed as one undo step on release (FigCraft/Graphite sweep-toggle). A press that
   * never leaves its row is a plain toggle (which follows the selection, as before).
   */
  const onToolPointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    row: LayerRow,
    prop: Toggleable,
  ) => {
    e.stopPropagation()
    const el = viewportRef.current
    const node = store.get(row.id)
    if (e.button !== 0 || !el || !node || dragRef.current) return
    const value = !node[prop]
    const ids = new Set([row.id])
    let last = indexOf.get(row.id) ?? 0
    const pointerId = e.pointerId
    // Only rows the pointer crosses on screen (Graphite `drag-toggle.ts`: the sweep takes the
    // rows it passes over). Past the panel's edge it stops at the last visible row, so rows the
    // user can't see never change (break 2f M5). The list doesn't auto-scroll for a sweep.
    const indexAt = (clientY: number) => {
      const rect = el.getBoundingClientRect()
      const list = rowsRef.current
      const y = Math.max(rect.top, Math.min(rect.top + el.clientHeight - 1, clientY))
      const i = Math.floor((y - rect.top + el.scrollTop) / ROW_HEIGHT)
      return Math.max(0, Math.min(list.length - 1, i))
    }
    const end = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      setSweep(null)
    }
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const at = indexAt(ev.clientY)
      if (at === last) return
      // Fill the rows a fast move skipped over.
      const list = rowsRef.current
      for (let i = Math.min(at, last); i <= Math.max(at, last); i++) {
        const id = list[i]?.id
        if (id) ids.add(id)
      }
      last = at
      setSweep({ prop, value, ids: new Set(ids) })
    }
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      end()
      if (ids.size === 1) return toggleProp(row.id, prop)
      const targets = [...ids].filter((id) => {
        const n = store.get(id)
        return !!n && n.type !== 'page' && !!n[prop] !== value
      })
      if (targets.length === 0) return
      if (targets.length > MAX_OPS_PER_TX) {
        useUi.getState().toast({ level: 'error', message: tooManyLayers() })
        return
      }
      const ops: Op[] = targets.map((t) =>
        value
          ? { op: 'update', id: t, set: { [prop]: true } }
          : { op: 'update', id: t, set: {}, unset: [prop] },
      )
      const verb = prop === 'hidden' ? (value ? 'Hide' : 'Show') : value ? 'Lock' : 'Unlock'
      const names = targets.map((t) => store.get(t)?.name ?? t)
      void run('document.apply', { ops, label: gestureLabel(verb, names) })
    }
    const onCancel = () => end()
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      // Escape abandons the sweep only.
      ev.preventDefault()
      ev.stopImmediatePropagation()
      end()
    }
    setSweep({ prop, value, ids: new Set(ids) })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
  }

  const onViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Empty space below the rows clears the selection.
    if (e.button === 0 && e.target === e.currentTarget.firstElementChild) selectOwn([])
    else if (e.button === 0 && e.target === e.currentTarget) selectOwn([])
  }

  // Window of rows to render, plus the tabbable and renaming rows so focus and edits survive scrolling.
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const last = Math.min(
    rows.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
  )
  const indices: number[] = []
  for (let i = first; i < last; i++) indices.push(i)
  for (const id of [tabId, renamingId]) {
    const i = id ? indexOf.get(id) : undefined
    if (i !== undefined && (i < first || i >= last) && !indices.includes(i)) indices.push(i)
  }

  if (!pageId) return <p className={s.hint}>No page selected.</p>

  const matches = found?.matches ?? []
  const currentMatch = isSearching ? matches[Math.min(search.current, matches.length - 1)] : null
  /** Excalidraw SearchMenu: go to a match — select it, show its row, bring it on screen. */
  const goToMatch = (index: number) => {
    const id = matches[index]
    if (!id) return
    search.setCurrent(index)
    selectOwn([id])
    const at = rows.findIndex((r) => r.id === id)
    if (at !== -1) scrollToIndex(at)
    revealOnCanvas(services, id)
  }

  return (
    <>
      {search.open ? (
        <LayerSearchBar
          matches={matches}
          onGo={goToMatch}
          onLeave={() =>
            viewportRef.current
              ?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
              ?.focus({ preventScroll: true })
          }
        />
      ) : null}
      {isSearching && rows.length === 0 ? <p className={s.hint}>No layers match.</p> : null}
      <SelectionContextMenu where="layers">
        <div
          ref={viewportRef}
          className={s.viewport}
          role="tree"
          aria-label="Layers"
          aria-multiselectable="true"
          aria-describedby={helpId}
          data-dragging={dragging || undefined}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          onKeyDown={onKeyDown}
          onPointerDown={onViewportPointerDown}
          onContextMenuCapture={(e) => {
            // Figma: right-clicking a layer that isn't selected selects it first.
            const id = (e.target as HTMLElement).closest<HTMLElement>('[data-layer-id]')?.dataset
              .layerId
            if (id && !useUi.getState().selection.includes(id)) useUi.getState().setSelection([id])
          }}
        >
          <div className={s.content} style={{ height: rows.length * ROW_HEIGHT }}>
            {indices.map((i) => {
              const row = rows[i] as LayerRow
              return (
                <LayerRowView
                  key={row.id}
                  row={row}
                  top={i * ROW_HEIGHT}
                  selected={selected.has(row.id)}
                  inSelected={
                    !selected.has(row.id) &&
                    selected.size > 0 &&
                    ancestorsBelowPage(get, row.id).some((a) => selected.has(a))
                  }
                  dragged={draggedIds.has(row.id)}
                  sweep={sweep?.ids.has(row.id) ? sweep : null}
                  tabbable={row.id === tabId}
                  renaming={row.id === renamingId}
                  dropInside={indicator?.kind === 'inside' && indicator.rowIndex === i}
                  current={row.id === currentMatch}
                  onPointerDown={onRowPointerDown}
                  onFocusRow={setFocusId}
                  onToggleOpen={(id) => {
                    if (!isSearching) setOpen(id, !row.expanded)
                  }}
                  onStartRename={startRename}
                  onFinishRename={finishRename}
                  onToggleProp={toggleProp}
                  onToolPointerDown={onToolPointerDown}
                />
              )
            })}
            {indicator?.kind === 'line' ? (
              <div
                className={s.line}
                style={{ top: indicator.y - 1, left: ROW_PAD + indentOf(indicator.depth) + 16 }}
              />
            ) : null}
          </div>
          {rows.length === 0 ? <p className={s.hint}>No layers on this page.</p> : null}
        </div>
      </SelectionContextMenu>
      <p id={helpId} className="visually-hidden">
        Ctrl+Up and Ctrl+Down move a layer up or down, Ctrl+Left moves it out of its frame,
        Ctrl+Right moves it into the frame above. F2 renames, Ctrl+Shift+H hides, Ctrl+Shift+L
        locks.
      </p>
    </>
  )
}

function TypeIcon({ node }: { node: CanvasNode }) {
  switch (node.type) {
    case 'frame': {
      const mode = node.layout?.mode
      if (mode === 'row') return <Columns3 size={16} aria-hidden />
      if (mode === 'column') return <Rows3 size={16} aria-hidden />
      if (mode === 'grid') return <LayoutGrid size={16} aria-hidden />
      return <Frame size={16} aria-hidden />
    }
    case 'rect':
      return <Square size={16} aria-hidden />
    case 'ellipse':
      return <Circle size={16} aria-hidden />
    case 'text':
      return <Type size={16} aria-hidden />
    case 'image':
      return <Image size={16} aria-hidden />
    default:
      return <Frame size={16} aria-hidden />
  }
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
/** Row buttons don't take focus from the row (or the canvas) when clicked. */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault()

/** One row; subscribes to its own node, so a rename re-renders only this row. */
function LayerRowView({
  row,
  top,
  selected,
  inSelected,
  dragged,
  sweep,
  tabbable,
  renaming,
  dropInside,
  current,
  onPointerDown,
  onFocusRow,
  onToggleOpen,
  onStartRename,
  onFinishRename,
  onToggleProp,
  onToolPointerDown,
}: {
  row: LayerRow
  top: number
  selected: boolean
  /** A descendant of a selected layer (spec 17 §F: Penpot `parent-selected`, FigCraft child tint). */
  inSelected: boolean
  dragged: boolean
  /** This row is under an eye/lock sweep: show the value it will get. */
  sweep: Sweep | null
  tabbable: boolean
  renaming: boolean
  dropInside: boolean
  /** The current layer-search match. */
  current: boolean
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>, row: LayerRow) => void
  onFocusRow: (id: string) => void
  onToggleOpen: (id: string) => void
  onStartRename: (id: string) => void
  onFinishRename: (id: string, value: string | null, keyboard: boolean) => void
  onToggleProp: (id: string, prop: Toggleable) => void
  onToolPointerDown: (
    e: ReactPointerEvent<HTMLButtonElement>,
    row: LayerRow,
    prop: Toggleable,
  ) => void
}) {
  const node = useNode(row.id)
  if (!node) return null
  const hidden = sweep?.prop === 'hidden' ? sweep.value : !!node.hidden
  const locked = sweep?.prop === 'locked' ? sweep.value : !!node.locked
  // The hide and lock buttons are out of the Tab order, so the row says its state.
  const state = [
    hidden ? 'hidden' : row.hiddenAbove && 'hidden by parent',
    locked ? 'locked' : row.lockedAbove && 'locked by parent',
  ].filter(Boolean)
  return (
    <div
      role="treeitem"
      data-row-id={row.id}
      aria-level={row.depth + 1}
      aria-posinset={row.posInSet}
      aria-setsize={row.setSize}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-selected={selected}
      aria-label={node.name}
      aria-description={state.join(', ') || undefined}
      tabIndex={tabbable ? 0 : -1}
      className={s.row}
      data-selected={selected || undefined}
      data-in-selected={inSelected || undefined}
      data-dragged={dragged || undefined}
      data-dim={hidden || row.hiddenAbove || undefined}
      data-drop={dropInside || undefined}
      data-context={row.context || undefined}
      data-current={current || undefined}
      data-top={row.depth === 0 || undefined}
      data-layer-id={row.id}
      style={{ top, paddingLeft: ROW_PAD + indentOf(row.depth) }}
      onPointerDown={(e) => onPointerDown(e, row)}
      onFocus={(e) => {
        if (e.target === e.currentTarget) onFocusRow(row.id)
      }}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest('button, input')) onStartRename(row.id)
      }}
    >
      {row.hasChildren ? (
        <button
          type="button"
          tabIndex={-1}
          className={s.chevron}
          aria-label={row.expanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
          onPointerDown={stop}
          onMouseDown={keepFocus}
          onClick={() => onToggleOpen(row.id)}
        >
          {row.expanded ? (
            <ChevronDown size={14} aria-hidden />
          ) : (
            <ChevronRight size={14} aria-hidden />
          )}
        </button>
      ) : (
        <span className={s.chevron} />
      )}
      <span className={s.icon}>
        <TypeIcon node={node} />
      </span>
      {renaming ? (
        <RenameInput
          initial={node.name}
          onDone={(value, keyboard) => onFinishRename(row.id, value, keyboard)}
        />
      ) : (
        <span className={s.name} title={node.name} dir="auto">
          {row.match ? <Highlighted name={node.name} match={row.match} /> : node.name}
        </span>
      )}
      <span className={s.tools}>
        <RowTool
          label={hidden ? 'Show' : 'Hide'}
          name={`${hidden ? 'Show' : 'Hide'} ${node.name}`}
          shortcut="Ctrl+Shift+H"
          active={hidden}
          onPointerDown={(e) => onToolPointerDown(e, row, 'hidden')}
          onKeyboardClick={() => onToggleProp(row.id, 'hidden')}
        >
          {hidden ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
        </RowTool>
        <RowTool
          label={locked ? 'Unlock' : 'Lock'}
          name={`${locked ? 'Unlock' : 'Lock'} ${node.name}`}
          shortcut="Ctrl+Shift+L"
          active={locked}
          inherited={!locked && row.lockedAbove}
          onPointerDown={(e) => onToolPointerDown(e, row, 'locked')}
          onKeyboardClick={() => onToggleProp(row.id, 'locked')}
        >
          {locked || row.lockedAbove ? (
            <Lock size={14} aria-hidden />
          ) : (
            <LockOpen size={14} aria-hidden />
          )}
        </RowTool>
      </span>
    </div>
  )
}

/**
 * A row's eye or lock button, with the shared tooltip (DESIGN §9.13: only ever one tooltip
 * system; review 2f #12) instead of the native `title`.
 */
function RowTool({
  label,
  name,
  shortcut,
  active,
  inherited,
  onPointerDown,
  onKeyboardClick,
  children,
}: {
  label: string
  name: string
  shortcut: string
  active: boolean
  inherited?: boolean
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onKeyboardClick: () => void
  children: ReactNode
}) {
  const { trigger, tooltip } = useTooltip({ label, shortcut })
  return (
    <button
      type="button"
      tabIndex={-1}
      className={s.tool}
      data-active={active || undefined}
      data-inherited={inherited || undefined}
      aria-label={name}
      {...trigger}
      // No tooltip for a button swept over with the pointer held down.
      onPointerEnter={(e) => {
        if (e.buttons === 0) trigger.onPointerEnter(e)
      }}
      onPointerDown={(e) => {
        trigger.onPointerDown(e)
        onPointerDown(e)
      }}
      onMouseDown={keepFocus}
      // Pointer presses are handled on pointer-up (sweep); this is for clicks with no pointer.
      onClick={(e) => e.detail === 0 && onKeyboardClick()}
    >
      {children}
      {tooltip}
    </button>
  )
}

/** Inline name editor: Enter or blur commits, Escape cancels, a blank name is refused. */
function RenameInput({
  initial,
  onDone,
}: {
  initial: string
  onDone: (value: string | null, keyboard: boolean) => void
}) {
  const [value, setValue] = useState(initial)
  const [invalid, setInvalid] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const errorId = useId()
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  return (
    <>
      <input
        ref={ref}
        className={s.rename}
        value={value}
        maxLength={200}
        dir="auto"
        aria-label="Layer name"
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        spellCheck={false}
        onChange={(e) => {
          setValue(e.currentTarget.value)
          setInvalid(false)
        }}
        onPointerDown={stop}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            if (!value.trim()) {
              setInvalid(true)
              return
            }
            done.current = true
            onDone(value, true)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            done.current = true
            onDone(null, true)
          }
        }}
        onBlur={() => {
          if (done.current) return
          done.current = true
          onDone(value.trim() ? value : null, false)
        }}
      />
      {invalid ? (
        <span id={errorId} className={s.renameError}>
          <CircleAlert size={14} aria-hidden />
          Enter a name
        </span>
      ) : null}
    </>
  )
}
