// Full-screen view (planning/24): one design's live page fills the whole screen. This is the only
// place that knows which design that is; the engine asks here, and ends it through its own leave().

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

/** The desktop app's window can fill the screen itself, and then Esc still reaches the page. A page
 * asking the browser for it would lose the first Esc to the browser. */
const desktop = navigator.userAgent.includes('Electron')

/** Moves a live page without reloading it. Not in TypeScript's DOM types yet. */
type Mover = Element & { moveBefore?: (node: Node, child: Node | null) => void }
function move(frame: HTMLIFrameElement, to: Element) {
  const el = to as Mover
  if (el.moveBefore) el.moveBefore(frame, null)
  else el.append(frame)
}

export class Present {
  /** The design on the full screen, or null. */
  id: string | null = null
  /** Changes on every open and close: a window picture that spans one shows the wrong thing. */
  turn = 0
  private frame: HTMLIFrameElement | null = null
  private home: Element | null = null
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

  open(
    id: string,
    frame: HTMLIFrameElement,
    view: { width: number; height: number },
    fade: boolean,
  ) {
    this.turn++
    this.id = id
    this.frame = frame
    this.home = frame.parentElement
    this.fit(view)
    this.layer.toggleAttribute('data-fade', fade)
    this.layer.toggleAttribute('data-on', true)
    // Laid out first: a page moved into a box with no size yet loses its scroll position.
    void this.layer.offsetWidth
    move(frame, this.layer)
    void this.screen(true)
  }

  fit(view: { width: number; height: number }) {
    const size = presentSize(view)
    this.layer.style.setProperty('--present-w', size ? `${size.width}px` : '100%')
    this.layer.style.setProperty('--present-h', size ? `${size.height}px` : '100%')
  }

  /** Puts the page back in its place on the canvas. */
  close() {
    if (!this.id) return
    const { frame, home } = this
    this.turn++
    this.id = null
    this.frame = null
    this.home = null
    if (frame?.parentElement === this.layer && home?.isConnected) move(frame, home)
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
