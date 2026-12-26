// Full-screen view (planning/24): one design's live page fills the whole screen. This is the only
// place that knows which design that is; the engine asks here, and ends it through its own leave().

import type { PresentKey } from '@canvas/runtime'
import { api } from '../state/api.ts'

/** A design at least this wide is a web page: it is laid out at the screen's size. A narrower one
 * (a phone screen, a component) keeps its own size, centred. */
export const FILL_FROM = 1024

/** The page's size in full screen: null fills the screen. */
export const presentSize = (view: { width: number; height: number }) =>
  view.width >= FILL_FROM ? null : { width: view.width, height: view.height }

/** The design nearest a point: the one F opens when none is selected. */
export function nearestTo(
  boxes: { id: string; x: number; y: number; width: number; height: number }[],
  at: { x: number; y: number },
): string | null {
  let best: string | null = null
  let least = Number.POSITIVE_INFINITY
  for (const b of boxes) {
    // To the box, not its middle: a big design under the point beats a small one beside it.
    const dx = Math.max(b.x - at.x, 0, at.x - (b.x + b.width))
    const dy = Math.max(b.y - at.y, 0, at.y - (b.y + b.height))
    const d = Math.hypot(dx, dy)
    if (d >= least) continue
    best = b.id
    least = d
  }
  return best
}

/** Designs in the order ← and → go through them: row by row, left to right. One set a little lower
 * than its neighbours is still in their row. */
export function flipOrder(
  boxes: { id: string; x: number; y: number; width: number; height: number }[],
): string[] {
  const rows: (typeof boxes)[] = []
  for (const b of [...boxes].sort((a, c) => a.y - c.y)) {
    const row = rows.at(-1)
    const first = row?.[0]
    if (row && first && b.y - first.y < Math.min(first.height, b.height) / 2) row.push(b)
    else rows.push([b])
  }
  return rows.flatMap((r) => r.sort((a, c) => a.x - c.x).map((b) => b.id))
}

export type FullKey = PresentKey | 'comment' | 'restart' | 'links'

const LETTERS: Record<string, FullKey> = { z: 'width', c: 'comment', r: 'restart', l: 'links' }

/** The design a `data-go` names: one of the round by name, the first in canvas order, else by id. */
export function linkTarget(
  to: string,
  round: { id: string; name: string }[],
  has: (id: string) => boolean,
): string | null {
  const same = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
  return round.find((d) => same(d.name) === same(to))?.id ?? (has(to) ? to : null)
}

/** The full-screen view's key in a press outside the page (stub.js does the same inside it). */
export function presentKey(e: KeyboardEvent): FullKey | null {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return null
  if (e.key === 'F6') return e.altKey || e.repeat ? null : 'bar'
  const step = e.key === 'ArrowRight' ? 'next' : e.key === 'ArrowLeft' ? 'previous' : null
  if (step && e.altKey) return step
  if (e.altKey || (e.target as Element | null)?.closest?.('select')) return null
  if (step || e.repeat) return step
  if (e.code === 'Backquote') return 'last'
  return LETTERS[e.key.toLowerCase()] ?? null
}

/** Widths below `under` are a phone's, and get a phone's height; wider ones get the screen's. */
const PHONE = { width: 390, height: 844, under: 600 }

/** The desktop app's window can fill the screen itself, and then Esc still reaches the page. A page
 * asking the browser for it would lose the first Esc to the browser. */
const desktop = navigator.userAgent.includes('Electron')

/** Moves a live page without reloading it. Not in TypeScript's DOM types yet. */
type Mover = Element & { moveBefore?: (node: Node, child: Node | null) => void }
function move(frame: HTMLIFrameElement, to: Element, before: Node | null = null) {
  const el = to as Mover
  if (el.moveBefore) el.moveBefore(frame, before)
  else el.insertBefore(frame, before)
}

/** Room is left on both sides for the edges. */
const cssWidth = (w: 'fill' | number) => (w === 'fill' ? '100%' : `min(${w}px, 100% - 48px)`)

type View = { width: number; height: number }
interface Held {
  frame: HTMLIFrameElement
  /** Its place on the canvas. */
  home: Element | null
  view: View
}

export class Present {
  /** The design on the full screen, or null. */
  id: string | null = null
  /** The one looked at before it. */
  last: string | null = null
  /** Changes on every open and close: a window picture that spans one shows the wrong thing. */
  turn = 0
  /** Pages in the layer: the one shown, and those kept behind it for a flip. */
  private held = new Map<string, Held>()
  /** The page width picked here. It holds for every design until leaving. */
  private choice: 'fill' | number | null = null
  /** The last width picked that wasn't the whole screen. */
  private sized: number | null = null
  /** The browser's own full screen is ours to end. */
  private browser = false
  private readonly layer: HTMLElement
  private readonly disposers: (() => void)[] = []

  /** `ended`: the system took the screen back, or Esc was held. */
  constructor(layer: HTMLElement, ended: () => void) {
    this.layer = layer
    const shell = () => this.id && ended()
    const change = () => {
      if (!this.browser || document.fullscreenElement) return
      this.browser = false
      if (this.id) ended()
    }
    window.addEventListener('canvas:full-screen-ended', shell)
    document.addEventListener('fullscreenchange', change)
    this.disposers.push(
      () => window.removeEventListener('canvas:full-screen-ended', shell),
      () => document.removeEventListener('fullscreenchange', change),
    )
  }

  open(id: string, frame: HTMLIFrameElement, view: View, fade: boolean) {
    this.turn++
    this.layer.toggleAttribute('data-fade', fade)
    this.layer.toggleAttribute('data-on', true)
    // Laid out first: a page moved into a box with no size yet loses its scroll position.
    void this.layer.offsetWidth
    this.take({ id, frame, view })
    this.show(id)
    void this.screen(true)
  }

  private take({ id, frame, view }: { id: string; frame: HTMLIFrameElement; view: View }) {
    this.held.set(id, { frame, home: frame.parentElement, view })
    this.lay(id)
    frame.inert = true
    // First in the layer, so under the bar and the side edges.
    move(frame, this.layer, this.layer.firstChild)
  }

  private release(id: string) {
    const h = this.held.get(id)
    if (!h) return
    this.held.delete(id)
    h.frame.inert = false
    delete h.frame.dataset.shown
    if (h.frame.parentElement === this.layer && h.home?.isConnected) move(h.frame, h.home)
  }

  /** Keeps these pages behind the one shown, at the size they will have; puts the others back. */
  hold(pages: { id: string; frame: HTMLIFrameElement; view: View }[]) {
    for (const [id, h] of [...this.held])
      if (id !== this.id && !pages.some((p) => p.frame === h.frame)) this.release(id)
    for (const p of pages) if (!this.held.has(p.id)) this.take(p)
  }

  /** In the layer already, shown or kept behind. */
  holds(id: string) {
    return this.held.has(id)
  }

  /** Brings a held page to the front. */
  show(id: string): boolean {
    const next = this.held.get(id)
    if (!next) return false
    const now = this.id && this.held.get(this.id)
    if (now) {
      now.frame.inert = true
      delete now.frame.dataset.shown
      this.last = this.id
    }
    this.id = id
    next.frame.inert = false
    next.frame.dataset.shown = ''
    this.edges()
    return true
  }

  /** A design's own size changed on the canvas. */
  fit(view: View & { id: string }) {
    const h = this.held.get(view.id)
    if (!h) return
    h.view = view
    this.lay(view.id)
    this.edges()
  }

  /** The whole screen, or a width in px. `done` is false while it is dragged: the pages behind
   * follow once, at the end. */
  choose(choice: 'fill' | number, done = true) {
    this.choice = choice
    if (choice !== 'fill') this.sized = choice
    for (const id of this.held.keys()) if (done || id === this.id) this.lay(id)
    this.edges()
  }

  private own() {
    const h = this.id && this.held.get(this.id)
    return h ? presentSize(h.view) : null
  }

  /** The shown page's width, as the bar says it. */
  shown(): 'fill' | number {
    return this.choice ?? this.own()?.width ?? 'fill'
  }

  /** What Z switches to: the whole screen, else the last width picked, the design's own, a phone's. */
  other(): 'fill' | number {
    if (this.shown() !== 'fill') return 'fill'
    return this.sized ?? this.own()?.width ?? PHONE.width
  }

  /** The size the shown page is laid out at, in CSS px. */
  laidOut() {
    const h = this.id && this.held.get(this.id)
    return h ? { width: h.frame.offsetWidth, height: h.frame.offsetHeight } : null
  }

  /** The shown page's width on screen. */
  width() {
    const h = this.id && this.held.get(this.id)
    return h ? h.frame.getBoundingClientRect().width : 0
  }

  private lay(id: string) {
    const h = this.held.get(id)
    if (!h) return
    const own = presentSize(h.view)
    const width = this.choice ?? own?.width ?? 'fill'
    // Back at its own width, a design has its own height too.
    const height =
      own && own.width === width
        ? own.height
        : width !== 'fill' && width < PHONE.under
          ? PHONE.height
          : null
    h.frame.style.setProperty('--present-w', cssWidth(width))
    h.frame.style.setProperty('--present-h', height ? `${height}px` : '100%')
  }

  /** Where the side edges go. */
  private edges() {
    const width = this.shown()
    this.layer.toggleAttribute('data-sized', width !== 'fill')
    this.layer.style.setProperty('--present-w', cssWidth(width))
  }

  /** Puts the pages back in their places on the canvas. */
  close() {
    if (!this.id) return
    this.turn++
    this.id = null
    this.last = null
    this.choice = null
    this.sized = null
    for (const id of [...this.held.keys()]) this.release(id)
    this.layer.removeAttribute('data-on')
    void this.screen(false)
  }

  /** The whole monitor. Refused, the page still fills the window. */
  private async screen(on: boolean) {
    if (desktop) {
      await api.fullScreen(on).catch(() => {})
      return
    }
    if (!on) {
      if (this.browser) await document.exitFullscreen().catch(() => {})
      return
    }
    try {
      await document.documentElement.requestFullscreen()
      this.browser = true
      if (!this.id) return void (await document.exitFullscreen())
      const keyboard = (
        navigator as Navigator & { keyboard?: { lock?: (keys: string[]) => Promise<void> } }
      ).keyboard
      await keyboard?.lock?.(['Escape'])
    } catch {}
  }

  destroy() {
    this.close()
    for (const d of this.disposers) d()
  }
}
