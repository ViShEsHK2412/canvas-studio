// The round strip: a thin column on the right edge with one band per round, oldest at the top.
// Bands take their round's real height, so a busy round is a long band. The frame shows what is on
// screen. Hover a band to name its round, click to fly there, drag to scrub the canvas and let go on
// a round. Arrow keys, Home and End step rounds when the strip has focus (they never animate).
// Plain DOM on purpose: it follows the camera every frame and must not re-render through React.

export interface RoundSpan {
  id: string
  name: string
  count: number
  /** World units. */
  left: number
  top: number
  bottom: number
}

export interface StripView {
  /** Visible world range. */
  top: number
  bottom: number
}

export interface StripHost {
  spans(): RoundSpan[]
  view(): StripView
  /** Bring a round to the top of the view: animate = false jumps (keyboard), true flies over dur-move. */
  goTo(span: RoundSpan, animate: boolean): void
  /** Centre the view on a world y right away (scrubbing). */
  scrubTo(worldY: number): void
  /** Stop a flight in progress. */
  stop(): void
}

/** The world range the strip covers: every round plus the view, so the frame always fits. */
export function stripRange(spans: RoundSpan[], view: StripView) {
  let top = view.top
  let bottom = view.bottom
  for (const s of spans) {
    top = Math.min(top, s.top)
    bottom = Math.max(bottom, s.bottom)
  }
  return { top, bottom: Math.max(bottom, top + 1) }
}

/** Each band's top and height in whole strip pixels, at least 2px tall. */
export function bandRects(spans: RoundSpan[], range: { top: number; bottom: number }, h: number) {
  const k = h / (range.bottom - range.top)
  return spans.map((s) => {
    const t = Math.round((s.top - range.top) * k)
    const b = Math.round((s.bottom - range.top) * k)
    return { top: t, height: Math.max(2, b - t) }
  })
}

/** The band under a strip y: the one containing it, else the nearest. */
export function bandAt(bands: { top: number; height: number }[], y: number) {
  let best = -1
  let bestD = Infinity
  bands.forEach((b, i) => {
    const d = y < b.top ? b.top - y : y > b.top + b.height ? y - b.top - b.height : 0
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/** The round the view is on: the last one whose top is above a line just under the view's top. At
 * the very bottom of the canvas, the last round that shows. */
export function currentRound(spans: RoundSpan[], view: StripView, atEnd: boolean) {
  if (!spans.length) return -1
  // A round sent to the top lands about 120px down (under the status bar and its name).
  const h = view.bottom - view.top
  const line = atEnd ? view.bottom - h * 0.1 : view.top + h * 0.2
  let cur = 0
  spans.forEach((s, i) => {
    if (s.top <= line) cur = i
  })
  return cur
}

const plural = new Intl.PluralRules('en')
const objects = (n: number) => `${n} ${plural.select(n) === 'one' ? 'object' : 'objects'}`

export class RoundStrip {
  private el: HTMLDivElement
  private frame: HTMLSpanElement
  private tip: HTMLDivElement
  private bubble: HTMLDivElement
  private bandEls: HTMLSpanElement[] = []
  private spans: RoundSpan[] = []
  private rects: { top: number; height: number }[] = []
  private range = { top: 0, bottom: 1 }
  private cur = -1
  private hover = -1
  /** A round the view was sent to: it stays current while it is on screen. */
  private pin = -1
  /** When the pin was set: a flight starts with its round still off screen. */
  private pinnedAt = 0
  private down: { y: number; moved: boolean; lastY?: number } | null = null

  private host: HTMLElement
  private source: StripHost

  constructor(host: HTMLElement, source: StripHost) {
    this.host = host
    this.source = source
    this.el = document.createElement('div')
    this.el.className = 'round-strip'
    this.el.tabIndex = 0
    this.el.setAttribute('role', 'slider')
    this.el.setAttribute('aria-orientation', 'vertical')
    this.el.setAttribute('aria-label', 'Rounds')
    this.el.setAttribute('aria-valuemin', '1')
    this.frame = document.createElement('span')
    this.frame.className = 'round-strip-frame'
    this.el.append(this.frame)
    this.tip = document.createElement('div')
    this.tip.className = 'round-strip-tip'
    this.tip.setAttribute('aria-hidden', 'true')
    this.bubble = document.createElement('div')
    this.bubble.className = 'round-strip-tip big'
    this.bubble.setAttribute('aria-hidden', 'true')
    host.append(this.el, this.tip, this.bubble)
    this.el.addEventListener('pointerdown', this.onDown)
    this.el.addEventListener('pointermove', this.onMove)
    this.el.addEventListener('pointerup', (e) => this.end(e, false))
    this.el.addEventListener('pointercancel', (e) => this.end(e, true))
    this.el.addEventListener('lostpointercapture', (e) => {
      if (this.down) this.end(e, false)
    })
    this.el.addEventListener('pointerleave', () => {
      if (!this.down) this.setHover(-1)
    })
    this.el.addEventListener('keydown', this.onKey)
    // Focus that didn't come from a press came from the keyboard: only then show the ring.
    this.el.addEventListener('focus', () => {
      if (!this.down) this.el.classList.add('kbd')
    })
    document.addEventListener('selectstart', this.onSelect)
  }

  /** Rounds or objects changed: rebuild the bands. */
  layout() {
    this.spans = this.source.spans()
    this.el.hidden = this.spans.length < 2
    this.tip.hidden = this.bubble.hidden = this.el.hidden
    while (this.bandEls.length < this.spans.length) {
      const b = document.createElement('span')
      b.className = 'round-strip-band'
      this.el.insertBefore(b, this.frame)
      this.bandEls.push(b)
    }
    while (this.bandEls.length > this.spans.length) this.bandEls.pop()?.remove()
    this.el.setAttribute('aria-valuemax', String(this.spans.length))
    this.pin = -1
    this.hover = -1
    this.cur = -1
    this.view(true)
  }

  /** The camera moved. */
  view(relayout = false) {
    if (!this.spans.length) return
    const v = this.source.view()
    const range = stripRange(this.spans, v)
    // Height is read only on relayout (load, resize), never per camera frame.
    if (relayout) this.lastH = this.el.clientHeight
    const h = this.lastH
    if (!h) return
    if (relayout || range.top !== this.range.top || range.bottom !== this.range.bottom) {
      this.range = range
      this.rects = bandRects(this.spans, range, h)
      this.rects.forEach((r, i) => {
        const b = this.bandEls[i] as HTMLSpanElement
        b.style.top = `${r.top}px`
        b.style.height = `${r.height}px`
      })
    }
    const k = h / (range.bottom - range.top)
    const ft = Math.round((v.top - range.top) * k)
    const fb = Math.round((v.bottom - range.top) * k)
    this.frame.style.top = `${ft}px`
    this.frame.style.height = `${Math.max(4, fb - ft)}px`
    const last = this.spans[this.spans.length - 1] as RoundSpan
    // A round the strip sent the view to stays current while it is on screen.
    const p = this.spans[this.pin]
    if (p && performance.now() > this.pinnedAt + 600 && (p.bottom < v.top || p.top > v.bottom))
      this.pin = -1
    const c = this.pin >= 0 ? this.pin : currentRound(this.spans, v, v.bottom >= last.bottom)
    if (c !== this.cur) {
      this.bandEls[this.cur]?.classList.remove('current')
      this.cur = c
      this.bandEls[c]?.classList.add('current')
      const s = this.spans[c]
      if (s) {
        this.el.setAttribute('aria-valuenow', String(c + 1))
        this.el.setAttribute('aria-valuetext', `${s.name}, round ${c + 1} of ${this.spans.length}`)
      }
    }
  }

  destroy() {
    document.removeEventListener('selectstart', this.onSelect)
    this.el.remove()
    this.tip.remove()
    this.bubble.remove()
  }

  private lastH = 0

  private y(e: PointerEvent) {
    return e.clientY - this.el.getBoundingClientRect().top
  }

  private worldY(y: number) {
    return this.range.top + (y / this.lastH) * (this.range.bottom - this.range.top)
  }

  private setHover(i: number) {
    if (i === this.hover) return
    this.bandEls[this.hover]?.classList.remove('hover')
    this.hover = i
    this.bandEls[i]?.classList.add('hover')
    this.place(this.tip, i, false)
  }

  /** Show a tip beside band i (big: the scrub label with the count and position), or hide it. */
  private place(el: HTMLDivElement, i: number, big: boolean) {
    const s = this.spans[i]
    const r = this.rects[i]
    if (!s || !r) {
      el.classList.remove('on')
      return
    }
    el.replaceChildren()
    const name = document.createElement(big ? 'b' : 'span')
    name.textContent = s.name
    name.dir = 'auto'
    const n = document.createElement('span')
    n.className = 'n'
    n.textContent = big
      ? `${objects(s.count)} · round ${i + 1} of ${this.spans.length}`
      : String(s.count)
    el.append(name, n)
    el.classList.add('on')
    const strip = this.el.getBoundingClientRect()
    const host = this.host.getBoundingClientRect()
    const mid = strip.top - host.top + r.top + r.height / 2
    const half = el.offsetHeight / 2
    const min = strip.top - host.top
    const max = strip.bottom - host.top - el.offsetHeight
    el.style.top = `${Math.round(Math.min(max, Math.max(min, mid - half)))}px`
  }

  private onSelect = (e: Event) => {
    if (this.down) e.preventDefault()
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    this.source.stop()
    this.pin = -1
    getSelection()?.removeAllRanges()
    this.el.classList.remove('kbd')
    this.down = { y: e.clientY, moved: false }
    this.el.setPointerCapture(e.pointerId)
    this.el.focus({ preventScroll: true })
  }

  private onMove = (e: PointerEvent) => {
    const y = this.y(e)
    const i = bandAt(this.rects, y)
    const d = this.down
    if (d) {
      if (!d.moved && Math.abs(e.clientY - d.y) > 3) {
        d.moved = true
        this.el.classList.add('scrubbing')
        document.documentElement.classList.add('round-scrubbing')
        this.setHover(-1)
      }
      if (d.moved) {
        d.lastY = y
        this.source.scrubTo(this.worldY(y))
        this.bandEls[this.hover]?.classList.remove('hover')
        this.hover = i
        this.bandEls[i]?.classList.add('hover')
        this.place(this.bubble, i, true)
        return
      }
    }
    this.setHover(i)
  }

  private end(e: PointerEvent, cancel: boolean) {
    const d = this.down
    if (!d) return
    this.down = null
    this.el.classList.remove('scrubbing')
    document.documentElement.classList.remove('round-scrubbing')
    this.place(this.bubble, -1, true)
    if (cancel) return
    const i = bandAt(this.rects, d.lastY ?? this.y(e))
    const s = this.spans[i]
    if (!s) return
    this.pin = i
    this.pinnedAt = performance.now()
    this.source.goTo(s, true)
    if (!d.moved) this.setHover(i)
    else this.setHover(-1)
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.down) {
      this.end(new PointerEvent('pointercancel'), true)
      return
    }
    const n = this.spans.length
    let i: number | null = null
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') i = Math.max(0, this.cur - 1)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') i = Math.min(n - 1, this.cur + 1)
    else if (e.key === 'Home') i = 0
    else if (e.key === 'End') i = n - 1
    if (e.key !== 'Shift' && e.key !== 'Tab') this.el.classList.add('kbd')
    if (i === null) return
    e.preventDefault()
    e.stopPropagation()
    const s = this.spans[i]
    if (!s) return
    this.pin = i
    this.pinnedAt = performance.now()
    this.source.goTo(s, false)
  }
}
