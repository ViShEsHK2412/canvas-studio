// A live screen's origin passes every request to the repo's dev server (planning 17 C2/C3). HTML
// gets the runtime stub, so comments, pins, links and captures work as on any object; the dev
// server's own sockets (HMR) pass through too. The page keeps the object's origin, so the canvas
// talks to it exactly as it does to a stored object.
import { type IncomingMessage, request, type ServerResponse } from 'node:http'
import { connect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { injectStub } from '@canvas/runtime'

/** Headers that belong to one hop, never passed on. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
])

function target(base: string) {
  const u = new URL(base)
  // "localhost" can resolve to ::1 first while the server listens on 127.0.0.1; the status probe
  // already found which one answers, and its URL names it.
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || 80, origin: u.origin }
}

/** A redirect to the dev server's own address stays on the object's origin. */
export function localLocation(location: string, devOrigin: string): string {
  try {
    const u = new URL(location, devOrigin)
    return u.origin === devOrigin ? `${u.pathname}${u.search}${u.hash}` : location
  } catch {
    return location
  }
}

export async function proxyLive(
  req: IncomingMessage,
  res: ServerResponse,
  base: string,
  stubTag: () => string,
): Promise<void> {
  const t = target(base)
  const headers: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(req.headers))
    if (v !== undefined && !HOP.has(k)) headers[k] = v
  headers.host = `${t.host.includes(':') ? `[${t.host}]` : t.host}:${t.port}`
  // Plain bytes, so the stub can go into HTML.
  headers['accept-encoding'] = 'identity'
  if (headers.origin) headers.origin = t.origin
  if (typeof headers.referer === 'string')
    headers.referer = t.origin + new URL(headers.referer).pathname
  await new Promise<void>((done) => {
    const up = request(
      { host: t.host, port: t.port, method: req.method, path: req.url ?? '/', headers },
      (r) => {
        const out: Record<string, string | string[]> = {}
        for (const [k, v] of Object.entries(r.headers))
          if (v !== undefined && !HOP.has(k)) out[k] = v
        if (typeof out.location === 'string') out.location = localLocation(out.location, t.origin)
        const html = String(r.headers['content-type'] ?? '').startsWith('text/html')
        if (!html || req.method === 'HEAD') {
          res.writeHead(r.statusCode ?? 502, out)
          r.pipe(res)
          r.on('end', done)
          r.on('error', done)
          return
        }
        const chunks: Buffer[] = []
        r.on('data', (c: Buffer) => chunks.push(c))
        r.on('error', done)
        r.on('end', () => {
          const body = Buffer.from(injectStub(Buffer.concat(chunks).toString('utf8'), stubTag()))
          // The page's own policy would refuse the stub: a live screen is the user's own dev build.
          delete out['content-security-policy']
          delete out['content-length']
          out['content-length'] = String(body.length)
          out['cache-control'] = 'no-store'
          res.writeHead(r.statusCode ?? 200, out)
          res.end(body)
          done()
        })
      },
    )
    up.on('error', (e) => {
      if (!res.headersSent) {
        res.writeHead(502, {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        })
        res.end(`The dev server did not answer: ${e.message}`)
      } else res.destroy()
      done()
    })
    req.pipe(up)
  })
}

/** The dev server's sockets (Vite, Next and webpack HMR) pass through as raw bytes. */
export function proxyLiveUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, base: string) {
  const t = target(base)
  const up: Socket = connect(t.port, t.host, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`]
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i] as string
      let v = req.rawHeaders[i + 1] as string
      if (k.toLowerCase() === 'host')
        v = `${t.host.includes(':') ? `[${t.host}]` : t.host}:${t.port}`
      if (k.toLowerCase() === 'origin') v = t.origin
      lines.push(`${k}: ${v}`)
    }
    up.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head.length) up.write(head)
    up.pipe(socket)
    socket.pipe(up)
  })
  const end = () => {
    up.destroy()
    socket.destroy()
  }
  up.on('error', end)
  socket.on('error', end)
  up.on('close', () => socket.destroy())
  socket.on('close', () => up.destroy())
}
