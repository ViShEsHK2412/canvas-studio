// Snapshots for objects the app has never shown live (planning/05 §6): a hidden page renders each
// object at its viewport and saves a JPEG. One page, one object at a time, so it never competes much
// with the app. Captures from the app window (window.ts) are preferred when an object is on screen.
// The page is a Shooter: headless Chrome by default, Electron's offscreen window inside the desktop
// app (roadmap Phase 6, apps/desktop/main.mjs).

import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { objectOrigin } from '../security.ts'
import { writeFileAtomic } from '../store/atomic.ts'

const SETTLE_MS = 900

/** What the settle script reports about the page it pictured. */
export interface PageFacts {
  viewport?: [number, number]
  /** Content size, CSS px: larger than the viewport means part of it was not pictured. */
  content?: [number, number]
  /** Elements matching the selector (the first is pictured). */
  matches?: number
  missing?: boolean
  clip?: { x: number; y: number; width: number; height: number }
}

/**
 * Runs in the page before a capture: wait for fonts and images, finish finite animations and
 * transitions, hide the caret, then report the content size and the box to picture.
 */
export function settleScript(o: { selector?: string | undefined; fullPage?: boolean | undefined }) {
  return `(async () => {
  const sel = ${JSON.stringify(o.selector ?? null)}, full = ${!!o.fullPage}
  try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))]) } catch {}
  await Promise.all([...document.images].map((i) => (i.complete ? 0 : i.decode().catch(() => 0))))
  for (const a of document.getAnimations()) {
    try { if (a.effect && a.effect.getComputedTiming().endTime !== Infinity) a.finish() } catch {}
  }
  const st = document.createElement('style')
  st.textContent = '*{caret-color:transparent!important}'
  document.head.appendChild(st)
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const de = document.documentElement
  const cw = Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0)
  const ch = Math.min(8000, Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0))
  const out = { content: [cw, ch] }
  if (sel) {
    let els
    try { els = [...document.querySelectorAll(sel)] } catch { return { missing: true } }
    if (!els.length) return { missing: true }
    const r = els[0].getBoundingClientRect(), pad = 8
    const x = Math.max(0, Math.floor(r.left + scrollX - pad)), y = Math.max(0, Math.floor(r.top + scrollY - pad))
    out.matches = els.length
    out.clip = { x, y, width: Math.max(1, Math.ceil(r.width + pad * 2)), height: Math.max(1, Math.ceil(r.height + pad * 2)) }
  } else if (full) out.clip = { x: 0, y: 0, width: innerWidth, height: Math.max(innerHeight, ch) }
  return out
})()`
}
const LOAD_TIMEOUT_MS = 8000

/** `.canvas/thumbs/<id>/<contentHash>-<time>.jpg`, one file per object. */
export class Snapshots {
  readonly dir: string
  constructor(dir: string) {
    this.dir = dir
  }
  latest(id: string): { file: string; hash: string } | null {
    const d = join(this.dir, id)
    if (!existsSync(d)) return null
    const f = readdirSync(d).find((n) => n.endsWith('.jpg'))
    return f ? { file: join(d, f), hash: f.split('-')[0] as string } : null
  }
  save(id: string, hash: string, data: Buffer) {
    const d = join(this.dir, id)
    mkdirSync(d, { recursive: true })
    const name = `${hash}-${Date.now()}.jpg`
    writeFileAtomic(join(d, name), data)
    for (const f of readdirSync(d)) if (f !== name) rmSync(join(d, f), { force: true })
  }
  remove(id: string) {
    rmSync(join(this.dir, id), { recursive: true, force: true })
  }
}

export interface ThumbTarget {
  hash: string
  width: number
  height: number
  /** A live screen's route on the dev server (planning 17 C2/C3). */
  route?: string
}

/** One picture of one page: load `url` at width×height, wait, then capture `clip` scaled by `scale`. */
export interface ShotRequest {
  url: string
  width: number
  height: number
  waitMs: number
  format: 'png' | 'jpeg'
  quality: number
  clip: { x: number; y: number; width: number; height: number }
  scale: number
  /** Which of the shooter's pages to use (0 … slots-1); renders in different slots run at once. */
  slot?: number
  /** A script evaluated in the page after the wait; its (JSON) value comes back as `result`. */
  script?: string
  /** Device pixel ratio (default 1). 2 gives sharp small text in a crop. */
  dpr?: number
  /** Emulated prefers-color-scheme. */
  colorScheme?: 'light' | 'dark'
  /** CSS states (hover, focus, focus-visible, active) forced on the first match, before `script`. */
  force?: { selector: string; states: string[] }
  /** Take the clip from the script's result (`result.clip`, CSS px, may go past the viewport). */
  clipFromScript?: boolean
  /** With clipFromScript: scale so the picture's long edge is at most this many pixels. */
  maxEdge?: number
}

/** The box and scale a shot ends up with, once a script may have chosen the clip. */
export function resolveShot(r: ShotRequest, result: unknown) {
  const c = (result as { clip?: ShotRequest['clip'] } | undefined)?.clip
  const clip = r.clipFromScript && c ? c : r.clip
  const dpr = r.dpr ?? 1
  const scale =
    r.clipFromScript && r.maxEdge
      ? Math.min(1, r.maxEdge / (Math.max(clip.width, clip.height) * dpr))
      : r.scale
  return {
    clip,
    scale,
    width: Math.max(1, Math.round(clip.width * dpr * scale)),
    height: Math.max(1, Math.round(clip.height * dpr * scale)),
  }
}

export interface Shooter {
  shoot(req: ShotRequest): Promise<{
    data: Buffer
    errors: string[]
    result?: unknown
    /** The picture's size, when the shooter knows it. */
    width?: number
    height?: number
  }>
  /** Free what it holds when idle; the next shoot opens it again. */
  idle(): Promise<void>
  /** How many pages it can render at once (default 1). */
  slots?: number
}

/** Headless Chrome through playwright-core (needs Chrome installed). */
export function chromeShooter(): Shooter {
  let browser: Browser | null = null
  // One page per device pixel ratio: a context's ratio is fixed when it is made.
  const pages = new Map<number, Page>()
  const open = async (dpr: number) => {
    const have = pages.get(dpr)
    if (have) return have
    const { chromium } = await import('playwright-core')
    browser ??= await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--disable-extensions', '--mute-audio'],
    })
    // The ratio only takes effect with an explicit viewport (checked: without one it stays 1).
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: dpr,
      reducedMotion: 'no-preference',
    })
    const page = await context.newPage()
    pages.set(dpr, page)
    return page
  }
  return {
    async shoot(r) {
      const p = await open(r.dpr ?? 1)
      const errors: string[] = []
      const onError = (e: Error) => errors.push(e.message.split('\n')[0] as string)
      const onConsole = (m: { type(): string; text(): string }) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 300))
      }
      p.on('pageerror', onError)
      p.on('console', onConsole)
      let cdp: Awaited<ReturnType<ReturnType<Page['context']>['newCDPSession']>> | null = null
      try {
        await p.setViewportSize({ width: r.width, height: r.height })
        // null keeps the last scheme (checked), so reset to light explicitly.
        await p.emulateMedia({ colorScheme: r.colorScheme ?? 'light' })
        await p.goto(r.url, { waitUntil: 'load', timeout: LOAD_TIMEOUT_MS }).catch(() => {})
        await p.waitForTimeout(r.waitMs)
        // Opened after navigation: a session from before a cross-site load pictures at 1x.
        const session = await p.context().newCDPSession(p)
        cdp = session
        if (r.force) await forceState((m, a) => session.send(m as never, a as never), r.force)
        const result = r.script ? await p.evaluate(r.script) : undefined
        const shot = resolveShot(r, result)
        // Raw screenshots ignore the context's ratio (checked): set it on this session; it ends
        // when the session detaches.
        if ((r.dpr ?? 1) !== 1)
          await session.send('Emulation.setDeviceMetricsOverride', {
            width: r.width,
            height: r.height,
            deviceScaleFactor: r.dpr ?? 1,
            mobile: false,
          })
        // CDP's clip scale downsizes in the browser, so no image library is needed.
        const out = (await session.send('Page.captureScreenshot', {
          format: r.format,
          ...(r.format === 'jpeg' ? { quality: r.quality } : {}),
          clip: { ...shot.clip, scale: shot.scale },
          captureBeyondViewport: shot.clip.y + shot.clip.height > r.height + 1,
        })) as { data: string }
        return {
          data: Buffer.from(out.data, 'base64'),
          errors,
          result,
          width: shot.width,
          height: shot.height,
        }
      } finally {
        await cdp?.detach().catch(() => {})
        p.off('pageerror', onError)
        p.off('console', onConsole)
        await p.goto('about:blank').catch(() => {})
      }
    },
    async idle() {
      const b = browser
      browser = null
      pages.clear()
      await b?.close().catch(() => {})
    },
  }
}

/** Force CSS states on the first element matching a selector, over the DevTools protocol. */
export async function forceState(
  send: (method: string, params?: object) => Promise<unknown>,
  force: { selector: string; states: string[] },
) {
  await send('DOM.enable')
  await send('CSS.enable')
  const doc = (await send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
  const found = (await send('DOM.querySelector', {
    nodeId: doc.root.nodeId,
    selector: force.selector,
  })) as { nodeId: number }
  if (!found.nodeId) throw new Error(`No element matches ${force.selector}`)
  await send('CSS.forcePseudoState', { nodeId: found.nodeId, forcedPseudoClasses: force.states })
}

export class ThumbRenderer {
  private queue = new Set<string>()
  private workers = 0
  private closed = false
  private idleTimer: NodeJS.Timeout | null = null
  /** Serialises use of each page (slot) between the queue and on-demand renders. */
  private locks: Promise<unknown>[] = []
  private readonly shooter: Shooter
  private readonly opts: {
    port: number
    target: (id: string) => ThumbTarget | null
    current: (id: string) => string | null
    save: (id: string, hash: string, data: Buffer) => void
    log: (m: string) => void
    shooter?: Shooter | undefined
    /** Objects to render first (what the user is looking at). */
    priority?: (() => Iterable<string>) | undefined
  }

  constructor(opts: ThumbRenderer['opts']) {
    this.opts = opts
    this.shooter = opts.shooter ?? chromeShooter()
  }

  enqueue(ids: Iterable<string>) {
    for (const id of ids) this.queue.add(id)
    void this.run()
  }

  private exclusive<T>(slot: number, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks[slot] ?? Promise.resolve()
    const next = prev.then(fn, fn)
    this.locks[slot] = next.catch(() => {})
    return next
  }

  /** The next queued id, preferring what the user is looking at. */
  private take(): string | undefined {
    for (const id of this.opts.priority?.() ?? [])
      if (this.queue.has(id)) {
        this.queue.delete(id)
        return id
      }
    const id = this.queue.values().next().value
    if (id !== undefined) this.queue.delete(id)
    return id
  }

  private url(id: string, route?: string) {
    const own = this.opts.target(id)?.route
    // Another route only for a live screen: a plain object has one page.
    return `${objectOrigin(id, this.opts.port)}${(own && route) || own || '/'}`
  }

  private rest() {
    // Close the hidden page when there is nothing to do, so it costs nothing at rest.
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => void this.shooter.idle(), 15_000)
  }

  /**
   * Render one object now (the agent's `capture`) and return the image plus any page errors seen
   * while it loaded. Before the picture the page settles: fonts and images loaded, finite
   * animations and transitions finished, the caret hidden. `maxEdge` scales the long edge down
   * (never up). `selector` crops to an element, `fullPage` takes the whole content height,
   * `width` renders at another viewport width.
   */
  render(
    id: string,
    opts: {
      waitMs?: number | undefined
      maxEdge?: number | undefined
      format?: 'png' | 'jpeg' | undefined
      /** Only this box of the page (CSS px), e.g. one element for a comment capture. */
      clip?: { x: number; y: number; width: number; height: number } | undefined
      selector?: string | undefined
      fullPage?: boolean | undefined
      width?: number | undefined
      dpr?: number | undefined
      colorScheme?: 'light' | 'dark' | undefined
      state?: 'hover' | 'focus' | 'focus-visible' | 'active' | undefined
      /** A live screen at another route than its own (a comment made after navigating). */
      route?: string | undefined
    } = {},
  ): Promise<{
    data: Buffer
    width: number
    height: number
    errors: string[]
    page: PageFacts
  }> {
    return this.exclusive(0, async () => {
      if (this.closed) throw new Error('Renderer closed')
      if (this.idleTimer) clearTimeout(this.idleTimer)
      const t = this.opts.target(id)
      if (!t) throw new Error(`No object ${id}`)
      const vw = opts.width ?? t.width
      const vh = t.height
      try {
        const box = opts.clip
          ? (() => {
              const x = Math.max(0, Math.floor(opts.clip.x))
              const y = Math.max(0, Math.floor(opts.clip.y))
              return {
                x,
                y,
                width: Math.max(1, Math.min(vw - x, Math.ceil(opts.clip.width))),
                height: Math.max(1, Math.min(vh - y, Math.ceil(opts.clip.height))),
              }
            })()
          : { x: 0, y: 0, width: vw, height: vh }
        const dpr = opts.dpr ?? 1
        const maxEdge = opts.maxEdge ?? 1280
        const scale = Math.min(1, maxEdge / (Math.max(box.width, box.height) * dpr))
        const format = opts.format ?? 'jpeg'
        const { data, errors, result, ...size } = await this.shooter.shoot({
          url: this.url(id, opts.route),
          width: vw,
          height: vh,
          waitMs: Math.min(10_000, Math.max(0, opts.waitMs ?? SETTLE_MS)),
          format,
          quality: 85,
          clip: box,
          scale,
          dpr,
          ...(opts.colorScheme ? { colorScheme: opts.colorScheme } : {}),
          ...(opts.state && opts.selector
            ? { force: { selector: opts.selector, states: [opts.state] } }
            : {}),
          script: settleScript({ selector: opts.selector, fullPage: opts.fullPage }),
          clipFromScript: !opts.clip && !!(opts.selector || opts.fullPage),
          maxEdge,
        })
        const page = (result ?? {}) as PageFacts
        if (page.missing) throw new Error(`No element matches ${opts.selector}`)
        const plain = !opts.clip && !opts.selector && !opts.fullPage && !opts.width
        const usual = dpr === 1 && !opts.colorScheme && !opts.state
        // A full-size plain JPEG is also a fresh snapshot for the canvas.
        if (
          plain &&
          usual &&
          this.opts.target(id)?.hash === t.hash &&
          format === 'jpeg' &&
          scale === 1
        )
          this.opts.save(id, t.hash, data)
        const used = resolveShot(
          {
            clip: box,
            scale,
            dpr,
            clipFromScript: !opts.clip && !!(opts.selector || opts.fullPage),
            maxEdge,
          } as ShotRequest,
          result,
        )
        return {
          data,
          width: size.width ?? used.width,
          height: size.height ?? used.height,
          errors,
          page: { ...page, viewport: [vw, vh] },
        }
      } finally {
        this.rest()
      }
    })
  }

  /** Load an object at its viewport and evaluate `script` in it (the agent's inspect). */
  evaluate(
    id: string,
    script: string,
    waitMs = SETTLE_MS,
    /** Another viewport width than the object's own. */
    width?: number,
  ): Promise<{ result: unknown; errors: string[] }> {
    return this.exclusive(0, async () => {
      if (this.closed) throw new Error('Renderer closed')
      if (this.idleTimer) clearTimeout(this.idleTimer)
      const t = this.opts.target(id)
      if (!t) throw new Error(`No object ${id}`)
      try {
        const { result, errors } = await this.shooter.shoot({
          url: this.url(id),
          width: width ?? t.width,
          height: t.height,
          waitMs: Math.min(10_000, Math.max(0, waitMs)),
          format: 'png',
          quality: 0,
          clip: { x: 0, y: 0, width: 1, height: 1 },
          scale: 1,
          script,
        })
        return { result, errors }
      } finally {
        this.rest()
      }
    })
  }

  private run() {
    if (this.closed) return
    if (this.idleTimer) clearTimeout(this.idleTimer)
    const slots = Math.max(1, this.shooter.slots ?? 1)
    for (let s = 0; s < slots && this.workers < this.queue.size; s++) {
      if (this.busy[s]) continue
      this.busy[s] = true
      this.workers++
      void this.work(s)
    }
  }

  private busy: boolean[] = []

  private async work(slot: number) {
    try {
      while (this.queue.size && !this.closed) {
        const id = this.take()
        if (id === undefined) break
        const t = this.opts.target(id)
        if (!t || this.opts.current(id) === t.hash) continue
        try {
          await this.exclusive(slot, async () => {
            const { data } = await this.shooter.shoot({
              url: this.url(id),
              width: t.width,
              height: t.height,
              waitMs: SETTLE_MS,
              format: 'jpeg',
              quality: 80,
              clip: { x: 0, y: 0, width: t.width, height: t.height },
              scale: 1,
              slot,
            })
            // Files may have changed while it rendered; only keep it if the hash still matches.
            if (this.opts.target(id)?.hash === t.hash) this.opts.save(id, t.hash, data)
          })
        } catch (e) {
          this.opts.log(`thumbnail ${id}: ${(e as Error).message.split('\n')[0]}`)
          if (
            (e as Error).message.includes('Executable') ||
            (e as Error).message.includes('channel')
          ) {
            this.queue.clear()
            break
          }
        }
      }
    } finally {
      this.busy[slot] = false
      this.workers--
      if (this.workers === 0) this.rest()
    }
  }

  async close() {
    this.closed = true
    this.queue.clear()
    if (this.idleTimer) clearTimeout(this.idleTimer)
    await this.shooter.idle()
  }
}
