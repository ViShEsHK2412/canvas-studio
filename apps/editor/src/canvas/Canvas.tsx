import { frameSize, inFlow, isAutoLayout, paintBackground } from '@canvas/codec'
import {
  type Box,
  type Camera,
  computeLod,
  createWheelSteps,
  detectWheelPlatform,
  EMPTY_LOD,
  fitRect,
  type LodState,
  measureBetween,
  pan,
  type Rect,
  RULER_SIZE,
  rasterScale,
  rectToScreen,
  round2,
  SNAP_THRESHOLD_PX,
  screenToWorld,
  snapRect,
  tierOf,
  unionRects,
  type Vec,
  visibleWorld,
  worldToScreen,
  zoomAt,
} from '@canvas/geometry'
import type { CanvasNode, Op } from '@canvas/schema'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { describeFailure, useNode, useServices, useUi } from '../state/app.ts'
import { SelectionContextMenu, setMenuPoint } from '../ui/ContextMenu.tsx'
import { editorFor } from '../ui/inspector/edit.ts'
import { isShortcutSurface, isTypingTarget } from '../ui/shortcuts.ts'
import { typeName } from '../ui/typeName.ts'
import { cameraActions, FIT_PADDING, frameRect, pageFrames } from './cameraActions.ts'
import s from './canvas.module.css'
import { constrainedChildren, constraintOps } from './constraints.ts'
import {
  containerUnder,
  edgeRedirect,
  liftOps,
  type Structure,
  sameOrder,
  slotIn,
} from './dropTarget.ts'
import { edgeSizing } from './edgeSizing.ts'
import { FRAME_SRCDOC, FrameRenderer } from './frameRenderer.ts'
import {
  boundsOf,
  centerOf,
  gestureLabel,
  marqueeHits,
  movable,
  moveOps,
  nodeStart,
  placeable,
  resizeOps,
  rotatable,
  rotateOps,
  selectionBox,
  snapTargets,
  toParent,
  topmost,
} from './gestures.ts'
import { applyGuideOps, setGuideOffset } from './guideActions.ts'
import {
  dragPosition,
  type GuideHit,
  type GuideOwner,
  guideOps,
  guideOwners,
  guideSegment,
  guideWorld,
  hitTestGuides,
  newGuideId,
  offsetIn,
  sameGuide,
} from './guides.ts'
import { type DrawTool, drawOp, insertImages, insertTarget, isTextDrag } from './insert.ts'
import {
  type BoxHit,
  DRAG_THRESHOLD,
  type Drag,
  handleCursor,
  hitBox,
  type NodeStart,
  ROTATE_CURSOR,
} from './interaction.ts'
import {
  contentFrame,
  deepestAt,
  fromContent,
  IDENTITY,
  isTopLevel,
  measureNode,
  parentLinear,
  toLinear,
} from './measure.ts'
import {
  boxToScreen,
  drawOverlay,
  EMPTY_OVERLAY,
  type OverlayGuide,
  type OverlayState,
  onRuler,
  type RulerMark,
  type RulerState,
  titleBand,
} from './overlay.ts'
import { reparentOps } from './reparent.ts'
import { editLocked, type PickMode, pathTo, pick, toggle } from './selection.ts'
import {
  type Band,
  type Bands,
  bandAt,
  bandName,
  bandOp,
  dragValue,
  insideFrame,
  spacingBands,
} from './spacing.ts'
import { duplicateInPlace } from './structure.ts'
import { Toolbar } from './Toolbar.tsx'

/** Above this many siblings the reflow jumps instead of sliding (FEEL.md §7 frame budget). */
const MAX_SLIDING = 200

/** FEEL.md §2: hover comes back this long after the camera stops. */
const HOVER_RESUME_MS = 64

const rectCorners = (r: { x: number; y: number; width: number; height: number }): Vec[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.width, y: r.y },
  { x: r.x + r.width, y: r.y + r.height },
  { x: r.x, y: r.y + r.height },
]
const sameBand = (a: Band, b: Band) =>
  JSON.stringify(a.key) === JSON.stringify(b.key) &&
  a.value === b.value &&
  JSON.stringify(a.rect) === JSON.stringify(b.rect)
const sameBandOrNull = (a: Band | null, b: Band | null) => a === b || (!!a && !!b && sameBand(a, b))

/** No rotation and no mirror: world axes. */
const isPlain = (l: { angle: number; sx: number; sy: number }) =>
  l.angle === 0 && l.sx === 1 && l.sy === 1

const inside = (r: { x: number; y: number; width: number; height: number }, p: Vec) =>
  p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height

interface Mods {
  shift: boolean
  alt: boolean
  ctrl: boolean
}
const modsOf = (e: {
  shiftKey: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
}): Mods => ({
  shift: e.shiftKey,
  alt: e.altKey,
  ctrl: e.ctrlKey || e.metaKey,
})

/**
 * The infinite canvas: camera, frames (live iframes or placeholders), and a screen-space overlay
 * for names, hover, selection, handles, snap guides and measurements. Camera moves style the world
 * element directly; React only re-renders when the set of frames or their detail level changes.
 * Every pointer event lands on the viewport (iframes ignore the pointer); hit-testing calls into
 * the frames' documents (PLAN 2a).
 */
export function Canvas({ pageId }: { pageId: string | null }) {
  const services = useServices()
  const { camera, store } = services
  const page = useNode(pageId)
  const frameIds = page?.children ?? []
  const tool = useUi((u) => u.tool)
  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const [lod, setLod] = useState<LodState>(EMPTY_LOD)
  const lodRef = useRef(lod)
  lodRef.current = lod
  const hover = useRef<string | null>(null)
  const pointer = useRef<Vec | null>(null)
  const mods = useRef<Mods>({ shift: false, alt: false, ctrl: false })
  const drag = useRef<Drag>({ kind: 'idle' })
  /** The selected auto-layout frame's spacing bands while the pointer is over it (Phase 2g). */
  const bandHover = useRef<{ bands: Bands; band: Band | null } | null>(null)
  /** The ruler guide under the pointer (research 20 §2.1). */
  const guideHover = useRef<GuideHit | null>(null)
  /** Double-click on a guide: its value in an input on the ruler (Penpot guides.cljs editing). */
  const [guideEdit, setGuideEdit] = useState<{
    ownerId: string
    guideId: string
    axis: 'x' | 'y'
    at: number
    value: string
  } | null>(null)
  /** When the current draw-tool press started (the text tool's drag threshold is timed). */
  const drawStartedAt = useRef(0)
  const before = useRef(new Map<string, CanvasNode>())
  const space = useRef(false)
  const scheduleRef = useRef<() => void>(() => {})
  const cancelRef = useRef<() => void>(() => {})
  const updateRef = useRef<() => void>(() => {})
  /** When Tab was last pressed: focus that follows it gets the canvas focus ring. */
  const lastTab = useRef(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') lastTab.current = performance.now()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // ---- camera → DOM (no React) ----
  useEffect(() => {
    const world = worldRef.current
    if (!world) return
    const apply = () => {
      const { x, y, zoom } = camera.camera
      // While moving: one GPU transform. Settled: integer CSS zoom so frames re-raster sharply.
      const k = camera.moving ? 1 : rasterScale(zoom)
      world.style.zoom = String(k)
      world.style.transform = `translate(${x / k}px, ${y / k}px) scale(${zoom / k})`
      world.dataset.moving = camera.moving ? 'true' : 'false'
    }
    apply()
    return camera.subscribe(apply)
  }, [camera])

  // ---- viewport size, shared with camera commands ----
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const measure = () => {
      services.viewport.width = viewport.clientWidth
      services.viewport.height = viewport.clientHeight
      scheduleRef.current()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [services])

  // ---- initial camera per page ----
  // Only when the page changes; later frame edits must not move the camera.
  // biome-ignore lint/correctness/useExhaustiveDependencies: services is read once per page on purpose.
  useLayoutEffect(() => {
    if (!pageId) return
    const viewport = viewportRef.current
    if (!viewport) return
    const saved = camera.recall(pageId)
    if (saved) camera.jump(saved)
    else {
      const bounds = unionRects(pageFrames(services, pageId).map(frameRect))
      const size = { width: viewport.clientWidth, height: viewport.clientHeight }
      camera.jump(
        bounds
          ? fitRect(size, bounds, FIT_PADDING, 1)
          : { x: size.width / 2, y: size.height / 2, zoom: 1 },
      )
    }
    return () => {
      services.nudge.flush()
      camera.remember(pageId)
    }
  }, [pageId, camera])

  const world = (p: Vec) => screenToWorld(camera.camera, p)
  const get = (id: string) => store.get(id)

  /** Topmost frame under a screen point: bodies first, then name bands (as wide as the name). */
  const frameAt = (p: Vec): { id: string; body: boolean } | null => {
    const frames = pageFrames(services, pageId)
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i] as CanvasNode
      if (inside(rectToScreen(camera.camera, frameRect(f)), p)) return { id: f.id, body: true }
    }
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i] as CanvasNode
      const band = titleBand(rectToScreen(camera.camera, frameRect(f)), f.name)
      if (band && inside(band, p)) return { id: f.id, body: false }
    }
    return null
  }

  /** What a click at `p` would select (FEEL.md §3: hover equals click). */
  const candidateAt = (
    p: Vec,
    mode: PickMode,
  ): { id: string | null; frameId: string | null; emptyFrameArea: boolean; live: boolean } => {
    const hit = frameAt(p)
    if (!hit) return { id: null, frameId: null, emptyFrameArea: false, live: false }
    const frame = get(hit.id)
    // Name band: the frame itself.
    if (!hit.body)
      return {
        id: frame && !frame.locked ? hit.id : null,
        frameId: hit.id,
        emptyFrameArea: false,
        live: false,
      }
    // A frame showing only its placeholder (zoomed far out, parked): the frame itself, but its body
    // still counts as empty area, so a drag there draws a selection box like a live frame's would
    // (it used to grab the frame and move it).
    if (!lodRef.current.live.has(hit.id))
      return {
        id: frame && !frame.locked ? hit.id : null,
        frameId: hit.id,
        emptyFrameArea: true,
        live: false,
      }
    services.frames.flushAll()
    const deepest = deepestAt(store, services.frames, hit.id, world(p))
    const path = pathTo(get, hit.id, deepest)
    const selection = useUi.getState().selection
    const id = pick(get, path.length ? path : [hit.id], selection, mode)
    return { id, frameId: hit.id, emptyFrameArea: path.length <= 1, live: true }
  }

  /** Can the current selection be resized / rotated by hand? */
  const selectionTools = (ids: readonly string[]) => {
    if (ids.length === 0) return { resize: false, rotate: false }
    if (ids.length === 1) {
      const node = get(ids[0] as string)
      return {
        resize: !!node && !editLocked(get, node.id),
        rotate: rotatable(services, ids[0] as string),
      }
    }
    const resize = ids.every((id) => {
      const m = measureNode(store, services.frames, id)
      const node = get(id)
      return (
        placeable(services, id) &&
        !!m &&
        m.box.angle === 0 &&
        !!node &&
        isPlain(parentLinear(store, node))
      )
    })
    return { resize, rotate: false }
  }

  /** The selection box in screen space and what's under the pointer on it. */
  const selectionHit = (p: Vec): BoxHit => {
    const ids = useUi.getState().selection
    const tools = selectionTools(ids)
    if (!tools.resize) return null
    const box = selectionBox(services, ids)
    return box ? hitBox(boxToScreen(camera.camera, box), p, tools.rotate) : null
  }

  // ---- level of detail + overlay, recomputed after camera / document / selection changes ----
  // The helpers above read only refs and stable services; they are recreated each render on purpose.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    let raf = 0
    let hoverTimer: ReturnType<typeof setTimeout> | null = null
    const run = () => {
      raf = 0
      const viewport = viewportRef.current
      const overlay = overlayRef.current
      if (!viewport || !overlay) return
      const size = { width: viewport.clientWidth, height: viewport.clientHeight }
      const frames = pageFrames(services, pageId)
      const next = computeLod(
        frames.map((f) => ({ id: f.id, rect: frameRect(f) })),
        camera.camera,
        size,
        lodRef.current,
      )
      if (!sameLod(next, lodRef.current)) {
        lodRef.current = next
        setLod(next)
      }
      drawOverlay(
        overlay,
        size,
        camera.camera,
        frames.map((f) => ({ id: f.id, name: f.name, rect: frameRect(f) })),
        overlayState(),
      )
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(run)
    }
    // Hover is stale while the camera moves; recompute it shortly after the camera stops.
    const onCamera = () => {
      schedule()
      // A camera move mid-gesture moves the world under a still pointer: re-run the gesture.
      const kind = drag.current.kind
      if (
        kind === 'moving' ||
        kind === 'resizing' ||
        kind === 'rotating' ||
        kind === 'marquee' ||
        kind === 'spacing'
      )
        updateRef.current()
      if (hoverTimer) clearTimeout(hoverTimer)
      hoverTimer = setTimeout(() => {
        hoverTimer = null
        if (pointer.current && drag.current.kind === 'idle')
          hover.current = candidateAt(pointer.current, mods.current.ctrl ? 'deep' : 'click').id
        schedule()
      }, HOVER_RESUME_MS)
    }
    scheduleRef.current = schedule
    schedule()
    const offCamera = camera.subscribe(onCamera)
    const offDoc = store.subscribe(() => {
      // Layers deleted elsewhere leave the selection.
      const ids = useUi.getState().selection
      if (ids.some((id) => !store.get(id)))
        useUi.getState().setSelection(ids.filter((id) => store.get(id)))
      if (hover.current && !store.get(hover.current)) hover.current = null
      schedule()
    })
    const offUi = useUi.subscribe(schedule)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (hoverTimer) clearTimeout(hoverTimer)
      offCamera()
      offDoc()
      offUi()
    }
  }, [camera, services, pageId])

  /** Everything the overlay draws this frame. */
  const overlayState = (): OverlayState => {
    services.frames.flushAll()
    const d = drag.current
    const ids = useUi.getState().selection
    const measured = ids
      .map((id) => measureNode(store, services.frames, id))
      .filter((m) => m !== null)
    const box = selectionBox(services, ids)
    const tools = selectionTools(ids)
    const state: OverlayState = {
      ...EMPTY_OVERLAY,
      selectedFrames: new Set(ids.filter((id) => isTopLevel(store, get(id)))),
      selected: measured.map((m) => m.box),
      handles: box,
      showHandles:
        tools.resize && (d.kind === 'idle' || d.kind === 'pressed' || d.kind === 'resizing'),
    }
    if (box) state.chip = chipText(d, box)
    if (d.kind === 'moving' || d.kind === 'resizing') {
      state.guides = d.guides
      if (d.kind === 'moving') {
        state.gaps = d.gaps
        state.dropBar = d.structure?.bar ?? null
        state.dropTarget = d.structure?.outline ?? null
      }
    }
    if (d.kind === 'marquee') {
      const s0 = worldToScreen(camera.camera, d.origin)
      state.marquee = {
        x: Math.min(s0.x, d.current.x),
        y: Math.min(s0.y, d.current.y),
        width: Math.abs(d.current.x - s0.x),
        height: Math.abs(d.current.y - s0.y),
      }
    }
    const shown = d.kind === 'spacing' ? { bands: d.bands, band: d.band } : bandHover.current
    if (shown && (d.kind === 'spacing' || (d.kind === 'idle' && !camera.moving))) {
      const active = shown.band
      state.bands = shown.bands.bands.map((b) => ({
        quad: rectCorners(b.rect).map((q) => fromContent(shown.bands.frame, q)),
        active: !!active && sameBand(b, active),
      }))
      if (active) {
        const value = d.kind === 'spacing' ? d.value : active.value
        const r = active.rect
        state.bandChip = {
          text: `${bandName(active)} ${fmt(value)}`,
          at: fromContent(shown.bands.frame, { x: r.x + r.width / 2, y: r.y }),
        }
      }
    }
    const idle = d.kind === 'idle' && !camera.moving
    const hoverId = idle && hover.current && !ids.includes(hover.current) ? hover.current : null
    if (hoverId) {
      const hm = measureNode(store, services.frames, hoverId)
      if (hm) {
        state.hover = hm.box
        const parent = get(get(hoverId)?.parentId ?? '')
        if (parent && parent.type !== 'page' && isAutoLayout(parent))
          state.hoverParent = measureNode(store, services.frames, parent.id)?.box ?? null
      }
    }
    // Alt: distances from the selection to the hovered node, or to its parent (FEEL.md §4).
    if (idle && mods.current.alt && ids.length > 0) {
      const sel = boundsOf(services, ids)
      const primary = get(ids.at(-1) as string)
      const targetId =
        hoverId ??
        (primary?.parentId && get(primary.parentId)?.type !== 'page' ? primary.parentId : null)
      const target = targetId ? measureNode(store, services.frames, targetId)?.bounds : null
      if (sel && target) {
        state.measures = measureBetween(sel, target)
        state.hover = hoverId
          ? state.hover
          : (measureNode(store, services.frames, targetId as string)?.box ?? null)
        state.hoverParent = null
      }
    }
    const guides = guideOverlay(size(), d)
    state.rulerGuides = guides.lines
    if (ui().layoutGuides) state.layoutGrids = layoutGridFrames()
    if (ui().rulers) state.rulers = { ...rulerState(ids), marks: guides.marks }
    return state
  }

  const size = () => ({ width: services.viewport.width, height: services.viewport.height })

  /**
   * Frames with layout guides (research 20 §3.4): top-level frames from the document, nested ones
   * measured in live frames; rotated frames show none (Figma: "rotation isn't 0º").
   */
  const layoutGridFrames = (): OverlayState['layoutGrids'] => {
    const out: OverlayState['layoutGrids'] = []
    for (const f of pageFrames(services, pageId)) {
      if (f.hidden) continue
      if (f.layoutGrids?.length) out.push({ rect: frameRect(f), grids: f.layoutGrids })
      if (!lodRef.current.live.has(f.id)) continue
      for (const n of store.doc.subtree(f.id)) {
        if (n.id === f.id || n.type !== 'frame' || !n.layoutGrids?.length) continue
        const m = measureNode(store, services.frames, n.id)
        if (m?.box.angle !== 0) continue
        out.push({ rect: m.bounds, grids: n.layoutGrids })
      }
    }
    return out
  }
  const owners = (): GuideOwner[] => guideOwners(get, pageId)
  /** Guides that can be hovered and grabbed: none while Shift+G hides them. */
  const shownOwners = () => (ui().layoutGuides ? owners() : [])

  /** Guides as drawn now, and their values on the rulers (research 20 §2.4). */
  const guideOverlay = (view: { width: number; height: number }, d: Drag) => {
    const lines: OverlayGuide[] = []
    const marks: RulerMark[] = []
    const cam = camera.camera
    const selected = ui().guide
    const dragging = d.kind === 'guide' && d.dragged
    const moved = dragging ? (d.source?.guideId ?? d.id) : null
    const hovered = d.kind === 'idle' ? guideHover.current : null
    // Shift+G hides ruler guides with the layout guides (Figma); a dragged one still shows.
    const shown = ui().layoutGuides
    for (const owner of owners()) {
      for (const g of owner.guides) {
        const ref = { ownerId: owner.id, guideId: g.id }
        if (!shown && g.id !== moved) continue
        if (
          owner.rect &&
          (g.offset < 0 || g.offset > (g.axis === 'x' ? owner.rect.width : owner.rect.height))
        )
          continue
        const seg = guideSegment(cam, view, owner, g)
        const isMoved = g.id === moved
        const state =
          isMoved || sameGuide(ref, selected)
            ? 'selected'
            : sameGuide(ref, hovered)
              ? 'hovered'
              : 'idle'
        lines.push({ axis: g.axis, ...seg, state, extend: isMoved && !!owner.rect })
        if (state === 'idle') continue
        const at = g.axis === 'x' ? seg.x1 : seg.y1
        marks.push({ axis: g.axis, value: g.offset, at, chip: state === 'selected' })
      }
    }
    return { lines, marks }
  }

  /**
   * What the rulers show (research 20 §1): the selection's bounds, counted from the page, or from
   * the top-level frame holding the whole selection so the numbers match the panel's X and Y
   * (Penpot rulers.cljs offset-x/-y; open-pencil rulers.ts `origin`).
   */
  const rulerState = (ids: readonly string[]): RulerState => {
    const frames = new Set(ids.map((id) => store.doc.frameOf(id)))
    const [frameId] = frames
    const frame = frames.size === 1 && frameId && !ids.includes(frameId) ? get(frameId) : undefined
    return {
      origin: frame ? { x: frame.x ?? 0, y: frame.y ?? 0 } : { x: 0, y: 0 },
      selection: ids.length > 0 ? boundsOf(services, ids) : null,
      marks: [],
    }
  }

  const chipText = (d: Drag, box: Box): string => {
    if (d.kind === 'moving' && d.nodes.length > 0) {
      const n = get((d.nodes[0] as NodeStart).id)
      return d.nodes.length === 1
        ? `${fmt(n?.x ?? 0)}, ${fmt(n?.y ?? 0)}`
        : `${fmt(box.origin.x)}, ${fmt(box.origin.y)}`
    }
    if (d.kind === 'rotating') return `${fmt(d.degrees)}°`
    return `${fmt(box.width)} × ${fmt(box.height)}`
  }

  // ---- wheel: pan / zoom (FEEL.md §1, wheel model from open-pencil) ----
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const wheelStep = createWheelSteps(detectWheelPlatform(navigator.platform, navigator.userAgent))
    let pendingZoom = 1
    let pendingPan = { x: 0, y: 0 }
    let zoomCenter = { x: 0, y: 0 }
    let raf = 0
    const flush = () => {
      raf = 0
      let next: Camera = camera.camera
      if (pendingZoom !== 1) next = zoomAt(next, pendingZoom, zoomCenter)
      if (pendingPan.x || pendingPan.y) next = pan(next, pendingPan.x, pendingPan.y)
      pendingZoom = 1
      pendingPan = { x: 0, y: 0 }
      camera.set(next)
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const step = wheelStep(e)
      const box = viewport.getBoundingClientRect()
      if (step.kind === 'zoom') {
        pendingZoom *= step.scale
        zoomCenter = { x: e.clientX - box.left, y: e.clientY - box.top }
      } else {
        pendingPan = { x: pendingPan.x - step.dx, y: pendingPan.y - step.dy }
      }
      if (!raf) raf = requestAnimationFrame(flush)
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      viewport.removeEventListener('wheel', onWheel)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [camera])

  // ---- keyboard: space hand tool, zoom keys (FEEL.md §1, §8) ----
  useEffect(() => {
    const actions = cameraActions(services)
    const setHand = (on: boolean) => {
      space.current = on
      const viewport = viewportRef.current
      if (!viewport) return
      if (on) viewport.dataset.hand = 'true'
      else delete viewport.dataset.hand
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return
      const mod = e.ctrlKey || e.metaKey
      // Ctrl/Cmd zoom works from anywhere outside a text field; it also stops the browser's own zoom.
      if (mod && !e.altKey && (e.code === 'Equal' || e.code === 'NumpadAdd')) {
        e.preventDefault()
        actions.zoomIn()
        return
      }
      if (mod && !e.altKey && (e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        e.preventDefault()
        actions.zoomOut()
        return
      }
      if (mod && !e.altKey && (e.code === 'Digit0' || e.code === 'Numpad0')) {
        e.preventDefault()
        actions.zoomTo100()
        return
      }
      // Bare keys only when the canvas (or the page) has focus, never on a button or panel control.
      if (mod || e.altKey || !isShortcutSurface(e.target)) return
      if (e.code === 'Space') {
        e.preventDefault()
        if (!e.repeat) setHand(true)
      } else if (!e.shiftKey && (e.code === 'Equal' || e.code === 'NumpadAdd')) {
        e.preventDefault()
        actions.zoomIn()
      } else if (!e.shiftKey && (e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        e.preventDefault()
        actions.zoomOut()
      } else if (e.shiftKey && e.code === 'Digit0') {
        e.preventDefault()
        actions.zoomTo100()
      } else if (e.shiftKey && e.code === 'Digit1') {
        e.preventDefault()
        actions.fitAll()
      } else if (e.shiftKey && e.code === 'Digit2') {
        e.preventDefault()
        actions.fitSelection()
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setHand(false)
    }
    const onBlur = () => {
      setHand(false)
      // Losing the window mid-drag must not leave a half-done gesture.
      cancelRef.current()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [services])

  const screenPoint = (e: { clientX: number; clientY: number }) => {
    const box = (viewportRef.current as HTMLDivElement).getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }

  const online = () => services.connection.state.kind === 'open'
  const ui = () => useUi.getState()

  /** Start a gesture on the nodes once the press has become a drag. Returns false if nothing can move. */
  const startGesture = (d: Extract<Drag, { kind: 'pressed' }>): boolean => {
    const ids = ui().selection
    const view = visibleWorld(camera.camera, {
      width: services.viewport.width,
      height: services.viewport.height,
    })
    const snapshot = (list: readonly string[]) => {
      before.current = new Map(
        list.flatMap((id) => {
          const n = get(id)
          return n ? [[id, n] as const] : []
        }),
      )
      return list.map((id) => nodeStart(services, id)).filter((n): n is NodeStart => n !== null)
    }
    if (d.press.kind === 'marquee') {
      drag.current = {
        kind: 'marquee',
        pointerId: d.pointerId,
        start: d.start,
        origin: d.origin,
        current: d.start,
        scope: d.press.scope,
        base: d.additive ? ids : [],
        additive: d.additive,
      }
      return true
    }
    if (!online()) return false
    if (d.press.kind === 'rotate') {
      const [node] = snapshot(ids.slice(0, 1))
      if (!node) return false
      drag.current = {
        kind: 'rotating',
        pointerId: d.pointerId,
        start: d.start,
        origin: d.origin,
        node,
        center: centerOf(node),
        ops: [],
        degrees: -(node.angle * 180) / Math.PI,
      }
      return true
    }
    if (d.press.kind === 'handle') {
      const list = topmost(services, ids).filter((id) => !get(id)?.locked)
      const nodes = snapshot(list)
      const union = unionRects(nodes.map((n) => n.world))
      if (nodes.length === 0 || !union) return false
      drag.current = {
        kind: 'resizing',
        pointerId: d.pointerId,
        start: d.start,
        origin: d.origin,
        handle: d.press.handle,
        nodes,
        union,
        targets: snapTargets(services, list, pageId, view),
        ops: [],
        guides: [],
        constrained: new Map(
          nodes.map((n) => [n.id, constrainedChildren(store, services.frames, n.id)]),
        ),
      }
      return true
    }
    let list = topmost(services, ids).filter((id) => movable(services, id))
    // Alt-drag duplicates (Figma, Excalidraw): copies appear on the originals and move instead.
    let duplicate: { ops: Op[]; originals: readonly string[] } | undefined
    if (mods.current.alt && d.press.kind === 'node' && list.length > 0) {
      const copy = duplicateInPlace(get, list)
      if (copy && store.setPreview(copy.ops)) {
        services.frames.flushAll()
        duplicate = { ops: copy.ops, originals: ids }
        list = copy.copies
        ui().setSelection(list)
      }
    }
    const nodes = snapshot(list)
    const union = unionRects(nodes.map((n) => n.world))
    if (nodes.length === 0 || !union) return false
    drag.current = {
      kind: 'moving',
      pointerId: d.pointerId,
      start: d.start,
      origin: d.origin,
      nodes,
      union,
      targets: snapTargets(services, list, pageId, view),
      centersOnly: nodes.some((n) => n.parentAngle + n.angle !== 0),
      ops: [],
      guides: [],
      gaps: [],
      structure: structureFor(nodes),
      ...(duplicate ? { duplicate } : {}),
    }
    if (!drag.current.structure && nodes.some((n) => n.flow))
      ui().toast({
        level: 'info',
        message: 'Layers from different parents move only where they have their own position.',
      })
    return true
  }

  /** Nested layers sharing one parent can be reordered or reparented by the drag (2d). */
  const structureFor = (nodes: NodeStart[]): Structure | null => {
    const parents = new Set(nodes.map((n) => get(n.id)?.parentId ?? null))
    const parentId = parents.size === 1 ? [...parents][0] : null
    const parent = parentId ? get(parentId) : undefined
    if (!parentId || !parent || parent.type === 'page') return null
    // Drag in layer order, so a reorder keeps the dragged layers' relative order.
    nodes.sort((a, b) => parent.children.indexOf(a.id) - parent.children.indexOf(b.id))
    return {
      parentId,
      parentFrame: contentFrame(store, services.frames, parentId),
      siblings: [...parent.children],
      flow: nodes.every((n) => n.flow),
      target: parentId,
      candidate: null,
      drop: null,
      bar: null,
      outline: null,
      slot: null,
      lifted: [],
      unclipped: [],
      slides: [],
      blocked: false,
    }
  }

  type Moving = Extract<Drag, { kind: 'moving' }>

  /** The sibling after the dragged layers in their parent when the drag started. */
  const nextSibling = (s: Structure, ids: readonly string[]) => {
    const last = Math.max(...ids.map((id) => s.siblings.indexOf(id)))
    return s.siblings.slice(last + 1).find((id) => !ids.includes(id)) ?? null
  }

  /**
   * One frame of a drag that can change the tree (FEEL.md §6). The target container follows the
   * pointer; inside its own auto layout the layers reflow live, into another one an insertion bar
   * shows the slot, and anywhere else (or with Ctrl) they leave the flow and drop where they are.
   */
  const updateStructure = (d: Moving, delta: Vec, ctrl: boolean, p: Vec, plain: () => Op[]) => {
    const s = d.structure as Structure
    const ids = d.nodes.map((n) => n.id)
    const dragged = new Set(ids)
    const w = world(p)
    let under: string | null = null
    const hit = frameAt(p)
    if (hit?.body && lodRef.current.live.has(hit.id)) {
      services.frames.flushAll()
      under = containerUnder(services, hit.id, w, dragged)
      if (under) under = edgeRedirect(services, under, w, camera.camera.zoom)
    }
    // A new target is accepted once the pointer stays on it for another frame and moves 2px.
    if (under !== s.target) {
      if (s.candidate?.id === under) {
        if (Math.hypot(p.x - s.candidate.at.x, p.y - s.candidate.at.y) > 2) {
          s.target = under
          s.candidate = null
        }
      } else s.candidate = { id: under, at: p }
    } else s.candidate = null
    // The target was deleted elsewhere mid-drag: fall back to the source parent.
    if (s.target && !get(s.target)) s.target = s.parentId
    s.bar = null
    s.outline = null
    s.blocked = false
    // No frame under the pointer means the page (break report 2d/2e H1): frames can land there;
    // other layers can't, and the drop is refused like Escape.
    if (s.target === null) {
      if (!pageId || !d.nodes.every((n) => get(n.id)?.type === 'frame')) {
        s.drop = null
        s.blocked = true
      } else s.drop = { parentId: pageId, beforeId: null, absolute: true }
      return liftOps(d.nodes, s.parentFrame, delta)
    }
    const targetId = s.target
    const flowTarget = isAutoLayout(get(targetId)) && !ctrl
    if (targetId === s.parentId && !(flowTarget && s.flow)) {
      if (!s.flow) {
        s.drop = null
        return plain()
      }
      // Ctrl inside its own auto layout: the layer leaves the flow where it is dropped.
      s.drop = { parentId: s.parentId, beforeId: nextSibling(s, ids), absolute: true }
      return liftOps(d.nodes, s.parentFrame, delta)
    }
    if (flowTarget) {
      const slot = slotIn(services, targetId, w, dragged)
      s.drop = { parentId: targetId, beforeId: slot.beforeId, absolute: false }
      // Live reflow in its own auto layout: the real layers move to the slot.
      if (targetId === s.parentId)
        return ids.map(
          (id) => ({ op: 'move', id, parentId: targetId, beforeId: slot.beforeId }) as Op,
        )
      s.bar = slot.bar
    } else {
      s.drop = { parentId: targetId, beforeId: null, absolute: true }
    }
    s.outline = measureNode(store, services.frames, targetId)?.box ?? null
    return liftOps(d.nodes, s.parentFrame, delta)
  }

  const frameRendererOf = (id: string) => {
    const frameId = store.doc.frameOf(id)
    return frameId ? services.frames.renderer(frameId) : null
  }

  /** Put back what the drag changed on the frame's elements (translate / z-index). */
  const clearLifted = (s: Structure) => {
    for (const el of s.lifted) {
      el.style.translate = ''
      el.style.zIndex = ''
    }
    s.lifted = []
    for (const [el, overflow] of s.unclipped) el.style.overflow = overflow
    s.unclipped = []
    for (const a of s.slides) a.cancel()
    s.slides = []
  }

  /**
   * A layer dragged out of its parent stays visible: the frames between it and its top-level frame
   * stop clipping until the drag ends (the iframe itself still clips at the frame's edge).
   */
  const unclip = (s: Structure) => {
    if (s.unclipped.length > 0) return
    const renderer = frameRendererOf(s.parentId)
    for (let id: string | null = s.parentId; id; id = get(id)?.parentId ?? null) {
      if (isTopLevel(store, get(id))) break
      const el = renderer?.element(id)
      if (el) s.unclipped.push([el, el.style.overflow])
    }
    for (const [el] of s.unclipped) el.style.overflow = 'visible'
  }

  /** The reflowed layers sit in their new slot; a translate keeps them under the pointer. */
  const placeLifted = (d: Moving, delta: Vec) => {
    const s = d.structure as Structure
    // Clear all, then measure all, then write all: one layout per frame, not one per layer.
    const els = d.nodes.map((n) => frameRendererOf(n.id)?.element(n.id) ?? null)
    for (const el of els) if (el) el.style.translate = ''
    const boxes = d.nodes.map((n) => measureNode(store, services.frames, n.id))
    d.nodes.forEach((n, i) => {
      const el = els[i]
      const m = boxes[i]
      if (!el || !m) return
      const v = toParent(n, {
        x: n.box.origin.x + delta.x - m.box.origin.x,
        y: n.box.origin.y + delta.y - m.box.origin.y,
      })
      el.style.translate = `${round2(v.x)}px ${round2(v.y)}px`
      el.style.zIndex = '1'
      if (!s.lifted.includes(el)) s.lifted.push(el)
    })
  }

  /** Where the siblings are on screen now (the start of their slide). */
  const siblingRects = (d: Moving) => {
    const s = d.structure as Structure
    const renderer = frameRendererOf(s.parentId)
    const rects = new Map<HTMLElement, DOMRect>()
    for (const id of get(s.parentId)?.children ?? []) {
      const el = renderer?.element(id)
      if (el && !d.nodes.some((n) => n.id === id)) rects.set(el, el.getBoundingClientRect())
    }
    return rects
  }

  /**
   * FEEL.md §6, the one canvas animation: siblings slide 100 ms to their new place, so a jump under
   * the pointer can be followed. Interruptible (starts from where they are); none with reduced motion.
   */
  const slideSiblings = (d: Moving, before: Map<HTMLElement, DOMRect>) => {
    const s = d.structure as Structure
    for (const a of s.slides) a.cancel()
    s.slides = []
    // FEEL.md §7: big flows skip the slide rather than miss the frame budget.
    const reduce =
      before.size > MAX_SLIDING || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const space = s.parentFrame?.linear ?? IDENTITY
    for (const [el, from] of before) {
      for (const a of el.getAnimations()) a.cancel()
      if (reduce) continue
      const to = el.getBoundingClientRect()
      const v = toLinear(space, { x: from.left - to.left, y: from.top - to.top })
      if (Math.abs(v.x) < 0.5 && Math.abs(v.y) < 0.5) continue
      s.slides.push(
        el.animate([{ translate: `${v.x}px ${v.y}px` }, { translate: '0px 0px' }], {
          duration: 100,
          // On-screen movement: ease-in-out, a custom cubic (built-ins are too weak).
          easing: 'cubic-bezier(0.645, 0.045, 0.355, 1)',
        }),
      )
    }
  }

  /** Recompute the gesture for the current pointer and modifiers (also when only a modifier changed). */
  const updateGesture = () => {
    const d = drag.current
    const p = pointer.current
    if (!p) return
    const m = mods.current
    if (d.kind === 'marquee') {
      d.current = p
      const a = d.origin
      const b = world(p)
      const rect: Rect = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
      }
      const scope = d.scope ?? pageId
      const hits = scope ? marqueeHits(services, scope, rect, m.alt) : []
      ui().setSelection(
        d.additive ? [...d.base, ...hits.filter((id) => !d.base.includes(id))] : hits,
      )
      scheduleRef.current()
      return
    }
    if (d.kind === 'spacing') {
      const b = world(p)
      d.value = dragValue(
        d.band,
        d.bands.frame,
        { x: b.x - d.origin.x, y: b.y - d.origin.y },
        m.ctrl,
      )
      d.ops = [bandOp(d.bands, d.band, d.value, m)]
      if (!store.setPreview(d.ops)) finishGesture(false)
      scheduleRef.current()
      return
    }
    if (d.kind !== 'moving' && d.kind !== 'resizing' && d.kind !== 'rotating') return
    if ([...before.current.keys()].some((id) => !get(id) && !store.hasPreview)) {
      finishGesture(false) // deleted elsewhere mid-drag
      return
    }
    const a = d.origin
    const b = world(p)
    const delta = { x: b.x - a.x, y: b.y - a.y }
    const threshold = SNAP_THRESHOLD_PX / camera.camera.zoom
    if (d.kind === 'moving') {
      d.guides = []
      d.gaps = []
      const plain = () => {
        const snap = m.ctrl
          ? null
          : (moving: Rect, lines: Parameters<typeof snapRect>[3]) => {
              const res = snapRect(moving, d.targets, threshold, lines)
              d.guides = res.guides
              d.gaps = res.gaps
              return { x: res.dx, y: res.dy }
            }
        return moveOps(d.nodes, d.union, delta, {
          axisLock: m.shift,
          snap,
          centersOnly: d.centersOnly,
        }).ops
      }
      const s = d.structure
      if (s) {
        d.ops = updateStructure(d, delta, m.ctrl, p, plain)
        if (viewportRef.current) viewportRef.current.style.cursor = s.blocked ? 'not-allowed' : ''
        const drop = s.drop
        const reflow = !!drop && !drop.absolute && drop.parentId === s.parentId
        if (!reflow) clearLifted(s)
        const slot = reflow ? String(drop.beforeId) : null
        const slide = reflow && slot !== s.slot ? siblingRects(d) : null
        s.slot = slot
        if (!store.setPreview(withCopies(d, d.ops))) {
          finishGesture(false)
          return
        }
        services.frames.flushAll()
        if (reflow) {
          if (slide) slideSiblings(d, slide)
          placeLifted(d, delta)
        } else if (drop) unclip(s)
        scheduleRef.current()
        return
      }
      d.ops = plain()
    } else if (d.kind === 'resizing') {
      d.guides = []
      const snap = m.ctrl
        ? null
        : (moving: Rect, lines: Parameters<typeof snapRect>[3]) => {
            const res = snapRect(moving, d.targets, threshold, lines)
            d.guides = res.guides
            return { x: res.dx, y: res.dy }
          }
      d.ops = resizeOps(services, d.nodes, d.union, d.handle, delta, {
        aspect: m.shift,
        fromCenter: m.alt,
        snap,
      })
      // Children follow their constraints; Ctrl resizes the frame alone (FEEL.md §5).
      if (!m.ctrl) {
        const extra: Op[] = []
        for (const op of d.ops) {
          const children = op.op === 'update' ? d.constrained.get(op.id) : undefined
          const start = op.op === 'update' ? d.nodes.find((n) => n.id === op.id) : undefined
          if (!children?.length || !start || op.op !== 'update') continue
          const to = {
            width: (op.set.width as { value?: number } | undefined)?.value ?? start.width,
            height: (op.set.height as { value?: number } | undefined)?.value ?? start.height,
          }
          extra.push(...constraintOps(children, start, to))
        }
        d.ops = [...d.ops, ...extra]
      }
    } else {
      const r = rotateOps(d.node, d.center, a, b, m.shift)
      d.ops = r.ops
      d.degrees = r.degrees
    }
    if (!store.setPreview(d.kind === 'moving' ? withCopies(d, d.ops) : d.ops)) finishGesture(false)
    scheduleRef.current()
  }
  updateRef.current = updateGesture

  /** An Alt-drag's copies are created first, in the same preview and the same undo step. */
  const withCopies = (d: Moving, ops: Op[]): Op[] =>
    d.duplicate ? [...d.duplicate.ops, ...ops] : ops

  /** Back to idle; arrow-key nudges are allowed again. */
  const toIdle = () => {
    drag.current = { kind: 'idle' }
    services.nudge.pointerActive = false
  }

  const finishGesture = (commit: boolean) => {
    const d = drag.current
    toIdle()
    delete viewportRef.current?.dataset.panning
    if (d.kind === 'spacing') {
      finishSpacing(d, commit)
      return
    }
    if (d.kind !== 'moving' && d.kind !== 'resizing' && d.kind !== 'rotating') {
      scheduleRef.current()
      return
    }
    const copying = d.kind === 'moving' ? d.duplicate : undefined
    if (copying && !commit) {
      store.clearPreview()
      if (d.kind === 'moving' && d.structure) clearLifted(d.structure)
      ui().setSelection(copying.originals)
      scheduleRef.current()
      return
    }
    if (d.kind === 'moving' && d.structure && finishStructure(d, commit)) return
    const ops = [...(copying?.ops ?? []), ...d.ops.map(rounded)]
    const changed = ops.some(
      (op) =>
        op.op === 'update' &&
        Object.entries(op.set).some(
          ([key, value]) =>
            JSON.stringify(
              (before.current.get(op.id) as Record<string, unknown> | undefined)?.[key],
            ) !== JSON.stringify(value),
        ),
    )
    if (!commit || (!changed && !copying)) {
      store.clearPreview()
      scheduleRef.current()
      return
    }
    const verb = copying
      ? 'Duplicate'
      : d.kind === 'moving'
        ? 'Move'
        : d.kind === 'resizing'
          ? 'Resize'
          : 'Rotate'
    const names = d.kind === 'rotating' ? [d.node.name] : d.nodes.map((n) => n.name)
    const label = gestureLabel(verb, names)
    store.commitPending()
    services.connection
      .run('document.apply', { ops, label })
      .then(() => store.settlePending())
      .catch((error: unknown) => {
        store.clearPreview()
        ui().toast({ level: 'error', message: describeFailure(error) })
      })
    scheduleRef.current()
  }
  /** One undo step per band drag (Scootch records each drag as one change). */
  const finishSpacing = (d: Extract<Drag, { kind: 'spacing' }>, commit: boolean) => {
    const node = get(d.bands.id)
    // The bands are measured again on the next pointer move (their values just changed).
    bandHover.current = null
    if (
      !commit ||
      d.ops.length === 0 ||
      !node ||
      // The saved layout from the drag's start (the store shows the preview now).
      JSON.stringify(d.bands.layout) ===
        JSON.stringify((d.ops[0] as { set: { layout: unknown } }).set.layout)
    ) {
      store.clearPreview()
      scheduleRef.current()
      return
    }
    applyBand(d.ops, d.band, node.name)
  }

  const applyBand = (ops: Op[], band: Band, name: string) => {
    store.commitPending()
    services.connection
      .run('document.apply', {
        ops,
        label: gestureLabel(`Set ${bandName(band).toLowerCase()} of`, [name]),
      })
      .then(() => store.settlePending())
      .catch((error: unknown) => {
        store.clearPreview()
        ui().toast({ level: 'error', message: describeFailure(error) })
      })
    scheduleRef.current()
  }

  /** Drop a tree-changing drag (2d). Returns false when it was a plain move (the usual commit). */
  const finishStructure = (d: Moving, commit: boolean): boolean => {
    const s = d.structure as Structure
    clearLifted(s)
    if (commit && s.blocked) {
      store.clearPreview()
      if (d.duplicate) ui().setSelection(d.duplicate.originals)
      ui().toast({
        level: 'info',
        message: 'Only frames can sit directly on the canvas. Drop the layer inside a frame.',
      })
      scheduleRef.current()
      return true
    }
    if (!commit || !s.drop) return false
    const ids = d.nodes.map((n) => n.id)
    const drop = s.drop
    if (
      !d.duplicate &&
      !drop.absolute &&
      drop.parentId === s.parentId &&
      sameOrder(s.siblings, ids, drop.beforeId)
    ) {
      store.clearPreview()
      scheduleRef.current()
      return true
    }
    // Measured as shown now (the drop position); converted using the layers' saved props.
    services.frames.flushAll()
    const ops = [
      ...(d.duplicate?.ops ?? []),
      ...reparentOps(services, ids, drop.parentId, drop.beforeId, {
        absolute: drop.absolute,
        original: before.current,
      }).map(rounded),
    ]
    if (ops.length === 0 || !store.setPreview(ops)) {
      store.clearPreview()
      scheduleRef.current()
      return true
    }
    store.commitPending()
    services.connection
      .run('document.apply', {
        ops,
        label: gestureLabel(
          d.duplicate ? 'Duplicate' : 'Move',
          d.nodes.map((n) => n.name),
        ),
      })
      .then(() => store.settlePending())
      .catch((error: unknown) => {
        store.clearPreview()
        ui().toast({ level: 'error', message: describeFailure(error) })
      })
    scheduleRef.current()
    return true
  }

  cancelRef.current = () => {
    const d = drag.current
    if (d.kind === 'drawing') finishDrawing(d, false)
    else if (d.kind === 'guide') finishGuide(d, false)
    else if (d.kind !== 'idle') finishGesture(false)
  }

  // ---- insert tools (2f): press, drag the box (Shift square, Alt from centre), release ----
  const startDrawing = (pointerId: number, p: Vec, tool: DrawTool) => {
    const hit = frameAt(p)
    const frameId = hit?.body && lodRef.current.live.has(hit.id) ? hit.id : null
    if (frameId) services.frames.flushAll()
    // Over a frame that isn't live (far away, parked), a new frame still goes on the page.
    const over = hit?.body && !frameId ? null : frameId
    const target = insertTarget(services, pageId, over, world(p), tool)
    if (!target || !online()) {
      toIdle()
      ui().toast({
        level: 'info',
        message: !online()
          ? "You're offline. Layers can be added once the server is back."
          : tool === 'frame'
            ? 'This frame is locked, so nothing can be added to it.'
            : `Draw ${tool === 'text' ? 'text' : 'rectangles'} inside a frame. Press F to draw a frame first.`,
      })
      return
    }
    drawStartedAt.current = performance.now()
    drag.current = {
      kind: 'drawing',
      pointerId,
      start: p,
      origin: world(p),
      tool,
      target,
      dragged: false,
      op: null,
    }
  }

  const drawRect = (d: Extract<Drag, { kind: 'drawing' }>, p: Vec) => {
    const a = d.origin
    const b = world(p)
    let w = b.x - a.x
    let h = b.y - a.y
    if (mods.current.shift) {
      const side = Math.max(Math.abs(w), Math.abs(h))
      w = Math.sign(w || 1) * side
      h = Math.sign(h || 1) * side
    }
    const x0 = mods.current.alt ? a.x - w : a.x
    const y0 = mods.current.alt ? a.y - h : a.y
    const x1 = a.x + w
    const y1 = a.y + h
    // Whole pixels while drawing, like every other gesture (FEEL.md §4).
    return {
      x: Math.round(Math.min(x0, x1)),
      y: Math.round(Math.min(y0, y1)),
      width: Math.round(Math.abs(x1 - x0)),
      height: Math.round(Math.abs(y1 - y0)),
    }
  }

  const updateDrawing = (d: Extract<Drag, { kind: 'drawing' }>, p: Vec) => {
    if (!d.dragged && Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_THRESHOLD) return
    // tldraw text `Pointing`: fixed-width text only after 150 ms and 24 px sideways; else a click.
    const elapsed = performance.now() - drawStartedAt.current
    const zoom = camera.camera.zoom
    if (!d.dragged && d.tool === 'text' && !isTextDrag(elapsed, (p.x - d.start.x) / zoom, zoom))
      return
    d.dragged = true
    const op = drawOp(services, d.tool, d.target, drawRect(d, p), true)
    // Keep one id for the whole drag, so the preview updates one layer.
    if (d.op?.op === 'create' && op.op === 'create') op.node.id = d.op.node.id
    d.op = op
    if (!store.setPreview([op])) {
      finishDrawing(d, false)
      return
    }
    if (op.op === 'create') ui().setSelection([op.node.id])
    scheduleRef.current()
  }

  const finishDrawing = (d: Extract<Drag, { kind: 'drawing' }>, commit: boolean) => {
    toIdle()
    if (!commit) {
      store.clearPreview()
      ui().setSelection([])
      scheduleRef.current()
      return
    }
    const op =
      d.op ?? drawOp(services, d.tool, d.target, { ...d.origin, width: 0, height: 0 }, false)
    if (op.op !== 'create') return
    const id = op.node.id
    store.setPreview([op])
    ui().setSelection([id])
    // Figma: back to the move tool after one layer, unless the tool is locked (Q; tldraw, Excalidraw).
    if (!ui().toolLocked) ui().setTool('select')
    // Excalidraw / tldraw: typing starts on the local layer at once, not after the server replies;
    // the session saves the layer with its text as one undo step (an empty one is never added).
    if (d.tool === 'text' && services.textEdit?.begin(id, { selectAll: true, create: op })) {
      scheduleRef.current()
      return
    }
    store.commitPending()
    services.connection
      .run('document.apply', { ops: [op], label: gestureLabel('Add', [op.node.name]) })
      .then(() => {
        store.settlePending()
        // A text layer that wasn't on screen to type in yet goes into typing now.
        if (d.tool === 'text') services.textEdit?.begin(id, { selectAll: true })
      })
      .catch((error: unknown) => {
        store.clearPreview()
        ui().setSelection([])
        ui().toast({ level: 'error', message: describeFailure(error) })
      })
    scheduleRef.current()
  }

  // ---- image files dropped on the canvas ----
  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if ([...e.dataTransfer.types].includes('Files')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }
  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const files = [...e.dataTransfer.files]
    if (files.length === 0) return
    e.preventDefault()
    const p = screenPoint(e)
    const hit = frameAt(p)
    const frameId = hit?.body && lodRef.current.live.has(hit.id) ? hit.id : null
    if (frameId) services.frames.flushAll()
    void insertImages(services, files, world(p), frameId)
  }

  const capture = (el: Element, pointerId: number) => {
    try {
      el.setPointerCapture(pointerId)
    } catch {}
  }

  /** Start a guide press: from a ruler (`source` null) or on an existing guide. */
  const startGuide = (pointerId: number, p: Vec, axis: 'x' | 'y', source: GuideHit | null) => {
    const list = owners()
    const owner = source ? list.find((o) => o.id === source.ownerId) : undefined
    const w = world(p)
    drag.current = {
      kind: 'guide',
      pointerId,
      start: p,
      origin: w,
      axis,
      source: source ? { ownerId: source.ownerId, guideId: source.guideId } : null,
      owners: list,
      id: newGuideId(list.flatMap((o) => o.guides.map((g) => g.id))),
      from: owner && source ? guideWorld(owner, source) : Math.round(axis === 'x' ? w.x : w.y),
      dragged: false,
      to: null,
      ops: [],
      label: '',
    }
    guideHover.current = null
  }

  /**
   * One frame of a guide drag: `start + delta / zoom` on whole pixels (Penpot
   * `compute-guide-drag-position`); it lands in the top-level frame under the pointer, else the
   * page (Penpot get-hover-frame, open-pencil transferGuide); back on a ruler or outside the view
   * it is removed (Penpot `guide-inside-vbox?`). Previewed, committed as one step on release.
   */
  const updateGuide = (d: Extract<Drag, { kind: 'guide' }>, p: Vec) => {
    if (!d.dragged && Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_THRESHOLD) return
    d.dragged = true
    const w = world(p)
    const pos = dragPosition(d.from, d.axis === 'x' ? w.x - d.origin.x : w.y - d.origin.y)
    const view = size()
    const outside =
      (ui().rulers && onRuler(p)) || p.x < 0 || p.y < 0 || p.x > view.width || p.y > view.height
    let to: typeof d.to = null
    if (!outside && pageId) {
      const hit = frameAt(p)
      const frame = hit?.body ? get(hit.id) : undefined
      const owner: GuideOwner =
        frame && !frame.hidden
          ? { id: frame.id, rect: frameRect(frame), guides: [] }
          : { id: pageId, rect: null, guides: [] }
      to = { ownerId: owner.id, offset: offsetIn(owner, d.axis, pos), world: pos }
    }
    d.to = to
    const { ops, label } = guideOps(
      d.owners,
      d.source,
      d.axis,
      to && { ownerId: to.ownerId, offset: to.offset },
      d.id,
    )
    d.ops = ops
    d.label = label
    if (ops.length === 0) store.clearPreview()
    else if (!store.setPreview(ops)) store.clearPreview()
    scheduleRef.current()
  }

  const finishGuide = (d: Extract<Drag, { kind: 'guide' }>, commit: boolean) => {
    toIdle()
    if (!d.dragged) {
      // A click on a guide selects it; a click on a ruler does nothing.
      if (commit && d.source) ui().setGuide(d.source)
      scheduleRef.current()
      return
    }
    const sel = ui().guide
    if (!commit || d.ops.length === 0) {
      store.clearPreview()
      scheduleRef.current()
      return
    }
    // The selection follows a moved guide into its new owner, and leaves with a removed one.
    if (d.source && sameGuide(sel, d.source))
      ui().setGuide(d.to ? { ownerId: d.to.ownerId, guideId: d.source.guideId } : null)
    store.clearPreview()
    applyGuideOps(services, d.ops, d.label)
    scheduleRef.current()
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // One gesture at a time: a second pointer (finger, pen) is ignored until the first lets go.
    if (drag.current.kind !== 'idle') {
      e.preventDefault()
      return
    }
    const p = screenPoint(e)
    pointer.current = p
    mods.current = modsOf(e)
    viewportRef.current?.focus({ preventScroll: true })
    services.nudge.flush()
    if (e.button === 1 || (e.button === 0 && (space.current || ui().tool === 'hand'))) {
      e.preventDefault()
      capture(e.currentTarget, e.pointerId)
      drag.current = { kind: 'panning', pointerId: e.pointerId, last: p }
      e.currentTarget.style.cursor = '' // the grabbing cursor wins over handle cursors
      e.currentTarget.dataset.panning = 'true'
      return
    }
    if (e.button === 2) {
      if (!(ui().rulers && onRuler(p))) contextPress(p)
      return
    }
    if (e.button !== 0) return
    // A press on a ruler starts a guide (Penpot guides.cljs new-guide-area; open-pencil addGuide):
    // the top ruler makes a horizontal guide, the left one a vertical guide. Never canvas.
    if (ui().rulers && onRuler(p)) {
      const axis =
        p.y < RULER_SIZE && p.x >= RULER_SIZE
          ? 'y'
          : p.x < RULER_SIZE && p.y >= RULER_SIZE
            ? 'x'
            : null
      if (!axis || !online() || !pageId) return
      capture(e.currentTarget, e.pointerId)
      startGuide(e.pointerId, p, axis, null)
      return
    }
    capture(e.currentTarget, e.pointerId)
    services.nudge.pointerActive = true
    const m = mods.current
    const tool = ui().tool
    if (tool !== 'select' && tool !== 'hand') {
      startDrawing(e.pointerId, p, tool)
      return
    }
    const base = {
      kind: 'pressed' as const,
      pointerId: e.pointerId,
      start: p,
      origin: world(p),
      additive: m.shift,
    }
    const selection = ui().selection
    // 1. Handles and rotation corners of the current selection.
    // Shift on a handle keeps the ratio (or snaps rotation); it never skips the handles.
    const boxHit = selectionHit(p)
    if (boxHit) {
      drag.current = {
        ...base,
        press:
          boxHit.kind === 'handle' ? { kind: 'handle', handle: boxHit.handle } : { kind: 'rotate' },
      }
      return
    }
    // A ruler guide: a click selects it, a drag moves it (Penpot guides.cljs use-guide).
    const guide = hitTestGuides(shownOwners(), camera.camera, size(), p)
    if (guide && online()) {
      startGuide(e.pointerId, p, guide.axis, guide)
      return
    }
    // 2. A spacing band of the selected auto-layout frame (Figma padding / gap handles, Scootch).
    const hovered = bandHover.current
    if (hovered?.band && online()) {
      drag.current = {
        kind: 'spacing',
        pointerId: e.pointerId,
        start: p,
        origin: world(p),
        bands: hovered.bands,
        band: hovered.band,
        value: hovered.band.value,
        ops: [],
      }
      return
    }
    // 3. A node (Figma rules), or empty canvas.
    const c = candidateAt(p, m.ctrl ? 'deep' : 'click')
    if (!c.id) {
      drag.current = {
        ...base,
        press: { kind: 'marquee', scope: null, click: m.shift ? selection : [] },
      }
      return
    }
    const frame = c.frameId ? get(c.frameId) : undefined
    // The empty area of an unselected frame that has children starts a marquee inside it.
    // Alt on a frame's body copies the frame instead (Alt-drag duplicate, Figma).
    if (
      !m.shift &&
      !m.alt &&
      c.id === c.frameId &&
      c.emptyFrameArea &&
      (frame?.children.length ?? 0) > 0 &&
      !selection.includes(c.id)
    ) {
      // A placeholder's children can't be measured, so its box selects on the page instead.
      drag.current = {
        ...base,
        press: { kind: 'marquee', scope: c.live ? c.id : null, click: [c.id] },
      }
      return
    }
    if (m.shift) {
      // Shift: a click toggles; a drag adds it and moves everything selected.
      const toggled = toggle(selection, c.id)
      if (!selection.includes(c.id)) ui().setSelection([...selection, c.id])
      drag.current = { ...base, press: { kind: 'node', click: toggled } }
      return
    }
    if (selection.includes(c.id)) {
      drag.current = { ...base, press: { kind: 'node', click: [c.id] } }
      return
    }
    // Figma selects on press, so a drag moves what you pressed.
    ui().setSelection([c.id])
    drag.current = { ...base, press: { kind: 'node', click: [c.id] } }
  }

  /**
   * Right-click (Figma): an unselected layer under the pointer becomes the selection first, empty
   * canvas clears it; the point is kept for the menu's Paste here.
   */
  const contextPress = (p: Vec) => {
    const selection = ui().selection
    const onBox = selectionHit(p) !== null
    const c = candidateAt(p, mods.current.ctrl ? 'deep' : 'click')
    if (!onBox && c.id && !selection.includes(c.id)) ui().setSelection([c.id])
    else if (!onBox && !c.id) ui().setSelection([])
    const hit = frameAt(p)
    const frameId = hit?.body && lodRef.current.live.has(hit.id) ? hit.id : null
    const w = world(p)
    if (frameId) services.frames.flushAll()
    setMenuPoint({
      world: w,
      frameId,
      containerId: frameId ? containerUnder(services, frameId, w, new Set()) : null,
    })
  }

  /** Bands show while the pointer is over the one selected auto-layout frame (Move tool only). */
  const updateBandHover = (p: Vec) => {
    const ids = ui().selection
    const prev = bandHover.current
    let next: typeof prev = null
    if (ids.length === 1 && ui().tool === 'select' && !space.current && !camera.moving) {
      services.frames.flushAll()
      const bands = spacingBands(services, ids[0] as string, camera.camera.zoom)
      const size = bands ? measureNode(store, services.frames, bands.id)?.box : null
      const w = world(p)
      if (bands && size && insideFrame(bands, w, size) && !selectionHit(p))
        next = { bands, band: bandAt(bands, w) }
    }
    const changed =
      !!prev !== !!next ||
      (prev &&
        next &&
        (prev.bands.id !== next.bands.id ||
          JSON.stringify(prev.bands.layout) !== JSON.stringify(next.bands.layout) ||
          prev.bands.bands.length !== next.bands.bands.length ||
          !sameBandOrNull(prev.band, next.band)))
    bandHover.current = next
    if (changed) scheduleRef.current()
  }

  const setCursor = (el: HTMLElement, p: Vec) => {
    if (space.current) {
      el.style.cursor = ''
      return
    }
    const hit = selectionHit(p)
    const band = hit ? null : bandHover.current?.band
    if (band) {
      const angle = bandHover.current?.bands.frame.linear.angle ?? 0
      const vertical = band.key.kind === 'gap' ? band.key.axis === 'row' : band.key.side % 2 === 0
      el.style.cursor = handleCursor(vertical ? 'n' : 'e', angle)
    } else if (!hit) el.style.cursor = ''
    else if (hit.kind === 'rotate') el.style.cursor = ROTATE_CURSOR
    else {
      const box = selectionBox(services, ui().selection)
      el.style.cursor = handleCursor(hit.handle, box?.angle ?? 0)
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = screenPoint(e)
    pointer.current = p
    mods.current = modsOf(e)
    const d = drag.current
    if (d.kind === 'idle') {
      if (ui().rulers && onRuler(p)) {
        e.currentTarget.style.cursor = 'default'
        if (bandHover.current || hover.current) {
          bandHover.current = null
          hover.current = null
          scheduleRef.current()
        }
        return
      }
      // Guides come before layers, after the selection's handles (open-pencil hit-test.ts).
      const guide =
        camera.moving || selectionHit(p)
          ? null
          : hitTestGuides(shownOwners(), camera.camera, size(), p)
      if (!sameGuide(guide, guideHover.current)) scheduleRef.current()
      guideHover.current = guide
      if (guide) {
        e.currentTarget.style.cursor = guide.axis === 'x' ? 'col-resize' : 'row-resize'
        bandHover.current = null
        if (hover.current) {
          hover.current = null
          scheduleRef.current()
        }
        return
      }
      updateBandHover(p)
      setCursor(e.currentTarget, p)
      const over = camera.moving ? null : candidateAt(p, mods.current.ctrl ? 'deep' : 'click').id
      if (over !== hover.current) {
        hover.current = over
        scheduleRef.current()
      }
      return
    }
    if (d.pointerId !== e.pointerId) return
    if (d.kind === 'panning') {
      camera.set(pan(camera.camera, p.x - d.last.x, p.y - d.last.y))
      drag.current = { ...d, last: p }
      return
    }
    if (d.kind === 'drawing') {
      updateDrawing(d, p)
      return
    }
    if (d.kind === 'guide') {
      updateGuide(d, p)
      return
    }
    if (d.kind === 'spacing' && d.ops.length === 0) {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_THRESHOLD) return
      if (!store.get(d.bands.id)) return toIdle()
    }
    if (d.kind === 'pressed') {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_THRESHOLD) return
      hover.current = null
      // The object follows the full delta from the press point (no jump at the threshold).
      if (!startGesture(d)) {
        toIdle()
        return
      }
    }
    updateGesture()
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d.kind === 'idle' || d.pointerId !== e.pointerId) return
    if (d.kind === 'pressed') {
      toIdle()
      if (d.press.kind === 'node' || d.press.kind === 'marquee') ui().setSelection(d.press.click)
      scheduleRef.current()
      return
    }
    if (d.kind === 'drawing') {
      finishDrawing(d, true)
      return
    }
    if (d.kind === 'guide') {
      finishGuide(d, true)
      return
    }
    finishGesture(!!(d.kind !== 'panning' && d.kind !== 'marquee'))
  }

  // Double-click goes one level deeper (FEEL.md §3).
  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || space.current) return
    const p = screenPoint(e)
    if (ui().rulers && onRuler(p)) return
    // Double-click a guide: type its position (Penpot guides.cljs on-double-click).
    const guide = hitTestGuides(shownOwners(), camera.camera, size(), p)
    if (guide && online()) {
      const owner = owners().find((o) => o.id === guide.ownerId)
      if (!owner) return
      const seg = guideSegment(camera.camera, size(), owner, guide)
      ui().setGuide({ ownerId: guide.ownerId, guideId: guide.guideId })
      setGuideEdit({
        ownerId: guide.ownerId,
        guideId: guide.guideId,
        axis: guide.axis,
        at: guide.axis === 'x' ? seg.x1 : seg.y1,
        value: fmt(guide.offset),
      })
      return
    }
    // An edge handle of a single selected layer: text back to auto width / height, auto layout to
    // Hug, Alt to Fill (FEEL.md §5, Figma).
    const hit = selectionHit(p)
    const selected = ui().selection
    if (hit?.kind === 'handle' && selected.length === 1) {
      const node = get(selected[0] as string)
      const parent = node?.parentId ? get(node.parentId) : undefined
      const set =
        node &&
        edgeSizing(node, hit.handle, {
          alt: e.altKey,
          autoLayout: isAutoLayout(node),
          inFlow: inFlow(node, parent),
        })
      if (node && set) {
        const label = node.type === 'text' ? 'text resizing' : 'size'
        void editorFor(services)
          .commit(() => ({ set }), label)
          .catch(() => {})
      }
      return
    }
    // Scootch: double-click a band to clear it.
    const hovered = bandHover.current
    if (hovered?.band && online()) {
      const node = get(hovered.bands.id)
      const op = bandOp(hovered.bands, hovered.band, 0, mods.current)
      if (node && store.setPreview([op])) applyBand([op], hovered.band, node.name)
      return
    }
    const c = candidateAt(p, 'descend')
    // Double-click on text starts typing at that point (FEEL.md §3, PLAN 2f).
    const id = c.id ?? ui().selectedId
    const node = id ? get(id) : undefined
    if (node?.type === 'text' && !editLocked(get, node.id)) {
      ui().setSelection([node.id])
      services.textEdit?.begin(node.id, { at: world(p) })
      return
    }
    if (c.id) ui().setSelection([c.id])
  }

  // Escape cancels a gesture; modifier keys re-run it (Shift / Alt / Ctrl change the result live);
  // Alt shows measurements while hovering.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kind = drag.current.kind
      if (e.type === 'keydown' && e.key === 'Escape' && kind !== 'idle') {
        e.preventDefault()
        e.stopImmediatePropagation()
        cancelRef.current()
        return
      }
      if (e.key !== 'Shift' && e.key !== 'Alt' && e.key !== 'Control' && e.key !== 'Meta') return
      mods.current = modsOf(e)
      // Alt alone would focus the browser menu on Windows.
      if (e.key === 'Alt' && isShortcutSurface(e.target) && !isTypingTarget(e.target))
        e.preventDefault()
      if (kind !== 'idle' && kind !== 'pressed' && kind !== 'panning') updateRef.current()
      scheduleRef.current()
    }
    const onBlur = () => {
      mods.current = { shift: false, alt: false, ctrl: false }
      scheduleRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  return (
    <SelectionContextMenu where="canvas">
      <div
        ref={viewportRef}
        className={s.viewport}
        role="application"
        aria-roledescription="canvas"
        aria-label="Design canvas"
        aria-describedby="canvas-help"
        data-shortcut-scope
        // biome-ignore lint/a11y/noNoninteractiveTabindex: role="application" is the interactive canvas widget; it must be in the Tab order.
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        onFocus={(e) => {
          if (e.target === e.currentTarget && lastTab.current > performance.now() - 300)
            e.currentTarget.dataset.tabFocus = ''
        }}
        onBlur={(e) => {
          if (e.target === e.currentTarget) delete e.currentTarget.dataset.tabFocus
        }}
        onDragOver={onDragOver}
        onDrop={onDrop}
        data-tool={tool === 'select' ? undefined : tool}
        onPointerCancel={() => cancelRef.current()}
        onLostPointerCapture={() => cancelRef.current()}
        // Middle-click must pan, never start the browser's autoscroll.
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault()
        }}
        onPointerLeave={() => {
          pointer.current = null
          if (guideHover.current) {
            guideHover.current = null
            scheduleRef.current()
          }
          if (bandHover.current) {
            bandHover.current = null
            scheduleRef.current()
          }
          if (hover.current) {
            hover.current = null
            scheduleRef.current()
          }
        }}
      >
        <div ref={worldRef} className={s.world}>
          {frameIds.map((id) => (
            <FrameHost key={id} id={id} tier={tierOf(lod, id)} />
          ))}
        </div>
        <canvas ref={overlayRef} className={s.overlay} aria-hidden />
        {guideEdit ? (
          <GuideInput
            edit={guideEdit}
            onDone={(value) => {
              setGuideEdit(null)
              if (value !== null)
                setGuideOffset(services, guideEdit.ownerId, guideEdit.guideId, value)
              viewportRef.current?.focus({ preventScroll: true })
            }}
          />
        ) : null}
        <p id="canvas-help" className={s.srOnly}>
          Enter selects the first layer inside, Shift+Enter or Escape goes up a level, Tab and
          Shift+Tab move between layers at the same level, Ctrl+A selects all of them, arrow keys
          nudge by 1 pixel (Shift for 10). In an auto layout, arrow keys along its direction change
          the order instead. Delete removes. Escape clears the selection so Tab leaves the canvas.
          Scroll or hold Space and drag to pan; Ctrl+scroll to zoom.
        </p>
        <SelectionStatus />
        <Toolbar />
      </div>
    </SelectionContextMenu>
  )
}

const fmt = (v: number) => String(Math.round(v * 100) / 100)

/** Commit rounding: 0.01 (FEEL.md §4). */
function rounded(op: Op): Op {
  if (op.op !== 'update') return op
  const set: Record<string, unknown> = { ...op.set }
  for (const key of ['x', 'y', 'rotation'] as const)
    if (typeof set[key] === 'number') set[key] = round2(set[key] as number)
  for (const key of ['width', 'height'] as const) {
    const v = set[key] as { value?: number } | undefined
    if (v && typeof v.value === 'number') set[key] = { ...v, value: round2(v.value) }
  }
  return { ...op, set } as Op
}

/**
 * The inline guide value (Penpot guides.cljs guide-pill editing): a small field on the ruler at the
 * guide, its text pre-selected. Enter or blur commits (owner-relative), Escape cancels.
 */
function GuideInput({
  edit,
  onDone,
}: {
  edit: { axis: 'x' | 'y'; at: number; value: string }
  onDone: (value: number | null) => void
}) {
  const done = useRef(false)
  const finish = (value: number | null) => {
    if (done.current) return
    done.current = true
    onDone(value)
  }
  const parse = (text: string) => {
    const n = Number(text.trim())
    return text.trim() !== '' && Number.isFinite(n) ? Math.round(n * 100) / 100 : null
  }
  const style =
    edit.axis === 'x'
      ? { left: Math.round(edit.at - 24), top: 0 }
      : { left: 0, top: Math.round(edit.at - 10) }
  return (
    <input
      className={s.guideInput}
      style={style}
      aria-label={edit.axis === 'x' ? 'Vertical guide position' : 'Horizontal guide position'}
      defaultValue={edit.value}
      inputMode="decimal"
      // biome-ignore lint/a11y/noAutofocus: the field opens on a double-click and is edited at once.
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(parse(e.currentTarget.value))
        else if (e.key === 'Escape') finish(null)
      }}
      onBlur={(e) => finish(parse(e.currentTarget.value))}
    />
  )
}

/** Announces the selection to screen readers (the overlay itself is a picture). */
function SelectionStatus() {
  const ids = useUi((u) => u.selection)
  const primary = useNode(ids.at(-1) ?? null)
  const { store } = useServices()
  let text = ''
  if (ids.length > 1) text = `${ids.length} layers selected`
  else if (primary) {
    const frameId = store.doc.frameOf(primary.id)
    const frame = frameId && frameId !== primary.id ? store.get(frameId) : undefined
    text = `${primary.name}, ${typeName(primary.type).toLowerCase()}${frame ? `, in ${frame.name}` : ''}`
  }
  return (
    <p className={s.srOnly} role="status">
      {text}
    </p>
  )
}

function sameLod(a: LodState, b: LodState): boolean {
  if (a.live.size !== b.live.size || a.parked.length !== b.parked.length) return false
  for (const id of a.live) if (!b.live.has(id)) return false
  return a.parked.every((id) => b.parked.includes(id))
}

/**
 * One top-level frame. Live: the real iframe. Parked: the placeholder shows while the iframe is
 * kept (hidden) underneath so it comes back instantly. Placeholder: just the rectangle.
 */
const FrameHost = memo(function FrameHost({
  id,
  tier,
}: {
  id: string
  tier: 'live' | 'parked' | 'placeholder'
}) {
  const node = useNode(id)
  if (node?.type !== 'frame') return null
  const { width, height } = frameSize(node)
  const style = { left: node.x ?? 0, top: node.y ?? 0, width, height }
  // The top-most visible fill, like the live frame shows.
  const fill = node.fills?.filter((f) => f.visible !== false).at(-1)
  return (
    <div className={s.frame} style={style} data-tier={tier} data-hidden={node.hidden || undefined}>
      {tier !== 'live' ? (
        <div
          className={s.placeholder}
          style={{ background: fill ? paintBackground(fill) : '#ffffff' }}
        />
      ) : null}
      {tier !== 'placeholder' ? <LiveFrame id={id} /> : null}
    </div>
  )
})

/** Owns the iframe and its renderer; patches it on every document change touching this frame. */
function LiveFrame({ id }: { id: string }) {
  const { store, frames } = useServices()
  const ref = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const iframe = ref.current
    if (!iframe) return
    let renderer: FrameRenderer | null = null
    let pending: Set<string> | null | 'all' = null
    let raf = 0
    const flush = () => {
      raf = 0
      if (!renderer || pending === null) return
      renderer.update(pending === 'all' ? null : pending)
      pending = null
    }
    let unregister = () => {}
    const offTouched = store.subscribeTouched((touched) => {
      if (touched === null) pending = 'all'
      else if (pending !== 'all') {
        pending ??= new Set()
        for (const t of touched) pending.add(t)
      }
      if (!raf) raf = requestAnimationFrame(flush)
    })
    const onLoad = () => {
      const doc = iframe.contentDocument
      // The initial about:blank has no CSP yet; build only inside the secured srcdoc page.
      if (doc?.URL !== 'about:srcdoc') return
      renderer = new FrameRenderer(store, id, doc)
      renderer.mount()
      unregister()
      unregister = frames.register(id, renderer, flush)
    }
    iframe.addEventListener('load', onLoad)
    if (iframe.contentDocument?.readyState === 'complete' && iframe.contentDocument.body) onLoad()
    return () => {
      unregister()
      offTouched()
      iframe.removeEventListener('load', onLoad)
      if (raf) cancelAnimationFrame(raf)
      renderer?.dispose()
    }
  }, [store, frames, id])
  return (
    <iframe
      ref={ref}
      className={s.iframe}
      title={`Frame ${store.get(id)?.name ?? ''}`}
      srcDoc={FRAME_SRCDOC}
      sandbox="allow-same-origin"
      tabIndex={-1}
      aria-hidden
    />
  )
}
