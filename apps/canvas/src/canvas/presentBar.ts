// The full-screen view's bar (planning/24). One mark per design sits along the bottom of the screen;
// pointing at the edge opens them into tabs, with the page width and close at the end.
// Plain DOM like the round strip: the engine drives it, outside React.

const WIDTHS = [
  ['1280', 'Laptop'],
  ['768', 'Tablet'],
  ['390', 'Phone'],
] as const
/** The narrowest a page can be dragged, and the room left for its edges at the widest. */
const MIN_WIDTH = 320
const EDGE_ROOM = 48
/** How long the bar stays once the pointer is off it. */
const AWAY_MS = 800

export interface BarHost {
  go(id: string): void
  /** The comment button. */
  comment(): void
  /** The shown design's own tab, while commenting is on. */
  commentOn(id: string): void
  leave(): void
  /** `done` is false while a side edge is dragged. */
  width(choice: 'fill' | number, done: boolean): void
  /** The page's width on screen now. */
  pageWidth(): number
  /** Gives the keyboard back to the page. */
  page(): void
}

export class PresentBar {
  private readonly bar = document.createElement('div')
  private readonly tabs = document.createElement('div')
  private readonly tag = document.createElement('p')
  private readonly status = document.createElement('p')
  private readonly mode: HTMLButtonElement
  private readonly select: HTMLSelectElement
  private readonly edges: HTMLElement[]
  private readonly host: BarHost
  private drawn = ''
  private current = ''
  private commenting = false
  private hideTimer = 0
  private tagTimer = 0

  constructor(layer: HTMLElement, host: BarHost) {
    this.host = host
    this.bar.className = 'present-bar'
    this.bar.setAttribute('role', 'toolbar')
    this.bar.setAttribute('aria-label', 'Full screen')
    this.tabs.className = 'present-tabs'
    this.tag.className = 'present-tag'
    this.tag.ariaHidden = 'true'
    this.tag.dir = 'auto'
    this.status.className = 'present-status'
    this.status.setAttribute('role', 'status')
    const row = (value: string, name: string, px = '', more = '') =>
      `<option value="${value}"${more}><span>${name}</span><span class="px">${px}</span></option>`
    const rows = [
      row('fill', 'Fill'),
      ...WIDTHS.map(([px, name]) => row(px, name, px)),
      row('custom', 'Custom', '', ' hidden'),
    ]
    // ds-allow raw-element: built as plain DOM, outside React. The icons are lucide message-square and x (ISC).
    this.bar.innerHTML = `<button type="button" class="present-comment" aria-pressed="false" aria-label="Comment" title="Comment (C)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/></svg></button><select class="present-width" aria-label="Page width" title="Page width (Z)"><button type="button"><selectedcontent></selectedcontent></button>${rows.join('')}</select><button type="button" class="present-close" aria-label="Leave full screen" title="Leave full screen (Esc)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>`
    this.bar.prepend(this.tabs)
    this.bar.append(this.tag)
    this.mode = this.bar.querySelector('.present-comment') as HTMLButtonElement
    this.select = this.bar.querySelector('select') as HTMLSelectElement
    this.edges = ['start', 'end'].map((side) => this.edge(side))
    // Not in the picture taken for a comment.
    for (const el of [...this.edges, this.bar]) el.dataset.captureHide = ''
    layer.append(...this.edges, this.bar, this.status)

    this.tabs.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id
      if (id && id === this.current && this.commenting) return host.commentOn(id)
      if (id) host.go(id)
      // A half-typed comment that held the flip has the keyboard.
      if (!this.focused && !document.activeElement?.closest('[data-own-keys]')) host.page()
    })
    this.mode.addEventListener('click', () => {
      host.comment()
      if (!this.focused) host.page()
    })
    this.bar.querySelector('.present-close')?.addEventListener('click', () => host.leave())
    this.select.addEventListener('change', () => {
      const v = this.select.value
      host.width(v === 'fill' ? 'fill' : Number(v), true)
      if (!this.focused) host.page()
    })
    // A wheel turns the tabs sideways when there are more than fit.
    this.tabs.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.deltaX) this.tabs.scrollLeft += e.deltaY
      },
      { passive: true },
    )
    for (const type of ['pointerenter', 'pointerleave'])
      this.bar.addEventListener(type, () => this.show(AWAY_MS))
  }

  /** A side edge of a page narrower than the screen: drag it to any width, from the middle out. */
  private edge(side: string) {
    const el = document.createElement('div')
    el.className = 'present-edge'
    el.dataset.side = side
    el.ariaHidden = 'true'
    // Where it was grabbed, so the edge doesn't jump to the pointer.
    let grab = 0
    const spread = (e: PointerEvent) => Math.abs(e.clientX - window.innerWidth / 2) * 2
    const drag = (e: PointerEvent, done: boolean) => {
      if (!el.hasPointerCapture(e.pointerId)) return
      const widest = window.innerWidth - EDGE_ROOM
      this.host.width(Math.round(Math.max(MIN_WIDTH, Math.min(spread(e) - grab, widest))), done)
    }
    el.addEventListener('pointerdown', (e) => {
      if (e.button) return
      e.preventDefault()
      grab = spread(e) - this.host.pageWidth()
      el.setPointerCapture(e.pointerId)
    })
    el.addEventListener('pointermove', (e) => drag(e, false))
    el.addEventListener('pointerup', (e) => drag(e, true))
    return el
  }

  /** The tabs, and which design is shown. Does nothing when neither changed. */
  draw(designs: { id: string; name: string }[], current: string) {
    const list = JSON.stringify(designs)
    if (list !== this.drawn) {
      this.drawn = list
      this.current = ''
      const focused = this.tabs.contains(document.activeElement)
      this.tabs.replaceChildren(
        ...designs.map(({ id, name }) => {
          const tab = document.createElement('button')
          tab.type = 'button'
          tab.className = 'present-tab'
          tab.dataset.id = id
          const text = document.createElement('span')
          text.dir = 'auto'
          text.textContent = name
          tab.append(text)
          return tab
        }),
      )
      if (focused) queueMicrotask(() => this.focus())
    }
    if (current === this.current) return
    this.current = current
    for (const tab of this.tabs.querySelectorAll<HTMLElement>('[data-id]')) {
      const on = tab.dataset.id === current
      tab.ariaCurrent = on ? 'true' : null
      tab.tabIndex = on ? 0 : -1
      tab.title = this.titleOf(tab)
    }
    const at = designs.findIndex((d) => d.id === current)
    const name = designs[at]?.name ?? ''
    this.tag.textContent = name
    this.status.textContent = `${name}, ${at + 1} of ${designs.length}`
    const tab = this.currentTab()
    if (!tab) return
    // Only sideways: scrollIntoView would pull the closed bar up too.
    const { offsetLeft: left, offsetWidth: width } = tab
    const { scrollLeft, clientWidth } = this.tabs
    this.tabs.scrollLeft = Math.min(left, Math.max(scrollLeft, left + width - clientWidth))
    this.tag.style.left = `${tab.offsetLeft - this.tabs.scrollLeft}px`
  }

  private titleOf(tab: HTMLElement) {
    const own = this.commenting && tab.dataset.id === this.current
    return own ? 'Comment on the whole design' : (tab.textContent ?? '')
  }

  /** Commenting is on: the button says so, and the shown design's tab takes a comment on all of it. */
  comments(on: boolean) {
    this.commenting = on
    this.mode.ariaPressed = String(on)
    const tab = this.currentTab()
    if (tab) tab.title = this.titleOf(tab)
  }

  size(shown: 'fill' | number) {
    const known = shown === 'fill' || WIDTHS.some(([px]) => px === String(shown))
    const value = known ? String(shown) : 'custom'
    if (this.select.value !== value) this.select.value = value
    if (known) return
    // The button keeps a copy made when the option was picked, so its number is set as well.
    for (const px of this.select.querySelectorAll(
      'option[value="custom"] .px, selectedcontent .px',
    ))
      px.textContent = String(shown)
  }

  private currentTab() {
    return this.tabs.querySelector<HTMLElement>('[aria-current]')
  }

  /** Read out by a screen reader. */
  say(text: string) {
    this.status.textContent = text
  }

  /** The keyboard is in the bar. */
  get focused() {
    return this.bar.matches(':has(:focus-visible)')
  }

  focus() {
    this.show(AWAY_MS, true)
    ;(this.currentTab() ?? this.select).focus({ focusVisible: true } as FocusOptions)
  }

  /** Opens the bar for `ms`; it stays while pointed at, focused or its menu is open. */
  show(ms: number, instant = false) {
    this.bar.toggleAttribute('data-instant', instant)
    this.bar.toggleAttribute('data-shown', true)
    this.unname()
    clearTimeout(this.hideTimer)
    const hide = () => {
      if (this.bar.matches(':hover') || this.focused || this.select.matches(':open')) {
        this.hideTimer = window.setTimeout(hide, 400)
        return
      }
      this.bar.removeAttribute('data-instant')
      this.bar.removeAttribute('data-shown')
    }
    this.hideTimer = window.setTimeout(hide, ms)
  }

  /** A flip from the keyboard: only the design's name, above its mark. */
  name(ms: number) {
    this.unname()
    this.tag.toggleAttribute('data-shown', true)
    this.tagTimer = window.setTimeout(() => this.unname(), ms)
  }

  private unname() {
    clearTimeout(this.tagTimer)
    this.tag.removeAttribute('data-shown')
  }

  close() {
    clearTimeout(this.hideTimer)
    this.unname()
    this.bar.removeAttribute('data-shown')
    this.status.textContent = ''
    this.current = ''
  }

  destroy() {
    this.close()
    for (const el of [...this.edges, this.bar, this.status]) el.remove()
  }
}
