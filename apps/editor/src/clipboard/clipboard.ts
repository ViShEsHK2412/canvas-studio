import { isAutoLayout } from '@canvas/codec'
import { screenToWorld, toLocal, type Vec, visibleWorld } from '@canvas/geometry'
import { type CanvasNode, MAX_OPS_PER_TX, type Op } from '@canvas/schema'
import { useEffect } from 'react'
import { gestureLabel } from '../canvas/gestures.ts'
import { insertImages, newNodeId } from '../canvas/insert.ts'
import { contentFrame, measureNode, toContent } from '../canvas/measure.ts'
import { editLocked, lockedDeep } from '../canvas/selection.ts'
import { applyOps, duplicateFrame } from '../state/actions.ts'
import { type Services, useServices, useUi } from '../state/app.ts'
import { isTypingTarget } from '../ui/keys.ts'
import {
  CLIP_MIME,
  CLIP_WEB_MIME,
  type ClipboardPayload,
  type ClipData,
  clipToHtml,
  cloneOps,
  documentMeasure,
  type Measure,
  type Placement,
  planPaste,
  routePaste,
  serializeClip,
  textLayerName,
  topmostOf,
} from './format.ts'
import { centreInView, type DuplicateMemory, repeatOffset } from './placement.ts'

/**
 * Clipboard actions (PLAN 2f). Ctrl+C / X / V go through the browser's own copy, cut and paste
 * events (`useClipboard`): they carry the clipboard without a permission prompt. Copy also writes
 * our custom web format through the async Clipboard API where the browser supports it.
 */

const lookup = (services: Services) => (id: string) => services.store.get(id)

/** Positions measured from the live frames (exact for flow, hug and rotated layers). */
function liveMeasure(services: Services): Measure {
  const fallback = documentMeasure(lookup(services))
  return (id) => {
    const { store, frames } = services
    const box = measureNode(store, frames, id)?.box
    if (!box) return fallback(id)
    const parentId = store.get(id)?.parentId
    const parentBox = parentId ? measureNode(store, frames, parentId)?.box : undefined
    const local = parentBox ? toLocal(parentBox, box.origin) : box.origin
    return {
      x: local.x,
      y: local.y,
      worldX: box.origin.x,
      worldY: box.origin.y,
      width: box.width,
      height: box.height,
    }
  }
}

const viewportCenter = (services: Services): Vec =>
  screenToWorld(services.camera.camera, {
    x: services.viewport.width / 2,
    y: services.viewport.height / 2,
  })

function writeTransfer(data: DataTransfer, clip: ClipData, text: string) {
  data.setData('text/html', clipToHtml(clip, location.origin))
  data.setData('text/plain', text)
  data.setData(CLIP_MIME, JSON.stringify(clip))
}

/** Adds the custom web format (Chrome 104+). Best effort: the HTML already carries the JSON. */
async function writeAsync(clip: ClipData, text: string): Promise<boolean> {
  const Item = globalThis.ClipboardItem
  if (!Item || !navigator.clipboard?.write) return false
  const json = JSON.stringify(clip)
  const items: Record<string, Blob> = {
    'text/html': new Blob([clipToHtml(clip, location.origin)], { type: 'text/html' }),
    'text/plain': new Blob([text], { type: 'text/plain' }),
  }
  if (Item.supports?.(CLIP_WEB_MIME)) items[CLIP_WEB_MIME] = new Blob([json], { type: CLIP_MIME })
  try {
    await navigator.clipboard.write([new Item(items)])
    return true
  } catch {
    return false
  }
}

const plainText = (clip: ClipData) =>
  clip.nodes
    .filter((n) => n.type === 'text' && n.text?.characters)
    .map((n) => n.text?.characters)
    .join('\n') || clip.roots.map((r) => clip.nodes.find((n) => n.id === r.id)?.name).join('\n')

/**
 * Copy the selected layers. With a DataTransfer (copy/cut event) the data is set right away;
 * without one (a menu) the async Clipboard API writes it. False when nothing was copied.
 */
export function copyLayers(
  services: Services,
  ids: readonly string[],
  data?: DataTransfer | null,
): boolean {
  const clip = serializeClip(lookup(services), ids, liveMeasure(services))
  if (!clip) return false
  const text = plainText(clip)
  if (data) writeTransfer(data, clip, text)
  if (!data || globalThis.ClipboardItem?.supports?.(CLIP_WEB_MIME)) void writeAsync(clip, text)
  return true
}

export function copySelection(services: Services, data?: DataTransfer | null): boolean {
  return copyLayers(services, useUi.getState().selection, data)
}

/** Cut = copy + delete as one undo step. Locked layers stay (and aren't copied). */
export function cutSelection(services: Services, data?: DataTransfer | null): boolean {
  const get = lookup(services)
  const ui = useUi.getState()
  const all = topmostOf(get, ui.selection)
  const ids = all.filter((id) => !editLocked(get, id))
  if (ids.length === 0) {
    if (all.length > 0) ui.toast({ level: 'info', message: 'Unlock the layer to cut it.' })
    return all.length > 0
  }
  if (!copyLayers(services, ids, data)) return false
  const names = ids.map((id) => get(id)?.name ?? 'layer')
  const ops: Op[] = ids.map((id) => ({ op: 'delete', id }))
  void applyOps(services, ops, gestureLabel('Cut', names)).then((ok) => {
    if (!ok) return
    const now = useUi.getState()
    now.setSelection(now.selection.filter((id) => !ids.includes(id) && get(id)))
  })
  return true
}

/** Paste copied layers as one undo step, with fresh ids; the new layers end up selected. */
export async function pasteClip(services: Services, clip: ClipData): Promise<void> {
  const get = lookup(services)
  const ui = useUi.getState()
  // tldraw: layers pasted onto the page that wouldn't be in view are centred in the viewport.
  // Layers pasted into a frame keep their place in it (centring them could put them outside it).
  const placements = centreInView(
    clip,
    planPaste(get, clip, ui.selection, ui.pageId),
    (parentId) => (get(parentId)?.type === 'page' ? { x: 0, y: 0 } : null),
    visibleWorld(services.camera.camera, services.viewport),
  )
  const { ops, rootIds } = cloneOps(clip, placements, newNodeId)
  if (rootIds.length === 0) {
    ui.toast({ level: 'info', message: 'Select a frame to paste these layers into.' })
    return
  }
  const names = clip.roots
    .filter((_, i) => placements[i])
    .map((r) => {
      return clip.nodes.find((n) => n.id === r.id)?.name ?? 'layer'
    })
  if (await applyOps(services, ops, gestureLabel('Paste', names))) {
    useUi.getState().setSelection(rootIds)
    if (rootIds.length < clip.roots.length)
      ui.toast({
        level: 'info',
        message: 'Some layers need a frame to go in, so they were skipped.',
      })
  }
}

/** The last duplicate, for repeating its step (tldraw `duplicateProps`). */
let lastDuplicate: DuplicateMemory | null = null

const remember = (sourceIds: readonly string[], copyIds: readonly string[]) => {
  lastDuplicate = copyIds.length === sourceIds.length ? { sourceIds, copyIds } : null
}

/**
 * Duplicate (Ctrl+D): copies land right above their originals, in the same place. If the last
 * copies are selected and were moved, the new copies step by that same offset (tldraw
 * `duplicateProps`, Figma).
 */
export function duplicateSelection(services: Services): void {
  const get = lookup(services)
  const ui = useUi.getState()
  const ids = topmostOf(get, ui.selection).filter((id) => {
    const parentId = get(id)?.parentId
    return parentId && (get(parentId)?.type === 'page' || !editLocked(get, parentId))
  })
  if (ids.length === 0) return
  // tldraw duplicateProps: the copies of the last duplicate, moved by the user → repeat that step.
  const step = repeatOffset(lastDuplicate, ids, get)
  const topLevel = ids.every((id) => get(get(id)?.parentId ?? '')?.type === 'page')
  // A single top-level frame keeps the server's duplicate: placed to its right in empty space.
  if (ids.length === 1 && topLevel && !step) {
    const source = ids[0] as string
    void duplicateFrame(services, source).then((copy) => remember([source], copy ? [copy] : []))
    return
  }
  const clip = serializeClip(get, ids, liveMeasure(services))
  if (!clip) return
  // Several top-level frames step right by the group's width, so they don't cover the originals.
  const left = Math.min(...clip.roots.map((r) => r.worldX))
  const right = Math.max(...clip.roots.map((r) => r.worldX + r.width))
  const shift = step ?? { x: topLevel ? right - left + 40 : 0, y: 0 }
  const placements: Placement[] = clip.roots.map((root) => {
    const node = get(root.id) as CanvasNode
    const parent = get(node.parentId as string) as CanvasNode
    const siblings = parent.children
    return {
      parentId: parent.id,
      beforeId: siblings[siblings.indexOf(node.id) + 1] ?? null,
      ...(node.x === undefined ? {} : { x: node.x + shift.x }),
      ...(node.y === undefined ? {} : { y: node.y + shift.y }),
    }
  })
  const { ops, rootIds } = cloneOps(clip, placements, newNodeId)
  const names = ids.map((id) => get(id)?.name ?? 'layer')
  const sourceIds = clip.roots.map((r) => r.id)
  void applyOps(services, ops, gestureLabel('Duplicate', names)).then((ok) => {
    if (!ok) return
    remember(sourceIds, rootIds)
    useUi.getState().setSelection(rootIds)
  })
}

const TEXT_MAX = 100_000
/** Review 2f #3: say how to get a readable SVG in. */
const SVG_UNREADABLE =
  "That SVG couldn't be read. Copy it again from its source, or save it as a .svg file and drop it on the canvas."

const LONG_LINE = 60

/**
 * Pasted plain text becomes a text layer: in the selected frame (or the selected layer's parent),
 * else on the page inside a new frame around it (pages only hold frames).
 */
export async function pasteText(services: Services, raw: string): Promise<void> {
  const get = lookup(services)
  const ui = useUi.getState()
  let characters = raw.replace(/\r\n?/g, '\n')
  if (characters.length > TEXT_MAX) {
    characters = characters.slice(0, TEXT_MAX)
    ui.toast({ level: 'info', message: 'The text was shortened to 100,000 characters.' })
  }
  const lines = characters.split('\n')
  const longest = Math.max(...lines.map((l) => l.length))
  const wrap = longest > LONG_LINE
  const name = textLayerName(characters)
  const text: CanvasNode = {
    id: newNodeId(),
    type: 'text',
    name,
    parentId: null,
    children: [],
    text: { characters, runs: [] },
    width: wrap ? { mode: 'fixed', value: 400 } : { mode: 'hug' },
    height: { mode: 'hug' },
  }
  const center = viewportCenter(services)
  const selected = ui.selectedId ? get(ui.selectedId) : undefined
  let parentId: string | null | undefined =
    selected?.type === 'frame' ? selected.id : selected?.parentId
  // Never into a locked or hidden frame (break 2f L4), as for pasted layers.
  while (parentId && get(parentId)?.type !== 'page' && lockedDeep(get, parentId))
    parentId = get(parentId)?.parentId
  const parent = parentId ? get(parentId) : undefined
  const ops: Op[] = []
  let rootId = text.id
  if (parent && parent.type === 'frame') {
    text.parentId = parent.id
    if (!isAutoLayout(parent)) {
      const box = measureNode(services.store, services.frames, parent.id)?.box
      const local = box ? toLocal(box, center) : { x: 0, y: 0 }
      const clamp = (v: number, size: number) => Math.round(Math.max(0, Math.min(v, size - 20)))
      text.x = box ? clamp(local.x, box.width) : 0
      text.y = box ? clamp(local.y, box.height) : 0
    }
    ops.push({ op: 'create', node: text, parentId: parent.id, beforeId: null })
  } else {
    if (!ui.pageId) return
    // Pages only hold frames: a transparent frame roughly the size of the text, not clipping it.
    const width = wrap ? 400 : Math.max(20, Math.round(longest * 9))
    const height = Math.max(20, Math.round(lines.length * 20 * (wrap ? longest / 44 : 1)))
    const frame: CanvasNode = {
      id: newNodeId(),
      type: 'frame',
      name,
      parentId: ui.pageId,
      children: [],
      x: Math.round(center.x - width / 2),
      y: Math.round(center.y - height / 2),
      width: { mode: 'fixed', value: width },
      height: { mode: 'fixed', value: Math.min(height, 100_000) },
      clip: false,
    }
    text.parentId = frame.id
    text.x = 0
    text.y = 0
    ops.push({ op: 'create', node: frame, parentId: ui.pageId, beforeId: null })
    ops.push({ op: 'create', node: text, parentId: frame.id, beforeId: null })
    rootId = frame.id
  }
  if (await applyOps(services, ops, gestureLabel('Paste', [name])))
    useUi.getState().setSelection([rootId])
}

/**
 * SVG text becomes an image layer: drawn to a PNG first, since the asset store only takes raster
 * images (an SVG can carry script). Drawn through <img>, so scripts in it never run.
 */
export async function svgToPng(svg: string): Promise<File> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = Math.min(1, 4096 / Math.max(img.naturalWidth || 300, img.naturalHeight || 150))
    const width = Math.max(1, Math.round((img.naturalWidth || 300) * scale))
    const height = Math.max(1, Math.round((img.naturalHeight || 150) * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')?.drawImage(img, 0, 0, width, height)
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!png) throw new Error('SVG could not be drawn')
    return new File([png], 'SVG.png', { type: 'image/png' })
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function pasteImages(services: Services, files: File[]): Promise<void> {
  const ready: File[] = []
  for (const file of files) {
    if (file.type !== 'image/svg+xml') {
      ready.push(file)
      continue
    }
    try {
      ready.push(await svgToPng(await file.text()))
    } catch {
      useUi.getState().toast({ level: 'error', message: SVG_UNREADABLE })
    }
  }
  // No point: into the selected frame (centred in it) or the middle of the view (break 2f H1).
  if (ready.length) await insertImages(services, ready)
}

/**
 * Ctrl+Shift+V (tldraw, Excalidraw `IS_PLAIN_PASTE`): the shortcut marks the paste event that the
 * browser fires right after it as plain, so only its text/plain is used.
 */
let plainPasteAt = -Infinity
const PLAIN_PASTE_WINDOW_MS = 1000

export function requestPlainPaste(): void {
  plainPasteAt = performance.now()
}

/** Route a clipboard payload: our JSON → image files → SVG text → plain text. */
export async function pastePayload(
  services: Services,
  payload: ClipboardPayload,
  plain = false,
): Promise<boolean> {
  // tldraw: plain paste takes text/plain as a text layer; with no text it is a normal paste.
  if (plain && payload.text?.trim()) {
    await pasteText(services, payload.text)
    return true
  }
  const route = routePaste(payload)
  if (!route) return false
  switch (route.kind) {
    case 'nodes':
      await pasteClip(services, route.clip)
      break
    case 'too-big':
      useUi.getState().toast({
        level: 'error',
        message: `The clipboard holds ${route.count.toLocaleString('en')} layers, and up to ${MAX_OPS_PER_TX.toLocaleString('en')} can be pasted at once. Copy fewer layers, then paste again.`,
      })
      break
    case 'images':
      await pasteImages(services, route.files)
      break
    case 'svg':
      try {
        await pasteImages(services, [await svgToPng(route.svg)])
      } catch {
        useUi.getState().toast({ level: 'error', message: SVG_UNREADABLE })
      }
      break
    case 'text':
      await pasteText(services, route.text)
      break
  }
  return true
}

export function readTransfer(data: DataTransfer): ClipboardPayload {
  return {
    json: data.getData(CLIP_MIME) || undefined,
    html: data.getData('text/html') || undefined,
    files: Array.from(data.files),
    text: data.getData('text/plain') || undefined,
  }
}

/** Paste without a paste event (a menu): the async Clipboard API, which may ask for permission. */
export async function pasteFromClipboard(services: Services): Promise<void> {
  const payload: ClipboardPayload = { files: [] }
  try {
    for (const item of await navigator.clipboard.read()) {
      const read = async (type: string) => (await item.getType(type)).text()
      if (item.types.includes(CLIP_WEB_MIME)) payload.json ??= await read(CLIP_WEB_MIME)
      if (item.types.includes('text/html')) payload.html ??= await read('text/html')
      if (item.types.includes('text/plain')) payload.text ??= await read('text/plain')
      for (const type of item.types.filter((t) => t.startsWith('image/'))) {
        const blob = await item.getType(type)
        payload.files.push(new File([blob], `Image.${type.slice(6).replace('+xml', '')}`, { type }))
      }
    }
  } catch {
    useUi.getState().toast({
      level: 'info',
      message: "The clipboard can't be read here. Press Ctrl+V on the canvas instead.",
    })
    return
  }
  await pastePayload(services, payload)
}

/** Place image (Ctrl+Shift+K): pick files, then add them at the viewport centre. */
export function placeImages(services: Services): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/avif'
  input.multiple = true
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? [])
    if (files.length) void insertImages(services, files)
  })
  input.click()
}

/** The event is ours to handle: not typed text, not a dialog, not a text selection in a panel. */
function ownsEvent(e: ClipboardEvent, services: Services, copying: boolean): boolean {
  const active = document.activeElement
  if (isTypingTarget(e.target) || isTypingTarget(active)) return false
  if ((e.target as Element | null)?.closest?.('dialog[open]')) return false
  if (services.store.gestureActive) {
    e.preventDefault()
    return false
  }
  if (copying) {
    const selection = document.getSelection()
    if (selection && !selection.isCollapsed && selection.toString()) return false
  }
  return true
}

/** Handles the browser's copy, cut and paste events for layers (Ctrl+C / X / V and menus). */
export function useClipboard() {
  const services = useServices()
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      if (!ownsEvent(e, services, true) || !e.clipboardData) return
      const done =
        e.type === 'cut'
          ? cutSelection(services, e.clipboardData)
          : copySelection(services, e.clipboardData)
      if (done) e.preventDefault()
    }
    const onPaste = (e: ClipboardEvent) => {
      if (!ownsEvent(e, services, false) || !e.clipboardData) return
      const payload = readTransfer(e.clipboardData)
      const plain = performance.now() - plainPasteAt < PLAIN_PASTE_WINDOW_MS
      plainPasteAt = -Infinity
      e.preventDefault()
      void pastePayload(services, payload, plain)
    }
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCopy)
    document.addEventListener('paste', onPaste)
    return () => {
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCopy)
      document.removeEventListener('paste', onPaste)
    }
  }, [services])
}

/**
 * Paste here (the canvas context menu; research 15 §8 #3, tldraw / Figma): copied layers land
 * centred on the right-clicked point, inside `containerId` (the frame under it) or on the page;
 * images go to that point in its top-level frame `frameId`. Reads the clipboard with the async
 * API, which may ask for permission.
 */
export async function pasteAt(
  services: Services,
  world: Vec,
  target: { frameId: string | null; containerId: string | null },
): Promise<void> {
  const { containerId } = target
  const payload: ClipboardPayload = { files: [] }
  try {
    for (const item of await navigator.clipboard.read()) {
      const read = async (type: string) => (await item.getType(type)).text()
      if (item.types.includes(CLIP_WEB_MIME)) payload.json ??= await read(CLIP_WEB_MIME)
      if (item.types.includes('text/html')) payload.html ??= await read('text/html')
      if (item.types.includes('text/plain')) payload.text ??= await read('text/plain')
      for (const type of item.types.filter((t) => t.startsWith('image/'))) {
        const blob = await item.getType(type)
        payload.files.push(new File([blob], `Image.${type.slice(6).replace('+xml', '')}`, { type }))
      }
    }
  } catch {
    useUi.getState().toast({
      level: 'info',
      message: "The clipboard can't be read here. Press Ctrl+V on the canvas instead.",
    })
    return
  }
  const route = routePaste(payload)
  if (route?.kind === 'images') {
    await insertImages(services, route.files, world, target.frameId)
    return
  }
  if (route?.kind !== 'nodes') {
    await pastePayload(services, payload)
    return
  }
  const get = lookup(services)
  const clip = route.clip
  const ui = useUi.getState()
  const placements = planPaste(get, clip, containerId ? [containerId] : [], ui.pageId)
  // Centre the copied layers' bounds on the point, in each target's own axes.
  const left = Math.min(...clip.roots.map((r) => r.worldX))
  const top = Math.min(...clip.roots.map((r) => r.worldY))
  const right = Math.max(...clip.roots.map((r) => r.worldX + r.width))
  const bottom = Math.max(...clip.roots.map((r) => r.worldY + r.height))
  const d = { x: world.x - (left + right) / 2, y: world.y - (top + bottom) / 2 }
  clip.roots.forEach((root, i) => {
    const place = placements[i]
    if (!place || place.x === undefined || place.y === undefined) return
    const space = contentFrame(services.store, services.frames, place.parentId)
    if (!space) return
    const at = toContent(space, { x: root.worldX + d.x, y: root.worldY + d.y })
    place.x = Math.round(at.x * 100) / 100
    place.y = Math.round(at.y * 100) / 100
  })
  const { ops, rootIds } = cloneOps(clip, placements, newNodeId)
  if (rootIds.length === 0) {
    ui.toast({ level: 'info', message: 'Select a frame to paste these layers into.' })
    return
  }
  const names = clip.roots
    .filter((_, i) => placements[i])
    .map((r) => {
      return clip.nodes.find((n) => n.id === r.id)?.name ?? 'layer'
    })
  if (await applyOps(services, ops, gestureLabel('Paste', names)))
    useUi.getState().setSelection(rootIds)
}
