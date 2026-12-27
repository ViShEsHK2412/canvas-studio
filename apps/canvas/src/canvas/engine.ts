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
  RULER_SIZE,
  SNAP_THRESHOLD_PX,
  type Guide as SnapGuide,
  screenToWorld,
  snapRect,
  unionRects,
  zoomAt,
} from '@canvas/geometry'
import {
  type Box,
  CONNECT,
  type FromObject,
  type LintResult,
  objectHost,
  type Place,
  POOLS,
  poolOf,
  type ToObject,
} from '@canvas/runtime'
import { blame } from '../frames/hang.ts'
import { createMountGate, pickEvictions } from '../frames/liveViews.ts'
import { BACKGROUND_HZ, createPace } from '../frames/pace.ts'
import {
  api,
  type Comment,
  type DevStatus,
  type ObjectView,
  type Round,
  type ServerMessage,
  type WorkspaceView,
} from '../state/api.ts'
import {
  type CanvasGuide,
  dragGroup,
  guideLines,
  guideScreen,
  guidesIn,
  hitGuide,
  newGuideId,
  nudge,
  sameGuides,
} from './guides.ts'
import { type HandoffAction, handoffNote, type NoteState } from './handoffNote.ts'
import { liveStateView } from './live.ts'
import {
  chainPairs,
  gapSegments,
  guideGapSegments,
  guideSegments,
  type Box as MeasureBox,
  type Segment,
  sameBox,
  snapCandidates,
  snapTo,
} from './measure.ts'
import { Overlay, type OverlayFrame } from './overlay.ts'
import { type FullKey, flipOrder, linkTarget, nearestTo, Present, presentKey } from './present.ts'
import { PresentBar } from './presentBar.ts'
import { PresentLinks } from './presentLinks.ts'
import type { RoundSpan } from './roundStrip.ts'
import type { SnapReply, SnapRequest } from './snap-worker.ts'

/** Pages that run at once. Far more than the renderer can draw at full speed when they are heavy:
 * then the ones not looked at slow down (frames/pace.ts). */
export const LIVE_CAP = 24
/** Paused pages kept on top of that, so going back to them is instant. 28 in memory in all. */
export const PAUSED_CAP = 4
export const LIVE_ENTER_PX = 160
export const LIVE_STAY_PX = 130
const SETTLE_MS = 150
/** A pool starts at most one page in this long: under SETTLE_MS, so one on every check. */
const MOUNT_MS = 100
/** Hang guard: every live page is pinged this often, and one silent for HANG_MS has stopped. */
const PING_MS = 1000
const HANG_MS = 5000
/** A page that never finishes loading, with no other page to show the hang, is stopped after this. */
const LOAD_HANG_MS = 20_000
/** After a hang nobody could be blamed for, each page runs alone this long before the next starts. */
const TRIAL_MS = 8000
const SNAPSHOT_SETTLE_MS = 600
/** A page is still starting this long after it is ready: its frame rate says nothing yet. */
const PACE_SETTLE_MS = 2000
const SNAPSHOT_REFRESH_MS = 15_000
/** A zoom re-rasters every visible live frame at each step (24–60 fps over them, research/14 §1).
 * So at the start of a zoom the paused frames are captured once and shown as pictures until the
 * camera settles. The camera waits for that capture, at most this long; then it moves anyway. */
const STAND_IN_WAIT_MS = 160
/** After a zoom settles the pictures stay this long before the frames come back, so the next notch
 * of a mouse wheel reuses them instead of capturing again. */
const STAND_IN_KEEP_MS = 350
/** Wobble allowed before a press becomes a drag: mouse 3px, pen 6px, touch 10px. */
const DRAG_THRESHOLD: Record<string, number> = { mouse: 3, pen: 6, touch: 10 }
/** Full-size JPEGs scaled down to a few % cost raster time on every pan (measured: 112 → 144 fps
 * at fit-all with 100 objects when they were hidden), so far zoom shows a small copy. */
const SNAP_SMALL = 640
/** Far out a 640 px copy is still far too big: 1,000 of them decode to ~1 GB, past the renderer's
 * image budget, so they were decoded again on every pan (44 fps at fit-all with 1,000 objects).
 * Objects drawn up to SNAP_TINY_PX wide show a SNAP_TINY copy (~164 MB for 1,000). */
const SNAP_TINY = 256
/** A duration token in ms, read live so reduced motion (where it is 0) applies. */
const cssMs = (name: string) =>
  Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0
/** --ease-move, cubic-bezier(0.77, 0, 0.175, 1), solved for x by Newton's method. */
function easeMove(t: number) {
  const [x1, y1, x2, y2] = [0.77, 0, 0.175, 1]
  const bx = (u: number) => 3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3
  const dx = (u: number) =>
    3 * x1 * (1 - u) ** 2 + 6 * (x2 - x1) * u * (1 - u) + 3 * (1 - x2) * u * u
  let u = t
  for (let i = 0; i < 8; i++) {
    const d = dx(u)
    if (Math.abs(d) < 1e-6) break
    u = Math.min(1, Math.max(0, u - (bx(u) - t) / d))
  }
  return 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3
}
const SNAP_TINY_PX = 200
/** Each picture that arrives repaints and re-layers every box (~17 ms at 1,000 objects): while the
 * camera moves, arrivals are applied together at most this often instead of one per frame. */
const SNAP_BATCH_MS = 500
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
  /** Tiny copy of the snapshot (≤ SNAP_TINY px wide): what shows at far zoom. */
  snap: HTMLImageElement
  /** Small copy (≤ SNAP_SMALL px), loaded only while the object is wider than SNAP_TINY_PX. */
  mid: HTMLImageElement
  tinyUrl: string | null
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
  /** Last answer to the hang guard's ping; 0 until the page first answers (an older stub never does). */
  pongAt: number
  /** Last time something could have started its script running: load, reload, a press or a key. */
  touchedAt: number
  /** Updates a second the page was last told to keep to; 0 is full speed. */
  hz: number
  /** A live screen's dev server state over its last picture (planning 17 C2); null while running. */
  liveState: HTMLDivElement | null
  /** A live screen's server address while it answers, false while it doesn't. */
  devUp: string | false
  /** "Use this one" note under the frame (planning 17 C7, object-320). */
  handoff: HTMLDivElement | null
}

/** Canvas tools a page relays keys and the pointer for: none of them show in the full-screen view. */
const OFF_IN_FULL_SCREEN = new Set<FromObject['type']>([
  'wheel',
  'zoom',
  'pointer',
  'guide-delete',
  'guide-key',
  'key',
  'pick-toggle',
])
/** Esc kept down this long leaves the full-screen view, whatever it closed first (stub.js too). */
const ESC_HELD_MS = 600
/** Designs a page links to that are loaded ahead, beside its neighbours. */
const LINKS_AHEAD = 3
const TRAIL_MAX = 100
/** The top of any page. */
const TOP: Place = { top: 0, share: 0, count: 0, section: -1, within: 0 }
/** F, or Figma's Ctrl+Alt+Enter. */
const fullScreenKey = (e: KeyboardEvent) =>
  !e.shiftKey &&
  (e.key === 'Enter'
    ? e.ctrlKey && e.altKey
    : e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey)

export interface EngineEvents {
  selection: (ids: string[]) => void
  camera: (camera: Camera) => void
  /** Rounds or objects were (re)loaded: anything drawn from their layout redraws. */
  layout?: () => void
  /** Every camera frame (camera fires only once it settles). Must not read layout. */
  view?: () => void
  /** Space or the middle button is held: the hand for as long as it is, then back to the tool. */
  hand?: (on: boolean) => void
  entered: (id: string | null) => void
  /** A design is about to fill the screen: canvas tools that are on stop first. */
  presenting?: () => void
  /** The design shown in the full-screen view, after each open and flip; null once it is left. */
  full?: (id: string | null) => void
  /** Full screen: before another design is shown. False keeps this one. */
  flip?: () => boolean
  /** Full screen: C or the bar's button. */
  commentKey?: () => void
  /** Full screen: comment on the whole design. */
  commentOn?: (id: string) => void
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
  /** Rulers shown or hidden (Shift+R): chrome along the top edge steps down out of their way. */
  rulers?: (on: boolean) => void
  /** X-ray and spacing lint: which are on, and what the lint found in the objects it covers. */
  layers?: (s: LayerStatus) => void
  /** A live screen's Start, Retry or Trust and start (planning 17 C2): trust first when asked. */
  devStart?: (trust: boolean, worktree?: string) => void
}

export interface LayerStatus {
  xray: boolean
  lint: boolean
  /** Objects the layers are drawn on: the entered object, else the selected ones that are loaded. */
  targets: number
  /** Off-scale paddings and gaps on screen; null until the first result arrives. */
  issues: number | null
}

/** X-ray and the lint run in at most this many selected objects at once. */
const LAYER_MAX = 6
const RULERS_KEY = 'canvas-studio:rulers'
const HUNG_KEY = 'canvas-studio:hung'

/** Where an object's page sits on screen: its box relative to the stage and its scale (screen px per page px). */
export interface FrameBox {
  x: number
  y: number
  width: number
  height: number
  scale: number
}

export type Tool = 'select' | 'hand' | 'comment'

const objectOrigin = (id: string) => `${location.protocol}//${objectHost(id)}:${location.port}`
/** Where an object's page loads: a live screen opens at its route on the dev server. */
const pageUrl = (v: ObjectView) => `${objectOrigin(v.id)}${v.live?.route ?? '/'}`

export class CanvasEngine {
  readonly stage: HTMLElement
  private readonly world: HTMLDivElement
  /** Holds the world and carries only the camera's translation. See applyCamera. */
  private readonly pan: HTMLDivElement
  private worldZoom = 0
  /** When the press of Esc began, in the full-screen view. */
  private escAt = 0
  private readonly on: EngineEvents
  private readonly obstacles: () => DOMRect[]
  private cam: Camera = { x: 80, y: 80, zoom: 0.3 }
  private objects = new Map<string, Obj>()
  private rounds = new Map<string, { round: Round; el: HTMLDivElement }>()
  private selection = new Set<string>()
  private entered: string | null = null
  private tool: Tool = 'select'
  private spaceDown = false
  private middleDown = false
  private handShown = false
  private moving = false
  /** Pictures standing in for paused live frames during a zoom (see STAND_IN_WAIT_MS). */
  private standIns = new Map<Obj, HTMLCanvasElement>()
  /** A zoom waiting for the stand-in capture: the latest camera asked for meanwhile. */
  private hold: { cam: Camera } | null = null
  private restoreTimer = 0
  /** The window is minimized or hidden: every live object is paused and pictures aren't refreshed.
   * Electron keeps rendering hidden windows (captures need it), so nothing else would stop them. */
  private hidden = false
  private settleTimer = 0
  /** One for each pool: a renderer that can't keep up slows its own pages, and starts one at a time. */
  private paces = Array.from({ length: POOLS }, (_, i) => ({
    pool: i + 1,
    pace: createPace(),
    gate: createMountGate(MOUNT_MS),
  }))
  /** The object under the pointer, and the one nearest the middle of the window. */
  private over: string | null = null
  private nearest: string | null = null
  private wheelStep = createWheelSteps(detectWheelPlatform(navigator.platform, navigator.userAgent))
  private ticker = 0
  private watchdog = 0
  private lastWatch = 0
  /** Objects stopped for not responding, by id, with the content that hung (planning 09, Phase 9). */
  private hung = new Map<string, string>()
  private stopping = false
  /** Pages run again one at a time after a hang nobody could be blamed for, and the one running. */
  private onTrial: Obj[] = []
  private trial: { o: Obj; at: number } | null = null
  private capturing = false
  private captureBackoff = 0
  private captureRetryAt = 0
  private sessionTimer = 0
  /** The user's own create/restore is about to echo back as objects.created: no "new objects" toast. */
  private quietCreatesUntil = 0
  private cameraTimer = 0
  private lastVisible: string[] = []
  /** The full-screen view (planning/24). */
  private readonly full: Present
  private readonly bar: PresentBar
  /** The design a flip is on its way to: more presses count on from it. */
  private flipTo: string | null = null
  private flipping = false
  /** How it gets there: at the same place (a flip), at the top (a link), or as it was left (back). */
  private flipBy: 'flip' | 'link' | 'back' = 'flip'
  /** Designs shown before this one, newest last, as they were left. `linked`: reached by a link. */
  private trail: { id: string; place: Place | null; width: number; linked: boolean }[] = []
  /** The design shown was reached by a link. */
  private linked = false
  /** Where each page's links go, to load those ahead. */
  private linksTo = new WeakMap<Obj, string[]>()
  private readonly links: PresentLinks
  private readonly view: HTMLElement
  private commenting = false
  /** Pages asked something during a flip, and where the answer goes. */
  private answers = new Map<Obj, (d: FromObject) => void>()
  /** Opens it: one by the name under the pointer, one by the name of the only selected object. */
  private openButtons: { over: HTMLButtonElement; selected: HTMLButtonElement }
  private disposers: (() => void)[] = []
  private lastDeleted: string[] = []
  /** Ctrl+Z, newest last: a delete (restored from the trash) or a guide change (the list before it). */
  private undoStack: ({ kind: 'delete' } | { kind: 'guides'; prev: CanvasGuide[]; at: number })[] =
    []
  private readonly overlay: Overlay
  private rulersOn = false
  private guides: CanvasGuide[] = []
  private guideSel = new Set<string>()
  private guideHover: string | null = null
  /** What each guide snapped to when it was last placed ("div.card left", "guide"), for its chip. */
  private guideCaught = new Map<string, string>()
  /** Ctrl+Shift+Z / Ctrl+Y: guide lists undone, newest last; any new change clears it. */
  private guideRedo: CanvasGuide[][] = []
  /** The element under a guide being dragged over the picked object, as that object answered. */
  private probe: { id: string; box: Box | null } | null = null
  private probeAsked = 0
  /** With the rulers on, the object under the pointer measures to the nearest guides (align-ui). */
  private hoverObj: string | null = null
  /** Shift held, and the pointer over a live page: a Shift-drag there selects guides (align-ui). */
  private shiftHeld = false
  private overLive = false
  /** The rulers' corner: removes every guide at once. */
  private clearButton: HTMLButtonElement | null = null
  private rulerStrips: HTMLDivElement[] = []
  /** What a dragged object snapped to, drawn until the drag ends. */
  private snaps: SnapGuide[] = []
  /** Alt is held and the pointer is over this object: measure from the selection to it. */
  private alt = false
  private altOver: string | null = null
  /** The pointer's last place over the stage (stage px), for V / H guides. */
  private pointerAt: { x: number; y: number } | null = null
  /** Set by the inspector: the picked element in an object, and the one Alt measures it to. */
  private element: { id: string; picked: Box | null; marked?: Box[]; to: Box | null } | null = null
  private xrayOn = false
  private lintOn = false
  /** Objects asked for layers, and what each sent back (page CSS px). */
  private layerData = new Map<string, { xray: Box[] | null; lint: LintResult | null }>()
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
        /** Shift-drag over a live page: a box that selects ruler guides only (align-ui). */
        guides?: Set<string>
      }
    | { kind: 'resize'; x: number; y: number; id: number; target: string; w: number; h: number }
    | {
        kind: 'guide'
        x: number
        y: number
        id: number
        started: boolean
        /** The guide under the pointer: it decides the axis and the ruler value shown. */
        grabbed: string
        /** Guides that move, and where each started. */
        from: Map<string, number>
        /** The list before the gesture, for Esc and Ctrl+Z. */
        prev: CanvasGuide[]
        /** Pulled out of a ruler: a click without dragging makes nothing. */
        created: boolean
        /** Alt-pressed: the dragged guides are copies, dropped again if let go in place. */
        copies: boolean
      } = null

  constructor(
    stage: HTMLElement,
    layer: HTMLElement,
    on: EngineEvents,
    obstacles: () => DOMRect[] = () => [],
  ) {
    this.stage = stage
    this.full = new Present(layer, () => this.leave())
    this.view = layer
    this.links = new PresentLinks(layer)
    this.bar = new PresentBar(layer, {
      go: (id) => void this.flip(id, false),
      comment: () => this.on.commentKey?.(),
      commentOn: (id) => this.on.commentOn?.(id),
      leave: () => this.leave(),
      width: (choice, done) => {
        this.links.hide()
        this.full.choose(choice, done)
        this.bar.size(this.full.shown())
        this.bar.show(1200)
        if (done) this.pushSession()
      },
      pageWidth: () => this.full.width(),
      page: () => this.fullPage(),
    })
    this.openButtons = { over: this.openButton(), selected: this.openButton() }
    this.on = on
    this.obstacles = obstacles
    this.world = document.createElement('div')
    this.world.className = 'world'
    this.pan = document.createElement('div')
    this.pan.className = 'pan'
    this.pan.append(this.world)
    stage.append(this.pan)
    this.overlay = new Overlay(stage, () => ({ frame: this.composeOverlay(), cam: this.cam }))
    for (const side of ['top', 'left'] as const) {
      const strip = document.createElement('div')
      strip.className = `ruler-hit ${side}`
      strip.dataset.ruler = side === 'top' ? 'y' : 'x'
      stage.append(strip)
      this.rulerStrips.push(strip)
    }
    const clear = document.createElement('button')
    clear.type = 'button'
    clear.className = 'ruler-clear'
    clear.title = 'Remove all guides'
    clear.setAttribute('aria-label', 'Remove all guides')
    // lucide trash-2 (ISC), the icon set the app uses.
    clear.innerHTML =
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>'
    clear.addEventListener('pointerdown', (e) => e.stopPropagation())
    clear.addEventListener('click', () => this.clearGuides())
    stage.append(clear)
    this.clearButton = clear
    try {
      this.rulersOn = localStorage.getItem(RULERS_KEY) === '1'
    } catch {}
    this.syncClear()
    this.loadHung()
    this.bind()
    this.ticker = window.setInterval(() => this.tick(), SETTLE_MS)
    this.watchdog = window.setInterval(() => this.watch(), PING_MS)
  }

  // --- data ------------------------------------------------------------------------------------

  load(ws: WorkspaceView, { keepCamera = false } = {}) {
    if (!keepCamera) this.cam = { ...ws.camera }
    if (this.drag?.kind !== 'guide') this.guides = ws.guides ?? []
    for (const id of [...this.guideSel])
      if (!this.guides.some((g) => g.id === id)) this.guideSel.delete(id)
    this.showRulers(this.rulersOn)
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
    this.on.layout?.()
  }

  async handle(msg: ServerMessage) {
    if (msg.type === 'snapshot') {
      const o = this.objects.get(msg.id)
      if (o) this.loadSnapshot(o, msg.at, msg.contentHash)
      return
    }
    if (msg.type === 'comments') return this.setHandoffs(msg.comments)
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
      // In full screen, designs of another round have no tab: the notice opens the first.
      const first = e.ids[0]
      const elsewhere =
        first && this.full.id && this.objects.get(this.full.id)?.view.round !== e.round
      if (performance.now() > this.quietCreatesUntil)
        this.on.notice(
          'info',
          `${e.ids.length === 1 ? 'New object' : `${e.ids.length} new objects`} in ${short(
            this.rounds.get(e.round)?.round.name ?? 'a new round',
          )}`,
          elsewhere
            ? {
                label: 'Open',
                run: () => (this.full.id ? void this.showInFull(first) : this.present(first)),
              }
            : undefined,
        )
    }
  }

  /** Files changed on disk: hot-swap CSS-only changes, reload otherwise (planning/05 §7). */
  private async contentChanged(o: Obj, files: string[]) {
    // New content: earlier runtime errors no longer describe it. A reload reports again if still broken.
    o.errors = 0
    o.el.classList.remove('has-error')
    // Changed code may no longer hang: it runs again.
    if (this.hung.delete(o.view.id)) {
      this.markHung(o, false)
      this.saveHung()
    }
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
    o.pongAt = 0
    o.touchedAt = performance.now()
  }

  // --- hang guard ------------------------------------------------------------------------------
  // Pages run in POOLS shared renderers (poolOf), so a page stuck in a loop freezes the others of its
  // pool, though never the canvas. The canvas pings each page; when a pool goes silent it stops the
  // one most recently loaded, reloaded or used, has the desktop app end the stuck renderer, and
  // reloads the rest of that pool. The stopped one stays stopped until its code changes or it is
  // entered again.

  /** The page that keeps full speed: the one in use, else under the pointer, else nearest the middle. */
  private fullSpeed(): Obj | undefined {
    for (const id of [this.entered, this.over, this.nearest]) {
      const o = id ? this.objects.get(id) : undefined
      if (o?.state === 'live') return o
    }
  }

  /** Ask one page of each pool how fast their renderer is, once every page has started. */
  private measurePace(now: number) {
    if (this.moving || this.standIns.size || this.stopping) return
    const live = [...this.objects.values()].filter(
      (o) => o.state === 'live' || o.state === 'loading',
    )
    if (live.length < 2) return
    if (live.some((o) => o.state === 'loading' || now - o.readyAt < PACE_SETTLE_MS)) return
    const full = this.fullSpeed()
    for (const { pool, pace } of this.paces) {
      if (pace.slow) continue
      const mine = live.filter((o) => poolOf(o.view.id) === pool)
      const o = full && mine.includes(full) ? full : mine[0]
      if (o) this.post(o, { type: 'measure' })
    }
  }

  /** When a renderer can't keep up, its live pages run at BACKGROUND_HZ, all but the full speed one. */
  private applyPace() {
    const live = [...this.objects.values()].filter((o) => o.state === 'live')
    // All live pages count, not just the pool's: they share the graphics card too, so a single page
    // in its pool can still be slowed for the one looked at.
    for (const { pool, pace } of this.paces)
      pace.live(live.some((o) => poolOf(o.view.id) === pool) ? live.length : 0)
    const full = this.fullSpeed()
    for (const o of live) {
      const slow = this.paces[poolOf(o.view.id) - 1]?.pace.slow
      const hz = slow && o !== full ? BACKGROUND_HZ : 0
      if (hz === o.hz || !o.port) continue
      o.hz = hz
      this.post(o, { type: 'pace', hz })
    }
  }

  private watch() {
    const now = performance.now()
    const late = now - this.lastWatch > PING_MS * 3
    this.lastWatch = now
    const pinged = [...this.objects.values()].filter((o) => o.port && o.state !== 'unloaded')
    // Hidden, or the canvas itself was held up: nothing here measures the pages, so start over.
    if (this.hidden || late) {
      for (const o of pinged) if (o.pongAt) o.pongAt = now
      return
    }
    for (const o of pinged) this.post(o, { type: 'ping' })
    this.measurePace(now)
    if (this.stopping) return
    for (const { pool } of this.paces) if (this.checkPool(pool, now)) return
    this.trialNext(now)
  }

  /** Whether this pool's renderer has stopped answering; if so, it is being dealt with. */
  private checkPool(pool: number, now: number): boolean {
    const mine = [...this.objects.values()].filter((o) => poolOf(o.view.id) === pool)
    const pinged = mine.filter((o) => o.port && o.state !== 'unloaded')
    const silent = pinged.filter((o) => o.pongAt && now - o.pongAt > HANG_MS)
    // A page answering means their renderer is free: one still loading is only slow.
    const answering = pinged.some((o) => o.pongAt && now - o.pongAt <= HANG_MS)
    const stuck = answering
      ? []
      : mine.filter(
          (o) => o.state === 'loading' && !o.port && o.frame && now - o.touchedAt > LOAD_HANG_MS,
        )
    if (!silent.length && !stuck.length) return false
    // Nobody clearly to blame: the suspects run again one at a time (trialNext).
    const suspects = mine.filter((o) => o.state === 'live' || o.state === 'loading')
    // The renderer last answered at the latest pong a silent page got; pages started after that
    // (and the next ping) were waiting behind the hang.
    const since = silent.length ? Math.max(...silent.map((o) => o.pongAt)) + PING_MS : now
    const culprit = blame(
      suspects.map((o) => ({ id: o.view.id, touchedAt: o.touchedAt })),
      since,
    )
    void this.stopUnresponsive(
      pool,
      culprit ? (this.objects.get(culprit) ?? null) : null,
      suspects.filter((o) => o.touchedAt <= since),
    )
    return true
  }

  private async stopUnresponsive(pool: number, culprit: Obj | null, suspects: Obj[]) {
    this.stopping = true
    if (culprit) {
      this.hung.set(culprit.view.id, culprit.view.contentHash)
      this.saveHung()
      if (this.entered === culprit.view.id) this.leave()
      this.markHung(culprit, true)
      this.on.notice(
        'warning',
        `${short(culprit.view.name.trim() || 'An object')} stopped responding, so it was stopped. Double-click it to run it again.`,
      )
    } else
      this.on.notice('warning', 'Objects stopped responding. Running them again one at a time.')
    if (this.trial?.o === culprit) this.trial = null
    // The rest of its pool shares the renderer and is frozen with it: end it, then reload them. The
    // culprit's frame stays until then: run alone, it is all that leads to the renderer, and pages
    // loaded while that one still runs would hang in it too.
    const ended = await api.stopObjects(pool).catch(() => false)
    if (this.entered && poolOf(this.entered) === pool) this.leave()
    for (const p of this.objects.values()) {
      if (p.state === 'unloaded' || poolOf(p.view.id) !== pool) continue
      this.unmount(p)
    }
    if (!culprit) {
      this.trial = null
      for (const p of suspects) if (!this.onTrial.includes(p)) this.onTrial.push(p)
    }
    this.stopping = false
    if (!ended) this.on.notice('warning', 'Other objects may stay frozen until the app restarts.')
  }

  /** Suspects run again one at a time, each alone for TRIAL_MS: one that hangs then is the cause. */
  private trialNext(now: number) {
    if (this.trial && this.trial.o.state !== 'unloaded' && now - this.trial.at < TRIAL_MS) return
    this.trial = null
    let next = this.onTrial.shift()
    while (next && this.isHung(next)) next = this.onTrial.shift()
    if (!next) return
    this.mount(next)
    this.trial = { o: next, at: now }
  }

  /** Stopped objects are remembered with the code that hung, so a restart doesn't run it again. */
  private saveHung() {
    try {
      localStorage.setItem(HUNG_KEY, JSON.stringify(Object.fromEntries(this.hung)))
    } catch {}
  }

  private loadHung() {
    try {
      const saved = JSON.parse(localStorage.getItem(HUNG_KEY) ?? '{}') as Record<string, string>
      for (const [id, hash] of Object.entries(saved)) this.hung.set(id, hash)
    } catch {}
  }

  /** Stopped, and still the code that hung: a change since then runs it again. */
  private isHung(o: Obj) {
    const hash = this.hung.get(o.view.id)
    if (hash === undefined) return false
    if (hash !== o.view.contentHash) {
      this.hung.delete(o.view.id)
      this.saveHung()
      this.markHung(o, false)
      return false
    }
    if (!o.el.classList.contains('hung')) this.markHung(o, true)
    return true
  }

  /** A page that stopped answering pings shows a frozen or blank frame: never take it as a picture.
   * Pages with an older stub (no pongs) can't be judged and count as answering. */
  private answering(o: Obj, now: number) {
    return !o.pongAt || now - o.pongAt < PING_MS * 2
  }

  private markHung(o: Obj, on: boolean) {
    o.el.classList.toggle('hung', on)
  }

  private addObject(v: ObjectView) {
    const el = document.createElement('div')
    el.className = 'obj'
    el.dataset.id = v.id
    const snap = document.createElement('img')
    snap.className = 'snap'
    snap.alt = ''
    snap.draggable = false
    const mid = document.createElement('img')
    mid.className = 'snap snap-mid'
    mid.alt = ''
    mid.draggable = false
    mid.decoding = 'async'
    mid.addEventListener('load', () => mid.classList.add('ok'))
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
    el.append(snap, mid, hi, label, ring, handle)
    this.world.append(el)
    const o: Obj = {
      view: v,
      el,
      snap,
      mid,
      hi,
      snapUrl: null,
      tinyUrl: null,
      smallUrl: null,
      snapSeq: 0,
      label,
      frame: null,
      port: null,
      state: 'unloaded',
      readyAt: 0,
      pongAt: 0,
      touchedAt: 0,
      hz: 0,
      lastSeen: 0,
      snapHash: null,
      lastCapture: 0,
      errors: 0,
      liveState: null,
      devUp: false,
      handoff: null,
    }
    snap.addEventListener('load', () => el.classList.add('has-snap'))
    this.objects.set(v.id, o)
    this.updateObject(o, v)
    this.isHung(o)
    if (v.snapshot) this.loadSnapshot(o, 0, v.snapshot)
  }

  private snapWorkers: Worker[] = []
  private snapJobs = new Map<number, (reply: SnapReply) => void>()
  private snapJobId = 0

  /** Fetch and shrink a snapshot in a worker (two of them, so one slow picture never holds the rest). */
  private shrinkSnapshot(url: string): Promise<SnapReply> {
    if (!this.snapWorkers.length)
      for (let i = 0; i < 2; i++) {
        const w = new Worker(new URL('./snap-worker.ts', import.meta.url), { type: 'module' })
        w.onmessage = (e: MessageEvent<SnapReply>) => {
          this.snapJobs.get(e.data.id)?.(e.data)
          this.snapJobs.delete(e.data.id)
        }
        this.snapWorkers.push(w)
      }
    const id = ++this.snapJobId
    return new Promise((resolve) => {
      this.snapJobs.set(id, resolve)
      this.snapWorkers[id % this.snapWorkers.length]?.postMessage({
        id,
        url,
        widths: [SNAP_SMALL, SNAP_TINY],
      } satisfies SnapRequest)
    })
  }

  private snapQueue = new Map<Obj, () => void>()
  private snapTimer = 0

  /** Apply a picture now, or with the others that arrive while the camera moves. */
  private queueSnap(o: Obj, apply: () => void) {
    this.snapQueue.set(o, apply)
    if (!this.snapTimer)
      this.snapTimer = window.setTimeout(() => this.flushSnaps(), this.moving ? SNAP_BATCH_MS : 0)
  }

  private flushSnaps() {
    clearTimeout(this.snapTimer)
    this.snapTimer = 0
    const queued = [...this.snapQueue.values()]
    this.snapQueue.clear()
    for (const apply of queued) apply()
  }

  private async loadSnapshot(o: Obj, at: number, hash: string) {
    const seq = ++o.snapSeq
    const url = `/api/objects/${o.view.id}/snapshot?v=${hash.slice(0, 12)}-${at}`
    const { full, shrunk } = await this.shrinkSnapshot(url)
    if (seq !== o.snapSeq || !this.objects.has(o.view.id)) return
    if (!full) {
      o.el.classList.remove('has-snap')
      return
    }
    this.queueSnap(o, () => {
      if (seq !== o.snapSeq || !this.objects.has(o.view.id)) return
      if (o.tinyUrl && o.tinyUrl !== o.smallUrl) URL.revokeObjectURL(o.tinyUrl)
      if (o.smallUrl) URL.revokeObjectURL(o.smallUrl)
      const small = shrunk[0] ?? full
      o.smallUrl = URL.createObjectURL(small)
      o.tinyUrl = shrunk[1] ? URL.createObjectURL(shrunk[1]) : o.smallUrl
      o.snap.src = o.tinyUrl
      if (o.el.classList.contains('mid')) this.showMid(o)
      o.snapUrl = url
      o.snapHash = hash
      o.el.classList.toggle('stale', hash !== o.view.contentHash)
      if (o.el.classList.contains('hi')) this.showHi(o)
    })
  }

  private showMid(o: Obj) {
    if (o.smallUrl && o.mid.getAttribute('src') !== o.smallUrl) {
      o.mid.classList.remove('ok')
      o.mid.src = o.smallUrl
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
    o.label.title = v.live ? `${name} · ${v.live.route} · ${v.id}` : `${name} · ${v.id}`
    this.labelRoute(o)
    o.el.classList.toggle('live', !!v.live)
    this.renderLive(o)
    this.renderHandoff(o)
    if (sizeChanged && o.snapHash !== v.contentHash) o.lastCapture = 0
    this.full.fit(v)
  }

  private removeObject(id: string) {
    const o = this.objects.get(id)
    if (!o) return
    if (this.full.id === id) this.gone(o, 'was deleted')
    this.unmount(o)
    this.culled.delete(o)
    o.el.remove()
    if (o.tinyUrl && o.tinyUrl !== o.smallUrl) URL.revokeObjectURL(o.tinyUrl)
    if (o.smallUrl) URL.revokeObjectURL(o.smallUrl)
    this.objects.delete(id)
    this.selection.delete(id)
    this.layerData.delete(id)
    if (this.entered === id) this.leave()
    // A design's note may point at the screen built from it.
    for (const x of this.handoffs.keys()) {
      const d = this.objects.get(x)
      if (d) this.renderHandoff(d)
    }
  }

  private renderRound(r: Round) {
    let entry = this.rounds.get(r.id)
    if (!entry) {
      const el = document.createElement('div')
      el.className = 'round'
      // ds-allow raw-element: the engine builds round labels as plain DOM, outside React
      el.innerHTML =
        '<div class="round-line"><button type="button" class="round-name" data-act="select" dir="auto"></button><span class="round-count"></span><button type="button" class="round-btn" data-act="collapse"></button><button type="button" class="round-btn" data-act="reflow" title="Put this round\'s objects back in a row">Re-flow</button></div><div class="round-meta" aria-hidden="true"></div>'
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
    const place = [r.branch && `branch ${r.branch}`, r.worktree && `worktree ${r.worktree}`]
      .filter(Boolean)
      .join(', ')
    ;(entry.el.querySelector('.round-name') as HTMLElement).setAttribute(
      'aria-label',
      `Select round ${r.name.trim() || 'Untitled'}${place ? `, ${place}` : ''}`,
    )
    // Similar branches differ at the end, so each value keeps its last 12 characters and cuts the middle.
    const meta = entry.el.querySelector('.round-meta') as HTMLElement
    meta.replaceChildren(
      ...[r.branch, r.worktree]
        .filter((v): v is string => !!v)
        .map((v) => {
          const cut = v.length > 24 ? v.length - 12 : v.length
          const s = document.createElement('span')
          s.className = 'round-place'
          s.dir = 'ltr'
          s.title = v
          s.append(Object.assign(document.createElement('span'), { textContent: v.slice(0, cut) }))
          if (cut < v.length)
            s.append(Object.assign(document.createElement('span'), { textContent: v.slice(cut) }))
          return s
        }),
    )
    meta.hidden = !meta.childElementCount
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
      if (hidden && this.full.id === o.view.id) this.gone(o, 'was hidden')
      if (hidden && o.state !== 'unloaded') this.unmount(o)
    }
  }

  // --- camera ----------------------------------------------------------------------------------

  get camera() {
    return this.cam
  }

  /** Unloaded objects more than a screen away from the view. */
  private culled = new Set<Obj>()

  /** Stop painting boxes far off screen. The browser keeps far-apart objects in layers of their own
   * (it won't merge sparse ones); 1,000 of them cost ~34 ms a frame to re-layer zoomed in on two.
   * The margin is a whole screen, so a box is back long before a pan reaches it. Runs before the
   * camera's style writes so reading the stage size never forces a style pass. */
  private cull() {
    const { x: cx, y: cy, zoom } = this.cam
    const s = this.size()
    for (const o of this.objects.values()) {
      const v = o.view
      const x = v.x * zoom + cx
      const y = v.y * zoom + cy
      const far =
        x > s.width * 2 ||
        y > s.height * 2 ||
        x + v.width * zoom < -s.width ||
        y + v.height * zoom < -s.height
      const cull = far && o.state === 'unloaded' && !this.selection.has(v.id)
      if (cull === this.culled.has(o)) continue
      o.el.classList.toggle('culled', cull)
      if (cull) this.culled.add(o)
      else this.culled.delete(o)
    }
  }

  private applyCamera() {
    this.cull()
    this.overlay.invalidate()
    const { x, y, zoom } = this.cam
    // The translation sits on its own composited layer and the scale on the world inside it. With
    // both on one layer, the browser culls painting in the world's own space: zoomed out to 2%, its
    // 4,000 px margin is 80 screen pixels, so 1,000 objects repainted on nearly every pan frame.
    this.pan.style.transform = `translate(${x}px, ${y}px)`
    this.on.view?.()
    if (zoom !== this.worldZoom) {
      this.worldZoom = zoom
      this.world.style.transform = `scale(${zoom})`
    }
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
      const sel = this.selection.has(v.id)
      put(sel ? o.el : o.label)
      // The note scales the same way; only it, not the whole object, takes the write.
      if (o.handoff && !sel) put(o.handoff)
    }
    // Round labels too, by where their line starts: they sit just above it and run right, under 800 px.
    for (const { round, el } of this.rounds.values()) {
      const x = round.origin.x * zoom + cx
      const y = (round.origin.y + LABEL_SPACE) * zoom + cy
      if (x > s.width || x < -800 || y < 0 || y > s.height + LABEL_SPACE) continue
      put(el)
    }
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
    // The branch line makes a label 18px taller, so it goes first.
    this.world.classList.toggle('snug', gap < 64)
    this.world.classList.toggle('far', gap < 44)
    this.world.classList.toggle('farthest', gap < 20)
  }

  private setCamera(c: Camera) {
    if (this.hold) {
      this.hold.cam = c
      return
    }
    if (c.zoom !== this.cam.zoom && !this.standIns.size && this.startStandIns(c)) return
    this.cam = c
    this.motion()
    this.applyCamera()
  }

  /** Frames the camera will re-raster: live or paused, on screen, painted, not being edited. */
  private standInPicks() {
    const s = this.size()
    const picks: { o: Obj; r: DOMRect }[] = []
    for (const o of this.objects.values()) {
      if ((o.state !== 'live' && o.state !== 'paused') || !o.frame) continue
      if (o.view.id === this.entered || !o.el.classList.contains('frame-ready')) continue
      const r = o.frame.getBoundingClientRect()
      if (r.right <= s.left || r.left >= s.left + s.width) continue
      if (r.bottom <= s.top || r.top >= s.top + s.height) continue
      picks.push({ o, r })
    }
    return picks
  }

  /** Pause the live frames, capture the window once and put each frame's pixels over it; the zoom
   * starts when that is done (or after STAND_IN_WAIT_MS). False when there is nothing to stand in
   * for or no window to capture (a browser tab). */
  private startStandIns(c: Camera): boolean {
    if (this.hidden || performance.now() < this.captureRetryAt) return false
    const picks = this.standInPicks()
    if (!picks.length) return false
    this.hold = { cam: c }
    this.motion()
    const s = this.size()
    const blockers = this.blockers()
    const turn = this.full.turn
    let released = false
    const release = () => {
      if (released) return
      released = true
      clearTimeout(timer)
      const h = this.hold
      this.hold = null
      if (!h) return
      this.cam = h.cam
      this.motion()
      this.applyCamera()
    }
    const timer = window.setTimeout(release, STAND_IN_WAIT_MS)
    void (async () => {
      try {
        const blob = await api.captureWindow()
        const full = await createImageBitmap(blob)
        // Too late: the zoom already started over the live frames; keep it that way.
        if (released || this.full.turn !== turn) return full.close()
        const k = full.width / window.innerWidth
        for (const { o, r } of picks) {
          if (!this.objects.has(o.view.id) || !o.frame) continue
          // Only the part on screen was captured; the rest keeps the stored picture underneath.
          const vx = Math.max(r.left, s.left)
          const vy = Math.max(r.top, s.top)
          const vw = Math.min(r.right, s.left + s.width) - vx
          const vh = Math.min(r.bottom, s.top + s.height) - vy
          if (vw < 1 || vh < 1) continue
          const c2 = document.createElement('canvas')
          c2.className = 'stand-in'
          c2.width = Math.round(vw * k)
          c2.height = Math.round(vh * k)
          const g = c2.getContext('2d')
          if (!g) continue
          g.drawImage(full, vx * k, vy * k, vw * k, vh * k, 0, 0, c2.width, c2.height)
          // Panels drawn over the canvas were captured too: cut them out.
          for (const b of blockers) {
            const x0 = Math.max(b.left, vx)
            const y0 = Math.max(b.top, vy)
            const x1 = Math.min(b.right, vx + vw)
            const y1 = Math.min(b.bottom, vy + vh)
            if (x1 > x0 && y1 > y0)
              g.clearRect((x0 - vx) * k, (y0 - vy) * k, (x1 - x0) * k, (y1 - y0) * k)
          }
          // Screen px to the object's own px (its box is in world units, scaled by the camera).
          const toObj = o.view.width / r.width
          c2.style.left = `${(vx - r.left) * toObj}px`
          c2.style.top = `${(vy - r.top) * toObj}px`
          c2.style.width = `${vw * toObj}px`
          c2.style.height = `${vh * toObj}px`
          o.el.appendChild(c2)
          o.el.classList.add('standing-in')
          this.standIns.set(o, c2)
        }
        full.close()
      } catch {
        this.captureBackoff = Math.min(60_000, Math.max(2000, this.captureBackoff * 2))
        this.captureRetryAt = performance.now() + this.captureBackoff
      } finally {
        release()
      }
    })()
    return true
  }

  /** Frames back over their stand-ins: shown (still under the picture), resumed, and the picture
   * removed two frames later so a frame that re-rasters at the new zoom never shows a blank. */
  private restoreFrames() {
    this.restoreTimer = 0
    const done = [...this.standIns]
    this.standIns.clear()
    for (const [o] of done) {
      o.el.classList.remove('standing-in')
      if (o.state === 'live' && !this.hidden) this.post(o, { type: 'resume' })
    }
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        for (const [, c2] of done) c2.remove()
      }),
    )
  }

  private dropStandIn(o: Obj) {
    const c2 = this.standIns.get(o)
    if (!c2) return
    c2.remove()
    o.el.classList.remove('standing-in')
    this.standIns.delete(o)
  }

  /** Called on every camera change: hide live frames behind snapshots until the camera settles. */
  private motion() {
    // Moving again before the frames came back: they are still paused, so the pictures still match.
    if (this.restoreTimer) {
      clearTimeout(this.restoreTimer)
      this.restoreTimer = 0
    }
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
    if (this.snapQueue.size) this.flushSnaps()
    this.world.classList.remove('moving')
    this.applyScaleVars()
    if (this.standIns.size)
      this.restoreTimer = window.setTimeout(() => this.restoreFrames(), STAND_IN_KEEP_MS)
    if (!this.hidden)
      for (const o of this.objects.values())
        if (o.state === 'live' && !this.standIns.has(o)) this.post(o, { type: 'resume' })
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

  // --- search (Ctrl+K) --------------------------------------------------------------------------

  /** Every object that isn't hidden, with its round. */
  designs() {
    return [...this.objects.values()]
      .filter((o) => !o.view.hidden)
      .map((o) => ({ view: o.view, round: this.rounds.get(o.view.round)?.round }))
  }

  /** Centre an object in the stage below `top` (screen px) and dim everything but it and its round's
   * label; null ends it. Instant: it follows the arrow keys. */
  spotlight(id: string | null, top = 0) {
    const o = id ? this.objects.get(id) : undefined
    this.world.classList.toggle('spotlight', !!o)
    for (const x of this.objects.values()) x.el.classList.toggle('lifted', x === o)
    for (const r of this.rounds.values())
      r.el.classList.toggle('lifted', r.round.id === o?.view.round)
    if (!o) return
    this.stopFlight()
    const s = this.size()
    const cam = fitRect(
      { width: s.width, height: Math.max(100, s.height - top - 60) },
      o.view,
      64,
      1,
    )
    this.setCamera({ ...cam, y: cam.y + top })
  }

  /** Put the camera back where it was (search closed with Esc). */
  jumpTo(c: Camera) {
    this.stopFlight()
    this.setCamera(c)
  }

  /** Search picked an object: show its round if hidden, and select it where the spotlight left it. */
  reveal(id: string) {
    const o = this.objects.get(id)
    if (!o) return
    const round = this.rounds.get(o.view.round)?.round
    if (round?.collapsed)
      void api
        .patchRound(round.id, { collapsed: false })
        .catch((e) =>
          this.on.notice('error', `Couldn't show ${round.name}: ${(e as Error).message}`),
        )
    this.select([id], false)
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

  // --- round strip -----------------------------------------------------------------------------

  /** Each round's extent in world units, top to bottom. A hidden round is just its label. */
  roundSpans(): RoundSpan[] {
    const spans: RoundSpan[] = []
    for (const { round } of this.rounds.values()) {
      const label = round.origin.y + LABEL_SPACE
      let left = round.origin.x
      let top = label
      let bottom = label + LABEL_SPACE / 2
      let count = 0
      for (const o of this.objects.values()) {
        const v = o.view
        if (v.round !== round.id || v.hidden) continue
        count++
        if (round.collapsed) continue
        left = Math.min(left, v.x)
        top = Math.min(top, v.y)
        bottom = Math.max(bottom, v.y + v.height)
      }
      spans.push({ id: round.id, name: round.name.trim() || 'Untitled', count, left, top, bottom })
    }
    return spans.sort((a, b) => a.top - b.top)
  }

  /** The world y range on screen. */
  viewRange() {
    const { y, zoom } = this.cam
    return { top: -y / zoom, bottom: (this.size().height - y) / zoom }
  }

  private flight = 0

  stopFlight() {
    cancelAnimationFrame(this.flight)
    this.flight = 0
  }

  /** Bring a round's top just under the status bar, and its left edge on screen. Flies over
   * dur-move on ease-move (0 under reduced motion), or jumps when animate is false. */
  goToRound(span: RoundSpan, animate: boolean) {
    this.stopFlight()
    const { x, zoom } = this.cam
    const s = this.size()
    const top = 64 + (this.rulersOn ? RULER_SIZE : 0)
    const sx = span.left * zoom + x
    const to = {
      x: sx < 0 || sx > s.width * 0.6 ? 64 - span.left * zoom : x,
      // The round's name sits above its first row at a constant screen size (about 28px with its gap).
      y: top + 28 - span.top * zoom,
    }
    const ms = animate ? cssMs('--dur-move') : 0
    if (!ms) {
      this.setCamera({ ...this.cam, ...to })
      return
    }
    const from = { x: this.cam.x, y: this.cam.y }
    const t0 = performance.now()
    let last = from
    const step = (now: number) => {
      // Something else moved the camera (wheel, pan, zoom): it wins and the flight stops.
      if (this.cam.x !== last.x || this.cam.y !== last.y) {
        this.flight = 0
        return
      }
      const t = Math.min(1, (now - t0) / ms)
      const k = easeMove(t)
      last = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k }
      this.setCamera({ ...this.cam, ...last })
      this.flight = t < 1 ? requestAnimationFrame(step) : 0
    }
    this.flight = requestAnimationFrame(step)
  }

  /** Centre the view on a world y now (scrubbing the strip). */
  scrubToY(worldY: number) {
    this.stopFlight()
    this.setCamera({ ...this.cam, y: this.size().height / 2 - worldY * this.cam.zoom })
  }

  setTool(t: Tool) {
    this.tool = t
    this.stage.dataset.tool = t
  }

  // --- selection & entering ----------------------------------------------------------------------

  select(ids: string[], additive: boolean) {
    if (ids.length || !additive) this.guideSel.clear()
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
      // The width it is laid out at: in the full-screen view that isn't the design's own.
      scale: r.width / (f.offsetWidth || o.view.width),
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
    this.placeOpenButtons()
    for (const o of this.objects.values()) this.renderHandoff(o)
    this.on.selection([...this.selection])
    this.pushSession()
    this.syncLayers()
    this.overlay.invalidate()
  }

  enter(id: string) {
    const o = this.objects.get(id)
    if (!o) return
    if (this.entered && this.entered !== id) {
      // A flip: the full-screen view stays.
      if (this.full.id === id) this.unenter()
      else this.leave()
    }
    this.entered = id
    this.select([id], false)
    // Entering a stopped object runs it again.
    if (this.hung.delete(id)) {
      this.markHung(o, false)
      this.saveHung()
    }
    if (o.state === 'unloaded') this.mount(o)
    if (o.state === 'paused') this.resume(o)
    o.el.classList.add('entered')
    if (o.frame) {
      o.frame.tabIndex = 0
      o.frame.focus()
    }
    this.on.entered(id)
  }

  /** Where the full-screen view opens from: the selected object nearest the middle, else any. */
  private presentTarget(): string | null {
    const { width, height } = this.size()
    const open = [...this.objects.values()].filter((o) => !o.el.classList.contains('collapsed'))
    const picked = open.filter((o) => this.selection.has(o.view.id))
    return nearestTo(
      (picked.length ? picked : open).map(({ view: v }) => v),
      screenToWorld(this.cam, { x: width / 2, y: height / 2 }),
    )
  }

  /** A design's live page over the whole screen; Esc or F puts it back (planning/24). */
  present(id = this.presentTarget(), fade = false) {
    if (!id || this.full.id || this.drag || this.stopping) return
    this.stopFlight()
    this.on.presenting?.()
    const o = this.objects.get(id)
    // Its card on the canvas says why and holds the button: the press is answered, not repeated.
    if (o?.view.live && !this.pageUp(this.devFor(o)))
      return this.on.notice('info', 'Start the dev server to open this live screen.')
    this.enter(id)
    if (!o?.frame) return
    this.full.open(id, o.frame, o.view, fade)
    this.post(o, { type: 'presenting', on: true })
    o.frame.focus()
    this.lod()
    this.bar.show(2000, true)
    this.on.full?.(id)
    this.pushSession()
  }

  /** The design in the full-screen view, or null. */
  get fullId() {
    return this.full.id
  }

  /** The width its page is laid out at there. */
  get fullWidth() {
    return Math.round(this.full.width())
  }

  /** Shows the commenting state in the bar. */
  markCommenting(on: boolean) {
    this.commenting = on
    if (on) this.links.clear()
    this.bar.comments(on)
  }

  /** Full screen: go to this design, of any round. False when it can't be shown. */
  async showInFull(id: string): Promise<boolean> {
    const o = this.objects.get(id)
    if (!o || this.isHung(o)) return false
    await this.flip(id, false)
    return this.full.id === id
  }

  /** The design a link leads to; null when there is none. */
  private linkTarget(to: string) {
    const here = this.flipIds().map((id) => ({ id, name: this.nameOf(id) }))
    return linkTarget(to, here, (id) => {
      const o = this.objects.get(id)
      return !!o && !this.isHung(o)
    })
  }

  /** A `data-go` was used on the page shown. */
  private go(to: string) {
    if (to.toLowerCase() === 'back') return this.goBack()
    const id = this.linkTarget(to)
    if (!id) return this.tell(`No design named “${short(to)}” in this round. Ask Claude to add it.`)
    if (id !== this.full.id) return void this.flip(id, true, 'link')
    const o = this.objects.get(id)
    if (o) this.post(o, { type: 'go-to', place: TOP })
  }

  /** The design shown before this one, as it was left. */
  private goBack() {
    for (let t = this.trail.at(-1); t; t = this.trail.at(-1)) {
      const o = this.objects.get(t.id)
      if (o && t.id !== this.full.id && !this.isHung(o)) return void this.flip(t.id, true, 'back')
      this.trail.pop()
    }
    this.tell('This is the first screen you opened, so there is nothing to go back to.')
  }

  private tell(text: string) {
    this.links.tell(text)
    this.bar.say(text)
  }

  /** Outlines the links of the page shown. */
  private showLinks(o: Obj, links: { to: string; boxes: Box[] }[]) {
    if (!links.length) return this.tell('Scroll to find the links on this screen.')
    const page = o.frame?.getBoundingClientRect()
    const view = o.frame?.parentElement?.getBoundingClientRect()
    if (!page || !view) return
    const isBack = (to: string) => to.toLowerCase() === 'back'
    this.links.show(
      links.map(({ to, boxes }) => ({ boxes, missing: !isBack(to) && !this.linkTarget(to) })),
      { x: page.left - view.left, y: page.top - view.top },
    )
    const names = new Set(links.map(({ to }) => (isBack(to) ? 'Back' : to)))
    this.bar.say(`Links on this screen: ${[...names].join(', ')}.`)
  }

  /** Asks the page shown to show its links. */
  private askLinks() {
    const o = this.full.id ? this.objects.get(this.full.id) : null
    if (o && !this.commenting) this.post(o, { type: 'show-links' })
  }

  /** Gives the keyboard to the page in the full-screen view. */
  fullPage() {
    if (this.full.id) this.objects.get(this.full.id)?.frame?.focus()
  }

  /** The round's designs in the order they are flipped through. Stopped ones are left out. */
  private flipIds(): string[] {
    const { id } = this.full
    const round = id && this.objects.get(id)?.view.round
    return flipOrder(
      [...this.objects.values()]
        .filter(
          (o) =>
            o.view.round === round &&
            (o.view.id === id || !(o.el.classList.contains('collapsed') || this.isHung(o))),
        )
        .map((o) => o.view),
    )
  }

  /** Full screen: the bar's tabs, and the pages a flip is likely to want, kept loaded. */
  private syncFull() {
    const { id, last } = this.full
    if (!id) return
    const ids = this.flipIds()
    this.bar.draw(
      ids.map((x) => ({ id: x, name: this.nameOf(x) })),
      this.flipTo && ids.includes(this.flipTo) ? this.flipTo : id,
    )
    this.bar.size(this.full.shown())
    const at = ids.indexOf(id)
    const o = this.objects.get(id)
    const ahead = (o && this.linksTo.get(o)) ?? []
    const linked = ahead.flatMap((to) => this.linkTarget(to) ?? []).slice(0, LINKS_AHEAD)
    const keep: { id: string; frame: HTMLIFrameElement; view: ObjectView }[] = []
    for (const x of new Set([this.flipTo, ids[at + 1], ids[at - 1], last, ...linked])) {
      // A comment or a link can lead to another round.
      const wanted = x && x !== id && (x === this.flipTo || ids.includes(x) || linked.includes(x))
      const o = wanted ? this.objects.get(x) : null
      if (!o || this.stopping || this.onTrial.includes(o)) continue
      if (o.state === 'unloaded') this.mount(o)
      if (o.frame) keep.push({ id: o.view.id, frame: o.frame, view: o.view })
      // Told now, not when it is shown: a key pressed right after a flip would get there first.
      // Once: a reload is told again when it is ready.
      if (!this.full.holds(o.view.id)) this.post(o, { type: 'presenting', on: true })
    }
    this.full.hold(keep)
  }

  /** A key for the full-screen view, pressed in the bar or passed on by the page. */
  private fullKey(key: FullKey) {
    if (key === 'comment') return this.on.commentKey?.()
    if (key === 'links') return this.askLinks()
    if (key === 'restart') {
      const o = this.full.id ? this.objects.get(this.full.id) : null
      if (!o?.frame) return
      this.links.clear()
      o.readyAt = 0
      o.pongAt = 0
      o.touchedAt = performance.now()
      // Not a reload: that would keep its scroll position and what was typed.
      o.frame.src = pageUrl(o.view)
      return
    }
    if (key === 'bar') return this.bar.focused ? this.fullPage() : this.bar.focus()
    if (key === 'width') {
      this.links.hide()
      this.full.choose(this.full.other())
      this.bar.size(this.full.shown())
      this.pushSession()
      return this.bar.show(1200, true)
    }
    const ids = this.flipIds()
    const at = ids.indexOf(this.flipTo ?? this.full.id ?? '')
    const to = key === 'last' ? this.full.last : ids[at + (key === 'next' ? 1 : -1)]
    if (to && ids.includes(to)) void this.flip(to, true)
    else this.bar.name(1200)
  }

  /** Another design of the round, at the same place on the page. Asked again on the way, it goes on
   * to the newest one asked for. */
  private async flip(id: string, keyboard: boolean, by: 'flip' | 'link' | 'back' = 'flip') {
    if (!this.full.id) return
    if (id !== this.full.id && this.on.flip?.() === false) return
    this.flipTo = id
    this.flipBy = by
    if (this.flipping) return
    this.flipping = true
    while (this.flipTo && this.flipTo !== this.full.id)
      if (!(await this.flipOnce(this.flipTo))) break
    this.flipping = false
    this.flipTo = null
    if (!this.full.id) return
    this.syncFull()
    if (keyboard) this.bar.name(1200)
    else this.bar.show(1200)
  }

  private async flipOnce(to: string): Promise<boolean> {
    const { turn, id } = this.full
    const was = this.trail.at(-1)
    // Flipping to the screen a link came from is going back too: it is still as you left it.
    const back =
      was?.id === to && (this.flipBy === 'back' || (this.flipBy === 'flip' && this.linked))
    const link = this.flipBy === 'link'
    const width = this.fullWidth
    this.syncFull()
    const from = this.objects.get(id ?? '')
    const o = this.objects.get(to)
    if (!from || !o) return false
    const [said] = await Promise.all([this.ask(from, { type: 'where' }, 60), this.drawn(o, 1500)])
    const left = said?.type === 'place' ? said.place : null
    const place = link ? TOP : back ? was.place : left
    if (place) {
      const exact = back && was.width === width
      await this.ask(o, { type: 'go-to', place, ...(exact ? { exact } : {}) }, 120)
    }
    if (this.full.turn !== turn || this.objects.get(to) !== o || !this.full.show(to)) return false
    if (back) this.trail.pop()
    else this.trail.push({ id: from.view.id, place: left, width, linked: this.linked })
    this.trail = this.trail.slice(-TRAIL_MAX)
    this.linked = back ? was.linked : link
    this.links.clear()
    const inBar = this.bar.focused
    this.enter(to)
    if (inBar) this.bar.focus()
    this.lod()
    this.on.full?.(to)
    this.pushSession()
    return true
  }

  /** Asks a page something; null when it is too busy to answer in time. */
  private ask(o: Obj, msg: ToObject, ms: number): Promise<FromObject | null> {
    return new Promise((resolve) => {
      const done = (d: FromObject | null) => {
        clearTimeout(timer)
        this.answers.delete(o)
        resolve(d)
      }
      const timer = window.setTimeout(() => done(null), ms)
      this.answers.set(o, done)
      this.post(o, msg)
    })
  }

  /** The page has painted, or `ms` went by. */
  private async drawn(o: Obj, ms: number) {
    const end = performance.now() + ms
    while (o.frame?.dataset.ready === undefined && performance.now() < end)
      await new Promise((r) => setTimeout(r, 16))
  }

  private gone(o: Obj, what: string) {
    this.leave()
    this.on.notice('info', `${short(o.view.name.trim() || 'The design')} ${what}.`)
  }

  private openButton() {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'obj-open'
    b.title = 'Full screen (F)'
    // F does the same from the keyboard; Tab goes from object to object here.
    b.tabIndex = -1
    // lucide maximize (ISC), the icon set the app uses.
    b.innerHTML =
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>'
    for (const type of ['pointerdown', 'dblclick'])
      b.addEventListener(type, (e) => e.stopPropagation())
    b.addEventListener('click', () =>
      this.present(b.closest<HTMLElement>('.obj')?.dataset.id, true),
    )
    return b
  }

  private placeOpenButtons() {
    const only = this.selection.size === 1 ? [...this.selection][0] : null
    const place = (b: HTMLButtonElement, id: string | null | undefined) => {
      const label = id ? this.objects.get(id)?.label : null
      if (!id || !label) return b.remove()
      b.setAttribute('aria-label', `Open ${this.nameOf(id)} full screen`)
      if (b.parentElement !== label) label.append(b)
    }
    place(this.openButtons.selected, only)
    place(this.openButtons.over, this.over === only ? null : this.over)
  }

  leave() {
    for (const o of this.objects.values())
      if (o.frame) this.post(o, { type: 'presenting', on: false })
    this.flipTo = null
    this.trail = []
    this.linked = false
    this.links.clear()
    this.full.close()
    this.bar.close()
    this.unenter()
    this.stage.focus()
    this.on.entered(null)
    this.on.full?.(null)
    this.pushSession()
  }

  private unenter() {
    const o = this.entered ? this.objects.get(this.entered) : null
    this.entered = null
    queueMicrotask(() => this.syncLayers())
    if (!o) return
    o.el.classList.remove('entered')
    if (o.frame) o.frame.tabIndex = -1
  }

  async deleteSelection() {
    const ids = [...this.selection]
    if (!ids.length) return
    try {
      await api.deleteObjects(ids)
      this.lastDeleted = ids
      this.undoStack.push({ kind: 'delete' })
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

  // --- live screens (planning 17 C2) -------------------------------------------------------------

  private dev: DevStatus | null = null
  private devTrusted = true

  /** A worktree round's live screens load from that worktree's server, when the server runs one. */
  private worktreeFor(o: Obj) {
    const wt = this.rounds.get(o.view.round)?.round.worktree
    return wt && this.dev?.worktrees?.[wt] ? wt : undefined
  }

  private devFor(o: Obj): DevStatus | null {
    const wt = this.worktreeFor(o)
    return wt ? (this.dev?.worktrees?.[wt] ?? null) : this.dev
  }

  /** The repo's dev servers changed: live screens load, unload or show their state. */
  setDev(s: DevStatus | null, trusted: boolean) {
    this.dev = s
    this.devTrusted = trusted
    let woke = false
    for (const o of this.objects.values()) {
      if (!o.view.live) continue
      const now = this.devFor(o)
      const up = this.pageUp(now)
      const moved = up && o.devUp !== false && o.devUp !== (now?.url ?? '')
      if (!up || moved) {
        // Its page is about to go: back to the canvas, where the live screen shows why.
        if (this.full.id === o.view.id) this.leave()
        if (o.state !== 'unloaded') this.unmount(o)
      }
      if (up && o.devUp === false) woke = true
      o.devUp = up ? (now?.url ?? '') : false
      this.renderLive(o)
    }
    if (woke) this.lod()
    for (const o of this.objects.values()) this.renderHandoff(o)
  }

  // --- "Use this one" (planning 17 C7) -----------------------------------------------------------

  /** Each object's latest handoff (the server lists one per object). */
  private handoffs = new Map<string, Comment>()
  /** Handoffs whose list of differences is open. */
  private handoffOpen = new Set<string>()

  setHandoffs(list: Comment[]) {
    const next = new Map<string, Comment>()
    for (const c of list) if (c.handoff && c.target.kind === 'object') next.set(c.target.object, c)
    // A check that arrives while the canvas is open opens its list once; later the user's Hide holds.
    for (const [id, c] of next) {
      const was = this.handoffs.get(id)
      if (c.handoff?.check && was?.id === c.id && !was.handoff?.check) this.handoffOpen.add(c.id)
    }
    this.handoffs = next
    for (const o of this.objects.values()) this.renderHandoff(o)
  }

  /** The route a design builds into: the one live screen in its round. */
  private routeFor(o: Obj) {
    const routes = new Set<string>()
    for (const x of this.objects.values())
      if (x.view.round === o.view.round && x.view.live) routes.add(x.view.live.route)
    return routes.size === 1 ? [...routes][0] : undefined
  }

  private renderHandoff(o: Obj) {
    const c = this.handoffs.get(o.view.id)
    const only = this.selection.size === 1 && this.selection.has(o.view.id)
    let state: NoteState | null = null
    // A built screen the user deleted ends that handoff: the design offers Use this one again.
    const check = c?.handoff?.check
    const builtGone = !!check && 'built' in check && !this.objects.has(check.built)
    if (c && !builtGone) state = { kind: 'handoff', c }
    else if (only && this.dev && !o.view.live && !this.full.id) {
      const route = this.routeFor(o)
      state = { kind: 'ready', object: o.view.id, ...(route ? { route } : {}) }
    }
    const key = state && JSON.stringify([state, this.handoffOpen.has(c?.id ?? '')])
    if (o.handoff?.dataset.key === key) return
    if (!state || !key) {
      o.handoff?.remove()
      o.handoff = null
      return
    }
    const fresh = handoffNote(state, this.handoffOpen, (a) => this.handoffAct(a))
    let root = o.handoff
    const focused = !!root?.contains(document.activeElement)
    if (!root) {
      root = fresh
      // ds-allow raw-element: the engine builds object chrome as plain DOM, outside React
      const live = document.createElement('span')
      live.className = 'visually-hidden hn-live'
      live.setAttribute('role', 'status')
      root.prepend(live)
      o.el.append(root)
      o.handoff = root
    } else {
      // The note stays and only its contents change: the status region was already in the page
      // (so the change is announced) and focus can move to the new action instead of the page.
      const live = root.querySelector('.hn-live') as HTMLElement
      root.className = fresh.className
      root.replaceChildren(live, ...fresh.childNodes)
    }
    root.dataset.key = key
    const live = root.querySelector('.hn-live') as HTMLElement
    const parts = root.querySelector('.hn-text')?.children ?? []
    const said =
      state.kind === 'handoff'
        ? [...parts]
            .map((p) => p.textContent)
            .filter(Boolean)
            .join(' ')
        : ''
    if (live.textContent !== said) live.textContent = said
    if (focused) {
      const next = root.querySelector<HTMLElement>('.hn-action')
      if (next) next.focus()
      else {
        root.tabIndex = -1
        root.focus()
      }
    }
  }

  private handoffAct(a: HandoffAction): Promise<unknown> | undefined {
    const fail = (e: unknown) => {
      this.on.notice('error', (e as Error).message)
      throw e
    }
    if (a.kind === 'open') {
      if (!this.objects.has(a.object)) return
      this.select([a.object], false)
      this.fitSelection()
      return
    }
    if (a.kind === 'use') return api.handOff(a.object).catch(fail)
    if (a.kind === 'cancel') return api.removeComment(a.id).catch(fail)
    if (a.kind === 'fixes') return api.handoffFixes(a.id).catch(fail)
    return api
      .handoffPrompt(a.id)
      .then((r) => navigator.clipboard.writeText(r.text))
      .catch(fail)
  }

  private labelRoute(o: Obj) {
    let route = o.label.querySelector<HTMLElement>('.obj-route')
    if (!o.view.live) return route?.remove()
    if (!route) {
      route = document.createElement('span')
      route.className = 'obj-route'
      o.label.firstElementChild?.after(route)
    }
    route.textContent = o.view.live.route
  }

  /** Whether a live screen's page can load: its dev server answers, or the repo is plain HTML the
   * canvas serves itself, once trusted (its scripts run). */
  private pageUp(s: DevStatus | null | undefined): boolean {
    return s?.state === 'running' || (s?.state === 'static' && this.devTrusted)
  }

  /** What a live screen shows while its page can't load: the card picked in C2 (object-314). */
  private renderLive(o: Obj) {
    const s = this.devFor(o)
    const show = !!o.view.live && !!s && !this.pageUp(s)
    o.el.classList.toggle('live-off', show)
    if (!show || !s) {
      o.liveState?.remove()
      o.liveState = null
      return
    }
    const wt = this.worktreeFor(o)
    const key = JSON.stringify([
      s.state,
      s.error,
      s.command,
      s.log?.slice(-12),
      this.devTrusted,
      wt,
    ])
    if (o.liveState?.dataset.key === key) return
    const el = liveStateView(s, this.devTrusted, (trust) => this.on.devStart?.(trust, wt))
    el.dataset.key = key
    if (o.liveState) o.liveState.replaceWith(el)
    else o.label.before(el)
    o.liveState = el
  }

  // --- frames ------------------------------------------------------------------------------------

  private post(o: Obj, msg: ToObject) {
    o.port?.postMessage(msg)
  }

  private mount(o: Obj) {
    // A live screen loads only while the dev server answers; until then its state shows instead.
    if (o.view.live && !this.pageUp(this.devFor(o))) return
    const f = document.createElement('iframe')
    f.src = pageUrl(o.view)
    f.setAttribute('sandbox', SANDBOX)
    f.setAttribute('allow', 'clipboard-write; fullscreen')
    f.title = o.view.name.trim() || 'Untitled'
    f.tabIndex = -1
    f.addEventListener('load', () => {
      this.connect(o, f)
      // Fallback if the page never says ready (stub blocked): show it anyway after a moment.
      window.setTimeout(() => this.showFrame(o, f), 1500)
    })
    o.frame = f
    o.state = 'loading'
    o.readyAt = 0
    o.pongAt = 0
    o.touchedAt = performance.now()
    o.el.append(f)
    o.el.classList.add('mounted')
  }

  /** Reveal a frame only once its page has painted, so its white default never flashes over the
   * picture underneath. Two animation frames after `ready` is after the first paint. */
  private showFrame(o: Obj, f: HTMLIFrameElement) {
    if (o.frame !== f || o.el.classList.contains('frame-ready')) return
    o.el.classList.add('frame-ready')
    f.dataset.ready = ''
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
    // From any page: one sent just before a flip can arrive just after it.
    if (this.full.id && OFF_IN_FULL_SCREEN.has(d.type)) return
    switch (d.type) {
      case 'pong':
        o.pongAt = performance.now()
        break
      case 'rate':
        this.paces[poolOf(o.view.id) - 1]?.pace.reading(
          d.fps,
          [...this.objects.values()].filter((x) => x.state === 'live').length,
        )
        this.applyPace()
        break
      case 'ready':
        o.readyAt = performance.now()
        o.hz = 0
        this.post(o, { type: 'ping' })
        if (o.state === 'loading') o.state = 'live'
        {
          const f = o.frame
          if (f) requestAnimationFrame(() => requestAnimationFrame(() => this.showFrame(o, f)))
        }
        if (o.state === 'paused' || this.hidden || (this.moving && o.view.id !== this.entered))
          this.post(o, { type: 'pause' })
        if (this.full.id) this.post(o, { type: 'presenting', on: true })
        // A reload loses the page's layers: ask again.
        if (this.layerData.has(o.view.id))
          this.post(o, { type: 'layers', xray: this.xrayOn, lint: this.lintOn })
        this.on.object?.(o.view.id, d)
        break
      case 'hover':
      case 'picked':
      case 'boxes':
      case 'lost':
      case 'pick-empty':
      case 'followed':
      case 'using':
      case 'pick-toggle':
      case 'css-applied':
        this.on.object?.(o.view.id, d)
        break
      case 'css-unlinked':
        // The page doesn't link that stylesheet (a nested frame does): only a reload picks it up.
        this.post(o, { type: 'reload' })
        o.readyAt = 0
        o.pongAt = 0
        o.touchedAt = performance.now()
        break
      case 'layers':
        if (!this.layerData.has(o.view.id)) break
        this.layerData.set(o.view.id, { xray: d.xray, lint: d.lint })
        this.overlay.invalidate()
        this.emitLayers()
        break
      case 'key':
        this.overlayKey(d.key)
        break
      case 'guide-key': {
        const v = o.view
        this.guideKey(d.axis, d.clear, !!d.free, {
          at: { x: v.x + d.at.x, y: v.y + d.at.y },
          under: d.box ? { ...d.box, x: v.x + d.box.x, y: v.y + d.box.y } : null,
        })
        break
      }
      case 'pointer':
        this.relayPointer(o, d.x, d.y, !!d.shift)
        break
      case 'guide-delete':
        this.guideDelete(d.all)
        break
      case 'probe':
        this.probe = { id: o.view.id, box: d.box }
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
      case 'full-screen':
        if (this.full.id) this.leave()
        else this.present(o.view.id)
        break
      case 'present-key':
        // From any page: a key pressed just before a flip can arrive just after it.
        if (this.full.id) this.fullKey(d.key)
        break
      case 'comment-key':
        if (this.full.id) this.on.commentKey?.()
        break
      case 'restart-key':
        if (this.full.id === o.view.id) this.fullKey('restart')
        break
      case 'links':
        this.linksTo.set(o, d.to)
        if (this.full.id === o.view.id) this.syncFull()
        break
      case 'go':
        if (this.full.id === o.view.id && !this.commenting) this.go(d.to)
        break
      case 'links-seen':
        if (this.full.id === o.view.id && !this.commenting) this.showLinks(o, d.links)
        break
      case 'links-moved':
        if (this.full.id === o.view.id) this.links.hide()
        break
      case 'place':
      case 'placed':
        this.answers.get(o)?.(d)
        break
      case 'escape':
        if (this.full.id) {
          if (d.held) this.leave()
          // Commenting first, then a menu of the page's own that this press closed.
          else if (!this.on.escape?.() && !d.used) this.leave()
          break
        }
        if (d.held) break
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
    if (!this.moving && !this.hidden) this.post(o, { type: 'resume' })
  }

  private unmount(o: Obj) {
    if (this.layerData.has(o.view.id)) {
      this.layerData.delete(o.view.id)
      this.overlay.invalidate()
    }
    this.dropStandIn(o)
    o.port?.close()
    o.port = null
    o.frame?.remove()
    o.frame = null
    o.state = 'unloaded'
    o.el.classList.remove('mounted', 'paused', 'frame-ready')
  }

  /** Live budget pass (planning/05 §5): who is live, who pauses, who unloads. */
  private lod() {
    // Full screen: that page has the machine to itself.
    if (this.full.id) {
      for (const o of this.objects.values())
        if (o.view.id === this.full.id) this.resume(o)
        else this.pause(o)
      this.syncFull()
      return this.applyPace()
    }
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
      const mid = w > SNAP_TINY_PX
      if (mid !== o.el.classList.contains('mid')) {
        o.el.classList.toggle('mid', mid)
        if (mid) this.showMid(o)
        else {
          o.mid.removeAttribute('src')
          o.mid.classList.remove('ok')
        }
      }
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
    this.nearest = want[0]?.o.view.id ?? null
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
      if (o.state !== 'unloaded' || this.isHung(o) || this.onTrial.includes(o)) continue
      if (!this.paces[poolOf(o.view.id) - 1]?.gate(now)) continue
      this.mount(o)
    }
    this.applyPace()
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
    if (this.moving || this.drag || this.hidden) return
    this.lod()
    if (this.full.id) return
    this.cull()
    void this.captureNext()
  }

  /** Refresh pictures of settled, fully visible live frames: stale ones first, the rest every
   * SNAPSHOT_REFRESH_MS. One capture of the whole window serves them all; each object is cropped
   * out here. The window is never captured clipped: Chrome shows a clipped capture stretched over
   * the visible window for a moment (the "object suddenly huge" flicker). */
  private async captureNext() {
    if (this.capturing || this.stopping || document.visibilityState !== 'visible') return
    const now = performance.now()
    const s = this.size()
    const blockers = this.blockers()
    const picks: { o: Obj; r: DOMRect; hash: string; stale: boolean }[] = []
    for (const o of this.objects.values()) {
      if (o.state !== 'live' || !o.frame || !o.readyAt || now - o.readyAt < SNAPSHOT_SETTLE_MS)
        continue
      if (!this.answering(o, now)) continue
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
    const turn = this.full.turn
    try {
      const blob = await api.captureWindow()
      // The camera or an object moved while capturing: the rects no longer match the picture.
      if (this.moving || this.drag || this.cam !== cam || this.full.turn !== turn) return
      const full = await createImageBitmap(blob)
      const k = full.width / window.innerWidth
      for (const { o, r, hash } of picks) {
        if (!this.objects.has(o.view.id) || o.view.contentHash !== hash) continue
        if (this.stopping || o.state !== 'live' || !this.answering(o, performance.now())) continue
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

  // --- rulers, guides, measuring, x-ray and spacing lint ------------------------------------------

  get rulers() {
    return this.rulersOn
  }

  /** Shift+R. Remembered across sessions, like Figma. */
  showRulers(on: boolean) {
    const changed = on !== this.rulersOn
    this.rulersOn = on
    for (const s of this.rulerStrips) s.hidden = !on
    this.syncClear()
    if (changed)
      try {
        localStorage.setItem(RULERS_KEY, on ? '1' : '0')
      } catch {}
    this.on.rulers?.(on)
    this.overlay.invalidate()
  }

  /**
   * The inspector's picked element and, while Alt is held, the element under the pointer: the
   * overlay measures between them, and the rulers show the picked element's extent.
   */
  setElement(state: { id: string; picked: Box | null; marked?: Box[]; to: Box | null } | null) {
    this.element = state
    this.overlay.invalidate()
  }

  /** Save the guides; a failed save puts the list back. */
  private commitGuides(prev: CanvasGuide[], { merge = false } = {}) {
    if (sameGuides(prev, this.guides)) return
    this.guideRedo = []
    const top = this.undoStack.at(-1)
    // A held arrow key, or a run of quick presses, undoes as one step.
    if (merge && top?.kind === 'guides' && performance.now() - top.at < 800)
      top.at = performance.now()
    else this.undoStack.push({ kind: 'guides', prev, at: performance.now() })
    const next = this.guides
    void api.guides(next).catch((err) => {
      if (this.guides === next) this.setGuides(prev)
      this.on.notice('error', `Couldn't save guides: ${(err as Error).message}. Put back.`)
    })
  }

  /** The corner button shows while the rulers are on and there is a guide to remove. */
  private syncClear() {
    if (this.clearButton) this.clearButton.hidden = !(this.rulersOn && this.guides.length)
  }

  /** Every guide, pinned ones too, in one step; Ctrl+Z brings them back. */
  clearGuides() {
    const prev = this.guides
    if (!prev.length) return
    this.setGuides([])
    this.setGuideHover(null)
    this.commitGuides(prev)
  }

  /**
   * Delete (align-ui): with `all` (Shift), every unpinned guide; else a guide under the pointer that
   * isn't selected goes alone, or the selection goes. Returns whether anything was handled.
   */
  private guideDelete(all: boolean): boolean {
    const prev = this.guides
    if (!prev.length) return false
    if (all) {
      const next = prev.filter((g) => g.pinned)
      if (next.length === prev.length) {
        this.on.notice(
          'info',
          'Pinned guides stay. Press L to unpin, or use the rulers corner to remove all.',
        )
        return true
      }
      this.setGuides(next)
      this.setGuideHover(null)
      this.commitGuides(prev)
      return true
    }
    const hov = prev.find((g) => g.id === this.guideHover)
    if (hov && !hov.pinned && !this.guideSel.has(hov.id)) {
      this.setGuides(prev.filter((g) => g.id !== hov.id))
      this.setGuideHover(null)
      this.commitGuides(prev)
      return true
    }
    if (this.guideSel.size) {
      this.deleteGuides()
      return true
    }
    return false
  }

  private setGuides(list: CanvasGuide[]) {
    this.guides = list
    this.syncClear()
    for (const id of [...this.guideSel])
      if (!list.some((g) => g.id === id)) this.guideSel.delete(id)
    this.overlay.invalidate()
  }

  private selectGuides(ids: string[], additive = false) {
    if (!additive) this.guideSel.clear()
    for (const id of ids) {
      if (additive && this.guideSel.has(id)) this.guideSel.delete(id)
      else this.guideSel.add(id)
    }
    // The object or element you are working on stays selected: a guide is a ruler laid over it,
    // and measuring between the two is the point (align-ui keeps its locks).
    this.overlay.invalidate()
  }

  /** The selected guides that may change (pinned ones stay until unpinned). */
  private movableGuides() {
    return this.guides.filter((g) => this.guideSel.has(g.id) && !g.pinned)
  }

  private deleteGuides() {
    const gone = new Set(this.movableGuides().map((g) => g.id))
    if (!gone.size) {
      if (this.guideSel.size) this.on.notice('info', 'Pinned guides stay. Press L to unpin.')
      return
    }
    const prev = this.guides
    this.setGuides(this.guides.filter((g) => !gone.has(g.id)))
    this.commitGuides(prev)
  }

  /** L: pin the selected guides, or unpin them when all are pinned already. */
  private togglePin() {
    const sel = this.guides.filter((g) => this.guideSel.has(g.id))
    if (!sel.length) return
    const pin = sel.some((g) => !g.pinned)
    const prev = this.guides
    this.setGuides(
      this.guides.map((g) => {
        if (!this.guideSel.has(g.id)) return g
        const { pinned: _, ...rest } = g
        return pin ? { ...rest, pinned: true } : rest
      }),
    )
    this.commitGuides(prev)
  }

  /**
   * V / H with the Measure tool (align-ui): a guide through the pointer, pulled onto the edges or
   * centre of what is under it, or onto another guide, within the snap distance; else a whole unit.
   * A guide already there is selected rather than stacked. Shift clears that axis, pinned ones stay.
   * `from` is a point and element in canvas units, relayed from an object; else the last pointer.
   */
  guideKey(
    axis: 'x' | 'y',
    clear: boolean,
    free = false,
    from?: { at: { x: number; y: number }; under: (Rect & { label?: string }) | null },
  ) {
    const prev = this.guides
    if (clear) {
      const next = prev.filter((g) => g.pinned || g.axis !== axis)
      if (next.length === prev.length) return
      this.setGuides(next)
      return this.commitGuides(prev)
    }
    const cam = this.cam
    let at = from ? { x: from.at.x * cam.zoom + cam.x, y: from.at.y * cam.zoom + cam.y } : null
    let under = from ? this.labelled(from.under) : null
    if (!at) {
      at = this.pointerAt
      if (!at) return
      under = this.underAt(at)
    }
    const g: CanvasGuide = { id: newGuideId(prev.map((x) => x.id)), axis, pos: 0 }
    this.placeGuide(g, at, free, under)
    // A guide already there is handed the keyboard rather than stacked behind (align-ui addGuide).
    const twin = prev.find((o) => o.axis === g.axis && Math.abs(o.pos - g.pos) < 0.5)
    if (twin) return this.selectGuides([twin.id])
    this.setGuides([...prev, g])
    this.selectGuides([g.id])
    this.commitGuides(prev)
  }

  /** A canvas-unit box with a name, in stage px (for snapping), from an object's or the page's units. */
  private labelled(r: (Rect & { label?: string }) | null) {
    if (!r) return null
    const z = this.cam.zoom
    return {
      x: r.x * z + this.cam.x,
      y: r.y * z + this.cam.y,
      width: r.width * z,
      height: r.height * z,
      label: r.label ?? '',
    }
  }

  /**
   * What is under a stage point, for a guide to snap to: the element in the picked object as that
   * object last answered (asked again here), else the object itself, named.
   */
  private underAt(p: { x: number; y: number }) {
    const s = this.size()
    const id = this.hit(p.x + s.left, p.y + s.top)
    const o = id ? this.objects.get(id) : undefined
    if (!o) return null
    const v = o.view
    if (this.element?.id === id) {
      const z = this.cam.zoom
      const local = { x: (p.x - this.cam.x) / z - v.x, y: (p.y - this.cam.y) / z - v.y }
      const now = performance.now()
      if (now - this.probeAsked > 30) {
        this.probeAsked = now
        this.post(o, { type: 'probe', x: local.x, y: local.y })
      }
      const b = this.probe?.id === id ? this.probe.box : null
      if (b) return this.labelled({ ...b, x: v.x + b.x, y: v.y + b.y })
    }
    return this.labelled({ x: v.x, y: v.y, width: v.width, height: v.height, label: v.name })
  }

  /**
   * Put a guide through a stage point, pulled onto the edges or centre of what is under it, or onto
   * another guide, within 8 screen px unless `free` (Ctrl). A caught guide sits exactly on what it
   * caught; a free one on a whole canvas unit (align-ui placeGuide).
   */
  private placeGuide(
    g: CanvasGuide,
    p: { x: number; y: number },
    free: boolean,
    under: (Rect & { label: string }) | null,
    moving?: ReadonlySet<string>,
  ) {
    const cam = this.cam
    const origin = g.axis === 'x' ? cam.x : cam.y
    const others = this.guides
      .filter((o) => o.id !== g.id && !moving?.has(o.id))
      .map((o) => ({ axis: o.axis, at: guideScreen(o, cam) }))
    const snapped = snapTo(g.axis === 'x' ? p.x : p.y, snapCandidates(under, g.axis, others), free)
    const units = (snapped.at - origin) / cam.zoom
    g.pos = snapped.what ? Math.round(units * 100) / 100 : Math.round(units)
    if (snapped.what) this.guideCaught.set(g.id, snapped.what)
    else this.guideCaught.delete(g.id)
  }

  /** X, S and Shift+R, from the canvas or relayed from an object that is picking. */
  private overlayKey(key: 'x' | 's' | 'R') {
    if (key === 'R') return this.showRulers(!this.rulersOn)
    if (key === 'x') this.xrayOn = !this.xrayOn
    else this.lintOn = !this.lintOn
    this.syncLayers()
  }

  /** The objects x-ray and the lint cover: the entered one, else the loaded ones selected. */
  private layerTargets(): Obj[] {
    if (!this.xrayOn && !this.lintOn) return []
    const ids = this.entered ? [this.entered] : [...this.selection]
    return ids
      .map((id) => this.objects.get(id))
      .filter((o): o is Obj => !!o?.port)
      .slice(0, LAYER_MAX)
  }

  /** Ask the target objects for their layers and tell the others to stop. */
  private syncLayers() {
    const targets = this.layerTargets()
    const want = new Set(targets.map((o) => o.view.id))
    for (const id of [...this.layerData.keys()]) {
      if (want.has(id)) continue
      this.layerData.delete(id)
      const o = this.objects.get(id)
      if (o) this.post(o, { type: 'layers', xray: false, lint: false })
    }
    for (const o of targets) {
      const had = this.layerData.get(o.view.id)
      this.layerData.set(o.view.id, {
        xray: this.xrayOn ? (had?.xray ?? null) : null,
        lint: this.lintOn ? (had?.lint ?? null) : null,
      })
      this.post(o, { type: 'layers', xray: this.xrayOn, lint: this.lintOn })
    }
    this.overlay.invalidate()
    this.emitLayers()
  }

  private emitLayers() {
    let issues: number | null = null
    if (this.lintOn)
      for (const d of this.layerData.values())
        if (d.lint) issues = (issues ?? 0) + d.lint.bands.filter((b) => !b.ok).length
    this.on.layers?.({
      xray: this.xrayOn,
      lint: this.lintOn,
      targets: this.layerData.size,
      issues,
    })
  }

  /** The selection's bounds in canvas units. */
  private selectionRect(): Rect | null {
    const rects = [...this.selection]
      .map((id) => this.objects.get(id)?.view)
      .filter((v): v is ObjectView => !!v)
      .map((v) => ({ x: v.x, y: v.y, width: v.width, height: v.height }))
    return rects.length ? unionRects(rects) : null
  }

  /** Everything the overlay draws this frame, in stage px (snap lines in canvas units). */
  private composeOverlay(): OverlayFrame {
    const cam = this.cam
    const z = cam.zoom
    const pageRect = (o: Obj, b: Box): Rect => ({
      x: (o.view.x + b.x) * z + cam.x,
      y: (o.view.y + b.y) * z + cam.y,
      width: b.width * z,
      height: b.height * z,
    })
    const fmt = (v: number) => String(Math.round(v * 100) / 100 + 0)

    // Rulers count from the selected object's top-left; with an element picked in it, they show the
    // element's extent (page px are canvas units), else the selection's.
    const el = this.element
    const elObj = el?.picked ? this.objects.get(el.id) : undefined
    // The object being measured in, picked element or not.
    const liveObj = el ? this.objects.get(el.id) : undefined
    const only =
      this.selection.size === 1 ? this.objects.get([...this.selection][0] as string) : undefined
    const owner = elObj ?? only
    const origin = owner ? { x: owner.view.x, y: owner.view.y } : { x: 0, y: 0 }
    const selected =
      elObj && el?.picked
        ? {
            x: elObj.view.x + el.picked.x,
            y: elObj.view.y + el.picked.y,
            width: el.picked.width,
            height: el.picked.height,
          }
        : this.selectionRect()

    const d = this.drag
    const dragging = d?.kind === 'guide' && d.started ? d : null
    // The live guide (align-ui `liveGuide`): the one being dragged, else the one under the pointer.
    const liveId = dragging ? dragging.grabbed : this.guideHover
    const value = (g: CanvasGuide) => g.pos - (g.axis === 'x' ? origin.x : origin.y)
    const guides: OverlayFrame['guides'] = []
    let guideChip: OverlayFrame['guideChip'] = null
    for (const g of this.guides) {
      const at = guideScreen(g, cam)
      const live = g.id === liveId
      guides.push({
        axis: g.axis,
        at,
        locked: !!g.locked,
        pinned: !!g.pinned,
        live,
        active: this.guideSel.has(g.id),
      })
      // Saying what it caught is the point of snapping: a guide on an edge and one a pixel off it
      // look the same otherwise.
      if (live)
        guideChip = {
          axis: g.axis,
          at,
          text: [`${g.axis} ${fmt(value(g))}`, this.guideCaught.get(g.id), g.pinned ? 'pinned' : '']
            .filter(Boolean)
            .join(' · '),
        }
    }

    // Measuring (align-ui measure.ts and index.ts render): lines in stage px, labelled in page px
    // (an object's page px are canvas units), so every number divides by the zoom and by the
    // element's own scale.
    const measures: Segment[] = []
    let edges: Rect | null = null
    const stageRect = (r: Rect): Rect => ({
      x: r.x * z + cam.x,
      y: r.y * z + cam.y,
      width: r.width * z,
      height: r.height * z,
    })
    const pageBox = (o: Obj, b: Box): MeasureBox => ({
      ...pageRect(o, b),
      ...(b.scale ? { scale: b.scale } : {}),
    })
    const guidesAt = this.guides.map((g) => ({
      id: g.id,
      axis: g.axis,
      pos: guideScreen(g, cam),
      locked: !!g.locked,
    }))
    // A guide under the pointer is asking about itself, so the element behind it stops measuring.
    const onGuide = dragging ? undefined : guidesAt.find((g) => g.id === this.guideHover)
    // Guides that measure: every locked one, and the one under the pointer.
    const measuring = guidesAt.filter((g) => g.locked || g.id === onGuide?.id)

    // Between objects: Alt over another object with a selection (Figma).
    const selR = this.alt && this.altOver ? this.selectionRect() : null
    const over = this.altOver ? this.objects.get(this.altOver)?.view : undefined
    if (selR && over && !this.selection.has(over.id)) {
      const to = stageRect({ x: over.x, y: over.y, width: over.width, height: over.height })
      measures.push(...gapSegments(stageRect(selR), to, z))
      edges = to
    }

    // The locked set and the hovered one: elements in the picked object (Measure), else, with the
    // rulers on, the selected objects and the object under the pointer.
    let set: MeasureBox[] = []
    let to: MeasureBox | null = null
    let chainSet = false
    if (elObj && el?.picked) {
      set = [el.picked, ...(el.marked ?? [])].map((b) => pageBox(elObj, b))
      to = el.to ? pageBox(elObj, el.to) : null
      chainSet = true
    } else if (liveObj && el?.to) {
      // Measure mode, nothing picked yet: the element under the pointer measures to the guides.
      to = pageBox(liveObj, el.to)
    } else if (!liveObj && this.guides.length) {
      set = [...this.selection].flatMap((id) => {
        const v = this.objects.get(id)?.view
        return v ? [stageRect({ x: v.x, y: v.y, width: v.width, height: v.height })] : []
      })
      const h =
        this.hoverObj && !this.selection.has(this.hoverObj)
          ? this.objects.get(this.hoverObj)
          : undefined
      to = h
        ? stageRect({ x: h.view.x, y: h.view.y, width: h.view.width, height: h.view.height })
        : null
    }
    // Pointing at a locked one, or at a guide, brings its own lines forward and steps the rest back,
    // so four answers on screen read one at a time.
    const lockedHover = to ? set.find((b) => sameBox(b, to as Rect)) : undefined
    const focusEl = onGuide ? null : (lockedHover ?? null)
    const focus = onGuide ?? focusEl
    const add = (segs: Segment[], owns: boolean) => {
      for (const seg of segs) measures.push(focus && !owns ? { ...seg, faded: true } : seg)
    }
    if (chainSet)
      for (const [p, q] of chainPairs(set))
        add(gapSegments(p, q, z), p === focusEl || q === focusEl)
    const last = set.at(-1)
    if (chainSet && last && to && !lockedHover && !onGuide) add(gapSegments(last, to, z), true)
    // From every locked one to each guide that is measuring.
    for (const g of measuring)
      for (const b of set) add(guideSegments(b, [g], z), g.id === onGuide?.id || b === focusEl)
    // And from the hovered one to the nearest guide each way.
    if (to && !lockedHover && !onGuide && guidesAt.length) add(guideSegments(to, guidesAt, z), true)
    if (to && chainSet) edges = to
    // Two measuring guides are a measurement on their own.
    const mid = { x: this.stage.clientWidth / 2, y: this.stage.clientHeight / 2 }
    for (const seg of guideGapSegments(measuring, mid, z)) {
      const ends = seg.axis === 'x' ? [seg.x1, seg.x2] : [seg.y1, seg.y2]
      const touches = !!onGuide && ends.some((e) => Math.abs(e - onGuide.pos) < 0.5)
      add([seg], touches)
    }

    const outlines: Rect[] = []
    const bands: OverlayFrame['bands'] = []
    for (const [id, data] of this.layerData) {
      const o = this.objects.get(id)
      if (!o) continue
      for (const b of data.xray ?? []) outlines.push(pageRect(o, b))
      for (const b of data.lint?.bands ?? [])
        bands.push({
          rect: pageRect(o, b),
          kind: b.kind,
          ok: b.ok,
          label: b.ok ? null : `${fmt(b.value)} → ${b.token ?? fmt(b.suggestion ?? b.value)}`,
        })
    }

    return {
      rulers: this.rulersOn
        ? {
            origin,
            selection: selected,
            cursor: this.pointerAt,
            // What is locked stays findable on the rules when it scrolls off (align-ui).
            shaded: set.length ? set : selected ? [stageRect(selected)] : [],
            labels: this.guides.map((g) => ({
              axis: g.axis,
              at: guideScreen(g, cam),
              text: fmt(value(g)),
            })),
          }
        : null,
      guides,
      guideChip,
      snaps: this.snaps,
      measures,
      edges,
      outlines,
      bands,
    }
  }

  /**
   * A guide press (align-ui onMouseDown): on a ruler, a new guide follows the pointer; on a guide,
   * Shift adds it to the selection or takes it out (nothing moves); else it is grabbed, with copies
   * when Alt is held. Let go without moving, a click locks or unlocks it.
   */
  private startGuide(e: PointerEvent, axis: 'x' | 'y' | null, hit: CanvasGuide | null) {
    const prev = this.guides
    const s = this.size()
    const p = { x: e.clientX - s.left, y: e.clientY - s.top }
    let grabbed: CanvasGuide
    let created = false
    let copies = false
    if (!hit && axis) {
      grabbed = { id: newGuideId(this.guides.map((g) => g.id)), axis, pos: 0 }
      this.placeGuide(grabbed, p, e.ctrlKey || e.metaKey, null)
      this.guides = [...this.guides, grabbed]
      this.selectGuides([grabbed.id])
      created = true
    } else if (hit) {
      if (e.shiftKey) return void this.selectGuides([hit.id], true)
      grabbed = hit
      if (!this.guideSel.has(hit.id)) this.selectGuides([hit.id])
      // Alt-drag leaves the originals and drags copies (Figma, align-ui).
      if (e.altKey) {
        copies = true
        const sel = this.guides.filter((g) => this.guideSel.has(g.id))
        const taken = this.guides.map((x) => x.id)
        const map = new Map<string, CanvasGuide>()
        for (const g of sel) {
          const id = newGuideId([...taken, ...[...map.values()].map((c) => c.id)])
          map.set(g.id, { id, axis: g.axis, pos: g.pos })
        }
        this.guides = [...this.guides, ...map.values()]
        grabbed = map.get(hit.id) ?? hit
        this.selectGuides([...map.values()].map((c) => c.id))
      }
    } else return
    const from = new Map(
      this.guides.filter((g) => this.guideSel.has(g.id) && !g.pinned).map((g) => [g.id, g.pos]),
    )
    this.drag = {
      kind: 'guide',
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      started: created,
      grabbed: grabbed.id,
      from,
      prev,
      created,
      copies,
    }
    this.stage.dataset.guide = grabbed.axis
    this.overlay.invalidate()
  }

  private moveGuides(
    d: Extract<NonNullable<CanvasEngine['drag']>, { kind: 'guide' }>,
    e: PointerEvent,
  ) {
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.started && Math.hypot(dx, dy) < (DRAG_THRESHOLD[e.pointerType] ?? 3)) return
    d.started = true
    const g = this.guides.find((x) => x.id === d.grabbed)
    if (!g || g.pinned) return
    const s = this.size()
    const p = { x: e.clientX - s.left, y: e.clientY - s.top }
    this.pointerAt = p
    const moving = new Set(d.from.keys())
    const placed = { ...g }
    this.placeGuide(placed, p, e.ctrlKey || e.metaKey, this.underAt(p), moving)
    const list = this.guides.map((x) => (x.id === placed.id ? placed : x))
    this.guides = dragGroup(list, moving, placed.id, d.from, {
      x: dx / this.cam.zoom,
      y: dy / this.cam.zoom,
    })
    for (const id of moving) if (id !== placed.id) this.guideCaught.delete(id)
    this.overlay.invalidate()
  }

  private endGuides(
    d: Extract<NonNullable<CanvasEngine['drag']>, { kind: 'guide' }>,
    e: PointerEvent,
  ) {
    delete this.stage.dataset.guide
    if (!d.started) {
      if (d.created || d.copies) {
        // A ruler click makes nothing; Alt let go in place drops the copies, which would sit
        // indistinguishably on their originals (align-ui).
        this.setGuides(d.prev)
        if (d.copies)
          this.selectGuides(d.prev.filter((g) => this.guideSel.has(g.id)).map((g) => g.id))
        return
      }
      // A click: lock the guide so it keeps measuring after the pointer leaves, or let it go quiet;
      // a click also narrows a selection to this one (align-ui).
      this.setGuides(
        this.guides.map((g) => {
          if (g.id !== d.grabbed) return g
          const { locked: _, ...rest } = g
          return g.locked ? rest : { ...rest, locked: true }
        }),
      )
      this.selectGuides([d.grabbed])
      return void this.commitGuides(d.prev)
    }
    // Dropped back on a ruler (or off the canvas's top or left edge): the guides go (Penpot).
    const s = this.size()
    const g = this.guides.find((x) => x.id === d.grabbed)
    const edge = g?.axis === 'y' ? e.clientY - s.top : e.clientX - s.left
    if (g && edge < RULER_SIZE) {
      const gone = new Set(d.from.keys())
      this.setGuides(this.guides.filter((x) => !gone.has(x.id)))
    }
    this.commitGuides(d.prev)
    this.overlay.invalidate()
  }

  /**
   * The pointer over a picked object, relayed by its page (page px): the rulers' cursor marks follow
   * it, and a guide drawn over the page can be pointed at. While one is, the page lets the pointer
   * through to the canvas, so the guide can be clicked and dragged as anywhere else.
   */
  private relayPointer(o: Obj, x: number, y: number, shift: boolean) {
    const cam = this.cam
    const p = { x: (o.view.x + x) * cam.zoom + cam.x, y: (o.view.y + y) * cam.zoom + cam.y }
    this.pointerAt = p
    this.shiftHeld = shift
    this.overLive = true
    // Being used: if pages hang now, this one most likely started it.
    o.touchedAt = performance.now()
    const g = this.tool === 'select' ? hitGuide(this.guides, cam, p) : null
    this.setGuideHover(g)
    this.syncThrough()
    this.overlay.invalidate()
  }

  /**
   * A live page lets the pointer through to the canvas while a guide over it is pointed at, or while
   * Shift is held over it with guides about (a Shift-drag selects guides), so either works there.
   */
  private syncThrough() {
    const on =
      this.tool === 'select' &&
      (!!this.guideHover || (this.shiftHeld && this.overLive && this.guides.length > 0))
    if (on) this.stage.dataset.guideThrough = ''
    else delete this.stage.dataset.guideThrough
  }

  private setGuideHover(g: CanvasGuide | null) {
    if ((g?.id ?? null) === this.guideHover) return
    this.guideHover = g?.id ?? null
    if (g) this.stage.dataset.guideHover = g.pinned ? 'pinned' : g.axis
    else delete this.stage.dataset.guideHover
    this.syncThrough()
    this.overlay.invalidate()
  }

  /** Hovered guide (cursor and value on the ruler), and Alt measuring between objects. */
  private hoverIdle(e: PointerEvent) {
    const s = this.size()
    const p = { x: e.clientX - s.left, y: e.clientY - s.top }
    this.pointerAt = p
    const onRuler = this.rulersOn && (p.x < RULER_SIZE || p.y < RULER_SIZE)
    const g = this.tool === 'select' && !onRuler ? hitGuide(this.guides, this.cam, p) : null
    this.shiftHeld = e.shiftKey
    this.overLive = !!(e.target as HTMLElement).closest?.('.obj.entered')
    this.setGuideHover(g)
    this.syncThrough()
    // The rulers' cursor marks follow the pointer.
    if (this.rulersOn) this.overlay.invalidate()
    // With the rulers on, the object under the pointer measures to the nearest guides (align-ui).
    const obj = this.guides.length && !g && !onRuler ? this.hit(e.clientX, e.clientY) : null
    if (obj !== this.hoverObj) {
      this.hoverObj = obj
      this.overlay.invalidate()
    }
    this.alt = e.altKey
    const over = e.altKey && this.selection.size ? this.hit(e.clientX, e.clientY) : null
    if (over !== this.altOver) {
      this.altOver = over
      this.overlay.invalidate()
    }
  }

  /** Snap a moving selection to the ruler guides (Ctrl skips it, as in Figma). */
  private snapMove(
    d: Extract<NonNullable<CanvasEngine['drag']>, { kind: 'move' }>,
    dx: number,
    dy: number,
    skip: boolean,
  ): { dx: number; dy: number } {
    this.snaps = []
    if (skip || !this.guides.length) return { dx, dy }
    const starts = [...d.origins].map(([id, p]) => {
      const v = this.objects.get(id)?.view
      return { x: p.x, y: p.y, width: v?.width ?? 0, height: v?.height ?? 0 }
    })
    if (!starts.length) return { dx, dy }
    const box = unionRects(starts)
    if (!box) return { dx, dy }
    const moving = { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height }
    const res = snapRect(
      moving,
      guideLines(this.guides).map((line) => ({ line, tier: 0 as const })),
      SNAP_THRESHOLD_PX / this.cam.zoom,
    )
    this.snaps = res.guides
    return { dx: dx + res.dx, dy: dy + res.dy }
  }

  private pushSession() {
    clearTimeout(this.sessionTimer)
    this.sessionTimer = window.setTimeout(() => {
      const id = this.full.id
      const size = id ? this.full.laidOut() : null
      const full = id && size?.width ? { id, ...size } : null
      void api.session([...this.selection], this.lastVisible, full).catch(() => {})
    }, 300)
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
    // Electron sends canvas:visibility on minimize and restore (desktop main.mjs); a browser tab
    // reports visibilitychange.
    const setHidden = (h: boolean) => {
      if (h === this.hidden) return
      this.hidden = h
      for (const o of this.objects.values()) {
        if (o.state !== 'live') continue
        if (h) this.post(o, { type: 'pause' })
        else if (!this.moving || o.view.id === this.entered) this.post(o, { type: 'resume' })
      }
    }
    const onVis = (e: Event) => setHidden(!!(e as CustomEvent<{ hidden: boolean }>).detail?.hidden)
    window.addEventListener('canvas:visibility', onVis)
    this.disposers.push(() => window.removeEventListener('canvas:visibility', onVis))
    const onDoc = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onDoc)
    this.disposers.push(() => document.removeEventListener('visibilitychange', onDoc))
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
    // Beside a page narrower than the screen is nothing too, and the mouse's Back works there.
    listen(this.view, 'click', (e) => {
      if (e.target === this.view) this.askLinks()
    })
    listen(this.view, 'mouseup', (e) => {
      if (e.button !== 3 || this.commenting) return
      e.preventDefault()
      this.goBack()
    })
    listen(window, 'resize', () => {
      this.links.hide()
      if (this.full.id) this.pushSession()
    })
    // Full screen with the keyboard outside the page: nothing behind it hears a key.
    listen(
      window,
      'keydown',
      (e) => {
        if (!this.full.id) return
        const t = e.target as HTMLElement
        // The comment box handles its own keys; the bubble listener below stops them going further.
        const own = !!t.closest('[data-own-keys]')
        if (!own) e.stopImmediatePropagation()
        if (e.key === 'Escape') {
          if (!e.repeat) this.escAt = performance.now()
          else if (this.escAt && performance.now() - this.escAt > ESC_HELD_MS) return this.leave()
          else return
        }
        // The open width menu has its own keys; Esc closes it first.
        if (t.closest('select:open')) return
        const key = presentKey(e)
        if (own && key !== 'bar') return
        if (!key && (e.repeat || (e.key !== 'Escape' && !fullScreenKey(e)))) return
        e.preventDefault()
        if (key) this.fullKey(key)
        else if (e.key !== 'Escape' || !this.on.escape?.()) this.leave()
      },
      { capture: true },
    )
    listen(window, 'keydown', (e) =>
      this.full.id ? e.stopImmediatePropagation() : this.keyDown(e),
    )
    const alt = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || this.alt === (e.type === 'keydown')) return
      this.alt = e.type === 'keydown'
      if (!this.alt) this.altOver = null
      this.overlay.invalidate()
    }
    listen(window, 'keydown', alt)
    listen(window, 'keyup', alt)
    // Shift with the canvas focused and the pointer over a live page: the page lets the drag through.
    const shift = (e: KeyboardEvent) => {
      if (e.key !== 'Shift' || e.repeat) return
      this.shiftHeld = e.type === 'keydown'
      this.syncThrough()
    }
    listen(window, 'keydown', shift)
    listen(window, 'keyup', shift)
    listen(window, 'blur', () => {
      this.alt = false
      this.altOver = null
      this.overlay.invalidate()
    })
    listen(window, 'keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false
        delete this.stage.dataset.space
        this.syncHand()
      }
    })
    // A key or button released outside the window never sends its up event.
    listen(window, 'blur', () => {
      this.spaceDown = false
      this.middleDown = false
      delete this.stage.dataset.space
      this.syncHand()
    })
    listen(window, 'resize', () => this.motion())
    // The stage also changes size when the files panel opens or is resized.
    const resized = new ResizeObserver(() => this.motion())
    resized.observe(this.stage)
    this.disposers.push(() => resized.disconnect())
  }

  /** App chrome and what the overlay paints: a window grab never bakes either into a snapshot. */
  private blockers(): DOMRect[] {
    const s = this.size()
    return [
      ...this.obstacles(),
      ...this.overlay
        .painted()
        .map((r) => new DOMRect(r.x + s.left, r.y + s.top, r.width, r.height)),
    ]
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
      if (e.button === 1) {
        this.middleDown = true
        this.syncHand()
      }
      this.drag = { kind: 'pan', x: e.clientX, y: e.clientY, id: e.pointerId }
      this.stage.dataset.panning = ''
      return
    }
    // Rulers and guides come before objects: a guide drawn over an object is grabbed, not the object.
    if (this.tool === 'select') {
      const s = this.size()
      const p = { x: e.clientX - s.left, y: e.clientY - s.top }
      const ruler = target.closest<HTMLElement>('.ruler-hit')?.dataset.ruler as
        | 'x'
        | 'y'
        | undefined
      if (ruler) return void this.startGuide(e, ruler, null)
      const g = hitGuide(this.guides, this.cam, p)
      if (g && (!target.closest('.obj.entered') || g.id === this.guideHover))
        return void this.startGuide(e, null, g)
      // Shift-drag over a live page draws a box that selects the guides it crosses (align-ui).
      if (e.shiftKey && this.guides.length && target.closest('.obj.entered')) {
        const r = this.stage.getBoundingClientRect()
        this.drag = {
          kind: 'marquee',
          x: e.clientX,
          y: e.clientY,
          id: e.pointerId,
          sx: e.clientX - r.left,
          sy: e.clientY - r.top,
          started: false,
          mode: 'add',
          base: new Set(this.selection),
          hits: [],
          guides: new Set(this.guideSel),
        }
        return
      }
      if (this.guideSel.size) this.selectGuides([])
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
    if (d.guides) {
      this.marqueeEl.classList.add('guides')
      this.selectGuides([...new Set([...d.guides, ...guidesIn(this.guides, this.cam, box)])])
      return
    }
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
    const over = (e.target as Element | null)?.closest<HTMLElement>('.obj')?.dataset.id ?? null
    if (over !== this.over) {
      this.over = over
      this.applyPace()
      this.placeOpenButtons()
    }
    if (!d) return this.hoverIdle(e)
    if (d.id !== e.pointerId) return
    let dx = e.clientX - d.x
    let dy = e.clientY - d.y
    if (d.kind === 'guide') return this.moveGuides(d, e)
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
      const snapped = this.snapMove(
        d,
        dx / this.cam.zoom,
        dy / this.cam.zoom,
        e.ctrlKey || e.metaKey,
      )
      dx = snapped.dx * this.cam.zoom
      dy = snapped.dy * this.cam.zoom
      this.overlay.invalidate()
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

  /** Tell the toolbar whether Space or the middle button is lending the hand right now. */
  private syncHand() {
    const on = this.spaceDown || this.middleDown
    if (on === this.handShown) return
    this.handShown = on
    this.on.hand?.(on)
  }

  private pointerUp(e: PointerEvent) {
    if ((e.button === 1 || e.type === 'pointercancel') && this.middleDown) {
      this.middleDown = false
      this.syncHand()
    }
    const d = this.drag
    if (!d || d.id !== e.pointerId) return
    this.drag = null
    delete this.stage.dataset.panning
    this.world.classList.remove('dragging')
    if (this.snaps.length) {
      this.snaps = []
      this.overlay.invalidate()
    }
    if (d.kind === 'guide') return this.endGuides(d, e)
    if (d.kind === 'marquee') {
      this.marqueeEl?.remove()
      this.marqueeEl = null
      if (d.guides) return
      // A box around guides and no objects selects those guides (align-ui guide-select.ts).
      if (d.started && !d.hits.length && this.tool === 'select' && this.guides.length) {
        const s = this.size()
        const ex = e.clientX - s.left
        const ey = e.clientY - s.top
        const box = {
          x: Math.min(d.sx, ex),
          y: Math.min(d.sy, ey),
          width: Math.abs(ex - d.sx),
          height: Math.abs(ey - d.sy),
        }
        const inside = guidesIn(this.guides, this.cam, box)
        if (inside.length) this.selectGuides(inside, d.mode === 'add')
      }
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
      // Held down to leave the full-screen view: the rest of the press isn't for the canvas.
      if (e.repeat) return
      const d = this.drag
      if (d && d.kind !== 'pan') {
        this.drag = null
        this.world.classList.remove('dragging')
        this.snaps = []
        if (d.kind === 'move') this.restoreMoves(d.origins)
        else if (d.kind === 'resize') this.restoreSize(d.target, d.w, d.h)
        else if (d.kind === 'guide') {
          delete this.stage.dataset.guide
          this.setGuides(d.prev)
        } else {
          this.marqueeEl?.remove()
          this.marqueeEl = null
          this.select([...d.base], false)
        }
        return
      }
      if (this.on.escape?.()) return
      if (this.guideSel.size) return void this.selectGuides([])
      if (this.entered) this.leave()
      else if (this.selection.size) this.select([], false)
      return
    }
    if (fullScreenKey(e) && !e.repeat && !t.closest('select, [role="listbox"], [role="menu"]')) {
      e.preventDefault()
      // Ctrl+Enter, without Alt, sends the comments (App).
      e.stopImmediatePropagation()
      return this.present()
    }
    if (e.code === 'Space' && !e.repeat) {
      this.spaceDown = true
      this.stage.dataset.space = ''
      this.syncHand()
      e.preventDefault()
      return
    }
    // Redo (align-ui): Ctrl+Shift+Z or Ctrl+Y puts back a guide change just undone.
    if (
      (e.ctrlKey || e.metaKey) &&
      ((e.shiftKey && e.code === 'KeyZ') || (!e.shiftKey && e.code === 'KeyY')) &&
      this.guideRedo.length
    ) {
      e.preventDefault()
      const next = this.guideRedo.pop() as CanvasGuide[]
      const now = this.guides
      this.undoStack.push({ kind: 'guides', prev: now, at: 0 })
      this.setGuides(next)
      void api.guides(next).catch((err) => {
        this.setGuides(now)
        this.on.notice('error', `Couldn't redo: ${(err as Error).message}`)
      })
      return
    }
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      // The newest change first: a guide edit, or a delete still in the trash.
      while (this.undoStack.length) {
        const top = this.undoStack.pop() as (typeof this.undoStack)[number]
        if (top.kind === 'guides') {
          e.preventDefault()
          const now = this.guides
          this.guideRedo.push(now)
          this.setGuides(top.prev)
          void api.guides(top.prev).catch((err) => {
            this.setGuides(now)
            this.on.notice('error', `Couldn't undo: ${(err as Error).message}`)
          })
          return
        }
        if (this.lastDeleted.length) {
          e.preventDefault()
          return void this.undoDelete()
        }
      }
      return
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.shiftKey && e.code === 'KeyR') {
        e.preventDefault()
        return void this.overlayKey('R')
      }
      if (!e.shiftKey && (e.code === 'KeyX' || e.code === 'KeyS')) {
        e.preventDefault()
        return void this.overlayKey(e.code === 'KeyX' ? 'x' : 's')
      }
    }
    // Delete (align-ui): Shift clears every unpinned guide; a guide under the pointer that isn't
    // selected goes alone; otherwise the selected guides go.
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.shiftKey || this.guideHover || this.guideSel.size) &&
      this.guideDelete(e.shiftKey)
    )
      return void e.preventDefault()
    if (this.guideSel.size) {
      const arrow = {
        ArrowLeft: [-1, 'x'],
        ArrowRight: [1, 'x'],
        ArrowUp: [-1, 'y'],
        ArrowDown: [1, 'y'],
      }[e.key] as [number, 'x' | 'y'] | undefined
      if (arrow && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        const prev = this.guides
        // One canvas unit per press, ten with Shift (Figma); positions stay whole numbers.
        const step = (e.shiftKey ? 10 : 1) * arrow[0]
        this.setGuides(nudge(this.guides, this.guideSel, arrow[1], step))
        return void this.commitGuides(prev, { merge: true })
      }
      if (e.key === 'Delete' || e.key === 'Backspace') return void this.deleteGuides()
      if (e.code === 'KeyL' && !e.ctrlKey && !e.metaKey) return void this.togglePin()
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
        hz: o.hz,
      })),
      selection: [...this.selection],
      entered: this.entered,
      fullScreen: this.full.id,
    }
  }

  destroy() {
    this.full.destroy()
    this.bar.destroy()
    this.links.destroy()
    clearInterval(this.ticker)
    clearInterval(this.watchdog)
    clearTimeout(this.settleTimer)
    clearTimeout(this.restoreTimer)
    clearTimeout(this.snapTimer)
    for (const w of this.snapWorkers) w.terminate()
    for (const d of this.disposers) d()
    for (const o of this.objects.values()) this.unmount(o)
    this.overlay.destroy()
    for (const s of this.rulerStrips) s.remove()
    this.clearButton?.remove()
    this.pan.remove()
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
