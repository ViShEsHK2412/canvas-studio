import { isAutoLayout } from '@canvas/codec'
import type { Rect, Vec } from '@canvas/geometry'
import type { Layout, Op } from '@canvas/schema'
import type { Services } from '../state/app.ts'
import { type ContentFrame, contentFrame, measureNode, toContent, toLinear } from './measure.ts'
import { editLocked } from './selection.ts'

/**
 * On-canvas spacing bands for a selected auto-layout frame (Figma's auto-layout padding / gap
 * handles; behaviour ported from Scootch `Boxes` + `gapBands` in `src/Scootch.jsx` and
 * `SpacingScrub` in `src/system/Spacing.tsx`, MIT). Padding bands sit inside the frame's edges,
 * gap bands between neighbouring children, each in the frame's own (possibly turned or mirrored)
 * axes. Dragging a band changes its value: snapped to the space scale, Ctrl for any whole px, Alt
 * for the opposite side too, Shift for all four sides (or both gaps); double-click clears it.
 */

/** Scootch `SPACE_SCALE`: the steps a drag snaps to until the project has space tokens (P4). */
export const SPACE_SCALE = [0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 120] as const

/** Scootch `GRAB`: a band is at least this many screen px, so a 0 side can be pulled out again. */
export const GRAB_PX = 6

/**
 * Below this many screen px on its shorter side the frame shows no bands (break 2g M5; Figma hides
 * the padding and gap handles on frames too small on screen to hold them). Otherwise six-px grabs
 * would cover most of a zoomed-out frame, and pressing it to move it or double-clicking to enter
 * a child would change its spacing instead.
 */
export const MIN_FRAME_PX = 40

/** Padding sides in the schema's order: top, right, bottom, left. */
export type Side = 0 | 1 | 2 | 3
const OPPOSITE: Record<Side, Side> = { 0: 2, 1: 3, 2: 0, 3: 1 }

export type BandKey = { kind: 'padding'; side: Side } | { kind: 'gap'; axis: 'column' | 'row' }

export interface Band {
  key: BandKey
  /** In the frame's content axes. */
  rect: Rect
  value: number
}

export interface Bands {
  id: string
  frame: ContentFrame
  layout: Layout
  bands: Band[]
  /** The children's layout boxes in content axes: a press on one is never a band (M5). */
  children: Rect[]
}

const padOf = (layout: Layout): [number, number, number, number] =>
  layout.padding ? [...layout.padding] : [0, 0, 0, 0]

/** Which layout prop holds the column or row gap (codec `layoutCss`: main axis = `gap`). */
export function gapProp(layout: Layout, axis: 'column' | 'row'): 'gap' | 'rowGap' {
  if (layout.mode === 'column') return axis === 'row' ? 'gap' : 'rowGap'
  return axis === 'column' ? 'gap' : 'rowGap'
}

/** The gap as rendered (codec: the cross gap falls back to the main gap when wrapping or in grid). */
export function gapValue(layout: Layout, axis: 'column' | 'row'): number {
  const prop = gapProp(layout, axis)
  if (prop === 'gap') return layout.gap ?? 0
  const main = layout.gap ?? 0
  return layout.rowGap ?? (layout.mode === 'grid' || layout.wrap ? main : 0)
}

/** The bands of `id` when it is an editable auto-layout frame shown on the canvas. */
export function spacingBands(services: Services, id: string, zoom: number): Bands | null {
  const { store, frames } = services
  const node = store.get(id)
  if (node?.type !== 'frame' || !isAutoLayout(node) || !node.layout) return null
  if (editLocked((i) => store.get(i), id)) return null
  const frame = contentFrame(store, frames, id)
  const m = measureNode(store, frames, id)
  if (!frame || !m) return null
  const { width: w, height: h } = m.box
  if (Math.min(w, h) * zoom < MIN_FRAME_PX) return null
  const grab = GRAB_PX / zoom
  const layout = node.layout
  const [t, r, b, l] = padOf(layout)
  const g = (v: number) => Math.max(v, grab)
  const bands: Band[] = [
    { key: { kind: 'padding', side: 0 }, rect: { x: 0, y: 0, width: w, height: g(t) }, value: t },
    {
      key: { kind: 'padding', side: 2 },
      rect: { x: 0, y: h - g(b), width: w, height: g(b) },
      value: b,
    },
    {
      key: { kind: 'padding', side: 3 },
      rect: { x: 0, y: t, width: g(l), height: Math.max(0, h - t - b) },
      value: l,
    },
    {
      key: { kind: 'padding', side: 1 },
      rect: { x: w - g(r), y: t, width: g(r), height: Math.max(0, h - t - b) },
      value: r,
    },
  ]
  const kids = childBoxes(services, id)
  bands.unshift(...gapBands(layout, kids.flow, { left: l, right: w - r }, grab))
  return { id, frame, layout, bands, children: kids.all }
}

/**
 * The children's layout boxes (offsetLeft/Top ignore transforms, like `slotIn`): `flow` are the
 * ones auto layout places, in layout order (for the gaps); `all` adds the absolute ones (for hits).
 */
function childBoxes(services: Services, id: string): { flow: Rect[]; all: Rect[] } {
  const { store, frames } = services
  const node = store.get(id)
  const frameId = store.doc.frameOf(id)
  const renderer = frameId ? frames.renderer(frameId) : null
  const parentEl = renderer?.element(id) ?? null
  const flow: Rect[] = []
  const all: Rect[] = []
  if (!node || !parentEl) return { flow, all }
  for (const childId of node.children) {
    const child = store.get(childId)
    if (!child || child.hidden) continue
    const el = renderer?.element(childId)
    if (!el || el.offsetParent !== parentEl || el.offsetWidth === 0 || el.offsetHeight === 0)
      continue
    const r = { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }
    all.push(r)
    if (child.position !== 'absolute') flow.push(r)
  }
  return { flow, all }
}

/**
 * Scootch `gapBands`: between neighbours on one line a column-gap band (the gap's own width,
 * centred in the space between them, so space-between's extra room isn't taken for gap), and one
 * row-gap band per line break across the content. Children in layout order, from their layout
 * boxes (offsetLeft/Top ignore transforms, like `slotIn`).
 */
export function gapBands(
  layout: Layout,
  kids: readonly Rect[],
  content: { left: number; right: number },
  grab: number,
): Band[] {
  const column = gapValue(layout, 'column')
  const row = gapValue(layout, 'row')
  const bands: Band[] = []
  const rows = new Set<number>()
  for (let i = 1; i < kids.length; i++) {
    const a = kids[i - 1] as Rect
    const c = kids[i] as Rect
    const sameLine =
      Math.min(a.y + a.height, c.y + c.height) - Math.max(a.y, c.y) > 0 && layout.mode !== 'column'
    if (sameLine) {
      const [from, to] =
        c.x >= a.x + a.width - 0.5
          ? [a.x + a.width, c.x]
          : a.x >= c.x + c.width - 0.5
            ? [c.x + c.width, a.x]
            : [null, null]
      if (from === null || to === null) continue
      const bw = Math.max(column, grab)
      const top = Math.min(a.y, c.y)
      const bottom = Math.max(a.y + a.height, c.y + c.height)
      bands.push({
        key: { kind: 'gap', axis: 'column' },
        rect: { x: (from + to) / 2 - bw / 2, y: top, width: bw, height: bottom - top },
        value: column,
      })
    } else {
      const [from, to] =
        c.y >= a.y + a.height - 0.5
          ? [a.y + a.height, c.y]
          : a.y >= c.y + c.height - 0.5
            ? [c.y + c.height, a.y]
            : [null, null]
      if (from === null || to === null) continue
      const mid = Math.round((from + to) / 2)
      if (rows.has(mid)) continue
      rows.add(mid)
      const bh = Math.max(row, grab)
      // A column layout's bands span the two children; a wrapped row's span the content.
      const left = layout.mode === 'column' ? Math.min(a.x, c.x) : content.left
      const right =
        layout.mode === 'column' ? Math.max(a.x + a.width, c.x + c.width) : content.right
      bands.push({
        key: { kind: 'gap', axis: 'row' },
        rect: { x: left, y: mid - bh / 2, width: Math.max(0, right - left), height: bh },
        value: row,
      })
    }
  }
  return bands
}

const inRect = (r: Rect, p: Vec) =>
  p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height

/**
 * The band under a world point (gaps first: they sit between children). A child wins over a band
 * whose grab area reaches over it (break 2g M5: pressing a child moves the frame, double-clicking
 * it enters it; Figma's spacing handles never sit on a child).
 */
export function bandAt(bands: Bands, world: Vec): Band | null {
  const p = toContent(bands.frame, world)
  if (bands.children.some((c) => inRect(c, p))) return null
  return bands.bands.find((b) => inRect(b.rect, p)) ?? null
}

/** Is a world point inside the frame's own box? */
export function insideFrame(bands: Bands, world: Vec, size: { width: number; height: number }) {
  return inRect({ x: 0, y: 0, ...size }, toContent(bands.frame, world))
}

const LAST_STEP = SPACE_SCALE[SPACE_SCALE.length - 1] as number

/**
 * Scootch `snap`: the nearest step of the scale. Past the last step, whole px (Scootch scrubs
 * through every px where it has no scale; break 2g M4: a 200 padding no longer drops to 120).
 * `from` is the value the drag started at: until the drag passes the step on either side of it,
 * an off-scale value stays as it is, so pressing a band never changes it (10 doesn't jump to 12).
 */
export function snapToScale(px: number, from?: number): number {
  if (px > LAST_STEP) return Math.round(px)
  if (from !== undefined) {
    const below = Math.max(...SPACE_SCALE.filter((v) => v <= from))
    const above = Math.min(...SPACE_SCALE.filter((v) => v >= from))
    if (px > below && px < above) return from
  }
  let best: number = SPACE_SCALE[0]
  for (const v of SPACE_SCALE) if (Math.abs(v - px) < Math.abs(best - px)) best = v
  return best
}

/**
 * A band's value after dragging by a world delta. Padding grows towards the content (Scootch: the
 * band's moving edge follows the pointer, inward), a column gap to the right, a row gap down; in
 * the frame's own axes. Ctrl (Scootch ⌘ / Ctrl) = any whole px, else the space scale.
 */
export function dragValue(band: Band, frame: ContentFrame, delta: Vec, free: boolean): number {
  const d = toLinear(frame.linear, delta)
  const along =
    band.key.kind === 'gap'
      ? band.key.axis === 'column'
        ? d.x
        : d.y
      : [d.y, -d.x, -d.y, d.x][band.key.side]
  const v = Math.max(0, band.value + (along ?? 0))
  return free ? Math.round(v) : snapToScale(v, band.value)
}

/** The layout update for a band set to `value`. Alt: the opposite side too; Shift: all sides / both gaps. */
export function bandOp(
  bands: Bands,
  band: Band,
  value: number,
  mods: { alt: boolean; shift: boolean },
): Op {
  const layout: Layout = { ...bands.layout }
  if (band.key.kind === 'padding') {
    const pad = padOf(layout)
    const sides: Side[] = mods.shift
      ? [0, 1, 2, 3]
      : mods.alt
        ? [band.key.side, OPPOSITE[band.key.side]]
        : [band.key.side]
    for (const s of sides) pad[s] = value
    layout.padding = pad
  } else {
    const axes = mods.shift ? (['column', 'row'] as const) : [band.key.axis]
    for (const axis of axes) layout[gapProp(layout, axis)] = value
  }
  return { op: 'update', id: bands.id, set: { layout } }
}

/** "Padding top", "Column gap": what a band is called in labels and the chip. */
export function bandName(band: Band): string {
  if (band.key.kind === 'gap') return band.key.axis === 'column' ? 'Column gap' : 'Row gap'
  return `Padding ${['top', 'right', 'bottom', 'left'][band.key.side]}`
}
