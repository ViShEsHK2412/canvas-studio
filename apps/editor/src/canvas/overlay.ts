import { type Camera, type Rect, rectToScreen, type Size } from '@canvas/geometry'
import { HANDLE_DRAWN, handleVisibility, TITLE_HEIGHT } from './interaction.ts'

export interface OverlayFrame {
  id: string
  name: string
  rect: Rect
}

export interface OverlayState {
  selectedId: string | null
  hoverId: string | null
  showHandles: boolean
}

const TITLE_FONT = '500 12px "Inter Variable", Inter, system-ui, sans-serif'
/** Frame names start drawing once the frame is this wide on screen. */
export const MIN_TITLE_FRAME_WIDTH = 24

/** Token colours read once from the design system (DESIGN §3), with safe fallbacks. */
let tokens: { fg: string; muted: string; bg: string } | null = null
function colors() {
  if (!tokens) {
    const css = getComputedStyle(document.documentElement)
    const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
    tokens = {
      fg: read('--fg', '#fafafa'),
      muted: read('--fg-muted', '#a3a3a3'),
      bg: read('--bg-canvas', '#0a0a0a'),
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

/** Monochrome overlay that reads on any design: white inner line + black outer line (DESIGN §10). */
function dualStroke(ctx: CanvasRenderingContext2D, r: Rect, alpha: number) {
  ctx.globalAlpha = alpha
  ctx.lineWidth = 1
  ctx.strokeStyle = '#000000'
  ctx.strokeRect(
    Math.round(r.x) - 1.5,
    Math.round(r.y) - 1.5,
    Math.round(r.width) + 3,
    Math.round(r.height) + 3,
  )
  ctx.strokeStyle = '#ffffff'
  ctx.strokeRect(
    Math.round(r.x) - 0.5,
    Math.round(r.y) - 0.5,
    Math.round(r.width) + 1,
    Math.round(r.height) + 1,
  )
  ctx.globalAlpha = 1
}

function drawHandles(ctx: CanvasRenderingContext2D, r: Rect) {
  const show = handleVisibility(r)
  if (show === 'none') return
  const half = HANDLE_DRAWN / 2
  const corners = [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x + r.width, r.y + r.height],
    [r.x, r.y + r.height],
  ]
  const edges = [
    [r.x + r.width / 2, r.y],
    [r.x + r.width, r.y + r.height / 2],
    [r.x + r.width / 2, r.y + r.height],
    [r.x, r.y + r.height / 2],
  ]
  const points = show === 'all' ? [...corners, ...edges] : corners
  for (const [x, y] of points as [number, number][]) {
    const px = Math.round(x - half) + 0.5
    const py = Math.round(y - half) + 0.5
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(px, py, HANDLE_DRAWN, HANDLE_DRAWN)
    ctx.strokeStyle = '#0a0a0a'
    ctx.lineWidth = 1
    ctx.strokeRect(px, py, HANDLE_DRAWN, HANDLE_DRAWN)
  }
}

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
  const { fg, muted } = colors()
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
    if (offscreen) continue
    const selected = frame.id === state.selectedId
    if (r.width >= MIN_TITLE_FRAME_WIDTH) {
      ctx.fillStyle = selected ? fg : muted
      ctx.fillText(ellipsize(ctx, frame.name, r.width), Math.round(r.x), Math.round(r.y - 5))
    }
    if (selected) {
      dualStroke(ctx, r, 1)
      if (state.showHandles) drawHandles(ctx, r)
    } else if (frame.id === state.hoverId) {
      dualStroke(ctx, r, 0.5)
    }
  }
}
