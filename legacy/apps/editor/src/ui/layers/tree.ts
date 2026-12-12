import { ALLOWED_CHILDREN, type CanvasNode } from '@canvas/schema'

/**
 * Pure parts of the Layers panel: flattening the expanded tree into rows, range selection, and
 * mapping a pointer position to a drop target.
 *
 * Display order: siblings show topmost first (Figma), i.e. the reverse of `children` order.
 */

type Lookup = (id: string) => CanvasNode | undefined

export const ROW_HEIGHT = 28
/** 16px per level (spec 17 §F: open-pencil, FigCraft, doop, Graphite, Onlook all use 16). */
export const INDENT = 16

/** Left inset of a row: full steps for 8 levels, 4px steps for 8 more, then flat (aria-level still counts). */
export const indentOf = (depth: number) =>
  Math.min(depth, 8) * INDENT + Math.min(Math.max(depth - 8, 0), 8) * 4

export interface LayerRow {
  id: string
  /** 0 = a direct child of the page. */
  depth: number
  parentId: string
  /** Index in the parent's `children` array (not the visual position). */
  index: number
  /** 1-based visual position among siblings, and the sibling count (aria-posinset / setsize). */
  posInSet: number
  setSize: number
  hasChildren: boolean
  expanded: boolean
  /** An ancestor (below the page) is hidden / locked. */
  hiddenAbove: boolean
  lockedAbove: boolean
  /** Layer search: the matched part of the name [start, end), or absent. */
  match?: readonly [number, number]
  /** Layer search: shown only as the parent of a match (dimmed). */
  context?: boolean
}

interface Cursor {
  node: CanvasNode
  next: number
  depth: number
  hidden: boolean
  locked: boolean
}

/** Visible rows of `pageId`'s tree, depth first, topmost sibling first. Iterative (deep trees are fine). */
export function flattenTree(
  get: Lookup,
  pageId: string | null,
  expanded: ReadonlySet<string>,
): LayerRow[] {
  const page = pageId ? get(pageId) : undefined
  if (!page) return []
  const out: LayerRow[] = []
  const stack: Cursor[] = [
    { node: page, next: page.children.length - 1, depth: 0, hidden: false, locked: false },
  ]
  while (stack.length > 0) {
    const top = stack[stack.length - 1] as Cursor
    if (top.next < 0) {
      stack.pop()
      continue
    }
    const index = top.next--
    const siblings = top.node.children
    const id = siblings[index] as string
    const node = get(id)
    if (!node) continue
    const hasChildren = node.children.length > 0
    const isOpen = hasChildren && expanded.has(id)
    out.push({
      id,
      depth: top.depth,
      parentId: top.node.id,
      index,
      posInSet: siblings.length - index,
      setSize: siblings.length,
      hasChildren,
      expanded: isOpen,
      hiddenAbove: top.hidden,
      lockedAbove: top.locked,
    })
    if (isOpen) {
      stack.push({
        node,
        next: node.children.length - 1,
        depth: top.depth + 1,
        hidden: top.hidden || !!node.hidden,
        locked: top.locked || !!node.locked,
      })
    }
  }
  return out
}

/** Node types the search filter offers (Penpot layers filter; our types). */
export const SEARCH_TYPES = ['frame', 'rect', 'ellipse', 'text', 'image'] as const
export type SearchType = (typeof SEARCH_TYPES)[number]

export interface SearchResult {
  rows: LayerRow[]
  /** Matching layers in display order (topmost first). */
  matches: string[]
}

/**
 * Layer search (research 20 §4; Penpot layers search, Excalidraw SearchMenu): layers on the page
 * whose name contains `query` (any case) and whose type is in `types` (all when empty), shown with
 * their ancestors as context, every ancestor open. Hidden layers are searched too.
 */
export function searchTree(
  get: Lookup,
  pageId: string | null,
  query: string,
  types: ReadonlySet<SearchType>,
): SearchResult {
  const page = pageId ? get(pageId) : undefined
  const needle = query.trim().toLowerCase()
  if (!page || (!needle && types.size === 0)) return { rows: [], matches: [] }
  const hits = new Map<string, readonly [number, number] | undefined>()
  const keep = new Set<string>()
  const open = new Set<string>()
  const stack: string[] = [...page.children]
  while (stack.length > 0) {
    const id = stack.pop() as string
    const node = get(id)
    if (!node) continue
    stack.push(...node.children)
    if (types.size > 0 && !types.has(node.type as SearchType)) continue
    const at = needle ? node.name.toLowerCase().indexOf(needle) : 0
    if (at < 0) continue
    hits.set(id, needle ? [at, at + needle.length] : undefined)
    keep.add(id)
    // Every ancestor below the page stays, open, as context.
    let cur = node.parentId ? get(node.parentId) : undefined
    while (cur && cur.id !== page.id && !open.has(cur.id)) {
      open.add(cur.id)
      keep.add(cur.id)
      cur = cur.parentId ? get(cur.parentId) : undefined
    }
  }
  const rows = flattenTree(get, pageId, open)
    .filter((r) => keep.has(r.id))
    .map((r) => {
      const range = hits.get(r.id)
      const row: LayerRow = { ...r }
      if (range) row.match = range
      if (!hits.has(r.id)) row.context = true
      return row
    })
  return { rows, matches: rows.filter((r) => hits.has(r.id)).map((r) => r.id) }
}

function sameRow(a: LayerRow, b: LayerRow): boolean {
  return (
    a.match?.[0] === b.match?.[0] &&
    a.match?.[1] === b.match?.[1] &&
    a.context === b.context &&
    a.id === b.id &&
    a.depth === b.depth &&
    a.parentId === b.parentId &&
    a.index === b.index &&
    a.setSize === b.setSize &&
    a.hasChildren === b.hasChildren &&
    a.expanded === b.expanded &&
    a.hiddenAbove === b.hiddenAbove &&
    a.lockedAbove === b.lockedAbove
  )
}

/** `next` if anything differs, else `prev` (so unrelated edits, like a drag's x/y, don't re-render the list). */
export function reuseRows(prev: LayerRow[] | null, next: LayerRow[]): LayerRow[] {
  if (!prev || prev.length !== next.length) return next
  for (let i = 0; i < next.length; i++) {
    if (!sameRow(prev[i] as LayerRow, next[i] as LayerRow)) return next
  }
  return prev
}

/** Ids of the ancestors of `id` below the page, nearest first. */
export function ancestorsBelowPage(get: Lookup, id: string): string[] {
  const out: string[] = []
  let parentId = get(id)?.parentId ?? null
  let guard = 0
  while (parentId) {
    const parent = get(parentId)
    if (!parent || parent.type === 'page') break
    out.push(parentId)
    parentId = parent.parentId
    if (++guard > 100_000) break
  }
  return out
}

/** Shift+click: every visible row from `anchorId` to `targetId`, in visible order. */
export function rangeIds(
  rows: readonly LayerRow[],
  anchorId: string | null,
  targetId: string,
): string[] {
  const to = rows.findIndex((r) => r.id === targetId)
  if (to === -1) return []
  const from = anchorId ? rows.findIndex((r) => r.id === anchorId) : -1
  if (from === -1) return [targetId]
  const [lo, hi] = from <= to ? [from, to] : [to, from]
  const ids = rows.slice(lo, hi + 1).map((r) => r.id)
  // Keep the clicked row last: it becomes the primary selection.
  return from <= to ? ids : ids.reverse()
}

/**
 * The layers a drag carries: no pages, nothing whose ancestor is also carried, ordered so they keep
 * their visual order after the move (bottom-most visible row first, since each move inserts before
 * the same anchor and later array positions show higher).
 */
export function dragOrder(
  get: Lookup,
  rows: readonly LayerRow[],
  ids: readonly string[],
): string[] {
  const set = new Set(ids.filter((id) => get(id)?.type !== 'page'))
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]))
  const kept = ids.filter((id) => {
    const node = get(id)
    if (!node || node.type === 'page') return false
    for (let p = node.parentId; p; p = get(p)?.parentId ?? null) if (set.has(p)) return false
    return true
  })
  return kept.sort((a, b) => (rowIndex.get(b) ?? -1) - (rowIndex.get(a) ?? -1))
}

export type DropIndicator =
  | { kind: 'line'; y: number; depth: number }
  | { kind: 'inside'; rowIndex: number }

export interface DropTarget {
  parentId: string
  /** Anchor for the move op: insert before this child (array order); null = last (topmost). */
  beforeId: string | null
  indicator: DropIndicator
}

/** First child of `parent` at array index ≥ `k` that isn't being moved; null = append. */
function anchorAt(parent: CanvasNode, k: number, dragged: ReadonlySet<string>): string | null {
  for (let i = k; i < parent.children.length; i++) {
    const id = parent.children[i] as string
    if (!dragged.has(id)) return id
  }
  return null
}

/** Can every dragged layer go into `parentId`? (Type rules; never into itself or its own subtree.) */
function accepts(get: Lookup, parentId: string, dragged: readonly string[]): boolean {
  const parent = get(parentId)
  if (!parent) return false
  const set = new Set(dragged)
  for (let p: string | null = parentId; p; p = get(p)?.parentId ?? null)
    if (set.has(p)) return false
  const allowed = ALLOWED_CHILDREN[parent.type]
  return dragged.every((id) => {
    const node = get(id)
    return !!node && allowed.includes(node.type)
  })
}

/**
 * Where a drag with the pointer at `y` (content px from the top of the first row) would drop.
 * Rows that can hold children split into quarters (top = above, middle = into, bottom = below);
 * others into halves. Below the last row = the bottom of the page. Null when nothing can drop here.
 */
export function dropTarget(
  get: Lookup,
  rows: readonly LayerRow[],
  pageId: string,
  dragged: readonly string[],
  y: number,
  rowHeight = ROW_HEIGHT,
): DropTarget | null {
  const draggedSet = new Set(dragged)
  const resolve = (parentId: string, k: number, indicator: DropIndicator): DropTarget | null => {
    if (!accepts(get, parentId, dragged)) return null
    const parent = get(parentId) as CanvasNode
    return { parentId, beforeId: anchorAt(parent, k, draggedSet), indicator }
  }
  const index = Math.floor(Math.max(0, y) / rowHeight)
  if (index >= rows.length) {
    // Bottom of the list: the bottom of the page's stack (array index 0).
    return resolve(pageId, 0, { kind: 'line', y: rows.length * rowHeight, depth: 0 })
  }
  const row = rows[index] as LayerRow
  const node = get(row.id)
  if (!node) return null
  const frac = (y - index * rowHeight) / rowHeight
  const container = ALLOWED_CHILDREN[node.type].length > 0
  const zone = container
    ? frac < 0.25
      ? 'above'
      : frac > 0.75
        ? 'below'
        : 'inside'
    : frac < 0.5
      ? 'above'
      : 'below'
  if (zone === 'inside') {
    return resolve(row.id, node.children.length, { kind: 'inside', rowIndex: index })
  }
  if (zone === 'above') {
    // Visually above = later in the array.
    return resolve(row.parentId, row.index + 1, {
      kind: 'line',
      y: index * rowHeight,
      depth: row.depth,
    })
  }
  if (row.expanded) {
    // Between an open container and its first (topmost) child: into it, on top.
    return resolve(row.id, node.children.length, {
      kind: 'line',
      y: (index + 1) * rowHeight,
      depth: row.depth + 1,
    })
  }
  return resolve(row.parentId, row.index, {
    kind: 'line',
    y: (index + 1) * rowHeight,
    depth: row.depth,
  })
}

/** Ctrl+Up / Down / Left / Right in the tree. */
export type MoveKey = 'up' | 'down' | 'out' | 'in'

export interface KeyMove {
  parentId: string
  beforeId: string | null
  /** The layers in `children` order, so moving each before the same anchor keeps their order. */
  ids: string[]
  /** The layer passed (up, down), entered (in) or left (out). */
  targetId: string
}

/**
 * The keyboard equivalent of a tree drag. `up` / `down` swap with the next sibling shown above or
 * below (z-order inside the parent); `out` moves to the grandparent, just above the parent; `in`
 * moves into the sibling shown just above, on top of its children. Null when there is nowhere to
 * go, or when the layers don't share one parent.
 */
export function keyMove(get: Lookup, ids: readonly string[], key: MoveKey): KeyMove | null {
  const nodes = ids.map(get)
  const parent = get(nodes[0]?.parentId ?? '')
  if (!parent || !nodes.every((n) => n && n.type !== 'page' && n.parentId === parent.id))
    return null
  const moving = new Set(ids)
  const kids = parent.children
  const ordered = kids.filter((id) => moving.has(id))
  const lo = kids.indexOf(ordered[0] as string)
  const hi = kids.indexOf(ordered.at(-1) as string)
  const free = (id: string) => !moving.has(id)
  const above = kids.slice(hi + 1).find(free)
  const move = (parentId: string, beforeId: string | null, targetId: string) => ({
    parentId,
    beforeId,
    ids: ordered,
    targetId,
  })
  switch (key) {
    case 'up':
      if (!above) return null
      return move(parent.id, kids.slice(kids.indexOf(above) + 1).find(free) ?? null, above)
    case 'down': {
      const below = kids.slice(0, lo).findLast(free)
      return below ? move(parent.id, below, below) : null
    }
    case 'out': {
      const grand = get(parent.parentId ?? '')
      if (parent.type === 'page' || !grand) return null
      return move(
        grand.id,
        grand.children[grand.children.indexOf(parent.id) + 1] ?? null,
        parent.id,
      )
    }
    case 'in': {
      const frame = above ? get(above) : undefined
      if (!frame || !accepts(get, frame.id, ordered)) return null
      return move(frame.id, null, frame.id)
    }
  }
}

/** Would moving `ordered` under `parentId` before `beforeId` leave everything where it is? */
export function isNoopMove(
  get: Lookup,
  ordered: readonly string[],
  parentId: string,
  beforeId: string | null,
): boolean {
  const parent = get(parentId)
  if (!parent) return true
  if (ordered.some((id) => get(id)?.parentId !== parentId)) return false
  const set = new Set(ordered)
  const rest = parent.children.filter((id) => !set.has(id))
  const at = beforeId === null ? rest.length : rest.indexOf(beforeId)
  if (at === -1) return false
  const result = [...rest.slice(0, at), ...ordered, ...rest.slice(at)]
  return result.every((id, i) => id === parent.children[i])
}
