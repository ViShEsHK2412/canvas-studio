import type { CanvasNode } from '@canvas/schema'

/**
 * Figma selection rules (FEEL.md §3; rules after open-pencil's hitTestSelectable, MIT).
 * Pure: works on a path from the top-level frame down to the deepest node under the pointer.
 */

export type PickMode = 'click' | 'deep' | 'descend'

type Lookup = (id: string) => CanvasNode | undefined

/** Ids from the top-level frame (index 0) down to `deepestId`. Empty if the node isn't in the frame. */
export function pathTo(get: Lookup, frameId: string, deepestId: string): string[] {
  const path: string[] = []
  let cursor = get(deepestId)
  let guard = 0
  while (cursor) {
    path.unshift(cursor.id)
    if (cursor.id === frameId) return path
    cursor = cursor.parentId ? get(cursor.parentId) : undefined
    if (++guard > 10_000) break
  }
  return []
}

/** Locked or hidden, itself or through any ancestor below the page. */
export function lockedDeep(get: Lookup, id: string): boolean {
  let node = get(id)
  let guard = 0
  while (node && node.type !== 'page') {
    if (node.locked || node.hidden) return true
    node = node.parentId ? get(node.parentId) : undefined
    if (++guard > 10_000) break
  }
  return false
}

/**
 * Locked, itself or through an ancestor (hidden doesn't count). Decides whether a layer can be
 * edited, moved or deleted once it is selected; `lockedDeep` decides whether the canvas picks it.
 */
export function editLocked(get: Lookup, id: string): boolean {
  let node = get(id)
  let guard = 0
  while (node && node.type !== 'page') {
    if (node.locked) return true
    node = node.parentId ? get(node.parentId) : undefined
    if (++guard > 10_000) break
  }
  return false
}

const selectable = (get: Lookup, node: CanvasNode | undefined) =>
  !!node && !lockedDeep(get, node.id)

/**
 * Which node a click on `path` selects.
 *  - deep:    the deepest selectable node (Ctrl+click)
 *  - descend: one level below the selected node on this path (double-click)
 *  - click:   stay at the depth of the current selection when the pointer is on a selected node
 *             or one of its siblings; otherwise the topmost direct child of the frame.
 * Locked and hidden nodes are skipped by walking up.
 */
export function pick(
  get: Lookup,
  path: readonly string[],
  selected: readonly string[],
  mode: PickMode,
): string | null {
  if (path.length === 0) return null
  const upFrom = (index: number): string | null => {
    for (let i = index; i >= 0; i--)
      if (selectable(get, get(path[i] as string))) return path[i] as string
    return null
  }
  if (mode === 'deep') return upFrom(path.length - 1)

  const selectedSet = new Set(selected)
  const selectedIndex = path.findIndex((id) => selectedSet.has(id))
  if (mode === 'descend') {
    if (selectedIndex === -1) return upFrom(Math.min(1, path.length - 1))
    return upFrom(Math.min(selectedIndex + 1, path.length - 1))
  }

  // A selected top-level frame never captures clicks on its children (Figma): you grab a frame by
  // its name or its empty area. Deeper selected nodes do keep the click at their depth.
  if (selectedIndex > 0) return path[selectedIndex] as string
  // A sibling of the current selection (same parent) keeps the same depth.
  const parents = new Set(selected.map((id) => get(id)?.parentId).filter((p): p is string => !!p))
  for (let i = path.length - 1; i >= 1; i--) {
    const node = get(path[i] as string)
    if (node?.parentId && parents.has(node.parentId) && selectable(get, node)) return node.id
  }
  return upFrom(Math.min(1, path.length - 1))
}

/** Enter: the first selectable child of the selection. */
export function firstChild(get: Lookup, id: string): string | null {
  const node = get(id)
  for (const childId of node?.children ?? []) if (selectable(get, get(childId))) return childId
  return null
}

/** Escape / Shift+Enter: the parent, unless the parent is a page (then the selection clears). */
export function parentOf(get: Lookup, id: string): string | null {
  const node = get(id)
  const parent = node?.parentId ? get(node.parentId) : undefined
  return parent && parent.type !== 'page' ? parent.id : null
}

/**
 * Tab / Shift+Tab: the next / previous selectable sibling. Never wraps: past the last sibling
 * there is none, so the key goes back to the browser and focus can leave the canvas.
 */
export function sibling(get: Lookup, id: string, direction: 1 | -1): string | null {
  const node = get(id)
  const parent = node?.parentId ? get(node.parentId) : undefined
  if (!parent) return null
  const ids = parent.children
  for (let i = ids.indexOf(id) + direction; i >= 0 && i < ids.length; i += direction) {
    const candidate = ids[i] as string
    if (selectable(get, get(candidate))) return candidate
  }
  return null
}

/** Shift+click: add or remove one node, keeping the rest. */
export function toggle(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
}
