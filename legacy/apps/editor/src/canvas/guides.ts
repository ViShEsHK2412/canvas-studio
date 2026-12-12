import { frameSize } from '@canvas/codec'
import type { Camera, Rect, Size, SnapLine, Vec } from '@canvas/geometry'
import type { CanvasNode, Op, RulerGuide } from '@canvas/schema'

/*
 * Ruler guides (research 20 §2). Hit testing and the screen segment are adapted from open-pencil
 * (packages/core/src/canvas/guides/hit-test.ts, geometry.ts; packages/core/src/editor/guides.ts),
 * MIT License, Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors. Penpot behaviours
 * (root frames only, delete by dropping on the ruler, hidden outside the frame) are re-implemented
 * from guides.cljs, not copied.
 */

/** open-pencil hit-test.ts `hitTestGuides(tolerance = 5)`. */
export const GUIDE_HIT_PX = 5

/** Where a guide lives: the page, or a top-level frame (its world box). */
export interface GuideOwner {
  id: string
  /** Null for the page. */
  rect: Rect | null
  guides: readonly RulerGuide[]
}

export interface GuideRef {
  ownerId: string
  guideId: string
}

export const sameGuide = (a: GuideRef | null, b: GuideRef | null) =>
  !!a && !!b && a.ownerId === b.ownerId && a.guideId === b.guideId

/** The page's guides first, then each visible top-level frame's (Penpot guides.cljs `root-frame?`). */
export function guideOwners(
  get: (id: string) => CanvasNode | undefined,
  pageId: string | null,
): GuideOwner[] {
  const page = pageId ? get(pageId) : undefined
  if (!page) return []
  const out: GuideOwner[] = [{ id: page.id, rect: null, guides: page.guides ?? [] }]
  for (const id of page.children) {
    const f = get(id)
    if (f?.type !== 'frame' || f.hidden || !f.guides?.length) continue
    const size = frameSize(f)
    out.push({
      id,
      rect: { x: f.x ?? 0, y: f.y ?? 0, width: size.width, height: size.height },
      guides: f.guides,
    })
  }
  return out
}

/** A frame guide past its frame's edge is kept in data but not shown (Penpot `frame-guide-outside?`). */
export const guideInside = (owner: GuideOwner, g: Pick<RulerGuide, 'axis' | 'offset'>) =>
  !owner.rect ||
  (g.offset >= 0 && g.offset <= (g.axis === 'x' ? owner.rect.width : owner.rect.height))

/** World position of a guide on its axis (frame guides count from the frame's top-left). */
export const guideWorld = (owner: GuideOwner, g: Pick<RulerGuide, 'axis' | 'offset'>) =>
  owner.rect ? g.offset + (g.axis === 'x' ? owner.rect.x : owner.rect.y) : g.offset

/** The offset a world position has in an owner (owner-relative for frames). */
export const offsetIn = (owner: GuideOwner, axis: 'x' | 'y', world: number) =>
  owner.rect ? world - (axis === 'x' ? owner.rect.x : owner.rect.y) : world

/** A guide as a world line: across the page, or across its frame (open-pencil `guideLineInWorld`). */
export function guideLine(owner: GuideOwner, g: Pick<RulerGuide, 'axis' | 'offset'>): SnapLine {
  const pos = guideWorld(owner, g)
  if (!owner.rect) return { axis: g.axis, pos, from: -1e6, to: 1e6 }
  const r = owner.rect
  return g.axis === 'x'
    ? { axis: 'x', pos, from: r.y, to: r.y + r.height }
    : { axis: 'y', pos, from: r.x, to: r.x + r.width }
}

export interface ScreenSegment {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** open-pencil geometry.ts `getGuideScreenSegment`: page guides span the viewport. */
export function guideSegment(
  camera: Camera,
  size: Size,
  owner: GuideOwner,
  g: Pick<RulerGuide, 'axis' | 'offset'>,
): ScreenSegment {
  const line = guideLine(owner, g)
  const z = camera.zoom
  if (g.axis === 'x') {
    const x = line.pos * z + camera.x
    return owner.rect
      ? { x1: x, y1: line.from * z + camera.y, x2: x, y2: line.to * z + camera.y }
      : { x1: x, y1: 0, x2: x, y2: size.height }
  }
  const y = line.pos * z + camera.y
  return owner.rect
    ? { x1: line.from * z + camera.x, y1: y, x2: line.to * z + camera.x, y2: y }
    : { x1: 0, y1: y, x2: size.width, y2: y }
}

/** open-pencil geometry.ts `distanceToGuideSegment`. */
export function distanceToSegment(p: Vec, s: ScreenSegment): number {
  const dx = s.x2 - s.x1
  const dy = s.y2 - s.y1
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.x - s.x1) * dx + (p.y - s.y1) * dy) / lengthSquared))
  return Math.hypot(p.x - (s.x1 + t * dx), p.y - (s.y1 + t * dy))
}

export interface GuideHit extends GuideRef {
  axis: 'x' | 'y'
  offset: number
  distance: number
}

/** The guide nearest a screen point within 5px (open-pencil hit-test.ts `hitTestGuides`). */
export function hitTestGuides(
  owners: readonly GuideOwner[],
  camera: Camera,
  size: Size,
  p: Vec,
  tolerance = GUIDE_HIT_PX,
): GuideHit | null {
  let closest: GuideHit | null = null
  for (const owner of owners) {
    for (const g of owner.guides) {
      if (!guideInside(owner, g)) continue
      const distance = distanceToSegment(p, guideSegment(camera, size, owner, g))
      if (distance <= tolerance && (!closest || distance < closest.distance))
        closest = { ownerId: owner.id, guideId: g.id, axis: g.axis, offset: g.offset, distance }
    }
  }
  return closest
}

/**
 * A guide being dragged sits at `start + (pointer − press) / zoom` (Penpot guides.cljs
 * `compute-guide-drag-position`), on whole pixels while pixel snapping is on (`snap-pixel?`).
 */
export const dragPosition = (start: number, delta: number, wholePixels = true) =>
  wholePixels ? Math.round(start + delta) : start + delta

/** A new guide's id (open-pencil `newGuideId`, shortened to the schema's 16 characters). */
export function newGuideId(taken: Iterable<string> = []): string {
  const used = new Set(taken)
  for (;;) {
    const id = `g${Math.random().toString(36).slice(2, 10)}`
    if (!used.has(id)) return id
  }
}

/** Set an owner's guides; the last one removed unsets the prop (no empty list left behind). */
const setGuides = (ownerId: string, guides: RulerGuide[]): Op =>
  guides.length > 0
    ? { op: 'update', id: ownerId, set: { guides } }
    : { op: 'update', id: ownerId, set: {}, unset: ['guides'] }

/**
 * The ops for a guide gesture, one transaction (open-pencil editor/guides.ts add / move / remove /
 * transferGuide). `source` is the guide being moved (null when creating from a ruler); `to` the
 * owner it lands in with its offset there, or null to delete it.
 */
export function guideOps(
  owners: readonly GuideOwner[],
  source: GuideRef | null,
  axis: 'x' | 'y',
  to: { ownerId: string; offset: number } | null,
  id: string,
): { ops: Op[]; label: string } {
  const list = (ownerId: string) => [...(owners.find((o) => o.id === ownerId)?.guides ?? [])]
  const guide: RulerGuide | null = to
    ? { id: source?.guideId ?? id, axis, offset: to.offset }
    : null
  if (!source) {
    if (!to || !guide) return { ops: [], label: '' }
    return { ops: [setGuides(to.ownerId, [...list(to.ownerId), guide])], label: 'Add guide' }
  }
  const from = list(source.ownerId)
  const rest = from.filter((g) => g.id !== source.guideId)
  if (!to || !guide) return { ops: [setGuides(source.ownerId, rest)], label: 'Remove guide' }
  if (to.ownerId === source.ownerId)
    return {
      ops: [
        setGuides(
          source.ownerId,
          from.map((g) => (g.id === source.guideId ? guide : g)),
        ),
      ],
      label: 'Move guide',
    }
  return {
    ops: [setGuides(source.ownerId, rest), setGuides(to.ownerId, [...list(to.ownerId), guide])],
    label: 'Move guide to frame',
  }
}

/** Snap lines for a layer whose parent is `parentId`: page guides, plus its top-level frame's own. */
export function guideSnapLines(
  owners: readonly GuideOwner[],
  pageId: string,
  parentId: string | null,
): SnapLine[] {
  const out: SnapLine[] = []
  for (const owner of owners) {
    // Frame guides snap only the layers in that frame (open-pencil explicit-targets.ts).
    if (owner.id !== pageId && owner.id !== parentId) continue
    for (const g of owner.guides) if (guideInside(owner, g)) out.push(guideLine(owner, g))
  }
  return out
}
