// The canvas engine: camera, object boxes, live frames, snapshots, selection and drag.
// Imperative on purpose: nothing here re-renders through React, so camera motion costs one style
// write per frame (planning/06). React only draws the chrome around it (App.tsx).
//
// Object states (planning/05 §5): unloaded → loading → live ⇄ paused → unloaded.
// While the camera moves, live frames that have a snapshot are hidden behind it and paused
// (research/10 S11: 143 fps pan / 129 fps zoom vs 31–50 with frames visible).
import {
  type Camera,
  createWheelSteps,
  detectWheelPlatform,
  fitRect,
  pan,
  type Rect,
  unionRects,
  zoomAt,
} from '@canvas/geometry'
import { CONNECT, type FromObject, type ToObject } from '@canvas/runtime'
import { createMountGate, pickEvictions } from '../frames/liveViews.ts'
import {
  api,
  type ObjectView,
  type Round,
  type ServerMessage,
  type WorkspaceView,
} from '../state/api.ts'

export const LIVE_CAP = 12
export const PAUSED_CAP = 16
export const LIVE_ENTER_PX = 240
export const LIVE_STAY_PX = 200
const SETTLE_MS = 150
const SNAPSHOT_SETTLE_MS = 600
const SNAPSHOT_REFRESH_MS = 15_000
/** Wobble allowed before a press becomes a drag: mouse 3px, pen 6px, touch 10px. */
const DRAG_THRESHOLD: Record<string, number> = { mouse: 3, pen: 6, touch: 10 }
/** Full-size JPEGs scaled down to a few % cost raster time on every pan (measured: 112 → 144 fps
 * at fit-all with 100 objects when they were hidden), so far zoom shows a small copy. */
const SNAP_SMALL = 640
/** Objects in a round start this far below its origin (apps/server/src/store/store.ts). */
const LABEL_SPACE = 80
/** Round names can be 120 characters; a toast only needs enough to recognise the round. */
const short = (name: string, max = 48) => (name.length > max ? `${name.slice(0, max - 1)}…` : name)
const SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads'

type FrameState = 'unloaded' | 'loading' | 'live' | 'paused'

interface Obj {
  view: ObjectView
  el: HTMLDivElement
  /** Small copy of the snapshot (≤ SNAP_SMALL px wide): what shows at far zoom. */
  snap: HTMLImageElement
  /** Full-size snapshot, loaded only while the object is wider than SNAP_SMALL on screen. */
  hi: HTMLImageElement
  snapUrl: string | null
  smallUrl: string | null
  snapSeq: number
  label: HTMLDivElement
  frame: HTMLIFrameElement | null
  port: MessagePort | null
  state: FrameState
  readyAt: number
  lastSeen: number
  snapHash: string | null
  lastCapture: number
  errors: number
}

export interface EngineEvents {
  selection: (ids: string[]) => void
  camera: (camera: Camera) => void
  entered: (id: string | null) => void
  stats: (s: { live: number; paused: number; total: number }) => void
  notice: (
    level: 'info' | 'warning' | 'error',
    message: string,
    action?: { label: string; run: () => void },
  ) => void
  /** Inspector messages from an object (planning/11 §3.2), and its page becoming ready again. */
  object?: (id: string, msg: FromObject) => void
  /** Esc, before the canvas handles it: return true when it was used (e.g. stop picking). */
  escape?: () => boolean
  /** A double-click on the canvas: the object under it, or null on empty canvas. */
  dblclick?: (id: string | null) => void
  /**
   * The comment tool (roadmap Phase 5): a press on an object (its label = the whole object) or a box
   * dragged around objects. client = the press point in screen px.
   */
  comment?: (
    at:
      | { kind: 'object'; id: string; label: boolean; client: { x: number; y: number } }
      | { kind: 'group'; ids: string[] },
  ) => void
}

/** Where an object's page sits on screen: its box relative to the stage and its scale (screen px per page px). */
export interface FrameBox {
  x: number
  y: number
  width: number
  height: number
  scale: number
}

export type Tool = 'select' | 'hand' | 'comment'

const objectOrigin = (id: string) => `${location.protocol}//${id}.obj.localhost:${location.port}`

export class CanvasEngine {
  readonly stage: HTMLElement
  private readonly world: HTMLDivElement
  private readonly on: EngineEvents
  private readonly obstacles: () => DOMRect[]
  private cam: Camera = { x: 80, y: 80, zoom: 0.3 }
  private objects = new Map<string, Obj>()
  private rounds = new Map<string, { round: Round; el: HTMLDivElement }>()
  private selection = new Set<string>()
  private entered: string | null = null
  private tool: Tool = 'select'
  private spaceDown = false
  private moving = false
  private settleTimer = 0
  private gate = createMountGate()
  private wheelStep = createWheelSteps(detectWheelPlatform(navigator.platform, navigator.userAgent))
  private ticker = 0
  private capturing = false
  private captureBackoff = 0
  private captureRetryAt = 0
  private sessionTimer = 0
  /** The user's own create/restore is about to echo back as objects.created: no "new objects" toast. */
  private quietCreatesUntil = 0
  private cameraTimer = 0
  private lastVisible: string[] = []
  private disposers: (() => void)[] = []
  private lastDeleted: string[] = []
  private drag:
    | null
    | { kind: 'pan'; x: number; y: number; id: number }
    | {
        kind: 'move'
        x: number
        y: number
        id: number
        started: boolean
        origins: Map<string, { x: number; y: number }>
        target: string
        additive: boolean
        /** Shift-press on an object already selected: it leaves the selection on release, not press. */
        toggleOff: boolean
      }
    | {
        kind: 'marquee'
        x: number
        y: number
        id: number
        /** Stage px where the drag began. */
        sx: number
        sy: number
        started: boolean
        mode: 'replace' | 'add' | 'remove'
        base: Set<string>
        hits: string[]
      }
    | { kind: 'resize'; x: number; y: number; id: number; target: string; w: number; h: number } =
    null

  constructor(stage: HTMLElement, on: EngineEvents, obstacles: () => DOMRect[] = () => []) {
    this.stage = stage
    this.on = on
    this.obstacles = obstacles
    this.world = document.createElement('div')
    this.world.className = 'world'
    stage.append(this.world)
    this.bind()
    this.ticker = window.setInterval(() => this.tick(), SETTLE_MS)
  }

  // --- data ------------------------------------------------------------------------------------

  load(ws: WorkspaceView, { keepCamera = false } = {}) {
    if (!keepCamera) this.cam = { ...ws.camera }
    const seen = new Set<string>()
    for (const v of ws.objects) {
      seen.add(v.id)
      const o = this.objects.get(v.id)
      if (o) this.updateObject(o, v)
      else this.addObject(v)
    }
    for (const id of [...this.objects.keys()]) if (!seen.has(id)) this.removeObject(id)
    const seenRounds = new Set<string>()
    for (const r of ws.rounds) {
      seenRounds.add(r.id)
      this.renderRound(r)
    }
    for (const [id, r] of this.rounds) {
      if (!seenRounds.has(id)) {
        r.el.remove()
        this.rounds.delete(id)
      }
    }
    for (const id of [...this.selection]) if (!this.objects.has(id)) this.selection.delete(id)
    this.applyCollapse()
    this.applyCamera()
    this.emitSelection()
  }

  async handle(msg: ServerMessage) {
    if (msg.type === 'snapshot') {
      const o = this.objects.get(msg.id)
      if (o) this.loadSnapshot(o, msg.at, msg.contentHash)
      return
    }
    if (msg.type !== 'store') return
    const e = msg.event
    const before = new Map([...this.objects].map(([id, o]) => [id, o.view.contentHash]))
    const ws = await api.workspace()
    this.load(ws, { keepCamera: true })
    if (e.type === 'object.changed') {
      const o = this.objects.get(e.id)
      if (!o || before.get(e.id) === o.view.contentHash) return
      this.contentChanged(o, e.files)
    }
    if (e.type === 'objects.created' && e.ids.length) {
      // New objects fade in briefly (minimal motion rule); nothing else moves.
      for (const id of e.ids) {
        const el = this.objects.get(id)?.el
        if (!el) continue
        // Under reduced motion there is no animation, so animationend never fires: skip it.
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) continue
        el.classList.add('enter')
        el.addEventListener('animationend', () => el.classList.remove('enter'), { once: true })
      }
      if (performance.now() > this.quietCreatesUntil)
        this.on.notice(
          'info',
          `${e.ids.length === 1 ? 'New object' : `${e.ids.length} new objects`} in ${short(
            this.rounds.get(e.round)?.round.name ?? 'a new round',
          )}`,
        )
    }
  }

  /** Files changed on disk: hot-swap CSS-only changes, reload otherwise (planning/05 §7). */
  private async contentChanged(o: Obj, files: string[]) {
    // New content: earlier runtime errors no longer describe it. A reload reports again if still broken.
    o.errors = 0
    o.el.classList.remove('has-error')
    if (!o.frame || !o.port) return
    const cssOnly = files.length > 0 && files.every((f) => f.endsWith('.css'))
    if (cssOnly) {
      try {
        const { files: text } = await api.object(o.view.id)
        for (const f of files) {
          const t = text[f]
          if (typeof t === 'string') this.post(o, { type: 'css', file: f, text: t })
        }
        o.readyAt = performance.now()
        return
      } catch {
        // fall through to reload
      }
    }
    this.post(o, { type: 'reload' })
    o.readyAt = 0
  }

  private addObject(v: ObjectView) {
    const el = document.createElement('div')
    el.className = 'obj'
    el.dataset.id = v.id
    const snap = document.createElement('img')
    snap.className = 'snap'
    snap.alt = ''
    snap.draggable = false
    const hi = document.createElement('img')
    hi.className = 'snap snap-hi'
    hi.alt = ''
    hi.draggable = false
    hi.decoding = 'async'
    hi.addEventListener('load', () => hi.classList.add('ok'))
    const label = document.createElement('div')
    label.className = 'obj-label'
    // The name truncates on its own, so a marker after it (· error) always stays in view.
    const labelName = document.createElement('span')
    labelName.className = 'obj-name'
    labelName.dir = 'auto'
    label.append(labelName)
    const ring = document.createElement('div')
    ring.className = 'ring'
    const handle = document.createElement('div')
    handle.className = 'resize'
    handle.dataset.resize = v.id
    el.append(snap, hi, label, ring, handle)
    this.world.append(el)
    const o: Obj = {
      view: v,
      el,
      snap,
      hi,
      snapUrl: null,
      smallUrl: null,
      snapSeq: 0,
      label,
      frame: null,
      port: null,
      state: 'unloaded',
      readyAt: 0,
      lastSeen: 0,
      snapHash: null,
      lastCapture: 0,
      errors: 0,
    }
    snap.addEventListener('load', () => el.classList.add('has-snap'))
    this.objects.set(v.id, o)
    this.updateObject(o, v)
    if (v.snapshot) this.loadSnapshot(o, 0, v.snapshot)
  }

  private async loadSnapshot(o: Obj, at: number, hash: string) {
    const seq = ++o.snapSeq
    const url = `/api/objects/${o.view.id}/snapshot?v=${hash.slice(0, 12)}-${at}`
    try {
      const blob = await (await fetch(url)).blob()
      const full = await createImageBitmap(blob)
      let small: Blob = blob
      if (full.width > SNAP_SMALL) {
        const bmp = await createImageBitmap(blob, {
          resizeWidth: SNAP_SMALL,
          resizeQuality: 'medium',
        })
        const c = new OffscreenCanvas(bmp.width, bmp.height)
        c.getContext('2d')?.drawImage(bmp, 0, 0)
        bmp.close()
        small = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
      }
      full.close()
      if (seq !== o.snapSeq || !this.objects.has(o.view.id)) return
      if (o.smallUrl) URL.revokeObjectURL(o.smallUrl)
      o.smallUrl = URL.createObjectURL(small)
      o.snap.src = o.smallUrl
      o.snapUrl = url
      o.snapHash = hash
      o.el.classList.toggle('stale', hash !== o.view.contentHash)
      if (o.el.classList.contains('hi')) this.showHi(o)
    } catch {
      if (seq === o.snapSeq) o.el.classList.remove('has-snap')
    }
  }

  private showHi(o: Obj) {
    if (o.snapUrl && o.hi.getAttribute('src') !== o.snapUrl) {
      o.hi.classList.remove('ok')
      o.hi.src = o.snapUrl
    }
  }

  private updateObject(o: Obj, v: ObjectView) {
    const sizeChanged = !o.view || o.view.width !== v.width || o.view.height !== v.height
    const from = o.view && { x: o.view.x, y: o.view.y }
    o.view = v
    // Moved by Re-flow, Claude or another window (never by this pointer: a drag's own echo lands
    // where the object already is): it travels there, so the eye can follow it.
    const dragged = this.drag?.kind === 'move' && this.drag.origins.has(v.id)
    if (from && !dragged && (from.x !== v.x || from.y !== v.y)) this.glide(o, from)
    const s = o.el.style
    s.left = `${v.x}px`
    s.top = `${v.y}px`
    s.width = `${v.width}px`
    s.height = `${v.height}px`
    s.zIndex = String(v.z)
    s.setProperty('--w', String(v.width))
    const name = v.name.trim() || 'Untitled'
    ;(o.label.firstElementChild as HTMLElement).textContent = name
    o.label.title = `${name} · ${v.id}`
    if (sizeChanged && o.snapHash !== v.contentHash) o.lastCapture = 0
  }

  private removeObject(id: string) {
    const o = this.objects.get(id)
    if (!o) return
    this.unmount(o)
    o.el.remove()
    if (o.smallUrl) URL.revokeObjectURL(o.smallUrl)
    this.objects.delete(id)
    this.selection.delete(id)
    if (this.entered === id) this.leave()
  }

  private renderRound(r: Round) {
    let entry = this.rounds.get(r.id)
    if (!entry) {
      const el = document.createElement('div')
      el.className = 'round'
      // ds-allow raw-element: the engine builds round labels as plain DOM, outside React
      el.innerHTML =
        '<button type="button" class="round-name" data-act="select" dir="auto"></button><span class="round-count"></span><button type="button" class="round-btn" data-act="collapse"></button><button type="button" class="round-btn" data-act="reflow" title="Put this round\'s objects back in a row">Re-flow</button>'
      el.addEventListener('pointerdown', (e) => e.stopPropagation())
      el.addEventListener('click', (e) => {
        const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act
        const round = this.rounds.get(r.id)?.round
        if (!round) return
        const fail = (what: string) => (err: unknown) =>
          this.on.notice('error', `Couldn't ${what} ${round.name}: ${(err as Error).message}`)
        if (act === 'collapse')
          void api
            .patchRound(round.id, { collapsed: !round.collapsed })
            .catch(fail(round.collapsed ? 'show' : 'hide'))
        else if (act === 'reflow') void api.reflow(round.id).catch(fail('re-flow'))
        else this.select(this.membersOf(round.id), false)
      })
      this.world.append(el)
      entry = { round: r, el }
      this.rounds.set(r.id, entry)
    }
    entry.round = r
    entry.el.style.left = `${r.origin.x}px`
    entry.el.style.top = `${r.origin.y + LABEL_SPACE}px`
    ;(entry.el.querySelector('.round-name') as HTMLElement).textContent =
      r.name.trim() || 'Untitled'
    ;(entry.el.querySelector('.round-name') as HTMLElement).setAttribute(
      'aria-label',
      `Select round ${r.name.trim() || 'Untitled'}`,
    )
    entry.el.title = r.prompt ? `${r.name}\n“${r.prompt}”` : r.name
    const n = this.membersOf(r.id).length
    ;(entry.el.querySelector('.round-count') as HTMLElement).textContent = r.collapsed
      ? `${n} hidden`
      : String(n)
    const btn = entry.el.querySelector('[data-act="collapse"]') as HTMLButtonElement
    entry.el.classList.toggle('collapsed', r.collapsed)
    btn.textContent = r.collapsed ? 'Show' : 'Hide'
    btn.setAttribute('aria-label', r.collapsed ? `Show round ${r.name}` : `Hide round ${r.name}`)
  }

  private membersOf(roundId: string) {
    return [...this.objects.values()].filter((o) => o.view.round === roundId).map((o) => o.view.id)
  }

  private applyCollapse() {
    for (const o of this.objects.values()) {
      const hidden = o.view.hidden || !!this.rounds.get(o.view.round)?.round.collapsed
      // Shown again: fades back in (styles.css .obj.reveal). Never on first load.
      if (!hidden && o.el.classList.contains('collapsed')) o.el.classList.add('reveal')
      o.el.classList.toggle('collapsed', hidden)
      if (hidden && o.state !== 'unloaded') this.unmount(o)
    }
  }

  // --- camera ----------------------------------------------------------------------------------

  get camera() {
    return this.cam
  }

  private applyCamera() {
    const { x, y, zoom } = this.cam
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`
    // Labels and rings keep a constant screen size through --inv, so names and outlines never jump
    // when a zoom ends. Still camera: one write on the world. Moving: written only on the elements
    // that use it and are on screen (a write on the world restyles everything inside: ~5 ms/frame).
    if (zoom === this.scaleZoom) return
    if (this.moving) this.applyMotionScale()
    else this.applyScaleVars()
  }

  private scaleZoom = 0
  /** Elements given their own --inv during a zoom; cleared on settle. */
  private motionScaled = new Set<HTMLElement>()

  private applyMotionScale() {
    const { x: cx, y: cy, zoom } = this.cam
    const inv = String(1 / zoom)
    const z = String(zoom)
    const s = this.size()
    const put = (el: HTMLElement) => {
      el.style.setProperty('--inv', inv)
      el.style.setProperty('--z', z)
      this.motionScaled.add(el)
    }
    for (const o of this.objects.values()) {
      const v = o.view
      const x = v.x * zoom + cx
      const y = v.y * zoom + cy
      if (x > s.width || y > s.height || x + v.width * zoom < 0 || y + v.height * zoom < -40)
        continue
      // Selected objects also show a ring and a handle; everyone else only needs the name.
      put(this.selection.has(v.id) ? o.el : o.label)
    }
    for (const r of this.rounds.values()) put(r.el)
  }

  private applyScaleVars() {
    const zoom = this.cam.zoom
    this.scaleZoom = zoom
    for (const el of this.motionScaled) {
      el.style.removeProperty('--inv')
      el.style.removeProperty('--z')
    }
    this.motionScaled.clear()
    this.world.style.setProperty('--inv', String(1 / zoom))
    this.world.style.setProperty('--z', String(zoom))
    // Rows sit ROW_GAP + LABEL_SPACE (480) apart. Far out, the labels no longer fit between rows and
    // would cover the row above: drop object names first, then round names (Figma hides frame names).
    const gap = 480 * zoom
    this.world.classList.toggle('far', gap < 44)
    this.world.classList.toggle('farthest', gap < 20)
  }

  private setCamera(c: Camera) {
    this.cam = c
    this.motion()
    this.applyCamera()
  }

  /** Called on every camera change: hide live frames behind snapshots until the camera settles. */
  private motion() {
    if (!this.moving) {
      this.moving = true
      this.world.classList.add('moving')
      for (const o of this.objects.values())
        if (o.state === 'live' && o.view.id !== this.entered) this.post(o, { type: 'pause' })
    }
    clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => this.settle(), SETTLE_MS)
  }

  private settle() {
    this.moving = false
    this.world.classList.remove('moving')
    this.applyScaleVars()
    for (const o of this.objects.values()) if (o.state === 'live') this.post(o, { type: 'resume' })
    this.lod()
    this.on.camera(this.cam)
    clearTimeout(this.cameraTimer)
    this.cameraTimer = window.setTimeout(() => void api.camera(this.cam).catch(() => {}), 1000)
  }

  private size() {
    const r = this.stage.getBoundingClientRect()
    return { width: r.width, height: r.height, left: r.left, top: r.top }
  }

  private visibleRects(): Rect[] {
    return [...this.objects.values()]
      .filter((o) => !o.el.classList.contains('collapsed'))
      .map((o) => o.view)
  }

  fitAll() {
    // Hidden rounds still count: their label (with Show) must land on screen too.
    const hidden = [...this.rounds.values()]
      .filter((r) => r.round.collapsed)
      .map((r) => ({ x: r.round.origin.x, y: r.round.origin.y, width: 480, height: LABEL_SPACE }))
    const r = unionRects([...this.visibleRects(), ...hidden])
    if (r) this.setCamera(fitRect(this.fitArea(), r, 64, 1))
  }

  fitSelection() {
    const r = unionRects(
      [...this.selection]
        .map((id) => this.objects.get(id)?.view)
        .filter((v): v is ObjectView => !!v),
    )
    if (r) this.setCamera(fitRect(this.fitArea(), r, 64, 1))
  }

  /** Fit into the stage minus the bottom toolbar (16px gap + 44px bar), so nothing lands under it. */
  private fitArea() {
    const s = this.size()
    return { width: s.width, height: Math.max(100, s.height - 60) }
  }

  resetZoom() {
    const s = this.size()
    this.setCamera(zoomAt(this.cam, 1 / this.cam.zoom, { x: s.width / 2, y: s.height / 2 }))
  }

  zoomBy(factor: number) {
    const s = this.size()
    this.setCamera(zoomAt(this.cam, factor, { x: s.width / 2, y: s.height / 2 }))
  }

  setTool(t: Tool) {
    this.tool = t
    this.stage.dataset.tool = t
  }

  // --- selection & entering ----------------------------------------------------------------------

  select(ids: string[], additive: boolean) {
    if (!additive) this.selection.clear()
    for (const id of ids) {
      if (additive && this.selection.has(id)) this.selection.delete(id)
      else this.selection.add(id)
    }
    this.emitSelection()
  }

  /** Send a message to an object's page (dropped when it isn't mounted). */
  postTo(id: string, msg: ToObject): boolean {
    const o = this.objects.get(id)
    if (!o?.port) return false
    this.post(o, msg)
    return true
  }

  /** The object's page box on screen, relative to the stage; null when it has no page mounted. */
  frameBox(id: string): FrameBox | null {
    const o = this.objects.get(id)
    const f = o?.frame
    if (!o || !f) return null
    const r = f.getBoundingClientRect()
    const s = this.stage.getBoundingClientRect()
    return {
      x: r.left - s.left,
      y: r.top - s.top,
      width: r.width,
      height: r.height,
      scale: r.width / o.view.width,
    }
  }

  /** The object's box on screen (world position through the camera), mounted or not. */
  objectBox(id: string): FrameBox | null {
    const v = this.objects.get(id)?.view
    if (!v) return null
    const { x, y, zoom } = this.cam
    return {
      x: v.x * zoom + x,
      y: v.y * zoom + y,
      width: v.width * zoom,
      height: v.height * zoom,
      scale: zoom,
    }
  }

  /** The id of the object being interacted with, if any. */
  get enteredId() {
    return this.entered
  }

  /** The object's display name (its id if unknown). */
  nameOf(id: string): string {
    const v = this.objects.get(id)?.view
    return v ? v.name.trim() || 'Untitled' : id
  }

  private emitSelection() {
    for (const o of this.objects.values())
      o.el.classList.toggle('selected', this.selection.has(o.view.id))
    const only = this.selection.size === 1 ? [...this.selection][0] : null
    for (const o of this.objects.values()) o.el.classList.toggle('single', o.view.id === only)
    // The round of the selection shows its actions without hover (keyboard and touch can reach them).
    const active = new Set([...this.selection].map((id) => this.objects.get(id)?.view.round))
    for (const { round, el } of this.rounds.values())
      el.classList.toggle('active', active.has(round.id))
    this.on.selection([...this.selection])
    this.pushSession()
  }

  enter(id: string) {
    const o = this.objects.get(id)
    if (!o) return
    if (this.entered && this.entered !== id) this.leave()
    this.entered = id
    this.select([id], false)
    if (o.state === 'unloaded') this.mount(o)
    if (o.state === 'paused') this.resume(o)
    o.el.classList.add('entered')
    if (o.frame) {
      o.frame.style.pointerEvents = 'auto'
      o.frame.tabIndex = 0
      o.frame.focus()
    }
    this.on.entered(id)
  }

  leave() {
    const o = this.entered ? this.objects.get(this.entered) : null
    this.entered = null
    if (o) {
      o.el.classList.remove('entered')
      if (o.frame) {
        o.frame.style.pointerEvents = 'none'
        o.frame.tabIndex = -1
      }
    }
    this.stage.focus()
    this.on.entered(null)
  }

  async deleteSelection() {
    const ids = [...this.selection]
    if (!ids.length) return
    try {
      await api.deleteObjects(ids)
      this.lastDeleted = ids
      this.on.notice(
        'info',
        `${ids.length === 1 ? 'Object' : `${ids.length} objects`} moved to the trash`,
        { label: 'Undo', run: () => void this.undoDelete(ids) },
      )
    } catch (e) {
      this.on.notice('error', (e as Error).message)
    }
  }

  private async undoDelete(ids = this.lastDeleted) {
    // The toast's Undo restores exactly what that delete removed, even after a later delete.
    this.lastDeleted = this.lastDeleted.filter((id) => !ids.includes(id))
    try {
      this.quietCreatesUntil = performance.now() + 3000
      const { restored } = await api.restoreObjects(ids)
      this.load(await api.workspace(), { keepCamera: true })
      this.select(restored, false)
      this.on.notice(
        'info',
        `Restored ${restored.length === 1 ? 'object' : `${restored.length} objects`}`,
      )
    } catch (e) {
      this.on.notice('error', `Could not restore: ${(e as Error).message}`)
    }
  }

  /**
   * Tab / Shift+Tab: keyboard path to every object, in reading order (rows top to bottom). A hidden
   * round is a stop too: its Show button takes focus, so hiding is never a one-way trip.
   */
  private cycleSelection(dir: 1 | -1) {
    type Stop = { key: string; x: number; y: number; go: () => void }
    const stops: Stop[] = [...this.objects.values()]
      .filter((o) => !o.el.classList.contains('collapsed'))
      .map((o) => ({
        key: o.view.id,
        x: o.view.x,
        y: o.view.y,
        go: () => {
          this.stage.focus({ preventScroll: true })
          this.select([o.view.id], false)
          this.fitSelection()
        },
      }))
    for (const { round, el } of this.rounds.values()) {
      if (!round.collapsed) continue
      stops.push({
        key: `round:${round.id}`,
        x: round.origin.x,
        y: round.origin.y,
        go: () => {
          this.select([], false)
          el.querySelector<HTMLElement>('[data-act="collapse"]')?.focus({ preventScroll: true })
        },
      })
    }
    if (!stops.length) return
    stops.sort((a, b) => a.y - b.y || a.x - b.x)
    const inRound = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.round')
    const roundKey = inRound
      ? [...this.rounds.values()].find((r) => r.el === inRound)?.round.id
      : undefined
    const currentKey = roundKey
      ? `round:${roundKey}`
      : this.selection.size
        ? ([...this.selection].at(-1) as string)
        : null
    const current = currentKey ? stops.findIndex((x) => x.key === currentKey) : -1
    ;(stops[(current + dir + stops.length) % stops.length] as Stop).go()
  }

  async newObject() {
    const ws = await api.workspace()
    const scratch = ws.rounds.find((r) => r.name === 'Scratch')
    const files = {
      // ds-allow raw-element: this is a new object's own starter page (user content), not editor UI
      'index.html':
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Untitled</title>\n<link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <main>\n    <h1>Untitled</h1>\n    <button>Click me</button>\n  </main>\n  <script src="script.js"></script>\n</body>\n</html>\n',
      'styles.css':
        'body {\n  margin: 0;\n  font: 16px/1.5 system-ui, sans-serif;\n  display: grid;\n  place-items: center;\n  min-height: 100vh;\n}\n',
      'script.js':
        "document.querySelector('button')?.addEventListener('click', (e) => {\n  e.currentTarget.textContent = 'Clicked'\n})\n",
    }
    try {
      this.quietCreatesUntil = performance.now() + 3000
      const r = await api.createObjects({
        round: scratch ? { id: scratch.id } : { name: 'Scratch' },
        objects: [{ name: 'Untitled', files, viewport: { width: 800, height: 600 } }],
      })
      this.load(await api.workspace(), { keepCamera: true })
      this.select(r.ids, false)
      this.fitSelection()
    } catch (e) {
      this.on.notice('error', (e as Error).message)
    }
  }

  // --- frames ------------------------------------------------------------------------------------

  private post(o: Obj, msg: ToObject) {
    o.port?.postMessage(msg)
  }

  private mount(o: Obj) {
    const f = document.createElement('iframe')
    f.src = `${objectOrigin(o.view.id)}/`
    f.setAttribute('sandbox', SANDBOX)
    f.setAttribute('allow', 'clipboard-write; fullscreen')
    f.title = o.view.name.trim() || 'Untitled'
    f.tabIndex = -1
    f.style.pointerEvents = 'none'
    f.addEventListener('load', () => {
      this.connect(o, f)
      // Fallback if the page never says ready (stub blocked): show it anyway after a moment.
      window.setTimeout(() => this.showFrame(o, f), 1500)
    })
    o.frame = f
    o.state = 'loading'
    o.readyAt = 0
    o.el.append(f)
    o.el.classList.add('mounted')
  }

  /** Reveal a frame only once its page has painted, so its white default never flashes over the
   * picture underneath. Two animation frames after `ready` is after the first paint. */
  private showFrame(o: Obj, f: HTMLIFrameElement) {
    if (o.frame !== f || o.el.classList.contains('frame-ready')) return
    o.el.classList.add('frame-ready')
  }

  private connect(o: Obj, f: HTMLIFrameElement) {
    if (o.frame !== f || !f.contentWindow) return
    const ch = new MessageChannel()
    o.port?.close()
    o.port = ch.port1
    ch.port1.onmessage = (m) => this.fromObject(o, m.data as FromObject)
    f.contentWindow.postMessage({ type: CONNECT }, objectOrigin(o.view.id), [ch.port2])
  }

  private fromObject(o: Obj, d: FromObject) {
    if (!d || typeof d !== 'object') return
    switch (d.type) {
      case 'ready':
        o.readyAt = performance.now()
        if (o.state === 'loading') o.state = 'live'
        {
          const f = o.frame
          if (f) requestAnimationFrame(() => requestAnimationFrame(() => this.showFrame(o, f)))
        }
        if (o.state === 'paused' || (this.moving && o.view.id !== this.entered))
          this.post(o, { type: 'pause' })
        this.on.object?.(o.view.id, d)
        break
      case 'hover':
      case 'picked':
      case 'boxes':
      case 'lost':
      case 'using':
      case 'pick-toggle':
      case 'css-applied':
        this.on.object?.(o.view.id, d)
        break
      case 'error':
        o.errors++
        o.el.classList.add('has-error')
        void api.reportError(o.view.id, d).catch(() => {})
        // The files panel shows it at its line.
        this.on.object?.(o.view.id, d)
        break
      case 'wheel': {
        if (!o.frame) break
        const r = o.frame.getBoundingClientRect()
        const s = this.size()
        const k = r.width / o.view.width
        const step = this.wheelStep({
          deltaX: d.dx,
          deltaY: d.dy,
          deltaMode: d.mode,
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          timeStamp: performance.now(),
        } as never)
        if (step.kind === 'zoom')
          this.setCamera(
            zoomAt(this.cam, step.scale, {
              x: r.left - s.left + d.x * k,
              y: r.top - s.top + d.y * k,
            }),
          )
        break
      }
      case 'escape':
        if (this.on.escape?.()) break
        if (this.entered === o.view.id) this.leave()
        break
      case 'zoom':
        if (d.zoom === 'in') this.zoomBy(2)
        else if (d.zoom === 'out') this.zoomBy(0.5)
        else this.resetZoom()
        break
    }
  }

  private pause(o: Obj) {
    if (o.state !== 'live') return
    o.state = 'paused'
    this.post(o, { type: 'pause' })
    o.el.classList.add('paused')
  }

  private resume(o: Obj) {
    if (o.state !== 'paused') return
    o.state = 'live'
    o.el.classList.remove('paused')
    if (!this.moving) this.post(o, { type: 'resume' })
  }

  private unmount(o: Obj) {
    o.port?.close()
    o.port = null
    o.frame?.remove()
    o.frame = null
    o.state = 'unloaded'
    o.el.classList.remove('mounted', 'paused', 'frame-ready')
  }

  /** Live budget pass (planning/05 §5): who is live, who pauses, who unloads. */
  private lod() {
    const now = performance.now()
    const s = this.size()
    const margin = 100
    const cx = s.width / 2
    const cy = s.height / 2
    const visible = new Set<string>()
    const want: { o: Obj; d: number }[] = []
    for (const o of this.objects.values()) {
      if (o.el.classList.contains('collapsed')) continue
      const v = o.view
      const x = v.x * this.cam.zoom + this.cam.x
      const y = v.y * this.cam.zoom + this.cam.y
      const w = v.width * this.cam.zoom
      const h = v.height * this.cam.zoom
      if (x > s.width + margin || y > s.height + margin || x + w < -margin || y + h < -margin)
        continue
      visible.add(v.id)
      o.lastSeen = now
      const hi = w > SNAP_SMALL
      if (hi !== o.el.classList.contains('hi')) {
        o.el.classList.toggle('hi', hi)
        if (hi) this.showHi(o)
        else {
          o.hi.removeAttribute('src')
          o.hi.classList.remove('ok')
        }
      }
      const min = o.state === 'live' ? LIVE_STAY_PX : LIVE_ENTER_PX
      if (w >= min) want.push({ o, d: Math.hypot(x + w / 2 - cx, y + h / 2 - cy) })
    }
    want.sort((a, b) => a.d - b.d)
    const live = new Set(want.slice(0, LIVE_CAP).map((w) => w.o))
    if (this.entered) {
      const e = this.objects.get(this.entered)
      if (e) live.add(e)
    }
    for (const o of this.objects.values()) {
      if (live.has(o)) {
        if (o.state === 'paused') this.resume(o)
      } else if (o.state === 'live' || o.state === 'loading') this.pause(o)
    }
    for (const { o } of want.slice(0, LIVE_CAP)) {
      if (o.state !== 'unloaded') continue
      if (!this.gate(now)) break
      this.mount(o)
    }
    const lastSeen = new Map<string, number>()
    for (const o of this.objects.values())
      if (o.state !== 'unloaded') lastSeen.set(o.view.id, o.lastSeen)
    const evict = pickEvictions({
      lastSeen,
      visible,
      onCanvas: new Set(this.objects.keys()),
      now,
      budget: { count: LIVE_CAP + PAUSED_CAP, area: Number.POSITIVE_INFINITY, tap: false },
    })
    for (const id of evict) {
      const o = this.objects.get(id)
      if (o && id !== this.entered) this.unmount(o)
    }
    const vis = [...visible].sort()
    if (vis.join() !== this.lastVisible.join()) {
      this.lastVisible = vis
      this.pushSession()
    }
    let nl = 0
    let np = 0
    for (const o of this.objects.values()) {
      if (o.state === 'live' || o.state === 'loading') nl++
      else if (o.state === 'paused') np++
    }
    this.on.stats({ live: nl, paused: np, total: this.objects.size })
  }

  private tick() {
    if (this.moving || this.drag) return
    this.lod()
    void this.captureNext()
  }

  /** Refresh pictures of settled, fully visible live frames: stale ones first, the rest every
   * SNAPSHOT_REFRESH_MS. One capture of the whole window serves them all; each object is cropped
   * out here. The window is never captured clipped: Chrome shows a clipped capture stretched over
   * the visible window for a moment (the "object suddenly huge" flicker). */
  private async captureNext() {
    if (this.capturing || document.visibilityState !== 'visible') return
    const now = performance.now()
    const s = this.size()
    const blockers = this.obstacles()
    const picks: { o: Obj; r: DOMRect; hash: string; stale: boolean }[] = []
    for (const o of this.objects.values()) {
      if (o.state !== 'live' || !o.frame || !o.readyAt || now - o.readyAt < SNAPSHOT_SETTLE_MS)
        continue
      const stale = o.snapHash !== o.view.contentHash || !o.el.classList.contains('has-snap')
      if (!stale && now - o.lastCapture < SNAPSHOT_REFRESH_MS) continue
      const r = o.frame.getBoundingClientRect()
      if (
        r.width < 32 ||
        r.left < s.left ||
        r.top < s.top ||
        r.right > s.left + s.width ||
        r.bottom > s.top + s.height
      )
        continue
      if (
        blockers.some(
          (b) => r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom,
        )
      )
        continue
      picks.push({ o, r, hash: o.view.contentHash, stale })
    }
    if (!picks.length || now < this.captureRetryAt) return
    picks.sort((a, b) => Number(b.stale) - Number(a.stale))
    this.capturing = true
    const cam = this.cam
    try {
      const blob = await api.captureWindow()
      // The camera or an object moved while capturing: the rects no longer match the picture.
      if (this.moving || this.drag || this.cam !== cam) return
      const full = await createImageBitmap(blob)
      const k = full.width / window.innerWidth
      for (const { o, r, hash } of picks) {
        if (!this.objects.has(o.view.id) || o.view.contentHash !== hash) continue
        o.lastCapture = now
        const w = Math.round(r.width * k)
        const h = Math.round(r.height * k)
        const c = new OffscreenCanvas(w, h)
        c.getContext('2d')?.drawImage(
          full,
          r.left * k,
          r.top * k,
          r.width * k,
          r.height * k,
          0,
          0,
          w,
          h,
        )
        const jpeg = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
        await api.putSnapshot(o.view.id, await toBase64(jpeg), hash).catch(() => {})
      }
      full.close()
      this.captureBackoff = 0
    } catch {
      // No window (a normal browser tab) or capture failed: back off 2s, 4s… up to a minute, so a
      // tab without a window doesn't ask on every tick.
      this.captureBackoff = Math.min(60_000, Math.max(2000, this.captureBackoff * 2))
      this.captureRetryAt = performance.now() + this.captureBackoff
    } finally {
      this.capturing = false
    }
  }

  private pushSession() {
    clearTimeout(this.sessionTimer)
    this.sessionTimer = window.setTimeout(
      () => void api.session([...this.selection], this.lastVisible).catch(() => {}),
      300,
    )
  }

  // --- input ---------------------------------------------------------------------------------------

  private bind() {
    const st = this.stage
    st.tabIndex = 0
    const listen = <K extends keyof HTMLElementEventMap>(
      t: HTMLElement | Window,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      t.addEventListener(type, fn as EventListener, opts)
      this.disposers.push(() => t.removeEventListener(type, fn as EventListener, opts))
    }
    listen(
      st,
      'wheel',
      (e) => {
        e.preventDefault()
        const step = this.wheelStep(e)
        const s = this.size()
        if (step.kind === 'zoom')
          this.setCamera(
            zoomAt(this.cam, step.scale, { x: e.clientX - s.left, y: e.clientY - s.top }),
          )
        else this.setCamera(pan(this.cam, -step.dx, -step.dy))
      },
      { passive: false },
    )
    listen(st, 'pointerdown', (e) => this.pointerDown(e))
    listen(st, 'pointermove', (e) => this.pointerMove(e))
    listen(st, 'pointerup', (e) => this.pointerUp(e))
    listen(st, 'pointercancel', (e) => this.pointerUp(e))
    listen(st, 'dblclick', (e) => {
      // Pointer capture retargets dblclick to the stage, so hit-test by position.
      const id = this.hit(e.clientX, e.clientY)
      this.on.dblclick?.(id)
      if (id) this.enter(id)
    })
    listen(window, 'keydown', (e) => this.keyDown(e))
    listen(window, 'keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false
        delete this.stage.dataset.space
      }
    })
    listen(window, 'resize', () => this.motion())
    // The stage also changes size when the files panel opens or is resized.
    const resized = new ResizeObserver(() => this.motion())
    resized.observe(this.stage)
    this.disposers.push(() => resized.disconnect())
  }

  private hit(x: number, y: number) {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>('.obj')?.dataset.id ?? null
  }

  private pointerDown(e: PointerEvent) {
    const target = e.target as HTMLElement
    const panning = e.button === 1 || this.tool === 'hand' || this.spaceDown
    if (e.button !== 0 && e.button !== 1) return
    this.stage.setPointerCapture(e.pointerId)
    if (panning) {
      this.drag = { kind: 'pan', x: e.clientX, y: e.clientY, id: e.pointerId }
      this.stage.dataset.panning = ''
      return
    }
    const resize = target.closest<HTMLElement>('[data-resize]')?.dataset.resize
    if (resize) {
      const o = this.objects.get(resize)
      if (o)
        this.drag = {
          kind: 'resize',
          x: e.clientX,
          y: e.clientY,
          id: e.pointerId,
          target: resize,
          w: o.view.width,
          h: o.view.height,
        }
      return
    }
    const id = target.closest<HTMLElement>('.obj')?.dataset.id
    if (this.entered && id !== this.entered) this.leave()
    if (id && this.tool === 'comment') {
      this.on.comment?.({
        kind: 'object',
        id,
        label: !!target.closest('.obj-label'),
        client: { x: e.clientX, y: e.clientY },
      })
      return
    }
    if (id) {
      const toggleOff = e.shiftKey && this.selection.has(id)
      if (e.shiftKey && !toggleOff) this.select([id], true)
      else if (!e.shiftKey && !this.selection.has(id)) this.select([id], false)
      const origins = new Map<string, { x: number; y: number }>()
      for (const sid of this.selection) {
        const o = this.objects.get(sid)
        if (o) origins.set(sid, { x: o.view.x, y: o.view.y })
      }
      this.drag = {
        kind: 'move',
        x: e.clientX,
        y: e.clientY,
        id: e.pointerId,
        started: false,
        origins,
        target: id,
        additive: e.shiftKey,
        toggleOff,
      }
    } else {
      // Plain drag on empty canvas draws a selection box (Figma); Shift adds, Shift+Ctrl removes.
      // Panning is Space + drag, the middle button, the hand tool and two-finger scroll.
      const r = this.stage.getBoundingClientRect()
      const mode = e.shiftKey ? (e.ctrlKey || e.metaKey ? 'remove' : 'add') : 'replace'
      if (mode === 'replace' && this.selection.size && this.tool !== 'comment')
        this.select([], false)
      this.drag = {
        kind: 'marquee',
        x: e.clientX,
        y: e.clientY,
        id: e.pointerId,
        sx: e.clientX - r.left,
        sy: e.clientY - r.top,
        started: false,
        mode,
        base: new Set(this.selection),
        hits: [],
      }
    }
  }

  private marqueeEl: HTMLDivElement | null = null

  private updateMarquee(
    d: Extract<NonNullable<CanvasEngine['drag']>, { kind: 'marquee' }>,
    e: PointerEvent,
  ) {
    const r = this.stage.getBoundingClientRect()
    const ex = e.clientX - r.left
    const ey = e.clientY - r.top
    const box = {
      x: Math.min(d.sx, ex),
      y: Math.min(d.sy, ey),
      width: Math.abs(ex - d.sx),
      height: Math.abs(ey - d.sy),
    }
    if (!this.marqueeEl) {
      this.marqueeEl = document.createElement('div')
      this.marqueeEl.className = 'marquee'
      this.stage.append(this.marqueeEl)
    }
    Object.assign(this.marqueeEl.style, {
      left: `${box.x}px`,
      top: `${box.y}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    })
    // An object counts when it is fully inside the box (open-pencil marquee.ts, MIT).
    const z = this.cam.zoom
    const wx = (box.x - this.cam.x) / z
    const wy = (box.y - this.cam.y) / z
    const ww = box.width / z
    const wh = box.height / z
    d.hits = [...this.objects.values()]
      .filter((o) => {
        const v = o.view
        if (v.hidden || this.rounds.get(v.round)?.round.collapsed) return false
        return v.x >= wx && v.y >= wy && v.x + v.width <= wx + ww && v.y + v.height <= wy + wh
      })
      .map((o) => o.view.id)
    if (this.tool === 'comment') {
      this.selection = new Set(d.hits)
    } else {
      const next = new Set(d.mode === 'replace' ? [] : d.base)
      for (const h of d.hits) d.mode === 'remove' ? next.delete(h) : next.add(h)
      this.selection = next
    }
    this.emitSelection()
  }

  private pointerMove(e: PointerEvent) {
    const d = this.drag
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (d.kind === 'pan') {
      d.x = e.clientX
      d.y = e.clientY
      this.setCamera(pan(this.cam, dx, dy))
    } else if (d.kind === 'marquee') {
      if (!d.started && Math.hypot(dx, dy) < (DRAG_THRESHOLD[e.pointerType] ?? 3)) return
      d.started = true
      this.updateMarquee(d, e)
    } else if (d.kind === 'move') {
      if (!d.started && Math.hypot(dx, dy) < (DRAG_THRESHOLD[e.pointerType] ?? 3)) return
      d.started = true
      this.world.classList.add('dragging')
      for (const [id, start] of d.origins) {
        const o = this.objects.get(id)
        if (!o) continue
        o.view.x = Math.round(start.x + dx / this.cam.zoom)
        o.view.y = Math.round(start.y + dy / this.cam.zoom)
        o.el.style.left = `${o.view.x}px`
        o.el.style.top = `${o.view.y}px`
      }
    } else if (d.kind === 'resize') {
      const o = this.objects.get(d.target)
      if (!o) return
      o.view.width = Math.max(120, Math.round(d.w + dx / this.cam.zoom))
      o.view.height = Math.max(120, Math.round(d.h + dy / this.cam.zoom))
      o.el.style.width = `${o.view.width}px`
      o.el.style.height = `${o.view.height}px`
      o.el.style.setProperty('--w', String(o.view.width))
      // Size readout under the object while resizing (Figma shows W × H during a resize).
      o.el.classList.add('resizing')
      o.el.dataset.size = `${o.view.width} × ${o.view.height}`
    }
  }

  /**
   * Plays an object's move from `from` to where it now is (both in canvas units, so the move is
   * drawn inside the zoomed world). A move still running is picked up from where it is.
   */
  private glide(o: Obj, from: { x: number; y: number }) {
    const root = getComputedStyle(document.documentElement)
    const duration = Number.parseFloat(root.getPropertyValue('--dur-move')) || 0
    const m = new DOMMatrixReadOnly(getComputedStyle(o.el).transform)
    for (const a of o.el.getAnimations()) if (a.id === 'glide') a.cancel()
    const dx = from.x + m.m41 - o.view.x
    const dy = from.y + m.m42 - o.view.y
    if (!duration || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return
    const a = o.el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
      duration,
      easing: root.getPropertyValue('--ease-move').trim() || 'ease-in-out',
    })
    a.id = 'glide'
  }

  /**
   * Puts dragged objects back where they were: a failed save glides them home so you see where
   * they went; Esc (a key) puts them back at once.
   */
  private restoreMoves(origins: Map<string, { x: number; y: number }>, glide = false) {
    for (const [id, p] of origins) {
      const o = this.objects.get(id)
      if (!o) continue
      const from = { x: o.view.x, y: o.view.y }
      o.view.x = p.x
      o.view.y = p.y
      o.el.style.left = `${p.x}px`
      o.el.style.top = `${p.y}px`
      if (glide) this.glide(o, from)
    }
  }

  private restoreSize(id: string, w: number, h: number) {
    const o = this.objects.get(id)
    if (!o) return
    o.view.width = w
    o.view.height = h
    o.el.style.width = `${w}px`
    o.el.style.height = `${h}px`
    o.el.style.setProperty('--w', String(w))
    o.el.classList.remove('resizing')
  }

  private pointerUp(e: PointerEvent) {
    const d = this.drag
    if (!d || d.id !== e.pointerId) return
    this.drag = null
    delete this.stage.dataset.panning
    this.world.classList.remove('dragging')
    if (d.kind === 'marquee') {
      this.marqueeEl?.remove()
      this.marqueeEl = null
      if (d.started && this.tool === 'comment') {
        const ids = d.hits
        this.select([], false)
        if (ids.length >= 2) this.on.comment?.({ kind: 'group', ids })
        else if (ids.length === 1)
          this.on.comment?.({
            kind: 'object',
            id: ids[0] as string,
            label: true,
            client: { x: e.clientX, y: e.clientY },
          })
      }
      return
    }
    if (d.kind === 'move' && !d.started && d.toggleOff) {
      this.select([d.target], true)
    } else if (d.kind === 'move' && !d.started && !d.additive && this.selection.size > 1) {
      // A click (no drag) on one object of a multi-selection selects just that object.
      this.select([d.target], false)
    } else if (d.kind === 'move' && d.started) {
      const moves = [...d.origins.keys()].map((id) => {
        const v = this.objects.get(id)?.view as ObjectView
        return { id, x: v.x, y: v.y }
      })
      const origins = d.origins
      void api.layout(moves).catch((err) => {
        this.restoreMoves(origins, true)
        this.on.notice('error', `Couldn't move: ${(err as Error).message}. Moved back.`)
      })
    } else if (d.kind === 'resize') {
      this.objects.get(d.target)?.el.classList.remove('resizing')
      const v = this.objects.get(d.target)?.view
      if (v)
        void api.layout([{ id: v.id, width: v.width, height: v.height }]).catch((err) => {
          this.restoreSize(d.target, d.w, d.h)
          this.on.notice('error', `Couldn't resize: ${(err as Error).message}. Size put back.`)
        })
    }
  }

  private keyDown(e: KeyboardEvent) {
    const t = e.target as HTMLElement
    // Keys typed in app panels (the CSS block, its pickers) never reach the canvas: Backspace on the
    // block's switch or in a colour picker must not delete the selected object.
    if (t.closest('input, textarea, [contenteditable="true"], .cm-editor')) return
    // Esc still goes through: it stops picking, then closes the block.
    if (e.key !== 'Escape' && t.closest('[data-own-keys]')) return
    if (e.key === 'Escape') {
      const d = this.drag
      if (d && d.kind !== 'pan') {
        this.drag = null
        this.world.classList.remove('dragging')
        if (d.kind === 'move') this.restoreMoves(d.origins)
        else if (d.kind === 'resize') this.restoreSize(d.target, d.w, d.h)
        else {
          this.marqueeEl?.remove()
          this.marqueeEl = null
          this.select([...d.base], false)
        }
        return
      }
      if (this.on.escape?.()) return
      if (this.entered) this.leave()
      else if (this.selection.size) this.select([], false)
      return
    }
    if (e.code === 'Space' && !e.repeat) {
      this.spaceDown = true
      this.stage.dataset.space = ''
      e.preventDefault()
      return
    }
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z' && this.lastDeleted.length) {
      e.preventDefault()
      return void this.undoDelete()
    }
    if (
      e.key === 'Tab' &&
      this.objects.size &&
      (t === this.stage || t === document.body || t.closest('.round'))
    ) {
      e.preventDefault()
      return void this.cycleSelection(e.shiftKey ? -1 : 1)
    }
    if (e.shiftKey && e.code === 'Digit1') return void this.fitAll()
    if (e.shiftKey && e.code === 'Digit2') return void this.fitSelection()
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selection.size)
      return void this.deleteSelection()
    if (e.key === 'Enter' && this.selection.size === 1)
      return void this.enter([...this.selection][0] as string)
    if (e.ctrlKey && (e.key === '=' || e.key === '+')) {
      e.preventDefault()
      return void this.zoomBy(2)
    }
    if (e.ctrlKey && e.key === '-') {
      e.preventDefault()
      return void this.zoomBy(0.5)
    }
    if (e.ctrlKey && e.key === '0') {
      e.preventDefault()
      return void this.resetZoom()
    }
  }

  /** For tests and the console. */
  debug() {
    return {
      camera: this.cam,
      objects: [...this.objects.values()].map((o) => ({
        id: o.view.id,
        state: o.state,
        hasSnap: o.el.classList.contains('has-snap'),
        errors: o.errors,
      })),
      selection: [...this.selection],
      entered: this.entered,
    }
  }

  destroy() {
    clearInterval(this.ticker)
    clearTimeout(this.settleTimer)
    for (const d of this.disposers) d()
    for (const o of this.objects.values()) this.unmount(o)
    this.world.remove()
  }
}

/** Blob → base64 without building a huge string one char at a time. */
async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
