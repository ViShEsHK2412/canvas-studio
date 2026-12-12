import {
  type Box,
  boxQuad,
  type Camera,
  type GapGuide,
  type Guide,
  type LayoutGridShape,
  layoutGridLines,
  layoutGridSections,
  type Measure,
  quadBounds,
  type Rect,
  RULER_BADGE_EXCLUSION,
  RULER_BADGE_HEIGHT,
  RULER_BADGE_PADDING,
  RULER_BADGE_RADIUS,
  RULER_HIGHLIGHT_ALPHA,
  RULER_MAJOR_TICK,
  RULER_MINOR_TICK,
  RULER_SIZE,
  RULER_TEXT_BASELINE,
  rectToScreen,
  rulerEdgeLabel,
  rulerLabel,
  rulerTicks,
  type Size,
  screenToWorld,
  separatedBadgeCenters,
  type Vec,
  worldToScreen,
} from '@canvas/geometry'
import { EDGE_MIN, HANDLE_DRAWN, handleVisibility, TITLE_HEIGHT } from './interaction.ts'

export interface OverlayFrame {
  id: string
  name: string
  rect: Rect
}

export interface OverlayState {
  /** Frames whose names draw highlighted. */
  selectedFrames: ReadonlySet<string>
  /** World boxes. */
  selected: Box[]
  handles: Box | null
  showHandles: boolean
  hover: Box | null
  /** The auto-layout parent of the hovered node, drawn fainter. */
  hoverParent: Box | null
  chip: string | null
  guides: Guide[]
  gaps: GapGuide[]
  measures: Measure[]
  /** Screen rect. */
  marquee: Rect | null
  /** Auto-layout insertion bar (world points) and the container it drops into (2d). */
  dropBar: [Vec, Vec] | null
  dropTarget: Box | null
  /** Spacing bands of a selected auto-layout frame (world quads); the active one is stronger. */
  bands: { quad: Vec[]; active: boolean }[]
  /** The active band's name and value, by the band. */
  bandChip: { text: string; at: Vec } | null
  /** Shift+R rulers (research 20 §1), drawn last; null when they are off. */
  rulers: RulerState | null
  /** Ruler guides on screen (research 20 §2.4). */
  rulerGuides: OverlayGuide[]
  /** Frames' layout guides (research 20 §3.4): the frame's world box (unrotated) and its guides. */
  layoutGrids: { rect: Rect; grids: readonly OverlayGrid[] }[]
}

export type OverlayGrid = LayoutGridShape & { color: string; opacity: number; visible: boolean }

export interface OverlayGuide {
  axis: 'x' | 'y'
  /** Screen segment: across the viewport for a page guide, across its frame for a frame guide. */
  x1: number
  y1: number
  x2: number
  y2: number
  state: 'idle' | 'hovered' | 'selected'
  /** A frame guide being dragged also shows dashed across the viewport (open-pencil GUIDE_DASH). */
  extend: boolean
}

/** A value printed on a ruler at a screen position (a guide's position, research 20 §2.1). */
export interface RulerMark {
  axis: 'x' | 'y'
  /** The number shown (owner-relative). */
  value: number
  /** Screen position along the ruler. */
  at: number
  /** A chip (selected or dragged guide) or plain text (hovered guide). */
  chip: boolean
}

export interface RulerState {
  /** World point the rulers count from: the page, or the top-level frame holding the selection. */
  origin: Vec
  /** The selection's axis-aligned world bounds. */
  selection: Rect | null
  marks: RulerMark[]
}

export const EMPTY_OVERLAY: OverlayState = {
  selectedFrames: new Set(),
  selected: [],
  handles: null,
  showHandles: false,
  hover: null,
  hoverParent: null,
  chip: null,
  guides: [],
  gaps: [],
  measures: [],
  marquee: null,
  dropBar: null,
  dropTarget: null,
  bands: [],
  bandChip: null,
  rulers: null,
  rulerGuides: [],
  layoutGrids: [],
}

/** A world box in screen space. */
export function boxToScreen(camera: Camera, box: Box): Box {
  return {
    origin: worldToScreen(camera, box.origin),
    width: box.width * camera.zoom,
    height: box.height * camera.zoom,
    angle: box.angle,
  }
}

const TITLE_FONT = '500 12px "Inter Variable", Inter, system-ui, sans-serif'
/** Frame names start drawing once the frame is this wide on screen. */
export const MIN_TITLE_FRAME_WIDTH = 24

/** Token colours read once from the design system (DESIGN §3), with safe fallbacks. */
let tokens: {
  fg: string
  muted: string
  bg: string
  surface: string
  hairline: string
  faint: string
} | null = null
function colors() {
  if (!tokens) {
    const css = getComputedStyle(document.documentElement)
    const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
    tokens = {
      fg: read('--fg', '#fafafa'),
      muted: read('--fg-muted', '#a3a3a3'),
      bg: read('--bg-canvas', '#0a0a0a'),
      surface: read('--surface-1', '#171717'),
      hairline: read('--hairline', '#262626'),
      faint: read('--fg-faint', '#525252'),
    }
  }
  return tokens
}

let measureCtx: CanvasRenderingContext2D | null = null
const widths = new Map<string, number>()
/** Rendered width of a frame name in CSS px (cached). */
export function titleWidth(name: string): number {
  const cached = widths.get(name)
  if (cached !== undefined) return cached
  measureCtx ??= document.createElement('canvas').getContext('2d')
  if (!measureCtx) return name.length * 7
  measureCtx.font = TITLE_FONT
  const width = measureCtx.measureText(name).width
  if (widths.size > 2000) widths.clear()
  widths.set(name, width)
  return width
}

/** The clickable name band above a frame: as wide as the drawn text (+4), never wider than the frame. */
export function titleBand(screen: Rect, name: string): Rect | null {
  if (screen.width < MIN_TITLE_FRAME_WIDTH) return null
  return {
    x: screen.x,
    y: screen.y - TITLE_HEIGHT,
    width: Math.min(screen.width, titleWidth(name) + 4),
    height: TITLE_HEIGHT,
  }
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= max) lo = mid
    else hi = mid - 1
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : ''
}

/**
 * Selection blue (Figma's #0D99FF, the user's call over the monochrome overlay): a white or black
 * line disappears on frames of the same colour, the blue reads on both.
 */
export const SELECTION = '#0d99ff'

/** A crisp 1px blue outline of a screen rect (pixel-snapped). */
function blueRect(ctx: CanvasRenderingContext2D, r: Rect, alpha: number) {
  ctx.globalAlpha = alpha
  ctx.lineWidth = 1
  ctx.strokeStyle = SELECTION
  ctx.strokeRect(
    Math.round(r.x) - 0.5,
    Math.round(r.y) - 0.5,
    Math.round(r.width) + 1,
    Math.round(r.height) + 1,
  )
  ctx.globalAlpha = 1
}

/** Outline a screen box: axis-aligned boxes are pixel-snapped; rotated ones are drawn as a path. */
function strokeBox(ctx: CanvasRenderingContext2D, box: Box, alpha: number) {
  if (box.angle === 0) {
    blueRect(ctx, { x: box.origin.x, y: box.origin.y, width: box.width, height: box.height }, alpha)
    return
  }
  const [first, ...rest] = boxQuad(box)
  ctx.globalAlpha = alpha
  ctx.beginPath()
  ctx.moveTo(first.x, first.y)
  for (const p of rest) ctx.lineTo(p.x, p.y)
  ctx.closePath()
  ctx.strokeStyle = SELECTION
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.globalAlpha = 1
}

function drawHandles(ctx: CanvasRenderingContext2D, box: Box) {
  const local = { x: 0, y: 0, width: box.width, height: box.height }
  const show = handleVisibility(local)
  if (show === 'none') return
  const { width: w, height: h } = box
  const corners = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ]
  const edges = [
    [w / 2, 0],
    [w, h / 2],
    [w / 2, h],
    [0, h / 2],
  ]
  // Edge handles per axis, matching hitHandle: n/s need 40px of height, e/w 40px of width.
  const [n, e, s, west] = edges as [number[], number[], number[], number[]]
  const shown = [...(h >= EDGE_MIN ? [n, s] : []), ...(w >= EDGE_MIN ? [e, west] : [])]
  const points = [...corners, ...shown]
  const half = HANDLE_DRAWN / 2
  ctx.save()
  ctx.translate(box.origin.x, box.origin.y)
  ctx.rotate(box.angle)
  for (const [x, y] of points as [number, number][]) {
    const px = box.angle === 0 ? Math.round(box.origin.x + x - half) + 0.5 - box.origin.x : x - half
    const py = box.angle === 0 ? Math.round(box.origin.y + y - half) + 0.5 - box.origin.y : y - half
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(px, py, HANDLE_DRAWN, HANDLE_DRAWN)
    ctx.strokeStyle = SELECTION
    ctx.lineWidth = 1
    ctx.strokeRect(px, py, HANDLE_DRAWN, HANDLE_DRAWN)
  }
  ctx.restore()
}

const CHIP_FONT = '500 11px "Inter Variable", Inter, system-ui, sans-serif'

/** Chip for size, position, angle (selection blue) and distances (inverse white). */
function chip(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  top: number,
  view?: Size,
  tone: 'selection' | 'inverse' = 'inverse',
) {
  ctx.font = CHIP_FONT
  // Measured with every digit as 0 so the chip doesn't change width while numbers change.
  const w = Math.ceil(ctx.measureText(text.replace(/d/g, '0')).width) + 8
  const h = 16
  let x = Math.round(cx - w / 2)
  let y = Math.round(top)
  if (view) {
    x = Math.min(Math.max(4, x), view.width - w - 4)
    y = Math.min(Math.max(4, y), view.height - h - 4)
  }
  ctx.fillStyle = tone === 'selection' ? SELECTION : '#ffffff'
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 4)
  ctx.fill()
  ctx.fillStyle = tone === 'selection' ? '#ffffff' : '#0a0a0a'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5)
  ctx.textAlign = 'start'
}

const fmt = (v: number) => String(Math.round(v * 100) / 100)

/**
 * Snap guides and measurements share one look: a white 1px line over a black 3px line, so they read
 * on any design (the overlay canvas can't blend with the frames underneath, so no 'difference').
 */
function line(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
  const path = () => {
    ctx.beginPath()
    ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5)
    ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5)
  }
  path()
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'
  ctx.lineWidth = 3
  ctx.stroke()
  path()
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1
  ctx.stroke()
}

/** DESIGN §10 drop indicator: a 2px white line on a 4px black one, so it reads on any design. */
function bar(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
  ctx.save()
  ctx.lineCap = 'round'
  for (const [color, width] of [[SELECTION, 2]] as const) {
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  ctx.restore()
}

function cross(ctx: CanvasRenderingContext2D, p: Vec) {
  line(ctx, { x: p.x - 2, y: p.y - 2 }, { x: p.x + 2, y: p.y + 2 })
  line(ctx, { x: p.x + 2, y: p.y - 2 }, { x: p.x - 2, y: p.y + 2 })
}

function drawGuides(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  state: OverlayState,
  view: Size,
) {
  const at = (axis: 'x' | 'y', along: number, across: number) =>
    worldToScreen(camera, axis === 'x' ? { x: across, y: along } : { x: along, y: across })
  ctx.save()
  for (const g of state.guides) {
    // A guide on axis x is a vertical line at x = pos.
    line(ctx, at(g.axis, g.from, g.pos), at(g.axis, g.to, g.pos))
    for (const m of g.marks) cross(ctx, worldToScreen(camera, m))
  }
  for (const gap of state.gaps) {
    for (const seg of gap.segments) {
      const a = worldToScreen(
        camera,
        gap.axis === 'x' ? { x: seg.a, y: seg.c } : { x: seg.c, y: seg.a },
      )
      const b = worldToScreen(
        camera,
        gap.axis === 'x' ? { x: seg.b, y: seg.c } : { x: seg.c, y: seg.b },
      )
      line(ctx, a, b)
    }
  }
  for (const m of state.measures) {
    const a = worldToScreen(camera, m.axis === 'x' ? { x: m.a, y: m.c } : { x: m.c, y: m.a })
    const b = worldToScreen(camera, m.axis === 'x' ? { x: m.b, y: m.c } : { x: m.c, y: m.b })
    line(ctx, a, b)
  }
  ctx.restore()
  for (const gap of state.gaps) {
    for (const seg of gap.segments) {
      const mid = worldToScreen(
        camera,
        gap.axis === 'x'
          ? { x: (seg.a + seg.b) / 2, y: seg.c }
          : { x: seg.c, y: (seg.a + seg.b) / 2 },
      )
      chip(ctx, fmt(gap.size), mid.x, mid.y + 4, view)
    }
  }
  for (const m of state.measures) {
    const mid = worldToScreen(
      camera,
      m.axis === 'x' ? { x: (m.a + m.b) / 2, y: m.c } : { x: m.c, y: (m.a + m.b) / 2 },
    )
    chip(ctx, fmt(m.b - m.a), mid.x, mid.y + 4, view)
  }
}

/**
 * Ruler guides are Figma red (the user's call; open-pencil guides/draw.ts GUIDE_COLOR
 * 0.85, 0.29, 0.2): idle at 78%, hovered, selected and dragged at full strength.
 */
export const GUIDE_RED = 'rgb(217 74 51)'
export const GUIDE_IDLE_ALPHA = 0.78

/**
 * A ruler badge (open-pencil rulers.ts `drawRulerBadge`): h 14, padding 3, radius 2, centred on
 * `at` along its ruler; the left ruler's reads bottom to top.
 */
function rulerBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  at: number,
  axis: 'x' | 'y',
  fill: string,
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
  ctx.beginPath()
  ctx.roundRect(-w / 2, -h / 2, w, h, RULER_BADGE_RADIUS)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.fillText(text, -w / 2 + RULER_BADGE_PADDING, R * RULER_TEXT_BASELINE - R / 2)
  ctx.restore()
}

const RULER_FONT = '500 11px "Inter Variable", Inter, system-ui, sans-serif'

/** Badge width for a label, for parting the two edge badges (open-pencil `drawEdgeBadges`). */
const badgeWidth = (ctx: CanvasRenderingContext2D, text: string) =>
  ctx.measureText(text).width + RULER_BADGE_PADDING * 2

/**
 * Rulers on the top and left edges (research 20 §1, open-pencil rulers.ts `drawRulers`): 20px
 * overlaid on the canvas (it doesn't shrink), ticks every step / 5, labels on majors, the
 * selection's extent as a 30% band with its edge values in badges, and guide positions.
 */
function drawRulers(ctx: CanvasRenderingContext2D, size: Size, camera: Camera, state: RulerState) {
  const R = RULER_SIZE
  const { width: vw, height: vh } = size
  if (vw <= R || vh <= R) return
  const c = colors()
  ctx.save()
  ctx.font = RULER_FONT
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'start'
  ctx.fillStyle = c.surface
  ctx.fillRect(0, 0, vw, R)
  ctx.fillRect(0, R, R, vh - R)
  // The inner edge: a 1px hairline on the canvas side of each ruler.
  ctx.fillStyle = c.hairline
  ctx.fillRect(R - 1, R - 1, vw - R + 1, 1)
  ctx.fillRect(R - 1, R - 1, 1, vh - R + 1)

  const sel = state.selection
  const sx = sel
    ? [
        worldToScreen(camera, { x: sel.x, y: 0 }).x,
        worldToScreen(camera, { x: sel.x + sel.width, y: 0 }).x,
      ]
    : null
  const sy = sel
    ? [
        worldToScreen(camera, { x: 0, y: sel.y }).y,
        worldToScreen(camera, { x: 0, y: sel.y + sel.height }).y,
      ]
    : null
  const topLeft = screenToWorld(camera, { x: 0, y: 0 })
  const bottomRight = screenToWorld(camera, { x: vw, y: vh })

  for (const axis of ['x', 'y'] as const) {
    const edges = axis === 'x' ? sx : sy
    // Labels near a badge or a guide's value would collide with it (RULER_BADGE_EXCLUSION).
    const busy = [...(edges ?? []), ...state.marks.filter((m) => m.axis === axis).map((m) => m.at)]
    const length = axis === 'x' ? vw : vh
    const origin = axis === 'x' ? state.origin.x : state.origin.y
    const ticks = rulerTicks(
      camera.zoom,
      axis === 'x' ? topLeft.x : topLeft.y,
      axis === 'x' ? bottomRight.x : bottomRight.y,
      origin,
    )
    ctx.save()
    ctx.beginPath()
    if (axis === 'x') ctx.rect(R, 0, vw - R, R)
    else ctx.rect(0, R, R, vh - R)
    ctx.clip()
    ctx.fillStyle = c.faint
    for (const t of ticks) {
      const world = t.value + origin
      const at = axis === 'x' ? world * camera.zoom + camera.x : world * camera.zoom + camera.y
      if (at < R || at > length) continue
      const len = R * (t.major ? RULER_MAJOR_TICK : RULER_MINOR_TICK)
      const p = Math.round(at)
      if (axis === 'x') ctx.fillRect(p, R - len, 1, len)
      else ctx.fillRect(R - len, p, len, 1)
    }
    ctx.fillStyle = c.muted
    for (const t of ticks) {
      if (!t.major) continue
      const world = t.value + origin
      const at = axis === 'x' ? world * camera.zoom + camera.x : world * camera.zoom + camera.y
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

  // The selection's extent and its edge values (open-pencil `drawEdgeBadges`).
  if (sel && sx && sy) {
    ctx.save()
    ctx.globalAlpha = RULER_HIGHLIGHT_ALPHA
    ctx.fillStyle = SELECTION
    const x1 = Math.max(R, sx[0] as number)
    const y1 = Math.max(R, sy[0] as number)
    if ((sx[1] as number) > x1) ctx.fillRect(x1, 0, (sx[1] as number) - x1, R)
    if ((sy[1] as number) > y1) ctx.fillRect(0, y1, R, (sy[1] as number) - y1)
    ctx.restore()
    for (const axis of ['x', 'y'] as const) {
      const [a, b] = (axis === 'x' ? sx : sy) as [number, number]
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
      rulerBadge(ctx, labels[0], centers[0], axis, SELECTION)
      rulerBadge(ctx, labels[1], centers[1], axis, SELECTION)
      ctx.restore()
    }
  }

  // A hovered guide's value as red text; a selected or dragged one as a red chip
  // (open-pencil `drawGuideRulerPositions`, Penpot guides.cljs guide-pill).
  for (const m of state.marks) {
    const label = String(Math.round(m.value * 100) / 100 + 0)
    ctx.save()
    ctx.beginPath()
    if (m.axis === 'x') ctx.rect(R, 0, vw - R, R)
    else ctx.rect(0, R, R, vh - R)
    ctx.clip()
    if (m.chip) rulerBadge(ctx, label, m.at, m.axis, GUIDE_RED)
    else {
      ctx.fillStyle = GUIDE_RED
      const w = ctx.measureText(label).width
      if (m.axis === 'x') ctx.fillText(label, m.at - w / 2, R * RULER_TEXT_BASELINE)
      else {
        ctx.translate(R * RULER_TEXT_BASELINE, m.at + w / 2)
        ctx.rotate(-Math.PI / 2)
        ctx.fillText(label, 0, 0)
      }
    }
    ctx.restore()
  }

  // The corner square covers where the rulers cross.
  ctx.fillStyle = c.surface
  ctx.fillRect(0, 0, R - 1, R - 1)
  ctx.restore()
}

/**
 * Ruler guides (open-pencil guides/draw.ts `drawGuide`): a crisp 1px red line, 78% at rest, full
 * when hovered, selected or dragged; a dragged frame guide adds a [3, 4] dashed line across the view.
 */
function drawRulerGuides(ctx: CanvasRenderingContext2D, size: Size, guides: OverlayGuide[]) {
  ctx.save()
  ctx.fillStyle = GUIDE_RED
  ctx.strokeStyle = GUIDE_RED
  ctx.lineWidth = 1
  for (const g of guides) {
    ctx.globalAlpha = g.state === 'idle' ? GUIDE_IDLE_ALPHA : 1
    if (g.axis === 'x') {
      const x = Math.round(g.x1)
      ctx.fillRect(x, Math.min(g.y1, g.y2), 1, Math.abs(g.y2 - g.y1))
    } else {
      const y = Math.round(g.y1)
      ctx.fillRect(Math.min(g.x1, g.x2), y, Math.abs(g.x2 - g.x1), 1)
    }
    if (!g.extend) continue
    ctx.setLineDash([3, 4])
    ctx.beginPath()
    if (g.axis === 'x') {
      ctx.moveTo(Math.round(g.x1) + 0.5, 0)
      ctx.lineTo(Math.round(g.x1) + 0.5, size.height)
    } else {
      ctx.moveTo(0, Math.round(g.y1) + 0.5)
      ctx.lineTo(size.width, Math.round(g.y1) + 0.5)
    }
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.restore()
}

/**
 * Layout guides (research 20 §3.4; open-pencil layout-grids.ts `drawColumnGrid` / `drawRowGrid` /
 * `drawSquareGrid`): columns and rows fill their sections, a grid draws 1px lines, in the guide's
 * own colour and opacity (design data, so exempt from the monochrome overlay), clipped to the
 * frame. A grid finer than 2 screen px is skipped (its lines would merge).
 */
function drawLayoutGrids(
  ctx: CanvasRenderingContext2D,
  size: Size,
  camera: Camera,
  frames: OverlayState['layoutGrids'],
) {
  const z = camera.zoom
  for (const { rect, grids } of frames) {
    const r = rectToScreen(camera, rect)
    if (r.x > size.width || r.y > size.height || r.x + r.width < 0 || r.y + r.height < 0) continue
    ctx.save()
    ctx.beginPath()
    ctx.rect(r.x, r.y, r.width, r.height)
    ctx.clip()
    for (const g of grids) {
      if (!g.visible) continue
      ctx.globalAlpha = g.opacity
      ctx.fillStyle = g.color
      if (g.pattern === 'grid') {
        if (g.sectionSize * z < 2) continue
        for (const line of layoutGridLines(rect, g)) {
          if (line.pos >= (line.axis === 'x' ? rect.width : rect.height)) continue
          if (line.axis === 'x') ctx.fillRect(Math.round(r.x + line.pos * z), r.y, 1, r.height)
          else ctx.fillRect(r.x, Math.round(r.y + line.pos * z), r.width, 1)
        }
        continue
      }
      for (const sec of layoutGridSections(rect, g)) {
        if (sec.axis === 'x')
          ctx.fillRect(r.x + sec.start * z, r.y, (sec.end - sec.start) * z, r.height)
        else ctx.fillRect(r.x, r.y + sec.start * z, r.width, (sec.end - sec.start) * z)
      }
    }
    ctx.restore()
  }
}

/** Is a screen point on a ruler (or their corner)? */
export const onRuler = (p: Vec) => p.x < RULER_SIZE || p.y < RULER_SIZE

/** Draw frame names, hover and selection in screen space, crisp at any DPR. */
export function drawOverlay(
  canvas: HTMLCanvasElement,
  size: Size,
  camera: Camera,
  frames: OverlayFrame[],
  state: OverlayState,
) {
  const dpr = window.devicePixelRatio || 1
  const w = Math.round(size.width * dpr)
  const h = Math.round(size.height * dpr)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { muted } = colors()
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, size.width, size.height)
  ctx.font = TITLE_FONT
  ctx.textBaseline = 'bottom'

  for (const frame of frames) {
    const r = rectToScreen(camera, frame.rect)
    const offscreen =
      r.x > size.width ||
      r.y > size.height + TITLE_HEIGHT ||
      r.x + r.width < 0 ||
      r.y + r.height < -TITLE_HEIGHT
    if (offscreen || r.width < MIN_TITLE_FRAME_WIDTH) continue
    ctx.fillStyle = state.selectedFrames.has(frame.id) ? SELECTION : muted
    ctx.fillText(ellipsize(ctx, frame.name, r.width), Math.round(r.x), Math.round(r.y - 5))
  }

  drawLayoutGrids(ctx, size, camera, state.layoutGrids)

  // Spacing bands under the selection outline, in selection-blue tints (Scootch scrub bands; Figma
  // shows its padding / gap handles in its selection colour too).
  for (const band of state.bands) {
    const [first, ...rest] = band.quad.map((p) => worldToScreen(camera, p))
    if (!first) continue
    ctx.beginPath()
    ctx.moveTo(first.x, first.y)
    for (const p of rest) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.fillStyle = band.active ? 'rgb(13 153 255 / 32%)' : 'rgb(13 153 255 / 12%)'
    ctx.fill()
  }

  drawRulerGuides(ctx, size, state.rulerGuides)
  if (state.hoverParent) strokeBox(ctx, boxToScreen(camera, state.hoverParent), 0.25)
  if (state.hover) strokeBox(ctx, boxToScreen(camera, state.hover), 0.5)
  for (const box of state.selected) strokeBox(ctx, boxToScreen(camera, box), 1)
  if (state.handles) {
    const screen = boxToScreen(camera, state.handles)
    if (state.selected.length > 1) strokeBox(ctx, screen, 1)
    if (state.showHandles) drawHandles(ctx, screen)
    if (state.chip) {
      const bounds = quadBounds(boxQuad(screen))
      chip(
        ctx,
        state.chip,
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height + 8,
        size,
        'selection',
      )
    }
  }
  drawGuides(ctx, camera, state, size)
  if (state.bandChip) {
    const at = worldToScreen(camera, state.bandChip.at)
    chip(ctx, state.bandChip.text, at.x, at.y - 8, size, 'selection')
  }
  if (state.dropTarget) strokeBox(ctx, boxToScreen(camera, state.dropTarget), 1)
  if (state.dropBar)
    bar(ctx, worldToScreen(camera, state.dropBar[0]), worldToScreen(camera, state.dropBar[1]))
  if (state.marquee) {
    const m = state.marquee
    ctx.fillStyle = 'rgb(13 153 255 / 8%)'
    ctx.fillRect(m.x, m.y, m.width, m.height)
    blueRect(ctx, m, 1)
  }
  // Last, so frame names, chips and handles slide under them (research 20 §1.2).
  if (state.rulers) drawRulers(ctx, size, camera, state.rulers)
}
