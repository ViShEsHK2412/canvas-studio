import type { Rect, Vec } from '@canvas/geometry'
import type { CanvasNode } from '@canvas/schema'
import type { ClipData, Placement } from './format.ts'

/**
 * Where pasted and duplicated layers land (2f behaviour, docs/research/17 §E). Pure: no DOM, no
 * services, so the maths is unit-tested.
 */

type Lookup = (id: string) => CanvasNode | undefined

const round2 = (v: number) => Math.round(v * 100) / 100

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

/**
 * tldraw `putContentOntoCurrentPage`: keep the pasted layers where they were if any of them is in
 * view; if none is, move the group so its bounds are centred in the viewport. `origin` gives a
 * parent's top-left in world space (null = unknown, that layer is left alone). Rotated parents are
 * treated as unrotated: the group still lands near the centre.
 */
export function centreInView(
  clip: ClipData,
  placements: readonly (Placement | null)[],
  origin: (parentId: string) => Vec | null,
  view: Rect,
): (Placement | null)[] {
  const placed: { i: number; rect: Rect }[] = []
  placements.forEach((place, i) => {
    const root = clip.roots[i]
    if (!place || !root || place.x === undefined || place.y === undefined) return
    const o = origin(place.parentId)
    if (!o) return
    placed.push({
      i,
      rect: { x: o.x + place.x, y: o.y + place.y, width: root.width, height: root.height },
    })
  })
  if (placed.length === 0 || placed.some((p) => overlaps(p.rect, view))) return [...placements]
  const left = Math.min(...placed.map((p) => p.rect.x))
  const top = Math.min(...placed.map((p) => p.rect.y))
  const right = Math.max(...placed.map((p) => p.rect.x + p.rect.width))
  const bottom = Math.max(...placed.map((p) => p.rect.y + p.rect.height))
  const dx = view.x + view.width / 2 - (left + right) / 2
  const dy = view.y + view.height / 2 - (top + bottom) / 2
  const moved = new Set(placed.map((p) => p.i))
  return placements.map((place, i) =>
    place && moved.has(i)
      ? { ...place, x: round2((place.x as number) + dx), y: round2((place.y as number) + dy) }
      : place,
  )
}

/** The last Ctrl+D: which layers were copied into which (tldraw `duplicateProps`). */
export interface DuplicateMemory {
  sourceIds: readonly string[]
  copyIds: readonly string[]
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

/**
 * tldraw `duplicateProps` / Figma: when exactly the last copies are selected again, the next
 * duplicate steps by the offset between each copy and its source (how far the user moved it, or
 * the step the last smart duplicate used). Null when it doesn't apply: another selection, a layer
 * gone or re-parented, a layer in an auto-layout flow, or copies moved by different amounts.
 */
export function repeatOffset(
  memory: DuplicateMemory | null,
  selection: readonly string[],
  get: Lookup,
): Vec | null {
  if (!memory || memory.copyIds.length === 0 || !same(memory.copyIds, selection)) return null
  let offset: Vec | null = null
  for (let i = 0; i < memory.copyIds.length; i++) {
    const copy = get(memory.copyIds[i] as string)
    const source = get(memory.sourceIds[i] as string)
    if (!copy || !source || copy.parentId !== source.parentId) return null
    if (copy.x === undefined || copy.y === undefined) return null
    if (source.x === undefined || source.y === undefined) return null
    const d = { x: round2(copy.x - source.x), y: round2(copy.y - source.y) }
    if (offset && (Math.abs(offset.x - d.x) > 0.01 || Math.abs(offset.y - d.y) > 0.01)) return null
    offset = d
  }
  if (!offset || (offset.x === 0 && offset.y === 0)) return null
  return offset
}
