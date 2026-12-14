import {
  type Camera,
  type Guide,
  type Rect,
  RULER_BADGE_EXCLUSION,
  RULER_BADGE_HEIGHT,
  RULER_BADGE_PADDING,
  RULER_MAJOR_TICK,
  RULER_MINOR_TICK,
  RULER_SIZE,
  RULER_TEXT_BASELINE,
  rulerEdgeLabel,
  rulerLabel,
  rulerTicks,
  separatedBadgeCenters,
} from '@canvas/geometry'
import { rulerGuideLabels, type Segment, spreadLabels } from './measure.ts'

/*
 * The canvas overlay: one 2D canvas over the objects, under the app chrome. It draws what belongs to
 * the canvas rather than to any object: rulers (Shift+R), ruler guides, the lines objects snap to,
 * Alt measurements, x-ray outlines and the spacing lint. Ported from the design editor's overlay
 * (legacy/apps/editor/src/canvas/overlay.ts, itself after open-pencil rulers.ts and guides/draw.ts,
 * MIT, Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors), restyled to DESIGN.md:
 * square corners, role colours, ruler guides in Figma red and measurements white on black.
 *
 * Everything arrives in stage pixels except `snaps` (canvas units), so the engine composes a frame
 * once per draw and nothing here knows about objects.
 */

export type Vec = { x: number; y: number }

export interface OverlayFrame {
  rulers: null | {
    /** Canvas point the rulers count from: the selected object's top-left, else 0,0. */
    origin: Vec
    /** The selection's extent in canvas units, with its edge values on the rulers. */
    selection: Rect | null
    /** The pointer, stage px: marked on both rules (align-ui). */
    cursor: Vec | null
    /** What is locked (the measured set, else the selection), stage px: shaded on the rules. */
    shaded: Rect[]
    /** Every guide's value, at its stage px (align-ui `rulerGuideLabels`). */
    labels: { axis: 'x' | 'y'; at: number; text: string }[]
  }
  /**
   * Ruler guides, stage px. Locked ones measure and are solid, loose ones dashed and dimmed, pinned
   * ones heavier; `live` (under the pointer or dragged) is full strength, `active` has end handles.
   */
  guides: {
    axis: 'x' | 'y'
    at: number
    locked: boolean
    pinned: boolean
    live: boolean
    active: boolean
  }[]
  /** The live guide's value, what it snapped to, and whether it is pinned. */
  guideChip: { axis: 'x' | 'y'; at: number; text: string } | null
  /** What a dragged object snapped to (canvas units). */
  snaps: Guide[]
  /** Distance lines, stage px (align-ui segments): labelled lines, dashed stubs, faded ones. */
  measures: Segment[]
  /** The element being measured to: dotted lines run from its edges across the stage. */
  edges: Rect | null
  /** X-ray: every element's box, stage px. */
  outlines: Rect[]
  /** Spacing lint bands, stage px. Off-scale ones carry their fix. */
  bands: { rect: Rect; kind: 'gap' | 'padding'; ok: boolean; label: string | null }[]
}

export const EMPTY_FRAME: OverlayFrame = {
  rulers: null,
  guides: [],
  guideChip: null,
  snaps: [],
  measures: [],
  edges: null,
  outlines: [],
  bands: [],
}

type Tokens = Record<
  | 'surface'
  | 'surfaceRaised'
  | 'base'
  | 'border'
  | 'tertiary'
  | 'disabled'
  | 'accent'
  | 'accentSolid'
  | 'accentFaint'
  | 'onAccent'
  | 'danger'
  | 'guide'
  | 'measure'
  | 'onMeasure'
  | 'font',
  string
>
let tokens: Tokens | null = null
/** Every colour and the font come from the design system (DESIGN.md → theme.css); nothing is set here. */
function colors(): Tokens {
  if (tokens) return tokens
  const css = getComputedStyle(document.documentElement)
  const read = (name: string) => css.getPropertyValue(name).trim()
  tokens = {
    surface: read('--surface'),
    surfaceRaised: read('--surface-raised'),
    base: read('--surface-base'),
    border: read('--border'),
    tertiary: read('--content-tertiary'),
    disabled: read('--content-disabled'),
    accent: read('--accent'),
    accentSolid: read('--accent-solid'),
    accentFaint: read('--accent-faint'),
    onAccent: read('--content-on-accent'),
    danger: read('--danger'),
    guide: read('--guide'),
    measure: read('--measure'),
    onMeasure: read('--content-on-measure'),
    // text-tag: "sizes on the canvas" (DESIGN.md, Type).
    font: read('--text-tag'),
  }
  return tokens
}

export class Overlay {
  readonly el: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private raf = 0
  private frame: OverlayFrame = EMPTY_FRAME
  private width = 0
  private height = 0
  private readonly compose: () => { frame: OverlayFrame; cam: Camera }

  constructor(stage: HTMLElement, compose: () => { frame: OverlayFrame; cam: Camera }) {
    this.compose = compose
    this.el = document.createElement('canvas')
    this.el.className = 'overlay'
    this.el.setAttribute('aria-hidden', 'true')
    stage.append(this.el)
    this.ctx = this.el.getContext('2d') as CanvasRenderingContext2D
  }

  /** Redraw on the next frame. Cheap to call many times per frame. */
  invalidate() {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.draw()
    })
  }

  /** Stage-relative rects the overlay paints over, so a window capture never bakes it into a snapshot. */
  painted(): Rect[] {
    const f = this.frame
    const out: Rect[] = []
    const R = RULER_SIZE
    if (f.rulers)
      out.push(
        { x: 0, y: 0, width: this.width, height: R },
        { x: 0, y: 0, width: R, height: this.height },
      )
    for (const g of f.guides)
      out.push(
        g.axis === 'x'
          ? { x: g.at - 1, y: 0, width: 3, height: this.height }
          : { x: 0, y: g.at - 1, width: this.width, height: 3 },
      )
    const boxes = [...f.outlines, ...f.bands.map((b) => b.rect)]
    if (boxes.length) out.push(bounds(boxes))
    if (f.measures.length)
      out.push(
        bounds(f.measures.map((m) => grow(rectOf({ x: m.x1, y: m.y1 }, { x: m.x2, y: m.y2 }), 40))),
      )
    if (f.edges) out.push({ x: 0, y: 0, width: this.width, height: this.height })
    return out
  }

  private draw() {
    const { frame, cam } = this.compose()
    this.frame = frame
    const dpr = window.devicePixelRatio || 1
    const rect = this.el.getBoundingClientRect()
    const w = Math.round(rect.width)
    const h = Math.round(rect.height)
    if (this.el.width !== Math.round(w * dpr) || this.el.height !== Math.round(h * dpr)) {
      this.el.width = Math.round(w * dpr)
      this.el.height = Math.round(h * dpr)
    }
    this.width = w
    this.height = h
    const ctx = this.ctx
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const size = { width: w, height: h }
    drawOutlines(ctx, frame.outlines)
    drawBands(ctx, frame.bands, size)
    drawEdges(ctx, frame.edges, size)
    drawGuides(ctx, frame.guides, size)
    drawSnaps(ctx, frame.snaps, cam)
    drawMeasures(ctx, frame.measures, size)
    drawGuideChip(ctx, frame.guideChip, size)
    if (frame.rulers) drawRulers(ctx, size, cam, frame.rulers)
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.el.remove()
  }
}

const rectOf = (a: Vec, b: Vec): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(b.x - a.x),
  height: Math.abs(b.y - a.y),
})
const grow = (r: Rect, n: number): Rect => ({
  x: r.x - n,
  y: r.y - n,
  width: r.width + 2 * n,
  height: r.height + 2 * n,
})
function bounds(rects: Rect[]): Rect {
  let x0 = Number.POSITIVE_INFINITY
  let y0 = Number.POSITIVE_INFINITY
  let x1 = Number.NEGATIVE_INFINITY
  let y1 = Number.NEGATIVE_INFINITY
  for (const r of rects) {
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.width)
    y1 = Math.max(y1, r.y + r.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** Snap lines and measurements share one look: 1px in `measure` (DESIGN.md). */
function line(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
  ctx.beginPath()
  ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5)
  ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5)
  ctx.strokeStyle = colors().measure
  ctx.lineWidth = 1
  ctx.stroke()
}

/** A value chip: square, `content-on-accent` on `accent-solid` unless a fill and ink are given. */
function chip(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  view: { width: number; height: number },
  fill = colors().accentSolid,
  ink = colors().onAccent,
  /** 'start': `cx` is the chip's left edge instead of its centre. */
  anchor: 'center' | 'start' = 'center',
  /** Chips already drawn: one that would overlap them is skipped (its band or line still shows). */
  taken?: Rect[],
) {
  ctx.font = colors().font
  // Measured with every digit as 0 so the chip doesn't change width while the number changes.
  const w = Math.ceil(ctx.measureText(text.replace(/\d/g, '0')).width) + 8
  const hgt = 16
  const left = anchor === 'start' ? cx : cx - w / 2
  const x = Math.min(Math.max(4, Math.round(left)), view.width - w - 4)
  const y = Math.min(Math.max(4, Math.round(cy - hgt / 2)), view.height - hgt - 4)
  if (taken) {
    const b = { x: x - 2, y: y - 2, width: w + 4, height: hgt + 4 }
    const hit = (o: Rect) =>
      b.x < o.x + o.width && o.x < b.x + b.width && b.y < o.y + o.height && o.y < b.y + b.height
    if (taken.some(hit)) return
    taken.push(b)
  }
  ctx.fillStyle = fill
  ctx.fillRect(x, y, w, hgt)
  ctx.fillStyle = ink
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(text, x + w / 2, y + hgt / 2 + 0.5)
  ctx.textAlign = 'start'
  ctx.textBaseline = 'alphabetic'
}

const CAP = 5
/** How far back a measurement steps while another one is being asked about (align-ui). */
const FADED = 0.22
const CHIP_H = 16
/** Locked things shaded on the rules (align-ui). */
const LOCKED_ALPHA = 0.16
/** Labels keep this far from the stage's edge (align-ui). */
const EDGE = 12

function chipWidth(ctx: CanvasRenderingContext2D, text: string) {
  ctx.font = colors().font
  return Math.ceil(ctx.measureText(text.replace(/\d/g, '0')).width) + 8
}

/**
 * Distance lines with end caps, dashed extension stubs, then every label last: above a horizontal
 * line, beside a vertical one, nudged off each other so a number never sits under another.
 */
function drawMeasures(
  ctx: CanvasRenderingContext2D,
  segs: Segment[],
  view: { width: number; height: number },
) {
  if (!segs.length) return
  ctx.save()
  for (const seg of segs) {
    ctx.globalAlpha = seg.faded ? FADED : seg.extension ? 0.55 : 1
    ctx.setLineDash(seg.extension ? [3, 3] : [])
    line(ctx, { x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 })
    if (seg.extension) continue
    ctx.setLineDash([])
    for (const [x, y] of [
      [seg.x1, seg.y1],
      [seg.x2, seg.y2],
    ] as const)
      seg.axis === 'x'
        ? line(ctx, { x, y: y - CAP }, { x, y: y + CAP })
        : line(ctx, { x: x - CAP, y }, { x: x + CAP, y })
  }
  ctx.setLineDash([])
  const labelled = segs.filter((seg) => seg.label !== '')
  const wanted = labelled.map((seg) => {
    const mx = (seg.x1 + seg.x2) / 2
    const my = (seg.y1 + seg.y2) / 2
    const w = chipWidth(ctx, seg.label)
    // Clear of its own line (align-ui): above a horizontal one, beside a vertical one.
    return seg.axis === 'x'
      ? { x: mx - w / 2, y: my - 16 - CHIP_H / 2, w, h: CHIP_H, axis: seg.axis }
      : { x: mx + 26 - w / 2, y: my - CHIP_H / 2, w, h: CHIP_H, axis: seg.axis }
  })
  spreadLabels(wanted, { w: view.width, h: view.height }, EDGE).forEach((at, i) => {
    const seg = labelled[i] as Segment
    ctx.globalAlpha = seg.faded ? FADED : 1
    chip(
      ctx,
      seg.label,
      at.x,
      at.y + CHIP_H / 2,
      view,
      colors().measure,
      colors().onMeasure,
      'start',
    )
  })
  ctx.restore()
}

/** Dotted lines from each edge of the element being measured, across the stage (align-ui). */
function drawEdges(
  ctx: CanvasRenderingContext2D,
  r: Rect | null,
  view: { width: number; height: number },
) {
  if (!r) return
  ctx.save()
  ctx.globalAlpha = 0.7
  ctx.strokeStyle = colors().measure
  ctx.lineWidth = 1
  ctx.setLineDash([2, 2])
  ctx.beginPath()
  for (const x of [r.x, r.x + r.width]) {
    ctx.moveTo(Math.round(x) + 0.5, 0)
    ctx.lineTo(Math.round(x) + 0.5, view.height)
  }
  for (const y of [r.y, r.y + r.height]) {
    ctx.moveTo(0, Math.round(y) + 0.5)
    ctx.lineTo(view.width, Math.round(y) + 0.5)
  }
  ctx.stroke()
  ctx.restore()
}

function drawSnaps(ctx: CanvasRenderingContext2D, snaps: Guide[], cam: Camera) {
  const at = (axis: 'x' | 'y', along: number, across: number): Vec =>
    axis === 'x'
      ? { x: across * cam.zoom + cam.x, y: along * cam.zoom + cam.y }
      : { x: along * cam.zoom + cam.x, y: across * cam.zoom + cam.y }
  for (const g of snaps) {
    line(ctx, at(g.axis, g.from, g.pos), at(g.axis, g.to, g.pos))
    for (const m of g.marks) {
      const p = { x: m.x * cam.zoom + cam.x, y: m.y * cam.zoom + cam.y }
      line(ctx, { x: p.x - 2, y: p.y - 2 }, { x: p.x + 2, y: p.y + 2 })
      line(ctx, { x: p.x + 2, y: p.y - 2 }, { x: p.x - 2, y: p.y + 2 })
    }
  }
}

/**
 * Ruler guides (align-ui): a locked guide solid at full strength, a loose one dashed and dimmed, so
 * which ones are measuring reads at a glance without a second colour. A pinned one is heavier, and
 * the ones the arrow keys will move get handles at both ends.
 */
function drawGuides(
  ctx: CanvasRenderingContext2D,
  guides: OverlayFrame['guides'],
  view: { width: number; height: number },
) {
  if (!guides.length) return
  const c = colors()
  ctx.save()
  for (const g of guides) {
    const p = Math.round(g.at) + 0.5
    ctx.strokeStyle = c.guide
    ctx.globalAlpha = g.locked || g.live ? 1 : LOOSE_ALPHA
    ctx.lineWidth = g.pinned ? 2 : 1
    ctx.setLineDash(g.locked ? [] : [4, 4])
    ctx.beginPath()
    if (g.axis === 'x') {
      ctx.moveTo(p, 0)
      ctx.lineTo(p, view.height)
    } else {
      ctx.moveTo(0, p)
      ctx.lineTo(view.width, p)
    }
    ctx.stroke()
    if (!g.active) continue
    ctx.globalAlpha = 1
    ctx.lineWidth = 3
    ctx.setLineDash([])
    ctx.beginPath()
    if (g.axis === 'x') {
      ctx.moveTo(p, 0)
      ctx.lineTo(p, HANDLE)
      ctx.moveTo(p, view.height - HANDLE)
      ctx.lineTo(p, view.height)
    } else {
      ctx.moveTo(0, p)
      ctx.lineTo(HANDLE, p)
      ctx.moveTo(view.width - HANDLE, p)
      ctx.lineTo(view.width, p)
    }
    ctx.stroke()
  }
  ctx.restore()
}

/** A loose (unlocked) guide's strength (align-ui). */
const LOOSE_ALPHA = 0.55
/** End handles on a selected guide (align-ui `H`). */
const HANDLE = 7

/** The live guide's chip, beside it under the top rule or right of the left one (align-ui). */
function drawGuideChip(
  ctx: CanvasRenderingContext2D,
  g: OverlayFrame['guideChip'],
  view: { width: number; height: number },
) {
  if (!g) return
  const at = Math.round(g.at)
  chip(
    ctx,
    g.text,
    g.axis === 'x' ? at + 6 : 30,
    (g.axis === 'x' ? 30 : at + 6) + CHIP_H / 2,
    view,
    colors().guide,
    colors().onAccent,
    'start',
  )
}

function drawOutlines(ctx: CanvasRenderingContext2D, rects: Rect[]) {
  if (!rects.length) return
  ctx.save()
  ctx.strokeStyle = colors().accentFaint
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const r of rects)
    ctx.rect(
      Math.round(r.x) + 0.5,
      Math.round(r.y) + 0.5,
      Math.round(r.width) - 1,
      Math.round(r.height) - 1,
    )
  ctx.stroke()
  ctx.restore()
}

/**
 * Spacing lint (align-ui overlay `lint`): on-scale spacing a quiet wash in the guide colour with no
 * number; off-scale spacing hatched in the measurement colour with its fix. A label that would land
 * on one already drawn, or repeat the same fix nearby, is left out; the hatching still shows.
 */
function drawBands(
  ctx: CanvasRenderingContext2D,
  bands: OverlayFrame['bands'],
  view: { width: number; height: number },
) {
  if (!bands.length) return
  const c = colors()
  ctx.save()
  for (const b of bands) {
    const { x, y, width: w, height: h } = b.rect
    if (x + w < 0 || y + h < 0 || x > view.width || y > view.height) continue
    ctx.fillStyle = b.ok ? c.guide : c.measure
    ctx.globalAlpha = b.ok ? 0.18 : 0.16
    ctx.fillRect(x, y, w, h)
    if (b.ok) continue
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    ctx.globalAlpha = 0.6
    ctx.strokeStyle = c.measure
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let k = -h; k < w; k += 5) {
      ctx.moveTo(x + k, y + h)
      ctx.lineTo(x + k + h, y)
    }
    ctx.stroke()
    ctx.restore()
  }
  ctx.restore()
  const taken: Rect[] = []
  const said: { text: string; x: number; y: number }[] = []
  let shown = 0
  for (const b of bands) {
    if (b.ok || !b.label || shown >= MAX_LINT_LABELS) continue
    const cx = b.rect.x + b.rect.width / 2
    const cy = b.rect.y + b.rect.height / 2
    if (cx < 0 || cy < 0 || cx > view.width || cy > view.height) continue
    const text = b.label
    if (said.some((p) => p.text === text && Math.abs(p.x - cx) < NEAR && Math.abs(p.y - cy) < NEAR))
      continue
    const before = taken.length
    chip(ctx, text, cx, cy, view, c.measure, c.onMeasure, 'center', taken)
    if (taken.length === before) continue
    said.push({ text, x: cx, y: cy })
    shown++
  }
}

/** A grid of cards repeats one mistake many times: a fix isn't said twice this near (align-ui). */
const NEAR = 180
const MAX_LINT_LABELS = 80

/** A ruler badge (open-pencil `drawRulerBadge`): square, centred on `at`; the left ruler's reads upward. */
function badge(
  ctx: CanvasRenderingContext2D,
  text: string,
  at: number,
  axis: 'x' | 'y',
  fill: string,
  ink: string,
) {
  const R = RULER_SIZE
  const h = RULER_BADGE_HEIGHT
  const w = ctx.measureText(text).width + RULER_BADGE_PADDING * 2
  ctx.save()
  if (axis === 'y') {
    ctx.translate(R / 2, at)
    ctx.rotate(-Math.PI / 2)
  } else ctx.translate(at, R / 2)
  ctx.fillStyle = fill
  ctx.fillRect(Math.round(-w / 2), -h / 2, Math.round(w), h)
  ctx.fillStyle = ink
  ctx.fillText(text, Math.round(-w / 2) + RULER_BADGE_PADDING, R * RULER_TEXT_BASELINE - R / 2)
  ctx.restore()
}

const badgeWidth = (ctx: CanvasRenderingContext2D, text: string) =>
  ctx.measureText(text).width + RULER_BADGE_PADDING * 2
/**
 * Rulers on the top and left edges (open-pencil `drawRulers`): 20px over the canvas, ticks every
 * step / 5, labels on majors, the selection as a band with its edge values, guide values in red.
 */
function drawRulers(
  ctx: CanvasRenderingContext2D,
  size: { width: number; height: number },
  cam: Camera,
  state: NonNullable<OverlayFrame['rulers']>,
) {
  const R = RULER_SIZE
  const { width: vw, height: vh } = size
  if (vw <= R || vh <= R) return
  const c = colors()
  const sx = (x: number) => x * cam.zoom + cam.x
  const sy = (y: number) => y * cam.zoom + cam.y
  ctx.save()
  ctx.font = colors().font
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'start'
  ctx.fillStyle = c.surface
  ctx.fillRect(0, 0, vw, R)
  ctx.fillRect(0, R, R, vh - R)
  ctx.fillStyle = c.border
  ctx.fillRect(R - 1, R - 1, vw - R + 1, 1)
  ctx.fillRect(R - 1, R - 1, 1, vh - R + 1)

  const sel = state.selection
  const ex = sel ? [sx(sel.x), sx(sel.x + sel.width)] : null
  const ey = sel ? [sy(sel.y), sy(sel.y + sel.height)] : null
  for (const axis of ['x', 'y'] as const) {
    const edges = axis === 'x' ? ex : ey
    const busy = [...(edges ?? []), ...state.labels.filter((m) => m.axis === axis).map((m) => m.at)]
    const length = axis === 'x' ? vw : vh
    const origin = axis === 'x' ? state.origin.x : state.origin.y
    const from = axis === 'x' ? -cam.x / cam.zoom : -cam.y / cam.zoom
    const ticks = rulerTicks(cam.zoom, from, from + length / cam.zoom, origin)
    ctx.save()
    ctx.beginPath()
    if (axis === 'x') ctx.rect(R, 0, vw - R, R)
    else ctx.rect(0, R, R, vh - R)
    ctx.clip()
    ctx.fillStyle = c.disabled
    for (const t of ticks) {
      const at = axis === 'x' ? sx(t.value + origin) : sy(t.value + origin)
      if (at < R || at > length) continue
      const len = R * (t.major ? RULER_MAJOR_TICK : RULER_MINOR_TICK)
      const p = Math.round(at)
      if (axis === 'x') ctx.fillRect(p, R - len, 1, len)
      else ctx.fillRect(R - len, p, len, 1)
    }
    ctx.fillStyle = c.tertiary
    for (const t of ticks) {
      if (!t.major) continue
      const at = axis === 'x' ? sx(t.value + origin) : sy(t.value + origin)
      if (at < R || at > length + 40) continue
      if (busy.some((b) => Math.abs(at - b) < RULER_BADGE_EXCLUSION)) continue
      if (axis === 'x')
        ctx.fillText(rulerLabel(t.value), Math.round(at) + 2, R * RULER_TEXT_BASELINE)
      else {
        ctx.save()
        ctx.translate(R * RULER_TEXT_BASELINE, Math.round(at) - 2)
        ctx.rotate(-Math.PI / 2)
        ctx.fillText(rulerLabel(t.value), 0, 0)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  // Shade what is locked, so it stays findable when it scrolls off; never the hovered one, which
  // would flash across the rule on every move (align-ui).
  ctx.save()
  ctx.globalAlpha = LOCKED_ALPHA
  ctx.fillStyle = c.accent
  for (const b of state.shaded) {
    const x1 = Math.max(R, b.x)
    const y1 = Math.max(R, b.y)
    if (b.x + b.width > x1) ctx.fillRect(Math.round(x1), 0, Math.round(b.x + b.width - x1), R)
    if (b.y + b.height > y1) ctx.fillRect(0, Math.round(y1), R, Math.round(b.y + b.height - y1))
  }
  ctx.restore()

  // The selection's edge badges, per axis: a guide chip that would sit on one is left out.
  const badges: Record<'x' | 'y', [number, number][]> = { x: [], y: [] }
  if (sel && ex && ey) {
    for (const axis of ['x', 'y'] as const) {
      const [a, b] = (axis === 'x' ? ex : ey) as [number, number]
      const o = axis === 'x' ? state.origin.x : state.origin.y
      const labels = [
        rulerEdgeLabel((axis === 'x' ? sel.x : sel.y) - o),
        rulerEdgeLabel((axis === 'x' ? sel.x + sel.width : sel.y + sel.height) - o),
      ] as const
      const centers = separatedBadgeCenters(
        [Math.max(R, a), b],
        [badgeWidth(ctx, labels[0]), badgeWidth(ctx, labels[1])],
      )
      ctx.save()
      ctx.beginPath()
      if (axis === 'x') ctx.rect(R, 0, vw - R, R)
      else ctx.rect(0, R, R, vh - R)
      ctx.clip()
      badge(ctx, labels[0], centers[0], axis, c.accentSolid, c.onAccent)
      badge(ctx, labels[1], centers[1], axis, c.accentSolid, c.onAccent)
      ctx.restore()
      labels.forEach((t, i) => {
        const half = badgeWidth(ctx, t) / 2
        badges[axis].push([(centers[i] as number) - half, (centers[i] as number) + half])
      })
    }
  }

  // Where the pointer is, on both rules (align-ui).
  if (state.cursor) {
    ctx.fillStyle = c.accent
    const px = Math.round(state.cursor.x)
    const py = Math.round(state.cursor.y)
    if (px >= R) ctx.fillRect(px, 0, 1, R)
    if (py >= R) ctx.fillRect(0, py, R, 1)
  }

  // Every guide marked on its rule, and what it says on a chip beside the mark (align-ui).
  ctx.fillStyle = c.guide
  for (const m of state.labels) {
    const p = Math.round(m.at)
    if (m.axis === 'x' && p >= R) ctx.fillRect(p - 1, 0, 2, R)
    if (m.axis === 'y' && p >= R) ctx.fillRect(0, p - 1, R, 2)
  }
  const chipH = 12
  for (const axis of ['x', 'y'] as const) {
    const spots = state.labels
      .filter((m) => m.axis === axis)
      .map((m) => ({
        at: Math.round(m.at),
        text: m.text,
        width: ctx.measureText(m.text).width + 6,
      }))
    for (const l of rulerGuideLabels(spots, R, axis === 'x' ? vw : vh)) {
      const w = ctx.measureText(l.text).width + 6
      if (badges[axis].some(([a, b]) => l.from < b + 2 && a - 2 < l.from + w)) continue
      ctx.save()
      if (axis === 'y') {
        ctx.translate(0, l.from + w)
        ctx.rotate(-Math.PI / 2)
      } else ctx.translate(l.from, 0)
      const top = (R - chipH) / 2
      ctx.fillStyle = c.guide
      ctx.fillRect(0, top, w, chipH)
      ctx.fillStyle = c.onAccent
      ctx.textBaseline = 'middle'
      ctx.fillText(l.text, 3, top + chipH / 2 + 0.5)
      ctx.restore()
    }
  }
  ctx.textBaseline = 'alphabetic'

  // The corner square covers where the rulers cross.
  ctx.fillStyle = c.surface
  ctx.fillRect(0, 0, R - 1, R - 1)
  ctx.restore()
}
