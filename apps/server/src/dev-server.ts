// The repo's dev server (planning 17 C1). One already listening is reused; a stopped one is started
// only when the app asks (the user's Yes: API writes need the app's key, so an agent can't), only
// for a trusted repo, inside this project's process, with a short log. Never installs packages.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createWriteStream, type WriteStream } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { type DevServerPlan, detectDevServer } from '@canvas/projects'

export type DevState = 'none' | 'static' | 'stopped' | 'starting' | 'running' | 'failed'

export interface DevStatus {
  state: DevState
  kind?: string
  command?: string
  url?: string
  /** True when it was already running and we only use it. */
  reused?: boolean
  error?: string
  /** The last lines it printed, when we started it. */
  log?: string[]
}

const LOG_LINES = 200
const READY_MS = 90_000
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g')
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d{2,5}\b/

/** Does anything answer HTTP at this host and port? Resolves the address that did. */
function answers(host: string, port: number, ms = 1500): Promise<boolean> {
  return new Promise((ok) => {
    const req = request({ host, port, path: '/', method: 'GET', timeout: ms }, (res) => {
      res.resume()
      ok(true)
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => ok(false))
    req.end()
  })
}

async function reachable(port: number): Promise<string | null> {
  for (const host of ['127.0.0.1', '::1'])
    if (await answers(host, port)) return `http://${host === '::1' ? 'localhost' : host}:${port}`
  return null
}

/** A port nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer()
    s.once('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })
}

/** JS dev servers whose CLI takes --port (Create React App and plain Node read PORT instead). */
const PORT_FLAG = new Set([
  'Next.js',
  'Astro',
  'Nuxt',
  'Angular',
  'Gatsby',
  'Remix',
  'webpack',
  'Vite',
  'SvelteKit',
])

const quote = (a: string) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)

export interface DevServerOptions {
  root: string
  trusted: () => boolean
  /** Where its output is written as well, e.g. `.canvas/dev-server.log`. */
  logFile?: string
  log?: (line: string) => void
  readyMs?: number
  /** A worktree's server (planning 17 C8b): the usual port may be the main checkout's server, so
   * nothing already running is taken for this one, and it starts on a free port of its own. */
  own?: boolean
}

export class DevServer {
  private readonly o: DevServerOptions
  private child: ChildProcess | null = null
  private file: WriteStream | null = null
  private lines: string[] = []
  private state: 'idle' | 'starting' | 'running' | 'failed' = 'idle'
  private url: string | null = null
  /** The free port an own server was started on, until it prints its address. */
  private given: number | null = null
  private error: string | null = null
  private planAt = 0
  private cachedPlan: DevServerPlan | null = null
  private ready: Promise<DevStatus> | null = null

  /** The folder it serves: a static site's files come from here. */
  get root(): string {
    return this.o.root
  }

  /** Whether this repo is trusted, so a static site's scripts may run in its live screens. */
  trusted(): boolean {
    return this.o.trusted()
  }

  constructor(o: DevServerOptions) {
    this.o = o
    process.once('exit', () => this.kill())
  }

  plan(): DevServerPlan | null {
    if (Date.now() - this.planAt > 5000) {
      this.cachedPlan = detectDevServer(this.o.root)
      this.planAt = Date.now()
    }
    return this.cachedPlan
  }

  private port(): number | null {
    if (this.url) return Number(new URL(this.url).port)
    if (this.o.own) return this.given
    return this.plan()?.port ?? null
  }

  private baseAt = 0
  private baseUrl: Promise<string | null> | null = null

  /** Where live screens send their requests: the running server's address, looked up at most every
   * 2 s (each page load asks for dozens of files). */
  base(): Promise<string | null> {
    if (!this.baseUrl || Date.now() - this.baseAt > 2000) {
      this.baseAt = Date.now()
      this.baseUrl = this.status().then((s) => (s.state === 'running' ? (s.url ?? null) : null))
    }
    return this.baseUrl
  }

  async status(): Promise<DevStatus> {
    const plan = this.plan()
    if (!plan) return { state: 'none' }
    const base = { kind: plan.kind, ...(plan.display ? { command: plan.display } : {}) }
    if (!plan.command) return { state: 'static', ...base }
    const ours = this.child !== null
    const log = ours || this.state === 'failed' ? { log: this.lines.slice(-20) } : {}
    if (this.state === 'starting') return { state: 'starting', ...base, ...log }
    if (this.state === 'failed')
      return { state: 'failed', ...base, error: this.error ?? 'It stopped.', ...log }
    const port = this.port()
    const url = port ? await reachable(port) : null
    if (url) {
      const shown = this.url ?? url
      return { state: 'running', ...base, url: shown, ...(ours ? {} : { reused: true }), ...log }
    }
    return { state: 'stopped', ...base, ...log }
  }

  private push(chunk: string) {
    const text = chunk.replace(ANSI, '')
    this.file?.write(text)
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      this.lines.push(line)
      if (!this.url) {
        const m = LOCAL_URL.exec(line)
        if (m) this.url = m[0].replace('0.0.0.0', '127.0.0.1')
      }
    }
    if (this.lines.length > LOG_LINES) this.lines = this.lines.slice(-LOG_LINES)
  }

  /** Starts it, or uses the one already running; resolves once it answers or fails. */
  async start(): Promise<DevStatus> {
    if (this.ready) return this.ready
    const now = await this.status()
    if (now.state === 'running' || now.state === 'none' || now.state === 'static') return now
    const plan = this.plan()
    if (!plan?.command) return now
    if (!this.o.trusted())
      return {
        ...now,
        state: 'stopped',
        error: 'Trust this repo first: its dev server is its code.',
      }
    const [cmd, ...planned] = plan.command as [string, ...string[]]
    let args = planned
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      BROWSER: 'none',
      FORCE_COLOR: '0',
      NO_COLOR: '1',
    }
    this.given = null
    if (this.o.own) {
      // Django and Rails name the port in their arguments; JS frameworks take --port after the
      // script's own arguments; everything else gets PORT and must honour it.
      const port = await freePort()
      if (this.ready) return this.ready
      this.given = port
      env.PORT = String(port)
      const was = String(plan.port)
      if (plan.command[1] === 'run' && PORT_FLAG.has(plan.kind))
        args = [...planned, '--', '--port', String(port)]
      else if (plan.port)
        args = planned.map((a) =>
          a === was
            ? String(port)
            : a.endsWith(`:${was}`)
              ? `${a.slice(0, -was.length)}${port}`
              : a,
        )
    }
    const win = process.platform === 'win32'
    // Windows runs npm, pnpm and the rest through cmd; an absolute path (a venv python) runs as is.
    const shell = win && !/^[a-z]:[\\/]/i.test(cmd)
    this.lines = []
    this.url = null
    this.error = null
    this.state = 'starting'
    try {
      this.file = this.o.logFile ? createWriteStream(this.o.logFile) : null
    } catch {
      this.file = null
    }
    this.o.log?.(`dev server: ${plan.display}`)
    const child = spawn(shell ? [cmd, ...args].map(quote).join(' ') : cmd, shell ? [] : args, {
      cwd: this.o.root,
      shell,
      detached: !win,
      windowsHide: true,
      env,
    })
    this.child = child
    child.stdout?.setEncoding('utf8').on('data', (d: string) => this.push(d))
    child.stderr?.setEncoding('utf8').on('data', (d: string) => this.push(d))
    const exited = new Promise<number | null>((ok) => {
      child.on('error', (e) => {
        this.push(String(e.message))
        ok(-1)
      })
      child.on('exit', (code) => ok(code))
    })
    exited.then((code) => {
      if (this.child !== child) return
      this.child = null
      this.file?.end()
      this.file = null
      if (this.state !== 'idle') {
        this.state = 'failed'
        this.error = `It stopped (exit ${code ?? 'signal'}).`
        this.o.log?.(`dev server: stopped, exit ${code}`)
      }
    })
    this.ready = (async () => {
      const until = Date.now() + (this.o.readyMs ?? READY_MS)
      while (Date.now() < until && this.child === child) {
        const port = this.port()
        if (port && (await reachable(port))) {
          this.state = 'running'
          this.o.log?.(`dev server: running at ${this.url ?? `port ${port}`}`)
          return this.status()
        }
        await new Promise((ok) => setTimeout(ok, 400))
      }
      if (this.child === child) {
        this.kill()
        this.state = 'failed'
        this.error = 'It did not answer in time.'
      }
      return this.status()
    })().finally(() => {
      this.ready = null
    })
    return this.ready
  }

  private kill() {
    const child = this.child
    if (!child?.pid) return
    this.child = null
    try {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      else process.kill(-child.pid, 'SIGTERM')
    } catch {}
    this.file?.end()
    this.file = null
  }

  /** Stops the one we started; one we only reused is left alone. */
  async stop(): Promise<DevStatus> {
    const ours = this.child !== null
    this.state = 'idle'
    this.kill()
    this.url = ours ? null : this.url
    if (ours) this.given = null
    return this.status()
  }
}
