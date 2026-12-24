// Real repo components in objects (planning 17 D2, research 24 §2.2 B). An object that holds a
// .tsx/.ts/.jsx file is opting in: those files, and everything they import, go through the repo's
// own Vite in middleware mode, with the repo's config, plugins and aliases. Only for a trusted repo
// with a Vite config and Vite installed, created on first use, inside this project's process.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Files a browser can't run as written: the object is asking for the repo's Vite. */
export const VITE_MODULE = /\.(?:tsx|jsx|ts|mts)$/i

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (e?: unknown) => void) => void
interface ViteServer {
  middlewares: Middleware
  transformIndexHtml(url: string, html: string): Promise<string>
  close(): Promise<void>
}

export type ViteReadiness =
  | { ok: true; config: string; version: string }
  | { ok: false; reason: string }

export interface ProjectViteOptions {
  root: string
  objectsDir: string
  trusted: () => boolean
  log?: (line: string) => void
}

/** The repo's own `vite` entry, resolved from the repo so its plugins match. */
function repoVite(root: string): { entry: string; version: string } | null {
  try {
    const pkgFile = createRequire(join(root, 'package.json')).resolve('vite/package.json')
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
    let dot = pkg.exports?.['.']
    while (dot && typeof dot === 'object') dot = dot.import ?? dot.default
    const entry = join(dirname(pkgFile), typeof dot === 'string' ? dot : (pkg.module ?? pkg.main))
    return existsSync(entry) ? { entry, version: String(pkg.version) } : null
  } catch {
    return null
  }
}

export class ProjectVite {
  #o: ProjectViteOptions
  #server: Promise<ViteServer> | null = null
  /** True once the repo's Vite config ran in this process (untrusting then needs a restart). */
  loadedRepoCode = false

  constructor(o: ProjectViteOptions) {
    this.#o = o
  }

  /** Whether real components can render here, and if not, why (for the agent). */
  readiness(): ViteReadiness {
    if (!this.#o.trusted())
      return { ok: false, reason: 'the repo is not trusted (canvas trust, or Trust in the app)' }
    let config: string | undefined
    try {
      config = readdirSync(this.#o.root).find((n) => /^vite\.config\.(?:[cm]?[jt]s)$/.test(n))
    } catch {}
    if (!config) return { ok: false, reason: 'the repo has no vite.config at its top level' }
    const vite = repoVite(this.#o.root)
    if (!vite) return { ok: false, reason: 'vite is not installed in the repo (npm install)' }
    return { ok: true, config, version: vite.version }
  }

  /** Does this object hold a file that needs the repo's Vite? */
  wants(id: string): boolean {
    const walk = (dir: string, depth: number): boolean => {
      let names: string[] = []
      try {
        names = readdirSync(dir)
      } catch {
        return false
      }
      for (const n of names) {
        if (n === 'assets' || n.startsWith('.')) continue
        const p = join(dir, n)
        if (VITE_MODULE.test(n)) return true
        if (depth < 3 && statSync(p).isDirectory() && walk(p, depth + 1)) return true
      }
      return false
    }
    return walk(join(this.#o.objectsDir, id), 0)
  }

  /** The object's folder as a path under the repo root, the way Vite names it. */
  #base(id: string) {
    return `/${relative(this.#o.root, join(this.#o.objectsDir, id)).split(sep).join('/')}`
  }

  #start(): Promise<ViteServer> {
    if (!this.#server) {
      const vite = repoVite(this.#o.root)
      if (!vite) return Promise.reject(new Error('vite is not installed in the repo'))
      this.loadedRepoCode = true
      this.#o.log?.(`vite: starting the repo's Vite ${vite.version} for components`)
      this.#server = import(pathToFileURL(vite.entry).href).then(
        (m) =>
          m.createServer({
            root: this.#o.root,
            appType: 'custom',
            clearScreen: false,
            logLevel: 'warn',
            // The canvas reloads objects itself; no second socket, no port of its own.
            server: { middlewareMode: true, hmr: false, ws: false },
          }) as Promise<ViteServer>,
      )
      this.#server.catch((e) => {
        this.#o.log?.(`vite: ${(e as Error).message}`)
        this.#server = null
      })
    }
    return this.#server
  }

  /** The object's page with Vite's client and plugin preambles (React refresh) put in. */
  async html(id: string, html: string): Promise<string> {
    const s = await this.#start()
    return s.transformIndexHtml(`${this.#base(id)}/index.html`, html)
  }

  /**
   * Hands a request on the object's origin to the repo's Vite: the object's own modules by their
   * path in the repo, anything else (Vite's client, deps, repo files) as asked. False when Vite
   * had nothing for it.
   */
  async handle(id: string, rel: string | null, req: IncomingMessage, res: ServerResponse) {
    const s = await this.#start()
    const url = new URL(req.url ?? '/', 'http://x')
    if (rel && VITE_MODULE.test(rel)) req.url = `${this.#base(id)}/${rel}${url.search}`
    return new Promise<boolean>((ok, fail) => {
      res.once('finish', () => ok(true))
      s.middlewares(req, res, (e) => (e ? fail(e) : ok(false)))
    })
  }

  async close() {
    const s = this.#server
    this.#server = null
    if (s) await (await s.catch(() => null))?.close()
  }
}
