// A repo's style profile (planning 17 B3): which of its stylesheets make the app look like itself,
// and how to turn them into CSS an object can use. Read from the files only: compiling is the
// project server's job, and only for a trusted repo.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type StyleKind = 'tailwind4' | 'tailwind3' | 'css' | 'none'

export interface StyleProfile {
  kind: StyleKind
  /** The Tailwind input file (repo-relative), for tailwind4 and tailwind3. */
  entry: string | null
  /** The repo's global stylesheets, repo-relative with forward slashes, entry first. */
  files: string[]
  /** tailwind.config.* for v3, else null. */
  config: string | null
}

const STYLE_DIRS = ['', 'src', 'app', 'styles', 'src/app', 'src/styles', 'css']
const TW4 = /@import\s+(url\()?\s*["']tailwindcss(\/[^"']*)?["']/
const TW3 = /@tailwind\s+(base|components|utilities)\b/
/** What marks a sheet as the app's own look rather than one component's styles. */
const GLOBAL = /:root\b|@font-face|@theme\b|(^|[\s,}])(html|body)\s*[{,]/
const CONFIG = /^tailwind\.config\.(js|cjs|mjs|ts|cts|mts)$/

const list = (dir: string) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

export function styleProfile(root: string): StyleProfile {
  const sheets: { rel: string; text: string }[] = []
  for (const d of STYLE_DIRS)
    for (const e of list(join(root, d)))
      if (e.isFile() && e.name.endsWith('.css')) {
        const rel = d ? `${d}/${e.name}` : e.name
        try {
          sheets.push({ rel, text: readFileSync(join(root, rel), 'utf8') })
        } catch {}
      }
  const config = list(root).find((e) => e.isFile() && CONFIG.test(e.name))?.name ?? null
  const v4 = sheets.find((s) => TW4.test(s.text))
  const v3 = !v4 && config ? sheets.find((s) => TW3.test(s.text)) : undefined
  const entry = v4 ?? v3
  const globals = sheets.filter((s) => s !== entry && GLOBAL.test(s.text)).map((s) => s.rel)
  const files = entry ? [entry.rel, ...globals] : globals
  return {
    kind: v4 ? 'tailwind4' : v3 ? 'tailwind3' : files.length ? 'css' : 'none',
    entry: entry?.rel ?? null,
    files,
    config: v3 ? config : null,
  }
}

/** Points every relative url() and @import of a sheet at `rel` (repo-relative) to /_project/. */
export function projectUrls(text: string, rel: string): string {
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
  const to = (u: string) => {
    if (/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(u) || u === '') return u
    const parts: string[] = []
    for (const p of `${dir}${u}`.split('/')) {
      if (p === '..') {
        if (!parts.length) return u
        parts.pop()
      } else if (p !== '.') parts.push(p)
    }
    return `/_project/${parts.join('/')}`
  }
  return text
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (_m, q, u) => `url(${q}${to(u.trim())}${q})`)
    .replace(/@import\s+(["'])([^"']+)\1/g, (_m, q, u) => `@import ${q}${to(u)}${q}`)
}

/**
 * The CSS safe mode can serve without running anything: Tailwind's own lines dropped, `@theme`
 * read as `:root` so its variables and fonts still apply, and every url() and @import pointed at
 * the read-only /_project/ route. `rel` is the sheet's repo-relative path.
 */
export function staticCss(text: string, rel: string): string {
  return projectUrls(
    text
      .replace(/@import\s+(url\()?\s*["']tailwindcss[^"']*["']\s*\)?[^;]*;/g, '')
      .replace(/@tailwind\s+\w+\s*;/g, '')
      .replace(/@(plugin|config|source|custom-variant|variant|utility)\b[^;{]*;/g, '')
      .replace(/@theme(\s+(inline|static|reference))*\s*\{/g, ':root {'),
    rel,
  )
}
