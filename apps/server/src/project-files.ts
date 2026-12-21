// The repo's static files for objects, read-only (planning 17 B2): /_project/<path> on an object's
// origin. Only stylesheets, fonts and images, so an untrusted repo can lend its look and nothing
// that runs. Hidden folders (.git, .env, .canvas) and anything outside the repo are refused.
import { readFile, realpath } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { extname, join, sep } from 'node:path'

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
