/** A point or vector. */
export interface Vec {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

/**
 * screen = world * zoom + (x, y). `x`/`y` are where the world origin sits on screen, in CSS px.
 */
export interface Camera {
  x: number
  y: number
  zoom: number
}

/** docs/FEEL.md §1: 2% – 6400%. */
export const MIN_ZOOM = 0.02
export const MAX_ZOOM = 64

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

export function worldToScreen(camera: Camera, p: Vec): Vec {
  return { x: p.x * camera.zoom + camera.x, y: p.y * camera.zoom + camera.y }
}

export function screenToWorld(camera: Camera, p: Vec): Vec {
  return { x: (p.x - camera.x) / camera.zoom, y: (p.y - camera.y) / camera.zoom }
}

export function rectToScreen(camera: Camera, r: Rect): Rect {
  const p = worldToScreen(camera, r)
  return { x: p.x, y: p.y, width: r.width * camera.zoom, height: r.height * camera.zoom }
}

/** The world area visible in a viewport of `size` CSS px. */
export function visibleWorld(camera: Camera, size: Size): Rect {
  const topLeft = screenToWorld(camera, { x: 0, y: 0 })
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: size.width / camera.zoom,
    height: size.height / camera.zoom,
  }
}

export function pan(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x + dx, y: camera.y + dy }
}

/** Zoom by `factor`, keeping the world point under `screenPoint` fixed (zoom to cursor). */
export function zoomAt(camera: Camera, factor: number, screenPoint: Vec): Camera {
  const zoom = clampZoom(camera.zoom * factor)
  if (zoom === camera.zoom) return camera
  const world = screenToWorld(camera, screenPoint)
  return { zoom, x: screenPoint.x - world.x * zoom, y: screenPoint.y - world.y * zoom }
}

/** Set an absolute zoom around a screen point. */
export function zoomTo(camera: Camera, zoom: number, screenPoint: Vec): Camera {
  return zoomAt(camera, clampZoom(zoom) / camera.zoom, screenPoint)
}

/**
 * Keyboard zoom: the next power of two in the given direction (…, 50%, 100%, 200%, …),
 * so repeated presses always land on round numbers (FEEL.md §1).
 */
export function zoomStep(camera: Camera, direction: 1 | -1, center: Vec): Camera {
  const exponent = Math.log2(camera.zoom)
  const next = direction > 0 ? Math.floor(exponent + 1e-9) + 1 : Math.ceil(exponent - 1e-9) - 1
  return zoomTo(camera, 2 ** next, center)
}

/** Camera that fits `rect` in the viewport with `padding` CSS px around it, zoom ≤ `maxZoom`. */
export function fitRect(size: Size, rect: Rect, padding: number, maxZoom = MAX_ZOOM): Camera {
  const availableW = Math.max(1, size.width - padding * 2)
  const availableH = Math.max(1, size.height - padding * 2)
  const zoom = clampZoom(
    Math.min(
      availableW / Math.max(rect.width, 1e-6),
      availableH / Math.max(rect.height, 1e-6),
      maxZoom,
    ),
  )
  return {
    zoom,
    x: size.width / 2 - (rect.x + rect.width / 2) * zoom,
    y: size.height / 2 - (rect.y + rect.height / 2) * zoom,
  }
}

export function unionRects(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const r of rects) {
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.width)
    maxY = Math.max(maxY, r.y + r.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

export function containsPoint(r: Rect, p: Vec): boolean {
  return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height
}

/**
 * Sharpness trick (research 01, doop): while the camera settles, the world gets an integer CSS
 * `zoom: k` so frames re-raster at k× density, and a transform scales by zoom / k for the rest.
 * Below 100% no re-raster is needed (downscaling stays sharp).
 */
export function rasterScale(zoom: number): number {
  return zoom <= 1 ? 1 : Math.min(16, Math.ceil(zoom - 1e-9))
}
