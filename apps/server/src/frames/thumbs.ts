// Snapshots for objects the app has never shown live (planning/05 §6): a hidden page renders each
// object at its viewport and saves a JPEG. One page, one object at a time, so it never competes much
// with the app. Captures from the app window (window.ts) are preferred when an object is on screen.
// The page is a Shooter: headless Chrome by default, Electron's offscreen window inside the desktop
// app (roadmap Phase 6, apps/desktop/main.mjs).
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { writeFileAtomic } from '../store/atomic.ts'

const SETTLE_MS = 900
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
}

export interface Shooter {
  shoot(req: ShotRequest): Promise<{ data: Buffer; errors: string[]; result?: unknown }>
  /** Free what it holds when idle; the next shoot opens it again. */
  idle(): Promise<void>
  /** How many pages it can render at once (default 1). */
  slots?: number
}

/** Headless Chrome through playwright-core (needs Chrome installed). */
export function chromeShooter(): Shooter {
  let browser: Browser | null = null
  let page: Page | null = null
  const open = async () => {
    if (page) return page
    const { chromium } = await import('playwright-core')
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--disable-extensions', '--mute-audio'],
    })
    const context = await browser.newContext({
      deviceScaleFactor: 1,
      reducedMotion: 'no-preference',
    })
    page = await context.newPage()
    return page
  }
  return {
    async shoot(r) {
      const p = await open()
      const errors: string[] = []
      const onError = (e: Error) => errors.push(e.message.split('\n')[0] as string)
      const onConsole = (m: { type(): string; text(): string }) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 300))
      }
      p.on('pageerror', onError)
      p.on('console', onConsole)
      try {
        await p.setViewportSize({ width: r.width, height: r.height })
        await p.goto(r.url, { waitUntil: 'load', timeout: LOAD_TIMEOUT_MS }).catch(() => {})
        await p.waitForTimeout(r.waitMs)
        const result = r.script ? await p.evaluate(r.script) : undefined
        // CDP's clip scale downsizes in the browser, so no image library is needed.
        const cdp = await p.context().newCDPSession(p)
        const shot = (await cdp.send('Page.captureScreenshot', {
          format: r.format,
          ...(r.format === 'jpeg' ? { quality: r.quality } : {}),
          clip: { ...r.clip, scale: r.scale },
        })) as { data: string }
        await cdp.detach().catch(() => {})
        return { data: Buffer.from(shot.data, 'base64'), errors, result }
      } finally {
        p.off('pageerror', onError)
        p.off('console', onConsole)
        await p.goto('about:blank').catch(() => {})
      }
    },
    async idle() {
      const b = browser
      browser = null
      page = null
      await b?.close().catch(() => {})
    },
  }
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

  private url(id: string) {
    return `http://${id}.obj.localhost:${this.opts.port}/`
  }

  private rest() {
    // Close the hidden page when there is nothing to do, so it costs nothing at rest.
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => void this.shooter.idle(), 15_000)
  }

  /**
   * Render one object now (the agent's `capture`), at its viewport, and return the image plus any
   * page errors seen while it loaded. `maxEdge` scales the long edge down (never up).
   */
  render(
    id: string,
    opts: {
      waitMs?: number | undefined
      maxEdge?: number | undefined
      format?: 'png' | 'jpeg' | undefined
      /** Only this box of the page (CSS px), e.g. one element for a comment capture. */
      clip?: { x: number; y: number; width: number; height: number } | undefined
    } = {},
  ): Promise<{ data: Buffer; width: number; height: number; errors: string[] }> {
    return this.exclusive(0, async () => {
      if (this.closed) throw new Error('Renderer closed')
      if (this.idleTimer) clearTimeout(this.idleTimer)
      const t = this.opts.target(id)
      if (!t) throw new Error(`No object ${id}`)
      try {
        const box = opts.clip
          ? (() => {
              const x = Math.max(0, Math.floor(opts.clip.x))
              const y = Math.max(0, Math.floor(opts.clip.y))
              return {
                x,
                y,
                width: Math.max(1, Math.min(t.width - x, Math.ceil(opts.clip.width))),
                height: Math.max(1, Math.min(t.height - y, Math.ceil(opts.clip.height))),
              }
            })()
          : { x: 0, y: 0, width: t.width, height: t.height }
        const scale = Math.min(1, (opts.maxEdge ?? 1280) / Math.max(box.width, box.height))
        const format = opts.format ?? 'jpeg'
        const { data, errors } = await this.shooter.shoot({
          url: this.url(id),
          width: t.width,
          height: t.height,
          waitMs: Math.min(10_000, Math.max(0, opts.waitMs ?? SETTLE_MS)),
          format,
          quality: 85,
          clip: box,
          scale,
        })
        // A full-size JPEG is also a fresh snapshot for the canvas.
        if (!opts.clip && this.opts.target(id)?.hash === t.hash && format === 'jpeg' && scale === 1)
          this.opts.save(id, t.hash, data)
        return {
          data,
          width: Math.round(box.width * scale),
          height: Math.round(box.height * scale),
          errors,
        }
      } finally {
        this.rest()
      }
    })
  }

  /** Load an object at its viewport and evaluate `script` in it (the agent's check_spacing). */
  evaluate(
    id: string,
    script: string,
    waitMs = SETTLE_MS,
  ): Promise<{ result: unknown; errors: string[] }> {
    return this.exclusive(0, async () => {
      if (this.closed) throw new Error('Renderer closed')
      if (this.idleTimer) clearTimeout(this.idleTimer)
      const t = this.opts.target(id)
      if (!t) throw new Error(`No object ${id}`)
      try {
        const { result, errors } = await this.shooter.shoot({
          url: this.url(id),
          width: t.width,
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
