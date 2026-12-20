// Links between screens in the full-screen view (planning/24b, step 6): the outlines that show for a
// moment which parts of the page are links, and the notice for one that leads nowhere. Drawn here and
// not in the page, whose own CSS could hide them.
import type { Box } from '@canvas/runtime'

const HOLD_MS = 900
const NOTICE_MS = 4000
/** Around a link. A wrapped one has a box per line, flush, so it keeps off the lines around it. */
const GAP = 2

export interface LinkHint {
  boxes: Box[]
  /** It names a design that isn't there. */
  missing: boolean
}

export class PresentLinks {
  private readonly hints = document.createElement('div')
  private readonly notice = document.createElement('p')
  private hintTimer = 0
  private noticeTimer = 0

  constructor(layer: HTMLElement) {
    this.hints.className = 'present-links'
    this.notice.className = 'present-notice'
    for (const el of [this.hints, this.notice]) {
      // The bar's status reads the same out.
      el.ariaHidden = 'true'
      el.dataset.captureHide = ''
    }
    layer.append(this.hints, this.notice)
  }

  /** Outlines the links. `at` is the page's corner in the view. */
  show(links: LinkHint[], at: { x: number; y: number }) {
    this.hints.replaceChildren(
      ...links.flatMap(({ boxes, missing }) => {
        const gap = boxes.length > 1 ? 0 : GAP
        return boxes.map((b) => {
          const el = document.createElement('div')
          el.toggleAttribute('data-missing', missing)
          el.style.left = `${Math.round(at.x + b.x) - gap}px`
          el.style.top = `${Math.round(at.y + b.y) - gap}px`
          el.style.width = `${Math.round(b.width) + gap * 2}px`
          el.style.height = `${Math.round(b.height) + gap * 2}px`
          return el
        })
      }),
    )
    this.hints.toggleAttribute('data-on', true)
    clearTimeout(this.hintTimer)
    this.hintTimer = window.setTimeout(() => this.hints.removeAttribute('data-on'), HOLD_MS)
  }

  /** At once: they are no longer where the links are. */
  hide() {
    clearTimeout(this.hintTimer)
    this.hints.removeAttribute('data-on')
    this.hints.replaceChildren()
  }

  tell(text: string) {
    this.notice.textContent = text
    this.notice.toggleAttribute('data-shown', true)
    clearTimeout(this.noticeTimer)
    this.noticeTimer = window.setTimeout(() => this.hush(), NOTICE_MS)
  }

  private hush() {
    clearTimeout(this.noticeTimer)
    this.notice.removeAttribute('data-shown')
  }

  /** Another design is shown, or none. */
  clear() {
    this.hide()
    this.hush()
  }

  destroy() {
    this.clear()
    this.hints.remove()
    this.notice.remove()
  }
}
