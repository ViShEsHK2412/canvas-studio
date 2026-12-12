import { cssFor, cssText, isAutoLayout } from '@canvas/codec'
import {
  ALLOWED_CHILDREN,
  CanvasNode,
  type CreateOp,
  MAX_OPS_PER_TX,
  type Sizing,
} from '@canvas/schema'
import { editLocked, lockedDeep } from '../canvas/selection.ts'

/**
 * What a copy puts on the clipboard (PLAN 2f): the copied layers as our own JSON, embedded in a
 * rendered HTML snippet (Figma's trick: HTML survives every clipboard and app) and, where the
 * browser allows it, as a custom format. Pure: no DOM, no services.
 */

export const CLIP_MIME = 'application/x-canvas-studio+json'
/** Async Clipboard API custom format (Chrome 104+): readable by other apps, never sanitized. */
export const CLIP_WEB_MIME = `web ${CLIP_MIME}`
const HTML_ATTR = 'data-canvas-studio'

type Lookup = (id: string) => CanvasNode | undefined

/** Where a copied top-level layer sat, measured at copy time (flow and hug layers have no x/y). */
export interface ClipRoot {
  id: string
  parentId: string | null
  /** Position in its parent. */
  x: number
  y: number
  /** Top-left in world space, to keep layers from different parents in place relative to each other. */
  worldX: number
  worldY: number
  width: number
  height: number
}

export interface ClipData {
  app: 'canvas-studio'
  v: 1
  roots: ClipRoot[]
  /** Every copied node, pre-order (each root then its subtree), with its original ids. */
  nodes: CanvasNode[]
}

export type Measure = (id: string) => Omit<ClipRoot, 'id' | 'parentId'> | null

/** The selection without layers inside other selected layers, and never a page. */
export function topmostOf(get: Lookup, ids: readonly string[]): string[] {
  const set = new Set(ids.filter((id) => get(id)?.type !== 'page'))
  return ids.filter((id) => {
    const node = get(id)
    if (!node || !set.has(id)) return false
    for (let p = node.parentId; p; p = get(p)?.parentId ?? null) if (set.has(p)) return false
    return true
  })
}

/** Sum of x/y up to the page: exact for absolute, unrotated layouts (the fallback measure). */
export function documentMeasure(get: Lookup): Measure {
  return (id) => {
    const node = get(id)
    if (!node) return null
    let worldX = 0
    let worldY = 0
    for (let cur: CanvasNode | undefined = node; cur && cur.type !== 'page'; ) {
      worldX += cur.x ?? 0
      worldY += cur.y ?? 0
      cur = cur.parentId ? get(cur.parentId) : undefined
    }
    return {
      x: node.x ?? 0,
      y: node.y ?? 0,
      worldX,
      worldY,
      width: node.width?.value ?? 100,
      height: node.height?.value ?? 100,
    }
  }
}

/** Copy the topmost selected layers and their subtrees. Null when there is nothing to copy. */
export function serializeClip(
  get: Lookup,
  ids: readonly string[],
  measure: Measure = documentMeasure(get),
): ClipData | null {
  const roots: ClipRoot[] = []
  const nodes: CanvasNode[] = []
  const walk = (id: string) => {
    const node = get(id)
    if (!node) return
    nodes.push(structuredClone(node))
    for (const child of node.children) walk(child)
  }
  for (const id of topmostOf(get, ids)) {
    const node = get(id) as CanvasNode
    const m = measure(id) ?? documentMeasure(get)(id)
    if (!m) continue
    roots.push({ id, parentId: node.parentId, ...m })
    walk(id)
  }
  if (roots.length === 0) return null
  return { app: 'canvas-studio', v: 1, roots, nodes }
}

// ---------------------------------------------------------------- encoding

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(base64: string): string {
  const binary = atob(base64)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * A rendered HTML snippet of the layers (what other apps paste), with the JSON on the wrapper as
 * base64 so no sanitizer or re-serialization can change it.
 */
export function clipToHtml(clip: ClipData, assetOrigin = ''): string {
  const byId = new Map(clip.nodes.map((n) => [n.id, n]))
  const minX = Math.min(...clip.roots.map((r) => r.worldX))
  const minY = Math.min(...clip.roots.map((r) => r.worldY))
  const maxX = Math.max(...clip.roots.map((r) => r.worldX + r.width))
  const maxY = Math.max(...clip.roots.map((r) => r.worldY + r.height))
  const render = (node: CanvasNode, parent: CanvasNode | undefined): string => {
    const style = escapeHtml(cssText(cssFor(node, parent)))
    let inner = ''
    if (node.type === 'text') inner = escapeHtml(node.text?.characters ?? '')
    else if (node.type === 'image' && node.image?.src && assetOrigin)
      inner = `<img src="${escapeHtml(`${assetOrigin}/assets/${node.image.src}`)}" alt="${escapeHtml(node.image.alt ?? '')}" style="display:block;width:100%;height:100%">`
    for (const id of node.children) {
      const child = byId.get(id)
      if (child) inner += render(child, node)
    }
    return `<div style="${style}">${inner}</div>`
  }
  const body = clip.roots
    .map((root) => {
      const node = byId.get(root.id)
      if (!node) return ''
      const placed: CanvasNode = {
        ...node,
        position: 'absolute',
        x: root.worldX - minX,
        y: root.worldY - minY,
        width: { mode: 'fixed', value: root.width },
        height: { mode: 'fixed', value: root.height },
      }
      return render(placed, undefined)
    })
    .join('')
  const size = `width: ${Math.round(maxX - minX)}px; height: ${Math.round(maxY - minY)}px`
  return `<meta charset="utf-8"><div ${HTML_ATTR}="v1:${toBase64(JSON.stringify(clip))}" style="position: relative; ${size}">${body}</div>`
}

/** The JSON text embedded by `clipToHtml`, if this HTML came from us. */
function clipJsonFromHtml(html: string): string | null {
  const match = new RegExp(`${HTML_ATTR}="v1:([A-Za-z0-9+/=]+)"`).exec(html)
  if (!match) return null
  try {
    return fromBase64(match[1] as string)
  } catch {
    return null
  }
}

/** The JSON embedded by `clipToHtml`, if this HTML came from us. */
export function clipFromHtml(html: string): ClipData | null {
  const json = clipJsonFromHtml(html)
  return json ? parseClip(json) : null
}

/** How many layers our clipboard JSON holds (0 = not ours). */
function clipNodeCount(json: string): number {
  try {
    const data = JSON.parse(json) as Partial<ClipData> | null
    return data?.app === 'canvas-studio' && Array.isArray(data.nodes) ? data.nodes.length : 0
  } catch {
    return 0
  }
}

/** Validates clipboard JSON: every node must pass the schema and hang off a root. */
export function parseClip(json: string): ClipData | null {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  const data = raw as Partial<ClipData> | null
  if (data?.app !== 'canvas-studio' || data.v !== 1) return null
  if (!Array.isArray(data.roots) || !Array.isArray(data.nodes)) return null
  if (data.nodes.length > MAX_OPS_PER_TX) return null
  const byId = new Map<string, CanvasNode>()
  for (const raw of data.nodes) {
    const parsed = CanvasNode.safeParse(raw)
    if (parsed.success && parsed.data.type !== 'page') byId.set(parsed.data.id, parsed.data)
  }
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  const roots: ClipRoot[] = []
  const nodes: CanvasNode[] = []
  const walk = (node: CanvasNode) => {
    nodes.push(node)
    for (const id of node.children) {
      const child = byId.get(id)
      if (child && child.parentId === node.id && ALLOWED_CHILDREN[node.type].includes(child.type))
        walk(child)
    }
  }
  for (const r of data.roots) {
    const node = byId.get(r?.id)
    if (!node || roots.some((x) => x.id === node.id)) continue
    if (![r.x, r.y, r.worldX, r.worldY, r.width, r.height].every(num)) continue
    roots.push({
      id: node.id,
      parentId: typeof r.parentId === 'string' ? r.parentId : null,
      x: r.x,
      y: r.y,
      worldX: r.worldX,
      worldY: r.worldY,
      width: Math.max(0, r.width),
      height: Math.max(0, r.height),
    })
    walk(node)
  }
  return roots.length > 0 ? { app: 'canvas-studio', v: 1, roots, nodes } : null
}

// ---------------------------------------------------------------- paste

/** Where one copied root goes. */
export interface Placement {
  parentId: string
  beforeId: string | null
  /** Omitted in an auto-layout flow (the layout places it). */
  x?: number
  y?: number
  width?: Sizing
  height?: Sizing
}

/** Paste offset when the copy would land exactly on its original (PLAN 2f). */
export const PASTE_OFFSET = 10

/**
 * Create ops for the copied subtrees with fresh ids. Each root goes where its placement says (null
 * skips it); children keep their order and props. Children a parent can't hold are dropped.
 */
export function cloneOps(
  clip: ClipData,
  placements: readonly (Placement | null)[],
  newId: () => string,
): { ops: CreateOp[]; rootIds: string[] } {
  const byId = new Map(clip.nodes.map((n) => [n.id, n]))
  const ops: CreateOp[] = []
  const rootIds: string[] = []
  const add = (node: CanvasNode, parentId: string, beforeId: string | null, place?: Placement) => {
    const id = newId()
    const copy: CanvasNode = { ...structuredClone(node), id, parentId, children: [] }
    if (place) {
      if (place.x === undefined) delete copy.x
      else copy.x = place.x
      if (place.y === undefined) delete copy.y
      else copy.y = place.y
      if (place.width) copy.width = place.width
      if (place.height) copy.height = place.height
    }
    ops.push({ op: 'create', node: copy, parentId, beforeId })
    for (const childId of node.children) {
      const child = byId.get(childId)
      if (child && ALLOWED_CHILDREN[node.type].includes(child.type)) add(child, id, null)
    }
    return id
  }
  clip.roots.forEach((root, i) => {
    const place = placements[i]
    const node = byId.get(root.id)
    if (!place || !node) return
    rootIds.push(add(node, place.parentId, place.beforeId, place))
  })
  return { ops, rootIds }
}

const round2 = (v: number) => Math.round(v * 100) / 100

/**
 * Where a paste goes (PLAN 2f): into the selected frame, else the selected layer's parent, else the
 * page. A frame being pasted over itself goes next to it instead. Roots the target can't hold go
 * back to their original parent when it still exists; otherwise they are skipped. Positions stay
 * relative to each other, offset by 10 px when the copy would cover the original.
 */
export function planPaste(
  get: Lookup,
  clip: ClipData,
  selection: readonly string[],
  pageId: string | null,
): (Placement | null)[] {
  const primary = selection.at(-1)
  const sources = new Set(clip.roots.map((r) => r.id))
  let targetId: string | null = pageId
  let afterId: string | null = null
  const node = primary ? get(primary) : undefined
  if (node && node.type !== 'page') {
    if (node.type === 'frame' && !sources.has(node.id)) targetId = node.id
    else {
      targetId = node.parentId
      afterId = node.id
    }
  }
  // Never into a locked or hidden layer (break 2f L4: a paste there can't be seen): walk up to
  // the first container that is editable and shown.
  while (targetId && get(targetId)?.type !== 'page' && lockedDeep(get, targetId)) {
    afterId = targetId
    targetId = get(targetId)?.parentId ?? null
  }
  const target = targetId ? get(targetId) : undefined
  const sameParent = clip.roots.every((r) => r.parentId === clip.roots[0]?.parentId)
  const minWorldX = Math.min(...clip.roots.map((r) => r.worldX))
  const minWorldY = Math.min(...clip.roots.map((r) => r.worldY))
  const minX = Math.min(...clip.roots.map((r) => r.x))
  const minY = Math.min(...clip.roots.map((r) => r.y))
  const byId = new Map(clip.nodes.map((n) => [n.id, n]))

  return clip.roots.map((root) => {
    const copied = byId.get(root.id) as CanvasNode
    let parent = target
    if (!parent || !ALLOWED_CHILDREN[parent.type].includes(copied.type)) {
      const original = root.parentId ? get(root.parentId) : undefined
      if (
        !original ||
        !ALLOWED_CHILDREN[original.type].includes(copied.type) ||
        editLocked(get, original.id)
      )
        return null
      parent = original
    }
    const siblings = parent.children
    const after = parent.id === target?.id && afterId ? siblings.indexOf(afterId) : -1
    const beforeId = after >= 0 ? (siblings[after + 1] ?? null) : null
    const flow = isAutoLayout(parent) && copied.position !== 'absolute'
    const place: Placement = { parentId: parent.id, beforeId }
    if (!flow) {
      let x = sameParent ? root.x : minX + root.worldX - minWorldX
      let y = sameParent ? root.y : minY + root.worldY - minWorldY
      if (parent.id === root.parentId && get(root.id)) {
        x += PASTE_OFFSET
        y += PASTE_OFFSET
      }
      place.x = round2(x)
      place.y = round2(y)
      // Outside a flow, Fill means "100% of the parent", and the page needs fixed sizes.
      for (const axis of ['width', 'height'] as const) {
        const size = copied[axis]
        const mode = size?.mode ?? (size?.value !== undefined ? 'fixed' : 'hug')
        if (mode === 'fill' || (parent.type === 'page' && mode !== 'fixed'))
          place[axis] = { ...size, mode: 'fixed', value: round2(root[axis]) }
      }
    }
    return place
  })
}

// ---------------------------------------------------------------- paste routing

/** What the clipboard holds, from a paste event or the async Clipboard API. */
export interface ClipboardPayload {
  /** Our custom format, if present. */
  json?: string | undefined
  html?: string | undefined
  files: File[]
  text?: string | undefined
}

export type PasteRoute =
  | { kind: 'nodes'; clip: ClipData }
  /** Our layers, but more than one transaction can create (`count` layers). */
  | { kind: 'too-big'; count: number }
  | { kind: 'images'; files: File[] }
  | { kind: 'svg'; svg: string }
  | { kind: 'text'; text: string }

const SVG_TEXT = /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i

/** Paste order (PLAN 2f): our JSON → image files → SVG text → plain text. */
export function routePaste(payload: ClipboardPayload): PasteRoute | null {
  for (const json of [payload.json, payload.html ? clipJsonFromHtml(payload.html) : null]) {
    if (!json) continue
    // Break 2f M1: ours but too big must stop here, never fall through to the plain text (the
    // root names) and paste something else.
    const count = clipNodeCount(json)
    if (count > MAX_OPS_PER_TX) return { kind: 'too-big', count }
    const clip = parseClip(json)
    if (clip) return { kind: 'nodes', clip }
  }
  const images = payload.files.flatMap((f) => asImageFile(f) ?? [])
  if (images.length > 0) return { kind: 'images', files: images }
  const text = payload.text?.replace(/\r\n?/g, '\n') ?? ''
  if (SVG_TEXT.test(text)) return { kind: 'svg', svg: text }
  if (text.trim()) return { kind: 'text', text }
  return null
}

/** Image types by extension, for files that arrive with no type (some apps, network drives). */
const TYPE_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
}

/**
 * The file as an image, or null when it isn't one. A file with no type gets one from its
 * extension (Excalidraw `data/blob.ts` `normalizeFile`: fill in a missing type from the name);
 * the server still checks the bytes. Break 2f L3.
 */
export function asImageFile(file: File): File | null {
  if (file.type.startsWith('image/')) return file
  if (file.type !== '') return null
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase()
  const type = ext ? TYPE_BY_EXT[ext] : undefined
  return type ? new File([file], file.name, { type, lastModified: file.lastModified }) : null
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point.
const UNSAFE_NAME = /[\u0000-\u001f\u007f‪-‮⁦-⁩]+/g

/** A text layer's name from its content: first line, single-spaced, at most 60 characters. */
export function textLayerName(text: string): string {
  const line = text.trim().split('\n')[0]?.replace(UNSAFE_NAME, ' ').replace(/\s+/g, ' ').trim()
  if (!line) return 'Text'
  // Cut by code point, so an emoji is never split in half.
  const chars = Array.from(line)
  return chars.length > 59 ? `${chars.slice(0, 58).join('').trimEnd()}…` : line
}
