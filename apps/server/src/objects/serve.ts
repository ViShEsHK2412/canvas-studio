// Serves one object's folder on its own origin, http://<id>.obj.localhost:<port>/ (planning/05).
// Path rules follow Onlook's artifact protocol (apps/studio/src/main/artifacts/protocol.ts,
// Apache-2.0, commit 056dd93): no "..", no backslashes, no encoded separators, no escaping the
// folder through links. HTML responses get the runtime stub injected; the file on disk never does.
import { createReadStream, realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, sep } from 'node:path'
import { injectStub } from '@canvas/runtime'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
}

/** Hidden from the object's origin: metadata, not part of the page. */
const PRIVATE = new Set(['manifest.json'])

/** Turn a URL path into a safe relative path inside the object, or null. */
export function safeRelativePath(urlPath: string): string | null {
  let decoded: string
  try {
    // Reject encoded separators before decoding so "%2F" / "%5C" can't sneak a path through.
    if (/%2f|%5c|%00/i.test(urlPath)) return null
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes('\\') || decoded.includes('\0')) return null
  const parts = decoded.split('/').filter((p) => p !== '' && p !== '.')
  if (parts.some((p) => p === '..' || /^[a-z]:$/i.test(p))) return null
  if (parts.length === 0) return 'index.html'
  return parts.join('/')
}

export interface ObjectServeOptions {
  objectsDir: string
  /** The full `<script>` tag to inject into HTML. */
  stubTag: () => string
  /** Source of the inspector the stub loads while the canvas picks (served at /__canvas/inspect.js). */
  inspectSource?: () => string
  /** The repo's look (planning 17 B3), served at /__canvas/project.css. */
  projectCss?: (() => Promise<string>) | undefined
}

export async function serveObject(
  id: string,
  req: IncomingMessage,
  res: ServerResponse,
  { objectsDir, stubTag, inspectSource, projectCss }: ObjectServeOptions,
): Promise<void> {
  const send = (status: number, text: string) => {
    res.writeHead(status, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(text)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed')
  const url = new URL(req.url ?? '/', 'http://x')
  // The canvas's own script, never an object file (an object can't have a folder named __canvas).
  if (url.pathname === '/__canvas/inspect.js' && inspectSource) {
    const body = Buffer.from(inspectSource())
    res.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': String(body.length),
      'x-content-type-options': 'nosniff',
    })
    return void res.end(req.method === 'HEAD' ? undefined : body)
  }
  if (url.pathname === '/__canvas/project.css' && projectCss) {
    const body = Buffer.from(await projectCss())
    res.writeHead(200, {
      'content-type': 'text/css; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': String(body.length),
      'x-content-type-options': 'nosniff',
    })
    return void res.end(req.method === 'HEAD' ? undefined : body)
  }
  const rel = safeRelativePath(url.pathname)
  if (!rel || PRIVATE.has(rel)) return send(404, 'Not found')

  const root = join(objectsDir, id)
  let file: string
  try {
    const realRoot = realpathSync(root)
    let candidate = join(realRoot, ...rel.split('/'))
    if (statSync(candidate).isDirectory()) candidate = join(candidate, 'index.html')
    file = realpathSync(candidate)
    if (file !== realRoot && !file.startsWith(realRoot + sep)) return send(404, 'Not found')
    if (!statSync(file).isFile()) return send(404, 'Not found')
  } catch {
    // Browsers ask every origin for a favicon; an object without one is not an error.
    if (rel === 'favicon.ico') return send(204, '')
    return send(404, 'Not found')
  }

  const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
  const headers: Record<string, string> = {
    'content-type': type,
    'cache-control': 'no-store',
    'cross-origin-resource-policy': 'same-site',
    'x-content-type-options': 'nosniff',
  }
  if (type.startsWith('text/html')) {
    const html = injectStub(await readFile(file, 'utf8'), stubTag())
    const body = Buffer.from(html)
    res.writeHead(200, { ...headers, 'content-length': String(body.length) })
    res.end(req.method === 'HEAD' ? undefined : body)
    return
  }
  res.writeHead(200, { ...headers, 'content-length': String(statSync(file).size) })
  if (req.method === 'HEAD') return void res.end()
  createReadStream(file).pipe(res)
}
