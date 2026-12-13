// What a comment's pictures show (docs/planning/12-comment-captures.md). The app grabs the live window
// the moment a target is chosen (Stagewise: capturePage when the element is picked) and crops it here,
// so the picture is what the user saw: hover, scroll, typed text, unsaved CSS. Boxes are measured in
// the same frame as the grab, so the crop can't drift. A clean crop plus a marked context picture
// (Jam: crop + context; Set-of-Mark: numbered marks). Anything not fully on screen is left to the
// server, which re-renders it and says so.

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type ShotRole = 'crop' | 'context'

export interface Mark {
  rect: Rect
  label: string
}

export interface Shot {
  role: ShotRole
  /** Window CSS px. */
  rect: Rect
  marks: Mark[]
  /** Group crops: which of the target's objects it shows. */
  index?: number
}

export interface CapturePlan {
  shots: Shot[]
  /** Roles left to the server (box off screen). */
  missing: ShotRole[]
  /** The element is tiny on screen: ask the server for a sharper re-rendered crop too. */
  detail: boolean
}

export interface PlanInput {
  kind: 'element' | 'object' | 'objects'
  /** The comment's number, drawn in the element's chip. */
  n: number
  /** Element box, window CSS px (element comments). */
  element?: Rect
  /** Object boxes, window CSS px, in target order. */
  objects: Rect[]
  /** The uncovered canvas, window CSS px (a docked panel covers the rest). */
  viewport: View
}

export type View = { x?: number; y?: number; width: number; height: number }

export const CROP_PAD = 24
/** Room for the number chip outside the outline (16px chip + 2px line, at zoom ≥ 0.75). */
export const CONTEXT_PAD = 24
export const MAX_GROUP_CROPS = 4
/** An element whose long side is under this, or short side under DETAIL_THIN (CSS px on screen),
    is too small to read in a window grab. */
export const DETAIL_BELOW = 48
export const DETAIL_THIN = 12
/** Share of a box that must be on screen for a live picture of it. */
export const MIN_VISIBLE = 0.9
/** Long edge and area that Claude takes without resizing (vision docs: ~1.15 MP). */
export const MAX_EDGE = 1456
export const MAX_AREA = 1_150_000

const grow = (r: Rect, p: number): Rect => ({
  x: r.x - p,
  y: r.y - p,
  width: r.width + p * 2,
  height: r.height + p * 2,
})

const union = (rs: Rect[]): Rect => {
  const x = Math.min(...rs.map((r) => r.x))
  const y = Math.min(...rs.map((r) => r.y))
  const right = Math.max(...rs.map((r) => r.x + r.width))
  const bottom = Math.max(...rs.map((r) => r.y + r.height))
  return { x, y, width: right - x, height: bottom - y }
}

/** The part of `r` inside the viewport (zero size when outside). */
export function clip(r: Rect, vp: View): Rect {
  const x0 = vp.x ?? 0
  const y0 = vp.y ?? 0
  const x = Math.max(x0, r.x)
  const y = Math.max(y0, r.y)
  const right = Math.min(x0 + vp.width, r.x + r.width)
  const bottom = Math.min(y0 + vp.height, r.y + r.height)
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }
}

/** Share of `r` on screen. The padding may fall off the edge; the thing itself must not. */
const visible = (r: Rect, vp: View) => {
  const c = clip(r, vp)
  return r.width * r.height > 0 ? (c.width * c.height) / (r.width * r.height) : 0
}

export function planCaptures(input: PlanInput): CapturePlan {
  const { kind, n, element, objects, viewport: vp } = input
  const shots: Shot[] = []
  const missing: ShotRole[] = []
  // `subject` decides whether the shot is live; the padded box is what gets cropped (clipped).
  const add = (role: ShotRole, subject: Rect, pad: number, marks: Mark[], index?: number) => {
    if (visible(subject, vp) < MIN_VISIBLE) return void missing.push(role)
    shots.push({
      role,
      rect: clip(grow(subject, pad), vp),
      marks,
      ...(index === undefined ? {} : { index }),
    })
  }
  if (kind === 'element' && element) {
    add('crop', element, CROP_PAD, [])
    if (objects[0]) add('context', objects[0], CONTEXT_PAD, [{ rect: element, label: String(n) }])
    else missing.push('context')
  } else if (kind === 'object' && objects[0]) {
    add('context', objects[0], CONTEXT_PAD, [])
  } else if (kind === 'objects' && objects.length) {
    const marks = objects.map((rect, i) => ({ rect, label: String(i + 1) }))
    add('context', union(objects), CONTEXT_PAD, marks)
    objects.slice(0, MAX_GROUP_CROPS).forEach((o, i) => {
      add('crop', o, CONTEXT_PAD, [], i)
    })
  }
  const detail =
    kind === 'element' &&
    !!element &&
    (Math.max(element.width, element.height) < DETAIL_BELOW ||
      Math.min(element.width, element.height) < DETAIL_THIN)
  return { shots, missing: [...new Set(missing)], detail }
}

/** Output size: long edge ≤ MAX_EDGE and area ≤ MAX_AREA, never enlarged. */
export function fitEdge(width: number, height: number) {
  const scale = Math.min(
    1,
    MAX_EDGE / Math.max(width, height, 1),
    Math.sqrt(MAX_AREA / Math.max(width * height, 1)),
  )
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

export interface ShotImage {
  role: ShotRole
  index?: number
  /** Base64 JPEG. */
  data: string
  width: number
  height: number
}

const toBase64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/**
 * Crops each shot out of the window grab (`k` = image px per CSS px) and draws its marks: a 2px
 * accent outline round each marked box and its number in a chip off the outline's top-left corner,
 * like the comment on the canvas.
 */
export async function renderShots(
  image: ImageBitmap,
  k: number,
  shots: Shot[],
  colors: { accent: string; chip: string; onChip: string },
): Promise<ShotImage[]> {
  const out: ShotImage[] = []
  for (const shot of shots) {
    const src = { w: shot.rect.width * k, h: shot.rect.height * k }
    const size = fitEdge(src.w, src.h)
    const c = new OffscreenCanvas(size.width, size.height)
    const g = c.getContext('2d')
    if (!g || !size.width || !size.height) continue
    g.drawImage(
      image,
      shot.rect.x * k,
      shot.rect.y * k,
      src.w,
      src.h,
      0,
      0,
      size.width,
      size.height,
    )
    // CSS px inside this shot → output px.
    const s = k * size.scale
    const line = Math.max(2, Math.round(2 * s))
    const chip = Math.max(16, Math.round(16 * s))
    for (const m of shot.marks) {
      const x = (m.rect.x - shot.rect.x) * s
      const y = (m.rect.y - shot.rect.y) * s
      g.strokeStyle = colors.accent
      g.lineWidth = line
      g.strokeRect(x - line / 2, y - line / 2, m.rect.width * s + line, m.rect.height * s + line)
      g.font = `600 ${Math.round(chip * 0.7)}px system-ui, sans-serif`
      const w = Math.max(chip, g.measureText(m.label).width + chip * 0.5)
      // Off the top-left corner on the outside; inside the corner when that would leave the picture.
      const cx = x - w - line >= 0 ? x - w - line : x
      const cy = Math.max(0, y)
      g.fillStyle = colors.chip
      g.fillRect(cx, cy, w, chip)
      g.fillStyle = colors.onChip
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(m.label, cx + w / 2, cy + chip / 2 + 1)
    }
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
    out.push({
      role: shot.role,
      ...(shot.index === undefined ? {} : { index: shot.index }),
      data: await toBase64(blob),
      width: size.width,
      height: size.height,
    })
  }
  return out
}
