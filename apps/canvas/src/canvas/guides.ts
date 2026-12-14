import type { Camera, SnapLine } from '@canvas/geometry'

/*
 * Ruler guides on the canvas. Hit testing is open-pencil's (packages/core/src/canvas/guides/
 * hit-test.ts, MIT, Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors), as first ported
 * in legacy/apps/editor/src/canvas/guides.ts. Selecting, nudging and dragging several guides at
 * once, and pinning, come from align-ui (align/guide-select.ts, MIT, Copyright (c) 2026 Vishesh
 * Kathuria). Pure: guides in, guides out, positions in canvas units.
 */

/** A guide: vertical at x = pos when `axis` is 'x', horizontal at y = pos when 'y'. */
export interface CanvasGuide {
  id: string
  axis: 'x' | 'y'
  pos: number
  /** A pinned guide can't be moved, nudged or deleted until it is unpinned (align-ui `L`). */
  pinned?: boolean
  /**
   * Clicked: it keeps measuring after the pointer leaves, drawn solid; a loose guide is dashed and
   * measures only while pointed at (align-ui). Click again to let it go quiet.
   */
  locked?: boolean
}

/** open-pencil hit-test.ts `hitTestGuides(tolerance = 5)`. */
export const GUIDE_HIT_PX = 5
/** A guide dropped back on a ruler (or this close to it) is removed (Penpot guides.cljs). */
export const GUIDE_LIMIT = 100_000

/** A guide's position on screen, along the axis it is measured on. */
export const guideScreen = (g: Pick<CanvasGuide, 'axis' | 'pos'>, cam: Camera) =>
  g.axis === 'x' ? g.pos * cam.zoom + cam.x : g.pos * cam.zoom + cam.y

/** The guide nearest a stage point, within `tolerance` screen px. */
export function hitGuide(
  guides: readonly CanvasGuide[],
  cam: Camera,
  p: { x: number; y: number },
  tolerance = GUIDE_HIT_PX,
): CanvasGuide | null {
  let best: CanvasGuide | null = null
  let bestD = tolerance
  for (const g of guides) {
    const d = Math.abs((g.axis === 'x' ? p.x : p.y) - guideScreen(g, cam))
    if (d <= bestD) {
      best = g
      bestD = d
    }
  }
  return best
}

/** Guides whose line crosses a box drawn on the stage (align-ui `guidesIn`); edges count. */
export function guidesIn(
  guides: readonly CanvasGuide[],
  cam: Camera,
  box: { x: number; y: number; width: number; height: number },
): string[] {
  return guides
    .filter((g) => {
      const at = guideScreen(g, cam)
      return g.axis === 'x'
        ? at >= box.x && at <= box.x + box.width
        : at >= box.y && at <= box.y + box.height
    })
    .map((g) => g.id)
}

/**
 * Arrow keys push the selected guides that run across the arrow (align-ui `shift`): Left and Right
 * move vertical guides, Up and Down horizontal ones. Pinned guides stay.
 */
export function nudge(
  guides: readonly CanvasGuide[],
  selection: ReadonlySet<string>,
  axis: 'x' | 'y',
  delta: number,
): CanvasGuide[] {
  return guides.map((g) =>
    selection.has(g.id) && g.axis === axis && !g.pinned ? { ...g, pos: g.pos + delta } : g,
  )
}

/**
 * A dragged group follows the grabbed guide (align-ui `dragGroup`): it has already been placed, maybe
 * snapped, so the others on its axis move by exactly as much, and the ones across it by the pointer's
 * travel on their own axis, on whole canvas units. Pinned ones stay; `from` holds each one's start.
 */
export function dragGroup(
  guides: readonly CanvasGuide[],
  ids: ReadonlySet<string>,
  grabbedId: string,
  from: ReadonlyMap<string, number>,
  moved: { x: number; y: number },
): CanvasGuide[] {
  const grabbed = guides.find((g) => g.id === grabbedId)
  if (!grabbed) return [...guides]
  const along = grabbed.pos - (from.get(grabbedId) ?? grabbed.pos)
  return guides.map((g) => {
    const start = from.get(g.id)
    if (g.id === grabbedId || !ids.has(g.id) || g.pinned || start === undefined) return g
    const pos =
      g.axis === grabbed.axis
        ? start + along
        : Math.round(start + (g.axis === 'x' ? moved.x : moved.y))
    return { ...g, pos }
  })
}

/** A new id not already taken. */
export function newGuideId(taken: Iterable<string> = []): string {
  const used = new Set(taken)
  for (;;) {
    const id = `g${Math.random().toString(36).slice(2, 10)}`
    if (!used.has(id)) return id
  }
}

/** Guides as explicit snap lines (tier 0 in @canvas/geometry snapRect): across the whole canvas. */
export const guideLines = (guides: readonly CanvasGuide[]): SnapLine[] =>
  guides.map((g) => ({ axis: g.axis, pos: g.pos, from: -GUIDE_LIMIT * 10, to: GUIDE_LIMIT * 10 }))

/** Two lists hold the same guides in the same places (to skip saving a no-op). */
export const sameGuides = (a: readonly CanvasGuide[], b: readonly CanvasGuide[]) =>
  a.length === b.length &&
  a.every((g, i) => {
    const h = b[i]
    return (
      !!h &&
      h.id === g.id &&
      h.axis === g.axis &&
      h.pos === g.pos &&
      !!h.pinned === !!g.pinned &&
      !!h.locked === !!g.locked
    )
  })
