import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stubTag } from '@canvas/runtime'
import { type WebSocket, WebSocketServer } from 'ws'
import { Snapshots, ThumbRenderer } from './frames/thumbs.ts'
import type { AppWindow } from './frames/window.ts'
import { createMcp } from './mcp.ts'
import { safeRelativePath, serveObject } from './objects/serve.ts'
import { classifyHost, isAppOrigin } from './security.ts'
import { Store } from './store/store.ts'
import { StoreError } from './store/types.ts'
import { watchObjects } from './watcher.ts'

export interface ServerOptions {
  workspaceDir: string
  port: number
  /** Serve the app through Vite (dev) from this root. */
  viteRoot?: string
  /** Serve a built app from this folder (when not using Vite). */
  appDist?: string
  /** Extra static folders served on the app origin, e.g. { '/spike/': 'scripts/spike' }. */
  staticDirs?: Record<string, string>
  log?: (msg: string) => void
  /** Render missing snapshots with a headless Chrome (default on). */
  thumbnails?: boolean
}

/** What the app tells the server about the user's view, for get_workspace (planning/04). */
/** The element picked in an object (planning/11 §1.8): what "this" means while the CSS block is open. */
export interface PickedElement {
  object: string
  name: string
  /** CSS path that finds it again. */
  path: string
  /** Its rules, most important last: file:line and selector. */
  rules: { file: string; line: number; selector: string; state?: string }[]
}

export interface Session {
  selection: string[]
  visible: string[]
  picked?: PickedElement | null
  updatedAt: string
}

const require = createRequire(import.meta.url)
const MAX_BODY = 20 * 1024 * 1024

export async function startServer({
  workspaceDir,
  port,
  viteRoot,
  appDist,
  staticDirs = {},
  log = () => {},
  thumbnails: thumbsEnabled = true,
}: ServerOptions) {
  const store = new Store(workspaceDir)
  for (const w of store.warnings) log(`workspace: ${w}`)
  const objectsDir = store.objectsDir
  const thumbsDir = join(store.canvasDir, 'thumbs')
  const appOrigin = `http://127.0.0.1:${port}`
  const appOrigins = new Set([appOrigin])
  const stubSource = readFileSync(require.resolve('@canvas/runtime/stub.js'), 'utf8')
  const tag = () => stubTag(stubSource, appOrigin)
  const inspectPath = require.resolve('@canvas/runtime/inspect.js')
  // Read per request in dev so an edit to the inspector shows on the next pick without a restart.
  const inspectSource = () => readFileSync(inspectPath, 'utf8')
  const session: Session = { selection: [], visible: [], updatedAt: new Date().toISOString() }
  const errors = new Map<string, unknown[]>()
  let appWindow: AppWindow | null = null

  // --- helpers -------------------------------------------------------------------------------
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }
  // biome-ignore lint/suspicious/noExplicitAny: request bodies are validated by the store
  const readBody = (req: IncomingMessage): Promise<any> =>
    new Promise((ok, fail) => {
      let size = 0
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_BODY) {
          fail(new StoreError('invalid', 'Request body too large'))
          req.destroy()
        } else chunks.push(c)
      })
      req.on('end', () => {
        try {
          ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
        } catch {
          fail(new StoreError('invalid', 'Body is not JSON'))
        }
      })
      req.on('error', fail)
    })
  const fail = (res: ServerResponse, error: unknown) => {
    if (error instanceof StoreError) {
      const status = {
        not_found: 404,
        conflict: 409,
        invalid: 400,
        edit_not_found: 422,
        edit_ambiguous: 422,
      }[error.code]
      return json(res, status, { error: error.code, message: error.message, detail: error.detail })
    }
    log(`error: ${(error as Error)?.stack ?? error}`)
    json(res, 500, { error: 'internal', message: String((error as Error)?.message ?? error) })
  }

  // --- snapshots -----------------------------------------------------------------------------
  const snapshots = new Snapshots(thumbsDir)
  const saveSnapshot = (id: string, hash: string, data: Buffer) => {
    snapshots.save(id, hash, data)
    broadcast({ type: 'snapshot', id, contentHash: hash, at: Date.now() })
  }
  const thumbs = new ThumbRenderer({
    port,
    target: (id) => {
      if (!store.has(id)) return null
      const m = store.manifest(id)
      return { hash: m.contentHash, width: m.viewport.width, height: m.viewport.height }
    },
    current: (id) => snapshots.latest(id)?.hash ?? null,
    save: saveSnapshot,
    log,
  })
  // Objects whose files changed get a fresh picture once edits settle.
  const thumbTimers = new Map<string, NodeJS.Timeout>()
  const queueThumb = (id: string, delay: number) => {
    clearTimeout(thumbTimers.get(id))
    thumbTimers.set(
      id,
      setTimeout(() => {
        thumbTimers.delete(id)
        thumbs.enqueue([id])
      }, delay),
    )
  }

  // --- websocket events ----------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true })
  const clients = new Set<WebSocket>()
  const broadcast = (msg: unknown) => {
    const text = JSON.stringify(msg)
    for (const c of clients) if (c.readyState === c.OPEN) c.send(text)
  }
  store.on('change', (e) => {
    broadcast({ type: 'store', event: e })
    if (!thumbsEnabled) return
    if (e.type === 'objects.created') for (const id of e.ids) queueThumb(id, 300)
    else if (e.type === 'object.changed') queueThumb(e.id, 2500)
    else if (e.type === 'objects.deleted') for (const id of e.ids) snapshots.remove(id)
  })

  // --- mcp (planning/04) ---------------------------------------------------------------------
  const mcp = createMcp({
    store,
    thumbs,
    session: () => session,
    errors,
    appOpen: () => !!appWindow,
    port,
    log,
  })

  // --- vite (dev) ----------------------------------------------------------------------------
  let vite: {
    middlewares: (req: IncomingMessage, res: ServerResponse, next: () => void) => void
    close: () => Promise<void>
  } | null = null

  const workspaceView = () => {
    const v = store.view()
    return {
      ...v,
      objects: v.objects.map((o) => ({ ...o, snapshot: snapshots.latest(o.id)?.hash ?? null })),
      warnings: store.warnings,
    }
  }

  // --- routes --------------------------------------------------------------------------------
  async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
    const parts = url.pathname.split('/').filter(Boolean) // ['api', …]
    const m = req.method
    if (parts[1] === 'health') return json(res, 200, { ok: true, window: !!appWindow })
    if (parts[1] === 'workspace' && m === 'GET') return json(res, 200, workspaceView())
    if (parts[1] === 'window' && parts[2] === 'capture' && m === 'POST') {
      // Whole visible app page as JPEG; the app crops settled live frames out of it.
      if (!appWindow) return json(res, 503, { error: 'no_window' })
      const shot = await appWindow.capture()
      if (!shot) return json(res, 503, { error: 'capture_failed' })
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' })
      return void res.end(shot)
    }
    if (parts[1] === 'camera' && m === 'POST') {
      store.setCamera(await readBody(req))
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'session' && m === 'POST') {
      const b = await readBody(req)
      session.selection = Array.isArray(b.selection)
        ? b.selection.filter((s: unknown) => typeof s === 'string').slice(0, 500)
        : []
      session.visible = Array.isArray(b.visible)
        ? b.visible.filter((s: unknown) => typeof s === 'string').slice(0, 2000)
        : []
      session.updatedAt = new Date().toISOString()
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'picked' && m === 'POST') {
      const b = await readBody(req)
      const str = (v: unknown, n = 400) => (typeof v === 'string' ? v.slice(0, n) : '')
      session.picked =
        b && typeof b.object === 'string'
          ? {
              object: str(b.object, 64),
              name: str(b.name, 120),
              path: str(b.path),
              rules: (Array.isArray(b.rules) ? b.rules : [])
                .slice(0, 50)
                .map((r: Record<string, unknown>) => ({
                  file: str(r.file, 200),
                  line: typeof r.line === 'number' ? r.line : 0,
                  selector: str(r.selector),
                  ...(typeof r.state === 'string' ? { state: str(r.state, 30) } : {}),
                })),
            }
          : null
      session.updatedAt = new Date().toISOString()
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'layout' && m === 'POST') {
      store.setLayout((await readBody(req)).moves ?? [], 'user')
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'rounds' && parts[2]) {
      if (parts[3] === 'reflow' && m === 'POST') {
        store.reflowRound(parts[2], 'user')
        return json(res, 200, { ok: true })
      }
      if (!parts[3] && m === 'PATCH') {
        store.updateRound(parts[2], await readBody(req))
        return json(res, 200, { ok: true })
      }
    }
    if (parts[1] === 'objects') {
      if (!parts[2] && m === 'POST')
        return json(res, 200, store.createObjects(await readBody(req), 'user'))
      if (parts[2] === 'restore' && m === 'POST')
        return json(res, 200, store.restoreObjects((await readBody(req)).ids ?? [], 'user'))
      if (parts[2] === 'delete' && m === 'POST')
        return json(res, 200, store.deleteObjects((await readBody(req)).ids ?? [], 'user'))
      const id = parts[2]
      if (id && !parts[3]) {
        if (m === 'GET')
          return json(res, 200, { ...store.readObject(id), errors: errors.get(id) ?? [] })
        if (m === 'PUT') return json(res, 200, store.updateObject(id, await readBody(req), 'user'))
      }
      if (id && parts[3] === 'errors' && m === 'POST') {
        const b = await readBody(req)
        const list = errors.get(id) ?? []
        list.push({ ...b, at: new Date().toISOString() })
        errors.set(id, list.slice(-20))
        return json(res, 200, { ok: true })
      }
      if (id && parts[3] === 'snapshot') {
        if (m === 'GET') {
          store.manifest(id)
          const file = snapshots.latest(id)?.file
          if (!file) return json(res, 404, { error: 'no_snapshot' })
          res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' })
          return void res.end(await readFile(file))
        }
        if (m === 'PUT') {
          // The app uploads a picture it cropped out of a whole-window capture (POST /api/window/capture).
          const b = await readBody(req)
          const mf = store.manifest(id)
          if (typeof b.data !== 'string' || typeof b.contentHash !== 'string')
            throw new StoreError('invalid', 'Expected { data: base64 JPEG, contentHash }')
          const shot = Buffer.from(b.data, 'base64')
          // JPEG magic bytes: anything else is not a picture we wrote.
          if (shot.length < 100 || shot[0] !== 0xff || shot[1] !== 0xd8)
            throw new StoreError('invalid', 'Not a JPEG')
          if (b.contentHash !== mf.contentHash) return json(res, 409, { error: 'stale' })
          saveSnapshot(id, mf.contentHash, shot)
          return json(res, 200, { ok: true, bytes: shot.length })
        }
      }
    }
    json(res, 404, { error: 'not_found' })
  }

  async function serveStatic(
    prefix: string,
    dir: string,
    req: IncomingMessage,
    res: ServerResponse,
    fallbackIndex = false,
  ) {
    const rel = safeRelativePath(
      new URL(req.url ?? '/', 'http://x').pathname.slice(prefix.length - 1),
    )
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json',
      '.svg': 'image/svg+xml',
      '.woff2': 'font/woff2',
    }
    const send = async (p: string) => {
      const body = await readFile(join(resolve(dir), ...p.split('/')))
      res.writeHead(200, {
        'content-type': types[extname(p)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      })
      res.end(body)
    }
    try {
      if (!rel) throw new Error('bad path')
      await send(rel)
    } catch {
      if (fallbackIndex)
        await send('index.html').catch(() => json(res, 404, { error: 'not_found' }))
      else json(res, 404, { error: 'not_found' })
    }
  }

  const server = createServer((req, res) => {
    const host = classifyHost(req.headers.host, port)
    if (host.kind === 'reject') {
      res.writeHead(421, { 'content-type': 'text/plain' })
      return void res.end('Misdirected request')
    }
    if (host.kind === 'object') {
      return void serveObject(host.id, req, res, { objectsDir, stubTag: tag, inspectSource }).catch(
        () => {
          if (!res.headersSent) json(res, 500, { error: 'internal' })
        },
      )
    }
    const url = new URL(req.url ?? '/', 'http://x')
    // MCP answers on any loopback name (no redirect: a client may not re-POST after a 308).
    if (url.pathname === '/mcp') {
      if (!isAppOrigin(req.headers.origin, appOrigins))
        return json(res, 403, { error: 'forbidden_origin' })
      return void mcp.node(req as Parameters<typeof mcp.node>[0], res).catch((e) => fail(res, e))
    }
    // One app origin (planning/08 §4): localhost / [::1] redirect to 127.0.0.1.
    if (!req.headers.host?.startsWith('127.0.0.1')) {
      res.writeHead(308, { location: `${appOrigin}${url.pathname}${url.search}` })
      return void res.end()
    }
    if (url.pathname.startsWith('/api/')) {
      if (!isAppOrigin(req.headers.origin, appOrigins))
        return json(res, 403, { error: 'forbidden_origin' })
      return void api(req, res, url).catch((e) => fail(res, e))
    }
    for (const [prefix, dir] of Object.entries(staticDirs)) {
      if (url.pathname.startsWith(prefix)) return void serveStatic(prefix, dir, req, res)
    }
    if (vite) return vite.middlewares(req, res, () => json(res, 404, { error: 'not_found' }))
    if (appDist && existsSync(appDist)) return void serveStatic('/', appDist, req, res, true)
    json(res, 404, { error: 'not_found' })
  })

  server.on('upgrade', (req, socket, head) => {
    const host = classifyHost(req.headers.host, port)
    const url = new URL(req.url ?? '/', 'http://x')
    if (host.kind !== 'app' || url.pathname !== '/ws') return // Vite's HMR socket handles its own path
    if (!isAppOrigin(req.headers.origin, appOrigins)) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws)
      ws.on('close', () => clients.delete(ws))
    })
  })

  await new Promise<void>((ok, failListen) => {
    server.once('error', failListen)
    server.listen(port, '127.0.0.1', () => ok())
  })

  if (viteRoot) {
    const { createServer: createVite } = await import(
      pathToFileURL(require.resolve('vite', { paths: [viteRoot] })).href
    )
    vite = await createVite({
      root: viteRoot,
      configFile: join(viteRoot, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: { server, path: '/__vite_hmr' } },
      appType: 'spa',
    })
  }

  if (thumbsEnabled) thumbs.enqueue(store.view().objects.map((o) => o.id))
  const watcher = watchObjects(store, (e) => log(`watcher: ${(e as Error)?.message ?? e}`))

  return {
    server,
    store,
    session,
    errors,
    appOrigin,
    setWindow(w: AppWindow | null) {
      appWindow = w
    },
    async stop() {
      await watcher.close()
      for (const t of thumbTimers.values()) clearTimeout(t)
      await mcp.close()
      await thumbs.close()
      for (const c of clients) c.terminate()
      await vite?.close()
      appWindow?.close()
      await new Promise<void>((ok) => server.close(() => ok()))
    },
  }
}
