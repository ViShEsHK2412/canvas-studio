// Copy a live screen into a normal object (planning 17 C5): freeze-page.js runs in the live page
// and returns its DOM, the CSS that matches it and the files it uses; this turns that into the
// object's files.
import { readFileSync } from 'node:fs'
import { LIMITS } from '../store/types.ts'

const source = readFileSync(new URL('./freeze-page.js', import.meta.url), 'utf8')
const fn = source.slice(source.indexOf('async (opts) =>'))

export const FREEZE_LIMITS = {
  maxAsset: 5 * 1024 * 1024,
  maxTotal: 40 * 1024 * 1024,
  maxAssets: 150,
}

export function freezeScript() {
  return `(${fn})(${JSON.stringify(FREEZE_LIMITS)})`
}

export interface Frozen {
  files: Record<string, string | Uint8Array>
  /** URLs the copy could not keep (cross-origin, too large, failed). */
  left: string[]
}

/** The page's answer as object files; throws when it isn't one. */
export function frozenFiles(result: unknown): Frozen {
  const r = result as {
    html?: unknown
    css?: unknown
    assets?: Record<string, unknown>
    left?: unknown
  } | null
  if (!r || typeof r.html !== 'string' || typeof r.css !== 'string')
    throw new Error('The live screen could not be read')
  for (const [name, text] of [
    ['index.html', r.html],
    ['styles.css', r.css],
  ] as const)
    if (Buffer.byteLength(text) > LIMITS.fileBytes)
      throw new Error(`The copy's ${name} would be larger than 2 MB`)
  const files: Record<string, string | Uint8Array> = { 'index.html': r.html, 'styles.css': r.css }
  for (const [path, data] of Object.entries(r.assets ?? {}))
    if (typeof data === 'string' && /^assets\/[\w.-]+$/.test(path))
      files[path] = Buffer.from(data, 'base64')
  const left = Array.isArray(r.left) ? r.left.filter((l): l is string => typeof l === 'string') : []
  return { files, left }
}
