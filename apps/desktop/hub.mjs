// The hub (planning 17 A3): one fixed local address every agent can reach, whatever repo it runs in.
// It finds the project a folder belongs to, starts that project's server when it isn't running (with
// no window), and passes requests through to it:
//   GET  /api/health                    is the app running (no token needed)
//   POST /api/resolve {dir, start}      the project a folder belongs to
//   ANY  /p/<id>/<path>                 that project's server, e.g. /p/<id>/mcp
//   POST /hooks/<agent>/<mode>          a hook that runs on every tool call (pre, guard), answered
//                                       here: an HTTP hook costs no process start (planning 17 A5)
// Only programs of this user get in: every route but health needs the token in ~/.canvas-studio, the
// Host must be this machine (DNS rebinding) and a browser page (any Origin header) is refused.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { isAbsolute, join } from 'node:path'
import { projectRoot, Registry, readCanvasFile } from '@canvas/projects'

export const HUB_PORT = 4317
const TOKEN_FILE = 'hub-token'

/** The per-user token, made once. Anything that can read the user's home can call the hub. */
export function hubToken(home) {
  const file = join(home, TOKEN_FILE)
  if (existsSync(file)) {
    const t = readFileSync(file, 'utf8').trim()
    if (t.length >= 32) return t
  }
  mkdirSync(home, { recursive: true })
  const t = randomBytes(32).toString('hex')
  writeFileSync(file, `${t}\n`, { mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {}
  return t
}

/**
 * The project a folder belongs to, or null when it has no canvas (`canvas open` makes one).
 * @param {string} dir
 * @param {Registry} registry
 */
export function resolveProject(dir, registry) {
  const root = projectRoot(dir)
  const file = readCanvasFile(root)
  if (!file) return null
  // A canvas the registry has never seen (a new machine, a cleared home) gets a port now.
  return registry.byRoot(root) ?? registry.ensure(root)
}

const send = (res, status, body) => {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

const readJson = (req, limit = 64 * 1024) =>
  new Promise((ok, fail) => {
    let size = 0
    const parts = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        fail(new Error('too large'))
        req.destroy()
      } else parts.push(c)
    })
    req.on('end', () => {
      try {
        ok(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {})
      } catch (e) {
        fail(e)
      }
    })
    req.on('error', fail)
  })

/**
 * @param {{
 *   port?: number,
 *   token: string,
 *   registry: Registry,
 *   open: (project: { id: string, root: string, port: number, name: string }) => Promise<{ port: number }>,
 *   status: (id: string) => { running: boolean, window: boolean },
 *   touch?: (id: string) => void,
 *   hook?: (agent: string, mode: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>,
 *   log?: (m: string) => void,
 * }} opts
 *   open starts the project's server with no window when it isn't running, resolving once it serves.
 */
export function startHub({
  port = HUB_PORT,
  token,
  registry,
  open,
  status,
  touch,
  hook,
  log = () => {},
}) {
  const want = Buffer.from(token)
  /** Set once listening: the port may be 0 (any free one) until then. */
  let hosts = new Set()
  const authorized = (req) => {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')
    if (!m) return false
    const got = Buffer.from(m[1])
    return got.length === want.length && timingSafeEqual(got, want)
  }
  const info = (p) => ({ id: p.id, name: p.name, root: p.root, port: p.port, ...status(p.id) })

  const server = http.createServer(async (req, res) => {
    try {
      if (!hosts.has(req.headers.host ?? '')) return send(res, 403, { error: 'wrong host' })
      if (req.headers.origin !== undefined) return send(res, 403, { error: 'no browser pages' })
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/api/health' && req.method === 'GET')
        return send(res, 200, { ok: true, app: 'canvas-studio' })
      if (!authorized(req)) return send(res, 401, { error: 'token needed' })

      if (url.pathname === '/api/resolve' && req.method === 'POST') {
        const body = await readJson(req)
        // A relative folder would resolve against the hub's own folder, which can be any repo.
        if (typeof body.dir !== 'string' || !isAbsolute(body.dir))
          return send(res, 400, { error: 'dir must be a full path' })
        const p = resolveProject(body.dir, registry)
        if (!p)
          return send(res, 404, {
            error: 'no canvas',
            hint: `No canvas for ${body.dir}. Run "canvas open" in that folder to make one.`,
          })
        if (body.start === true) await open(p)
        return send(res, 200, { project: info(p) })
      }

      const h = /^\/hooks\/(claude|codex|copilot|cursor)\/(pre|guard)$/.exec(url.pathname)
      if (h && hook && req.method === 'POST') {
        // A Write hook carries the whole file it writes.
        const input = await readJson(req, 16 * 1024 * 1024)
        return send(res, 200, await hook(h[1], h[2], input))
      }

      const m = /^\/p\/([0-9a-f]{6,40})(\/.*)?$/.exec(url.pathname)
      if (m) {
        const p = registry.get(m[1])
        if (!p) return send(res, 404, { error: 'unknown project' })
        const { port: target } = await open(p)
        touch?.(p.id)
        return pass(req, res, target, `${m[2] ?? '/'}${url.search}`)
      }
      send(res, 404, { error: 'not found' })
    } catch (e) {
      log(`hub: ${e?.message ?? e}`)
      if (!res.headersSent) send(res, 500, { error: String(e?.message ?? e) })
      else res.destroy()
    }
  })

  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail)
      const bound = /** @type {import('node:net').AddressInfo} */ (server.address()).port
      hosts = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`])
      ok({
        port: bound,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

/** Streams a request through to a project's server and its answer back (SSE included). */
function pass(req, res, port, path) {
  const headers = { ...req.headers, host: `127.0.0.1:${port}` }
  delete headers.authorization
  const up = http.request(
    { host: '127.0.0.1', port, method: req.method, path, headers },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    },
  )
  up.on('error', (e) => {
    if (!res.headersSent) send(res, 502, { error: `project not answering: ${e.message}` })
    else res.destroy()
  })
  res.on('close', () => up.destroy())
  req.pipe(up)
}
