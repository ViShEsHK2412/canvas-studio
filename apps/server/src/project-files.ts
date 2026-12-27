// The repo's static files for objects, read-only (planning 17 B2): /_project/<path> on an object's
// origin. Only stylesheets, fonts and images, so an untrusted repo can lend its look and nothing
// that runs. Hidden folders (.git, .env, .canvas) and anything outside the repo are refused.
import { readFile, realpath, stat } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { extname, join, sep } from 'node:path'
import { injectStub } from '@canvas/runtime'

export const PROJECT_PREFIX = '/_project/'

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

/** The repo-relative path a /_project/ address names, or null when it may not be served. */
export function projectPath(pathname: string): string | null {
  let rel: string
  try {
    rel = decodeURIComponent(pathname.slice(PROJECT_PREFIX.length))
  } catch {
    return null
  }
  const parts = rel.split(/[\\/]+/)
  if (!rel || parts.some((p) => !p || p.startsWith('.') || p.includes(':'))) return null
  if (!TYPES[extname(rel).toLowerCase()]) return null
  return parts.join('/')
}

export async function serveProjectFile(
  root: string,
  pathname: string,
  method: string | undefined,
  res: ServerResponse,
) {
  const no = (status: number) => {
    res.writeHead(status, { 'content-type': 'text/plain' })
    res.end(status === 405 ? 'Read only' : 'Not found')
  }
  if (method !== 'GET' && method !== 'HEAD') return no(405)
  const rel = projectPath(pathname)
  if (!rel) return no(404)
  try {
    // Through links too: the real file must still be inside the repo.
    const base = await realpath(root)
    const file = await realpath(join(base, ...rel.split('/')))
    if (!file.startsWith(base + sep)) return no(404)
    const body = await readFile(file)
    res.writeHead(200, {
      'content-type': TYPES[extname(rel).toLowerCase()] as string,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    })
    res.end(method === 'HEAD' ? undefined : body)
  } catch {
    no(404)
  }
}

/** A plain HTML repo's own pages too (planning 17 C3): what a static site is made of. */
const PAGE_TYPES: Record<string, string> = {
  ...TYPES,
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

/** The repo-relative file a static site's address names ("/" and folders are their index.html),
 * or null when it may not be served. */
export function sitePath(pathname: string): string | null {
  let rel: string
  try {
    rel = decodeURIComponent(pathname).replace(/^\/+/, '')
  } catch {
    return null
  }
  if (!rel || rel.endsWith('/')) rel += 'index.html'
  const parts = rel.split(/[\\/]+/)
  if (parts.some((p) => !p || p.startsWith('.') || p.includes(':'))) return null
  if (!PAGE_TYPES[extname(rel).toLowerCase()]) return null
  return parts.join('/')
}

/** A live screen of a plain HTML repo: its files from the repo, its pages with the canvas stub. A
 * folder without the trailing slash is its index.html. Only for a trusted repo: its scripts run. */
export async function serveSiteFile(
  root: string,
  pathname: string,
  method: string | undefined,
  res: ServerResponse,
  stubTag: () => string,
) {
  const no = (status: number) => {
    res.writeHead(status, { 'content-type': 'text/plain' })
    res.end(status === 405 ? 'Read only' : 'Not found')
  }
  if (method !== 'GET' && method !== 'HEAD') return no(405)
  const asked = extname(pathname) ? pathname : `${pathname.replace(/\/$/, '')}/`
  const rel = sitePath(asked)
  if (!rel) return no(404)
  try {
    const base = await realpath(root)
    const file = await realpath(join(base, ...rel.split('/')))
    if (!file.startsWith(base + sep) || !(await stat(file)).isFile()) return no(404)
    const type = PAGE_TYPES[extname(rel).toLowerCase()] as string
    const raw = await readFile(file)
    const body = type.startsWith('text/html')
      ? Buffer.from(injectStub(raw.toString('utf8'), stubTag()))
      : raw
    res.writeHead(200, {
      'content-type': type,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    })
    res.end(method === 'HEAD' ? undefined : body)
  } catch {
    no(404)
  }
}
