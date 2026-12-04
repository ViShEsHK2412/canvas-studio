import { type Camera, intersects, type Rect, rectToScreen, type Size } from './camera.ts'

/**
 * Level of detail for frames (PLAN Phase 1, research 01). Same-origin frames share the editor's
 * main thread and Chrome does not throttle them off-screen, so only a few may be live.
 *
 *   live        real iframe, rendered and patched
 *   parked      iframe kept but hidden (was live recently; comes back instantly)
 *   placeholder a rectangle with the frame's fill and name
 */
export type FrameTier = 'live' | 'parked' | 'placeholder'

export interface LodOptions {
  /** On-screen width a frame needs to become live … */
  enterWidth: number
  /** … and the smaller width it may shrink to before it stops being live (hysteresis). */
  stayWidth: number
  maxLive: number
  maxParked: number
  /** Extra screen px around the viewport counted as visible, so panning reveals ready frames. */
  margin: number
}

export const DEFAULT_LOD: LodOptions = {
  enterWidth: 240,
  stayWidth: 200,
  maxLive: 16,
  maxParked: 8,
  margin: 200,
}

export interface LodFrame {
  id: string
  rect: Rect
}

export interface LodState {
  live: ReadonlySet<string>
  /** Most recently parked last. */
  parked: readonly string[]
}

export const EMPTY_LOD: LodState = { live: new Set(), parked: [] }

/** Pure: decide each frame's tier for this camera, given the previous decision. */
export function computeLod(
  frames: readonly LodFrame[],
  camera: Camera,
  viewport: Size,
  previous: LodState,
  options: LodOptions = DEFAULT_LOD,
): LodState {
  const view: Rect = {
    x: -options.margin,
    y: -options.margin,
    width: viewport.width + options.margin * 2,
    height: viewport.height + options.margin * 2,
  }
  const cx = viewport.width / 2
  const cy = viewport.height / 2
  const candidates: { id: string; distance: number }[] = []
  for (const frame of frames) {
    const screen = rectToScreen(camera, frame.rect)
    if (!intersects(screen, view)) continue
    const needed = previous.live.has(frame.id) ? options.stayWidth : options.enterWidth
    if (screen.width < needed) continue
    const distance = Math.hypot(screen.x + screen.width / 2 - cx, screen.y + screen.height / 2 - cy)
    candidates.push({ id: frame.id, distance })
  }
  candidates.sort((a, b) => a.distance - b.distance)
  const live = new Set(candidates.slice(0, options.maxLive).map((c) => c.id))

  const existing = new Set(frames.map((f) => f.id))
  const parked = previous.parked.filter((id) => !live.has(id) && existing.has(id))
  for (const id of previous.live) {
    if (!live.has(id) && existing.has(id) && !parked.includes(id)) parked.push(id)
  }
  return { live, parked: parked.slice(-options.maxParked) }
}

export function tierOf(state: LodState, id: string): FrameTier {
  if (state.live.has(id)) return 'live'
  if (state.parked.includes(id)) return 'parked'
  return 'placeholder'
}
