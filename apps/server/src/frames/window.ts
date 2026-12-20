// Opens the app in its own Chrome --app window and captures object pixels over CDP (planning/05 §6,
// research 05 §5). Capture = Page.captureScreenshot of the whole app page (no clip, see capture());
// the app crops objects out of it. It only works for
// frames that are on screen, which is when the app asks for it. Pausing is the stub's job, not CDP's.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export function findChrome(): string | null {
  const env = process.env
  const candidates = [
    env.CANVAS_CHROME,
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    env['PROGRAMFILES(X86)'] &&
      join(env['PROGRAMFILES(X86)'] as string, 'Google/Chrome/Application/chrome.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe'),
    env['PROGRAMFILES(X86)'] &&
      join(env['PROGRAMFILES(X86)'] as string, 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]
  return candidates.find((c): c is string => !!c && existsSync(c)) ?? null
}

// CDP messages are untyped JSON.
// biome-ignore lint/suspicious/noExplicitAny: CDP JSON
type Json = any

interface Pending {
  resolve: (v: Json) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

class Cdp {
  private id = 0
  private pending = new Map<number, Pending>()
  private listeners = new Set<(method: string, params: Json, sessionId?: string) => void>()

  private readonly ws: WebSocket
  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id)
        if (!p) return
        this.pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) p.reject(new Error(`${msg.error.message}`))
        else p.resolve(msg.result)
      } else for (const l of this.listeners) l(msg.method, msg.params, msg.sessionId)
    })
    ws.addEventListener('close', () => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer)
        p.reject(new Error('CDP connection closed'))
      }
      this.pending.clear()
    })
  }

  static connect(url: string): Promise<Cdp> {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(url)
      ws.addEventListener('open', () => ok(new Cdp(ws)), { once: true })
      ws.addEventListener('error', () => fail(new Error(`Cannot connect to ${url}`)), {
        once: true,
      })
    })
  }

  send<T = Json>(
    method: string,
    params: object = {},
    sessionId?: string,
    timeoutMs = 4000,
  ): Promise<T> {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }

  on(fn: (method: string, params: Json, sessionId?: string) => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  close() {
    this.ws.close()
  }
}

export interface AppWindow {
  /** JPEG of the whole visible app page, or null if the window can't be captured now. Never
   * clipped: a clipped capture of a visible window makes Chrome show the clip stretched over the
   * whole window for a frame (the "object suddenly huge" flicker). The app crops it itself. */
  capture(): Promise<Buffer | null>
  close(): void
  /** Ends the renderer process one pool of object pages shares (a page in it hung). Desktop app only. */
  stopObjects?(pool: number): Promise<boolean>
  /** The window over the whole monitor, and back. Desktop app only. */
  fullScreen?(on: boolean): Promise<boolean>
}

/**
 * Launch `chrome --app=<url>` with a dedicated profile and a loopback-only debugging port, then
 * attach to the app page. `onExit` runs when the user closes the window.
 */
export async function openAppWindow(opts: {
  url: string
  profileDir: string
  onExit: () => void
  log?: (m: string) => void
}): Promise<AppWindow> {
  const chrome = findChrome()
  if (!chrome) throw new Error('Chrome or Edge not found; set CANVAS_CHROME to its path')
  mkdirSync(opts.profileDir, { recursive: true })
  const portFile = join(opts.profileDir, 'DevToolsActivePort')
  rmSync(portFile, { force: true })
  const child: ChildProcess = spawn(
    chrome,
    [
      `--app=${opts.url}`,
      `--user-data-dir=${opts.profileDir}`,
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      // A covered window must keep painting, or captures stall (CDP spike).
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      // As in apps/desktop/main.mjs: more live WebGL pages than Chromium's 16.
      '--max-active-webgl-contexts=32',
      '--window-size=1600,1000',
    ],
    { stdio: 'ignore', detached: false },
  )
  // Exiting before we attached means Chrome handed off or failed to start: report it, don't stop.
  let launched = false
  let exited = false
  child.on('exit', () => {
    exited = true
    if (launched) opts.onExit()
  })

  // Chrome writes "<port>\n<browser ws path>" once the debugger is listening.
  let port = ''
  let path = ''
  for (let i = 0; i < 100; i++) {
    if (exited)
      throw new Error('Chrome exited at launch (is this profile already open in another window?)')
    if (existsSync(portFile)) {
      let text = ''
      try {
        text = readFileSync(portFile, 'utf8')
      } catch {
        // Chrome is still writing it (EBUSY on Windows).
      }
      const [p, w] = text.split(/\r?\n/)
      if (p && w) {
        port = p
        path = w
        break
      }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  if (!port) throw new Error('Chrome did not open a debugging port')
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${path}`)

  let session: string | null = null
  const origin = new URL(opts.url).origin
  const attach = async () => {
    const { targetInfos } = await cdp.send<{
      targetInfos: { targetId: string; type: string; url: string }[]
    }>('Target.getTargets')
    const page = targetInfos.find((t) => t.type === 'page' && t.url.startsWith(origin))
    if (!page) return
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true,
    })
    session = sessionId
  }
  cdp.on((method, params) => {
    if (method === 'Target.detachedFromTarget' && params.sessionId === session) session = null
  })
  for (let i = 0; i < 50 && !session; i++) {
    await attach().catch(() => {})
    if (!session) await new Promise((r) => setTimeout(r, 100))
  }
  if (!session) opts.log?.('app page not found over CDP; snapshots disabled until it appears')

  launched = true
  let busy = Promise.resolve()
  return {
    capture() {
      // One capture at a time; each has a deadline (a minimized window makes captures hang).
      const run = busy.then(async () => {
        if (!session) await attach().catch(() => {})
        if (!session) return null
        const visible = await cdp
          .send<{ result: { value: string } }>(
            'Runtime.evaluate',
            { expression: 'document.visibilityState', returnByValue: true },
            session,
            1500,
          )
          .catch(() => null)
        if (visible?.result.value !== 'visible') return null
        const shot = await cdp
          .send<{ data: string }>(
            'Page.captureScreenshot',
            { format: 'jpeg', quality: 90 },
            session,
            3000,
          )
          .catch(() => null)
        return shot ? Buffer.from(shot.data, 'base64') : null
      })
      busy = run.then(
        () => {},
        () => {},
      )
      return run
    },
    close() {
      cdp.close()
      child.kill()
    },
  }
}
