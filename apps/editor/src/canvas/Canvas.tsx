import { frameSize } from '@canvas/codec'
import {
  type Camera,
  computeLod,
  createWheelSteps,
  detectWheelPlatform,
  EMPTY_LOD,
  fitRect,
  type LodState,
  pan,
  rasterScale,
  rectToScreen,
  screenToWorld,
  tierOf,
  unionRects,
  type Vec,
  zoomAt,
} from '@canvas/geometry'
import type { CanvasNode } from '@canvas/schema'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { describeFailure, useNode, useServices, useUi } from '../state/app.ts'
import { isShortcutSurface, isTypingTarget } from '../ui/shortcuts.ts'
import { cameraActions, FIT_PADDING, frameRect, pageFrames } from './cameraActions.ts'
import s from './canvas.module.css'
import { FRAME_SRCDOC, FrameRenderer } from './frameRenderer.ts'
import { DRAG_THRESHOLD, type Drag, HANDLE_CURSOR, hitHandle, resizeRect } from './interaction.ts'
import { drawOverlay, titleBand } from './overlay.ts'

/** FEEL.md §2: hover comes back this long after the camera stops. */
const HOVER_RESUME_MS = 64

const inside = (r: { x: number; y: number; width: number; height: number }, p: Vec) =>
  p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height

/**
 * The infinite canvas: camera, frames (live iframes or placeholders), and a screen-space overlay
 * for frame names and selection. Camera moves style the world element directly; React only
 * re-renders when the set of frames or their detail level changes.
 */
export function Canvas({ pageId }: { pageId: string | null }) {
  const services = useServices()
  const { camera } = services
  const page = useNode(pageId)
  const frameIds = page?.children ?? []
  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const [lod, setLod] = useState<LodState>(EMPTY_LOD)
  const lodRef = useRef(lod)
  lodRef.current = lod
  const hover = useRef<string | null>(null)
  const pointer = useRef<Vec | null>(null)
  const drag = useRef<Drag>({ kind: 'idle' })
  const space = useRef(false)
  const scheduleRef = useRef<() => void>(() => {})
  const cancelRef = useRef<() => void>(() => {})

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
    return () => camera.remember(pageId)
  }, [pageId, camera])

  /** Topmost frame under a screen point: frame bodies first, then name bands (as wide as the name). */
  const frameAt = (p: Vec): string | null => {
    const frames = pageFrames(services, pageId)
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i] as CanvasNode
      if (inside(rectToScreen(camera.camera, frameRect(f)), p)) return f.id
    }
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i] as CanvasNode
      const band = titleBand(rectToScreen(camera.camera, frameRect(f)), f.name)
      if (band && inside(band, p)) return f.id
    }
    return null
  }

  // ---- level of detail + overlay, recomputed after camera / document / selection changes ----
  // frameAt reads only refs and stable services; it is recreated each render on purpose.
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
      const d = drag.current
      drawOverlay(
        overlay,
        size,
        camera.camera,
        frames.map((f) => ({ id: f.id, name: f.name, rect: frameRect(f) })),
        {
          selectedId: useUi.getState().selectedId,
          hoverId: d.kind === 'idle' && !camera.moving ? hover.current : null,
          showHandles: d.kind !== 'moving' && d.kind !== 'panning',
        },
      )
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(run)
    }
    // Hover is stale while the camera moves; recompute it shortly after the camera stops.
    const onCamera = () => {
      schedule()
      if (hoverTimer) clearTimeout(hoverTimer)
      hoverTimer = setTimeout(() => {
        hoverTimer = null
        if (pointer.current && drag.current.kind === 'idle')
          hover.current = frameAt(pointer.current)
        schedule()
      }, HOVER_RESUME_MS)
    }
    scheduleRef.current = schedule
    schedule()
    const offCamera = camera.subscribe(onCamera)
    const offDoc = services.store.subscribe(schedule)
    const offUi = useUi.subscribe(schedule)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (hoverTimer) clearTimeout(hoverTimer)
      offCamera()
      offDoc()
      offUi()
    }
  }, [camera, services, pageId])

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

  const selectedHandleAt = (p: Vec) => {
    const id = useUi.getState().selectedId
    const node = id ? services.store.get(id) : undefined
    if (node?.type !== 'frame' || node.parentId !== pageId) return null
    const handle = hitHandle(rectToScreen(camera.camera, frameRect(node)), p)
    return handle ? { id: node.id, handle } : null
  }

  const online = () => services.connection.state.kind === 'open'

  const finishGesture = (commit: boolean) => {
    const d = drag.current
    drag.current = { kind: 'idle' }
    delete viewportRef.current?.dataset.panning
    if (d.kind !== 'moving' && d.kind !== 'resizing') {
      scheduleRef.current()
      return
    }
    const node = services.store.get(d.frameId)
    if (!commit || !node) {
      services.store.clearPreview()
      return
    }
    const size = frameSize(node)
    const set: Record<string, unknown> = { x: node.x ?? 0, y: node.y ?? 0 }
    if (d.kind === 'resizing') {
      set.width = { ...(node.width ?? {}), mode: 'fixed', value: size.width }
      set.height = { ...(node.height ?? {}), mode: 'fixed', value: size.height }
    }
    const unchanged =
      set.x === d.startRect.x &&
      set.y === d.startRect.y &&
      (d.kind === 'moving' ||
        (size.width === d.startRect.width && size.height === d.startRect.height))
    if (unchanged) {
      services.store.clearPreview()
      return
    }
    services.store.commitPending()
    services.connection
      .run('node.update', {
        id: d.frameId,
        set,
        label: d.kind === 'moving' ? `Move ${node.name}` : `Resize ${node.name}`,
      })
      .then(() => services.store.settlePending())
      .catch((error: unknown) => {
        services.store.clearPreview()
        useUi.getState().toast({ level: 'error', message: describeFailure(error) })
      })
  }
  cancelRef.current = () => {
    if (drag.current.kind !== 'idle') finishGesture(false)
  }

  const capture = (el: Element, pointerId: number) => {
    try {
      el.setPointerCapture(pointerId)
    } catch {}
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = screenPoint(e)
    pointer.current = p
    viewportRef.current?.focus({ preventScroll: true })
    if (e.button === 1 || (e.button === 0 && space.current)) {
      e.preventDefault()
      capture(e.currentTarget, e.pointerId)
      drag.current = { kind: 'panning', pointerId: e.pointerId, last: p }
      e.currentTarget.dataset.panning = 'true'
      return
    }
    if (e.button !== 0) return
    capture(e.currentTarget, e.pointerId)
    const handle = selectedHandleAt(p)
    drag.current = {
      kind: 'pressed',
      pointerId: e.pointerId,
      start: p,
      frameId: handle?.id ?? frameAt(p),
      handle: handle?.handle ?? null,
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = screenPoint(e)
    pointer.current = p
    const d = drag.current
    if (d.kind === 'idle') {
      // The hand tool's cursor wins over handle cursors.
      const handle = space.current ? null : selectedHandleAt(p)
      e.currentTarget.style.cursor = handle ? HANDLE_CURSOR[handle.handle] : ''
      const over = camera.moving ? null : frameAt(p)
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
    if (d.kind === 'pressed') {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_THRESHOLD || !d.frameId) return
      const node = services.store.get(d.frameId)
      if (!node || !online() || node.locked) return
      useUi.getState().select(d.frameId)
      drag.current = d.handle
        ? {
            kind: 'resizing',
            pointerId: d.pointerId,
            frameId: d.frameId,
            handle: d.handle,
            start: d.start,
            startRect: frameRect(node),
          }
        : {
            kind: 'moving',
            pointerId: d.pointerId,
            frameId: d.frameId,
            start: d.start,
            startRect: frameRect(node),
          }
    }
    const g = drag.current
    if (g.kind !== 'moving' && g.kind !== 'resizing') return
    // The object follows the full delta from the press point (FEEL.md: no jump at the threshold).
    const startWorld = screenToWorld(camera.camera, g.start)
    const nowWorld = screenToWorld(camera.camera, p)
    const dx = nowWorld.x - startWorld.x
    const dy = nowWorld.y - startWorld.y
    const node = services.store.get(g.frameId)
    if (!node) {
      // Deleted elsewhere mid-drag.
      finishGesture(false)
      return
    }
    if (g.kind === 'moving') {
      services.store.setPreview([
        {
          op: 'update',
          id: g.frameId,
          set: { x: Math.round(g.startRect.x + dx), y: Math.round(g.startRect.y + dy) },
        },
      ])
    } else {
      const r = resizeRect(g.startRect, g.handle, dx, dy)
      services.store.setPreview([
        {
          op: 'update',
          id: g.frameId,
          set: {
            x: r.x,
            y: r.y,
            width: { ...(node.width ?? {}), mode: 'fixed', value: r.width },
            height: { ...(node.height ?? {}), mode: 'fixed', value: r.height },
          },
        },
      ])
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d.kind === 'idle' || d.pointerId !== e.pointerId) return
    if (d.kind === 'pressed') {
      drag.current = { kind: 'idle' }
      useUi.getState().select(d.frameId)
      return
    }
    if (d.kind === 'panning') {
      finishGesture(false)
      return
    }
    finishGesture(true)
  }

  // Escape cancels any gesture in progress (FEEL.md §2).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kind = drag.current.kind
      if (e.key === 'Escape' && kind !== 'idle') {
        e.preventDefault()
        e.stopImmediatePropagation()
        cancelRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <div
      ref={viewportRef}
      className={s.viewport}
      role="application"
      aria-roledescription="canvas"
      aria-label="Canvas. Scroll or drag with space to pan; Ctrl+scroll or pinch to zoom."
      data-shortcut-scope
      tabIndex={-1}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => cancelRef.current()}
      onLostPointerCapture={() => cancelRef.current()}
      // Middle-click must pan, never start the browser's autoscroll.
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault()
      }}
      onPointerLeave={() => {
        pointer.current = null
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
    </div>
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
          style={{ background: fill?.color ?? '#ffffff', opacity: fill?.opacity ?? 1 }}
        />
      ) : null}
      {tier !== 'placeholder' ? <LiveFrame id={id} /> : null}
    </div>
  )
})

/** Owns the iframe and its renderer; patches it on every document change touching this frame. */
function LiveFrame({ id }: { id: string }) {
  const { store } = useServices()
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
    }
    iframe.addEventListener('load', onLoad)
    if (iframe.contentDocument?.readyState === 'complete' && iframe.contentDocument.body) onLoad()
    return () => {
      offTouched()
      iframe.removeEventListener('load', onLoad)
      if (raf) cancelAnimationFrame(raf)
      renderer?.dispose()
    }
  }, [store, id])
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
