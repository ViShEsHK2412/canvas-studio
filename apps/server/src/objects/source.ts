// Where a picked element on a live screen was written (planning 17 C4). The page sends the frame
// React recorded when the element was created (React 19 `_debugStack`); that frame points at the
// dev server's transformed module, so its source map gives the line in the repo.
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface Frame {
  url: string
  line: number
  column: number
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const DIGIT = new Map([...B64].map((c, i) => [c, i]))

/** One segment of a source map's `mappings`: generated column, source, line, column (0-based). */
type Segment = [number, number, number, number]

/** The segments of one generated line, from the VLQ `mappings` string. */
export function lineSegments(mappings: string, line: number): Segment[] {
  const lines = mappings.split(';')
  let source = 0
  let srcLine = 0
  let srcCol = 0
  for (let l = 0; l < lines.length && l <= line; l++) {
    let col = 0
    const out: Segment[] = []
    for (const seg of (lines[l] ?? '').split(',')) {
      if (!seg) continue
      const v: number[] = []
      let shift = 0
      let value = 0
      for (const ch of seg) {
        const d = DIGIT.get(ch)
        if (d === undefined) return []
        value += (d & 31) << shift
        if (d & 32) shift += 5
        else {
          v.push(value & 1 ? -(value >>> 1) : value >>> 1)
          value = 0
          shift = 0
        }
      }
      col += v[0] ?? 0
      const [, ds = 0, dl = 0, dc = 0] = v
      if (v.length >= 4) {
        source += ds
        srcLine += dl
        srcCol += dc
        out.push([col, source, srcLine, srcCol])
      }
    }
    if (l === line) return out
  }
  return []
}

interface RawMap {
  sources?: string[]
  sourceRoot?: string
  mappings?: string
}

/** The original position of a generated one (1-based line, 1-based column), or null. */
export function originalPosition(
  map: RawMap,
  line: number,
  column: number,
): { source: string; line: number; column: number } | null {
  if (!map.mappings || !map.sources) return null
  const segs = lineSegments(map.mappings, line - 1)
  let best: Segment | undefined
  for (const s of segs) if (s[0] <= column - 1) best = s
  best ??= segs[0]
  if (!best) return null
  const src = map.sources[best[1]]
  if (src === undefined) return null
  return { source: (map.sourceRoot ?? '') + src, line: best[2] + 1, column: best[3] + 1 }
}

/** The map a module's code points at: inline data URL or a file next to it. */
async function mapOf(code: string, moduleUrl: URL): Promise<RawMap | null> {
  const m = /\/\/[#@] ?sourceMappingURL=(\S+)\s*$/.exec(code.trimEnd())
  if (!m) return null
  const ref = m[1] ?? ''
  const inline = /^data:application\/json[^,]*?(;base64)?,(.*)$/.exec(ref)
  try {
    if (inline)
      return JSON.parse(
        inline[1]
          ? Buffer.from(inline[2] ?? '', 'base64').toString('utf8')
          : decodeURIComponent(inline[2] ?? ''),
      )
    const r = await fetch(new URL(ref, moduleUrl), { signal: AbortSignal.timeout(3000) })
    return r.ok ? ((await r.json()) as RawMap) : null
  } catch {
    return null
  }
}

/** A source path from a map as a repo-relative path, or null when it lies outside the repo. */
function repoPath(source: string, moduleUrl: URL, root: string): string | null {
  let abs: string
  if (source.startsWith('file://')) abs = fileURLToPath(source)
  else if (isAbsolute(source) && existsSync(source)) abs = source
  else {
    // A URL path the dev server serves from the repo root (Vite: /src/App.tsx).
    const p = new URL(source, moduleUrl).pathname
    abs = join(root, decodeURIComponent(p))
  }
  const rel = relative(resolve(root), resolve(abs))
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  if (rel.split(sep).includes('node_modules')) return null
  return rel.split(sep).join('/')
}

/**
 * `file:line:column` in the repo for a frame on the live screen, or null. The frame's URL is the
 * live screen's own origin; its path and query are asked of the dev server at `base`.
 */
export async function sourceOf(frame: Frame, base: string, root: string): Promise<string | null> {
  let moduleUrl: URL
  try {
    const u = new URL(frame.url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    moduleUrl = new URL(u.pathname + u.search, base)
  } catch {
    return null
  }
  let code: string
  try {
    const r = await fetch(moduleUrl, { signal: AbortSignal.timeout(3000) })
    if (!r.ok) return null
    code = await r.text()
  } catch {
    return null
  }
  const map = await mapOf(code, moduleUrl)
  const pos = map ? originalPosition(map, frame.line, frame.column) : null
  if (pos) {
    const rel = repoPath(pos.source, moduleUrl, root)
    return rel ? `${rel}:${pos.line}:${pos.column}` : null
  }
  // No map: the served path may be the file itself (plain JS).
  const rel = repoPath(moduleUrl.pathname, moduleUrl, root)
  return rel && existsSync(join(root, rel)) ? `${rel}:${frame.line}:${frame.column}` : null
}

/** React 18's `_debugSource` gives the file itself: kept only when it is in the repo. */
export function fileSource(
  file: string,
  at: { line: number; column: number },
  root: string,
): string | null {
  const rel = relative(resolve(root), resolve(root, file))
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('node_modules'))
    return null
  return existsSync(join(root, rel)) ? `${rel.split(sep).join('/')}:${at.line}:${at.column}` : null
}
