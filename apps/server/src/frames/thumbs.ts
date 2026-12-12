// Snapshots for objects the app has never shown live (planning/05 §6): a headless Chrome renders each
// object at its viewport and saves a JPEG. One page, one object at a time, so it never competes much
// with the app. Captures from the app window (window.ts) are preferred when an object is on screen.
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

export class ThumbRenderer {
  private queue = new Set<string>()
  private running = false
  private closed = false
  private browser: Browser | null = null
  private page: Page | null = null
  private idleTimer: NodeJS.Timeout | null = null
  /** Serialises use of the one page between the queue and on-demand renders. */
  private lock: Promise<unknown> = Promise.resolve()
  private readonly opts: {
    port: number
    target: (id: string) => ThumbTarget | null
    current: (id: string) => string | null
    save: (id: string, hash: string, data: Buffer) => void
    log: (m: string) => void
  }

  constructor(opts: ThumbRenderer['opts']) {
    this.opts = opts
  }

  enqueue(ids: Iterable<string>) {
    for (const id of ids) this.queue.add(id)
    void this.run()
  }

  private async open() {
    if (this.page) return this.page
    const { chromium } = await import('playwright-core')
    this.browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--disable-extensions', '--mute-audio'],
    })
    const context = await this.browser.newContext({
      deviceScaleFactor: 1,
      reducedMotion: 'no-preference',
    })
    this.page = await context.newPage()
    return this.page
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn, fn)
    this.lock = next.catch(() => {})
    return next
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
    } = {},
  ): Promise<{ data: Buffer; width: number; height: number; errors: string[] }> {
    return this.exclusive(async () => {
      if (this.closed) throw new Error('Renderer closed')
      if (this.idleTimer) clearTimeout(this.idleTimer)
      const t = this.opts.target(id)
      if (!t) throw new Error(`No object ${id}`)
      const page = await this.open()
      const errors: string[] = []
      const onError = (e: Error) => errors.push(e.message.split('\n')[0] as string)
      const onConsole = (m: { type(): string; text(): string }) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 300))
      }
      page.on('pageerror', onError)
      page.on('console', onConsole)
      try {
        const scale = Math.min(1, (opts.maxEdge ?? 1280) / Math.max(t.width, t.height))
        await page.setViewportSize({ width: t.width, height: t.height })
        await page
          .goto(`http://${id}.obj.localhost:${this.opts.port}/`, {
            waitUntil: 'load',
            timeout: LOAD_TIMEOUT_MS,
          })
          .catch(() => {})
        await page.waitForTimeout(Math.min(10_000, Math.max(0, opts.waitMs ?? SETTLE_MS)))
        const format = opts.format ?? 'jpeg'
        // CDP's clip scale downsizes in the browser, so no image library is needed.
        const cdp = await page.context().newCDPSession(page)
        const shot = (await cdp.send('Page.captureScreenshot', {
          format,
          ...(format === 'jpeg' ? { quality: 85 } : {}),
          clip: { x: 0, y: 0, width: t.width, height: t.height, scale },
        })) as { data: string }
        await cdp.detach().catch(() => {})
        const out = Buffer.from(shot.data, 'base64')
        // A full-size JPEG is also a fresh snapshot for the canvas.
        if (this.opts.target(id)?.hash === t.hash && format === 'jpeg' && scale === 1)
          this.opts.save(id, t.hash, out)
        return {
          data: out,
          width: Math.round(t.width * scale),
          height: Math.round(t.height * scale),
          errors,
        }
      } finally {
        page.off('pageerror', onError)
        page.off('console', onConsole)
        await page.goto('about:blank').catch(() => {})
        this.idleTimer = setTimeout(() => void this.shutdown(), 15_000)
      }
    })
  }

  private async run() {
    if (this.running || this.closed) return
    this.running = true
    if (this.idleTimer) clearTimeout(this.idleTimer)
    try {
      while (this.queue.size && !this.closed) {
        const id = this.queue.values().next().value as string
        this.queue.delete(id)
        const t = this.opts.target(id)
        if (!t || this.opts.current(id) === t.hash) continue
        try {
          await this.exclusive(async () => {
            const page = await this.open()
            await page.setViewportSize({ width: t.width, height: t.height })
            await page
              .goto(`http://${id}.obj.localhost:${this.opts.port}/`, {
                waitUntil: 'load',
                timeout: LOAD_TIMEOUT_MS,
              })
              .catch(() => {})
            await page.waitForTimeout(SETTLE_MS)
            const shot = await page.screenshot({ type: 'jpeg', quality: 80, timeout: 5000 })
            // Files may have changed while it rendered; only keep it if the hash still matches.
            if (this.opts.target(id)?.hash === t.hash) this.opts.save(id, t.hash, shot)
            await page.goto('about:blank').catch(() => {})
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
      this.running = false
      // Close the headless browser when there is nothing to do, so it costs nothing at rest.
      this.idleTimer = setTimeout(() => void this.shutdown(), 15_000)
    }
  }

  private async shutdown() {
    const b = this.browser
    this.browser = null
    this.page = null
    await b?.close().catch(() => {})
  }

  async close() {
    this.closed = true
    this.queue.clear()
    if (this.idleTimer) clearTimeout(this.idleTimer)
    await this.shutdown()
  }
}
