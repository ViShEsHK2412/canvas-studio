import { isAutoLayout } from '@canvas/codec'
import {
  boxCenter,
  type Camera,
  type Rect,
  round2,
  screenToWorld,
  toLocal,
  type Vec,
  visibleWorld,
} from '@canvas/geometry'
import { ASSET_MAX_BYTES, type CanvasNode, type Op } from '@canvas/schema'
import { asImageFile } from '../clipboard/format.ts'
import { describeFailure, type Services, type Tool, useUi } from '../state/app.ts'
import { containerUnder, slotIn } from './dropTarget.ts'
import { gestureLabel } from './gestures.ts'
import { measureNode } from './measure.ts'
import { editLocked } from './selection.ts'

/**
 * Insert tools (PLAN 2f): Frame (F), Rectangle (R), Text (T) drawn on the canvas, and images
 * dropped, pasted or picked from a file. New layers go into the container under the pointer (its
 * flow slot when it has auto layout); frames can also go on the page.
 */

/** A fresh node id (NodeId rules: lowercase hex, 16 chars). */
export function newNodeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export type DrawTool = Exclude<Tool, 'select' | 'hand'>

/** Where a new layer goes for a world point: a container (with a flow slot) or the page. */
export interface InsertTarget {
  parentId: string
  beforeId: string | null
  /** Parent box, to turn world points into the parent's coordinates (null = the page). */
  local: (p: Vec) => Vec
  flow: boolean
}

/**
 * The container under a world point in a live top-level frame (`frameId`), or the page when
 * `frameId` is null. Null when nothing can hold this kind of layer there.
 */
export function insertTarget(
  services: Services,
  pageId: string | null,
  frameId: string | null,
  world: Vec,
  type: CanvasNode['type'],
): InsertTarget | null {
  const { store, frames } = services
  if (!frameId) {
    if (!pageId || type !== 'frame') return null
    return { parentId: pageId, beforeId: null, local: (p) => p, flow: false }
  }
  const parentId = containerUnder(services, frameId, world, new Set())
  const parent = parentId ? store.get(parentId) : undefined
  if (!parentId || !parent || editLocked((id) => store.get(id), parentId)) return null
  const box = measureNode(store, frames, parentId)?.box
  if (!box) return null
  const flow = isAutoLayout(parent)
  return {
    parentId,
    beforeId: flow ? slotIn(services, parentId, world, new Set()).beforeId : null,
    local: (p) => toLocal(box, p),
    flow,
  }
}

const DEFAULTS: Record<DrawTool, { name: string; width: number; height: number }> = {
  frame: { name: 'Frame', width: 100, height: 100 },
  rect: { name: 'Rectangle', width: 100, height: 100 },
  ellipse: { name: 'Ellipse', width: 100, height: 100 },
  text: { name: 'Text', width: 0, height: 0 },
}

/**
 * The create op for a drawn layer. `rect` is in world space; a click (no drag) gets the default
 * size. Text with no drag hugs its content; dragged text gets a fixed width (FEEL.md §5).
 */
export function drawOp(
  services: Services,
  tool: DrawTool,
  target: InsertTarget,
  rect: { x: number; y: number; width: number; height: number },
  dragged: boolean,
): Op {
  const { store } = services
  const d = DEFAULTS[tool]
  const origin = target.local({ x: rect.x, y: rect.y })
  const width = dragged ? Math.max(1, rect.width) : d.width
  const height = dragged ? Math.max(1, rect.height) : d.height
  const pageLevel = store.get(target.parentId)?.type === 'page'
  const count = (store.get(target.parentId)?.children.length ?? 0) + 1
  const node: CanvasNode = {
    id: newNodeId(),
    type: tool,
    name: tool === 'frame' && pageLevel ? `Frame ${count}` : d.name,
    parentId: target.parentId,
    children: [],
  }
  if (!target.flow) {
    node.x = round2(origin.x)
    node.y = round2(origin.y)
  }
  if (tool === 'text') {
    node.text = { characters: '', runs: [] }
    node.width = dragged ? { mode: 'fixed', value: round2(width) } : { mode: 'hug' }
    node.height = { mode: 'hug' }
  } else {
    node.width = { mode: 'fixed', value: round2(width) }
    node.height = { mode: 'fixed', value: round2(height) }
    node.fills = [
      { type: 'solid', color: tool === 'frame' ? '#ffffff' : '#d9d9d9', opacity: 1, visible: true },
    ]
  }
  return { op: 'create', node, parentId: target.parentId, beforeId: target.beforeId }
}

// ---------------------------------------------------------------- text tool

/** tldraw text tool `Pointing`: a press becomes fixed-width text only after this long… */
export const TEXT_DRAG_MS = 150
/** …and this far sideways in screen px (tldraw: 6 × its 4 px drag distance, divided by zoom). */
export const TEXT_DRAG_PX = 24

/**
 * tldraw: a short or mostly vertical press with the Text tool is a click (auto-width text), so a
 * shaky click never makes a one-character-wide column. `dx` is in world units.
 */
export function isTextDrag(elapsedMs: number, dx: number, zoom: number): boolean {
  return elapsedMs >= TEXT_DRAG_MS && Math.abs(dx) >= TEXT_DRAG_PX / zoom
}

// ---------------------------------------------------------------- images

type Size = { width: number; height: number }

/** Our cap on the stored display size (long side). */
const MAX_SIDE = 1600
/** Gap between images dropped together (tldraw lays them out in a row; 20 px is ours, research 15 §6). */
export const IMAGE_GAP = 20
/** Excalidraw `insertImages`: an image first shows at most half the viewport height. */
const VIEW_SHARE = 0.5

/**
 * First display size: the natural size, never larger; at most 1600 px on the long side (ours) and
 * at most half the viewport height at the current zoom (Excalidraw), keeping the aspect ratio.
 */
export function imageDisplaySize(natural: Size, viewportHeight: number, zoom: number): Size {
  const w = Math.max(1, natural.width)
  const h = Math.max(1, natural.height)
  const maxHeight = viewportHeight > 0 && zoom > 0 ? (viewportHeight * VIEW_SHARE) / zoom : h
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h), maxHeight / h)
  return { width: Math.max(1, round2(w * scale)), height: Math.max(1, round2(h * scale)) }
}

/**
 * Top-left corners for images laid out in a row (tldraw `createShapesForAssets`: x += width, tops
 * aligned, the whole row centred on the point), `gap` apart.
 */
export function rowLayout(sizes: readonly Size[], center: Vec, gap = IMAGE_GAP): Vec[] {
  if (sizes.length === 0) return []
  const total = sizes.reduce((sum, s) => sum + s.width, 0) + gap * (sizes.length - 1)
  const tallest = Math.max(...sizes.map((s) => s.height))
  let x = center.x - total / 2
  const y = round2(center.y - tallest / 2)
  return sizes.map((s) => {
    const at = { x: round2(x), y }
    x += s.width + gap
    return at
  })
}

/**
 * Several images wrap into a grid (Excalidraw `insertImages` → `positionElementsOnGrid`: ⌈√n⌉
 * columns, each row centred on the point, the rows stacked and centred on it too). Each row is
 * tldraw's row above, and rows are `gap` apart as well. Up to 3 images this is a single row.
 */
export function gridLayout(sizes: readonly Size[], center: Vec, gap = IMAGE_GAP): Vec[] {
  if (sizes.length === 0) return []
  const columns = Math.ceil(Math.sqrt(sizes.length))
  const rows: Size[][] = []
  for (let i = 0; i < sizes.length; i += columns) rows.push(sizes.slice(i, i + columns))
  const heights = rows.map((row) => Math.max(...row.map((s) => s.height)))
  let top = center.y - (heights.reduce((sum, h) => sum + h, 0) + gap * (rows.length - 1)) / 2
  return rows.flatMap((row, i) => {
    const height = heights[i] as number
    const spots = rowLayout(row, { x: center.x, y: top + height / 2 }, gap)
    top += height + gap
    return spots
  })
}

/** The world rect around laid-out images. */
function layoutBounds(spots: readonly Vec[], sizes: readonly Size[]): Rect {
  const xs = spots.map((p) => p.x)
  const ys = spots.map((p) => p.y)
  const right = Math.max(...spots.map((p, i) => p.x + (sizes[i]?.width ?? 0)))
  const bottom = Math.max(...spots.map((p, i) => p.y + (sizes[i]?.height ?? 0)))
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: right - x, height: bottom - y }
}

/**
 * Excalidraw / tldraw bring an off-screen result into view. Ours pans only (zoom stays the
 * user's) and jumps (DESIGN §7: no camera animation). Null when `rect` is already fully visible.
 */
export function panToShow(camera: Camera, viewport: Size, rect: Rect): Camera | null {
  const view = visibleWorld(camera, viewport)
  const inside =
    rect.x >= view.x &&
    rect.y >= view.y &&
    rect.x + rect.width <= view.x + view.width &&
    rect.y + rect.height <= view.y + view.height
  if (inside || viewport.width <= 0 || viewport.height <= 0) return null
  return {
    ...camera,
    x: viewport.width / 2 - (rect.x + rect.width / 2) * camera.zoom,
    y: viewport.height / 2 - (rect.y + rect.height / 2) * camera.zoom,
  }
}

/** Upload one image file to the project's asset store; resolves to its asset name. */
export async function uploadImage(
  services: Services,
  file: Blob,
  signal?: AbortSignal,
): Promise<string> {
  const token = services.connection.token
  if (!token) throw new Error('offline')
  let response: Response
  try {
    response = await fetch('/api/assets', {
      method: 'POST',
      body: file,
      headers: { 'x-canvas-token': token },
      ...(signal ? { signal } : {}),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    // fetch only says "Failed to fetch": the server is down or the network dropped.
    throw new Error("The server can't be reached. Check that it's running, then try again.")
  }
  if (response.status === 400)
    throw new Error('This image file is empty. Export it again, then add it.')
  if (response.status === 413)
    throw new Error('This image is larger than 20 MB. Make it smaller, then add it again.')
  if (response.status === 415)
    throw new Error(
      'Only PNG, JPEG, GIF, WebP and AVIF images can be added. Convert it to one of these, then add it again.',
    )
  if (!response.ok) throw new Error('The image could not be saved. Try again.')
  return ((await response.json()) as { src: string }).src
}

async function naturalSize(file: Blob): Promise<Size> {
  try {
    const bitmap = await createImageBitmap(file)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size
  } catch {
    return { width: 200, height: 200 }
  }
}

const baseName = (name: string) =>
  name
    .replace(/\.[^.]+$/, '')
    .trim()
    .slice(0, 200) || 'Image'

/** Excalidraw shows a placeholder while uploading: an image layer with no picture, a neutral box. */
const PLACEHOLDER_FILL = { type: 'solid', color: '#808080', opacity: 0.16, visible: true } as const

const failureText = (error: unknown) =>
  error instanceof Error && error.message !== 'offline' && !('code' in error)
    ? error.message
    : describeFailure(error)

// ---- skipped files (better-writing: say what happened and how to fix it; plurals by Intl) ----

const PLURAL = new Intl.PluralRules('en')
const LIST = new Intl.ListFormat('en', { type: 'conjunction' })
const NAME_MAX = 40

/** File names differ at the end, so a long one is cut in the middle (break-ui: file names). */
const shortName = (name: string) => {
  const chars = Array.from(name)
  if (chars.length <= NAME_MAX) return name
  return `${chars.slice(0, 26).join('')}…${chars.slice(-(NAME_MAX - 27)).join('')}`
}

/** “a.png”, “a.png and b.png”, up to three names; past that, “5 files”. */
const fileList = (names: readonly string[]) =>
  names.length <= 3
    ? LIST.format(names.map((n) => `“${shortName(n)}”`))
    : `${names.length.toLocaleString('en')} files`

type SkipReason = 'unsupported' | 'empty' | 'big'
const SKIPPED: Record<SkipReason, Record<'one' | 'other', (list: string) => string>> = {
  unsupported: {
    one: (l) =>
      `${l} isn't a PNG, JPEG, GIF, WebP or AVIF image, so it wasn't added. Convert it to one of these, then add it again.`,
    other: (l) =>
      `${l} aren't PNG, JPEG, GIF, WebP or AVIF images, so they weren't added. Convert them to one of these, then add them again.`,
  },
  empty: {
    one: (l) => `${l} is empty, so it wasn't added. Export it again, then add it.`,
    other: (l) => `${l} are empty, so they weren't added. Export them again, then add them.`,
  },
  big: {
    one: (l) =>
      `${l} is larger than 20 MB, so it wasn't added. Make it smaller, then add it again.`,
    other: (l) =>
      `${l} are larger than 20 MB, so they weren't added. Make them smaller, then add them again.`,
  },
}

export function skippedMessage(reason: SkipReason, names: readonly string[]): string {
  const form = PLURAL.select(names.length) === 'one' ? 'one' : 'other'
  return SKIPPED[reason][form](fileList(names))
}

/** "1 of 3 images wasn't added." / "2 of 3 images weren't added." */
export function failedMessage(failed: number, total: number, reason: string): string {
  const verb = PLURAL.select(failed) === 'one' ? "wasn't" : "weren't"
  return `${failed.toLocaleString('en')} of ${total.toLocaleString('en')} images ${verb} added. ${reason}`
}

// ---- pending inserts (break 2f M4) ----

/** Inserts whose uploads are still running, newest last. */
const pendingInserts = new WeakMap<Services, { cancel: () => number }[]>()

/**
 * Undo while images upload cancels the newest pending insert instead of reaching past it into
 * history (Excalidraw: the upload placeholders are removed). Returns how many images it stopped
 * (0 = nothing was pending).
 */
export function cancelPendingInsert(services: Services): number {
  return pendingInserts.get(services)?.pop()?.cancel() ?? 0
}

/**
 * Add image files as image layers (drop, paste, file picker). A drop at `at` (world point) goes
 * into the frame under it, else into the selected frame if `at` is inside it, else into a new
 * top-level frame around it. With no point (paste, Place image) the selected frame takes them,
 * centred in it unless the view's centre is inside it (tldraw `putContentOntoCurrentPage`: no
 * point → centred in the selected container), else they go in the middle of the view. Images sit
 * in a grid centred on that point; placeholders show at once while the files upload. One undo step
 * for the whole batch; the new layers end up selected. Files that can't be added are skipped with
 * a toast saying why; the rest still go in.
 */
export async function insertImages(
  services: Services,
  files: readonly File[],
  at?: Vec,
  frameId: string | null = null,
): Promise<void> {
  const { store, connection, camera, viewport } = services
  const ui = useUi.getState()
  const offered = files.map((file) => ({ file, image: asImageFile(file) }))
  const unsupported = offered.filter((o) => !o.image).map((o) => o.file.name)
  let images = offered.flatMap((o) => (o.image ? [o.image] : []))
  if (images.length > 0 && connection.state.kind !== 'open') {
    ui.toast({
      level: 'info',
      message: "You're offline. Images can be added once the server is back.",
    })
    return
  }
  // Skip what can't be added and keep going with the rest (review 2f #1).
  const empty = images.filter((f) => f.size === 0).map((f) => f.name)
  const tooBig = images.filter((f) => f.size > ASSET_MAX_BYTES).map((f) => f.name)
  if (unsupported.length > 0)
    ui.toast({ level: 'error', message: skippedMessage('unsupported', unsupported) })
  if (empty.length > 0) ui.toast({ level: 'error', message: skippedMessage('empty', empty) })
  if (tooBig.length > 0) ui.toast({ level: 'error', message: skippedMessage('big', tooBig) })
  images = images.filter((f) => f.size > 0 && f.size <= ASSET_MAX_BYTES)
  if (images.length === 0) return

  const zoom = camera.camera.zoom
  const point =
    at ?? screenToWorld(camera.camera, { x: viewport.width / 2, y: viewport.height / 2 })
  const sizes = (await Promise.all(images.map(naturalSize))).map((s) =>
    imageDisplaySize(s, viewport.height, zoom),
  )

  // Where: the frame under the point, or the selected frame (or the selected layer's frame).
  let target: InsertTarget | null = null
  let center = point
  if (frameId) target = insertTarget(services, ui.pageId, frameId, point, 'image')
  const selected = ui.selectedId ? store.get(ui.selectedId) : undefined
  const selectedFrame =
    selected?.type === 'frame'
      ? selected
      : selected?.parentId
        ? store.get(selected.parentId)
        : undefined
  if (
    !target &&
    selectedFrame?.type === 'frame' &&
    !editLocked((i) => store.get(i), selectedFrame.id)
  ) {
    const box = measureNode(store, services.frames, selectedFrame.id)?.box
    const local = box ? toLocal(box, point) : null
    const inside =
      !!box &&
      !!local &&
      local.x >= 0 &&
      local.y >= 0 &&
      local.x <= box.width &&
      local.y <= box.height
    // Break 2f H1: a point outside the frame would put the images outside it, clipped away. With
    // no point they are centred in the frame (tldraw); a drop elsewhere goes on the page.
    if (box && (inside || !at)) {
      target = {
        parentId: selectedFrame.id,
        beforeId: null,
        local: (p) => toLocal(box, p),
        flow: isAutoLayout(selectedFrame),
      }
      if (!inside) center = boxCenter(box)
    }
  }
  if (!target && !ui.pageId) return
  const pageId = ui.pageId as string
  // Excalidraw / tldraw: centred on the point; several in a grid.
  const spots = gridLayout(sizes, center)

  const entries = images.map((file, i) => ({
    file,
    id: newNodeId(),
    frameId: target ? null : newNodeId(),
    name: baseName(file.name),
    size: sizes[i] as Size,
    spot: spots[i] as Vec,
  }))
  /** The ops for the entries; `src` null = the upload placeholder. */
  const build = (srcs: readonly (string | null | undefined)[]) => {
    const ops: Op[] = []
    const roots: string[] = []
    entries.forEach((entry, i) => {
      const src = srcs[i]
      if (src === undefined) return // failed upload: left out
      const image: CanvasNode = {
        id: entry.id,
        type: 'image',
        name: entry.name,
        parentId: null,
        children: [],
        width: { mode: 'fixed', value: entry.size.width },
        height: { mode: 'fixed', value: entry.size.height },
        ...(src ? { image: { src, fit: 'fill' as const } } : { fills: [{ ...PLACEHOLDER_FILL }] }),
      }
      if (target) {
        image.parentId = target.parentId
        if (!target.flow) {
          const local = target.local(entry.spot)
          image.x = round2(local.x)
          image.y = round2(local.y)
        }
        ops.push({
          op: 'create',
          node: image,
          parentId: target.parentId,
          beforeId: target.beforeId,
        })
        roots.push(entry.id)
        return
      }
      // Nothing to hold it: a new top-level frame the size of the picture.
      const frame: CanvasNode = {
        id: entry.frameId as string,
        type: 'frame',
        name: entry.name,
        parentId: pageId,
        children: [],
        x: entry.spot.x,
        y: entry.spot.y,
        width: { mode: 'fixed', value: entry.size.width },
        height: { mode: 'fixed', value: entry.size.height },
      }
      image.parentId = frame.id
      image.x = 0
      image.y = 0
      ops.push({ op: 'create', node: frame, parentId: pageId, beforeId: null })
      ops.push({ op: 'create', node: image, parentId: frame.id, beforeId: null })
      roots.push(frame.id)
    })
    return { ops, roots }
  }

  // Excalidraw: placeholders at once (only when no other preview is showing, so nothing else is
  // replaced). Pending, so they never block shortcuts as a gesture would.
  const ours = () => !store.gestureActive && entries.some((e) => store.get(e.id))
  if (!store.hasPreview && store.setPreview(build(entries.map(() => null)).ops))
    store.commitPending()
  // Excalidraw / tldraw: bring the result into view; instantly (DESIGN §7).
  if (!target?.flow && spots.length > 0) {
    const moved = panToShow(camera.camera, viewport, layoutBounds(spots, sizes))
    if (moved) camera.set(moved)
  }

  // Undo while uploading stops this insert (break 2f M4).
  const abort = new AbortController()
  const pending = {
    cancel: () => {
      abort.abort()
      if (ours()) store.clearPreview()
      return entries.length
    },
  }
  const list = pendingInserts.get(services) ?? []
  pendingInserts.set(services, [...list, pending])
  let results: PromiseSettledResult<string>[]
  try {
    results = await Promise.allSettled(
      entries.map((e) => uploadImage(services, e.file, abort.signal)),
    )
  } finally {
    const now = pendingInserts.get(services) ?? []
    pendingInserts.set(
      services,
      now.filter((p) => p !== pending),
    )
  }
  if (abort.signal.aborted) return
  const srcs = results.map((r) => (r.status === 'fulfilled' ? r.value : undefined))
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
  const { ops, roots } = build(srcs)
  if (failures.length > 0) {
    const reason = failureText(failures[0]?.reason)
    useUi.getState().toast({
      level: 'error',
      message: images.length === 1 ? reason : failedMessage(failures.length, images.length, reason),
    })
  }
  if (ops.length === 0) {
    if (ours()) store.clearPreview()
    return
  }
  // The placeholders turn into the pictures (and failed ones disappear) until the server replies.
  if (ours() && store.setPreview(ops)) store.commitPending()
  try {
    const names = entries.filter((_, i) => srcs[i] !== undefined).map((e) => e.name)
    await connection.run('document.apply', { ops, label: gestureLabel('Add', names) })
    if (!store.gestureActive) store.settlePending()
    useUi.getState().setSelection(roots)
  } catch (error) {
    if (ours()) store.clearPreview()
    useUi.getState().toast({ level: 'error', message: failureText(error) })
  }
}
