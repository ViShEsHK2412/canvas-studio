// get_object outline and inspect (planning 18b step 4): what an agent needs to find its way in an
// object without reading every file or taking a picture.
import { readFileSync } from 'node:fs'
import postcss, { type AtRule, type Container } from 'postcss'

/** Every style rule in a stylesheet as [selector, line]; at-rule context is prefixed ("@media (…) .card"). */
export function cssOutline(css: string): [string, number][] | { error: string } {
  let root: postcss.Root
  try {
    root = postcss.parse(css)
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0] ?? 'does not parse' }
  }
  const out: [string, number][] = []
  const walk = (node: Container, at: string) => {
    for (const child of node.nodes ?? []) {
      if (child.type === 'rule')
        out.push([`${at}${child.selector.replace(/\s+/g, ' ')}`, child.source?.start?.line ?? 0])
      else if (child.type === 'atrule') {
        const a = child as AtRule
        if (a.nodes) walk(a, `${at}@${a.name} ${a.params} `)
      }
    }
  }
  walk(root, '')
  return out
}

const pageSource = readFileSync(new URL('./inspect-page.js', import.meta.url), 'utf8')
const pageFn = pageSource.slice(pageSource.indexOf('(opts) =>'))

/** The script `inspect` evaluates in the object's page. */
export function inspectScript(opts: {
  selectors?: string[] | undefined
  depth?: number | undefined
  maxBytes?: number
}): string {
  return `(${pageFn})(${JSON.stringify(opts)})`
}

interface Decl {
  prop: string
  value: string
  important: boolean
}

/** The declarations of the rule that starts at `line` in a CSS file, or in an HTML file's <style>. */
function declsAt(files: Record<string, string>, file: string, line: number): Decl[] | null {
  const text = files[file]
  if (text === undefined) return null
  const blocks: [string, number][] = file.endsWith('.css')
    ? [[text, 0]]
    : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => {
        const start = (m.index ?? 0) + m[0].indexOf('>') + 1
        return [m[1] ?? '', text.slice(0, start).split('\n').length - 1]
      })
  for (const [css, offset] of blocks) {
    let root: postcss.Root
    try {
      root = postcss.parse(css)
    } catch {
      continue
    }
    let found: Decl[] | null = null
    root.walkRules((r) => {
      if (found || (r.source?.start?.line ?? 0) + offset !== line) return
      found = (r.nodes ?? [])
        .filter((n) => n.type === 'decl')
        .map((d) => ({ prop: d.prop, value: d.value, important: !!d.important }))
    })
    if (found) return found
  }
  return null
}

/** Whether a later declaration of `later` replaces `earlier` (padding replaces padding-top). */
const covers = (later: string, earlier: string) =>
  later === earlier ||
  (!later.startsWith('--') &&
    earlier.startsWith(`${later}-`) &&
    !(later === 'border' && earlier.endsWith('radius')))

const MAX_DECLS = 20

/**
 * The picked element's rules as Chrome DevTools shows them: each declaration, marked [overloaded]
 * when a later rule (rules come most important last) or a later line in the same rule replaces it.
 * Rules for a state (:hover) only apply in that state, so they neither override nor get overridden.
 */
export function cascadeView<R extends { file: string; line: number; state?: string }>(
  files: Record<string, string>,
  rules: R[],
): (R & { decls?: string[] })[] {
  const all = rules.map((r) => declsAt(files, r.file, r.line))
  const beaten = (i: number, k: number, x: Decl) =>
    rules.some((r2, j) => {
      if (r2.state || rules[i]?.state) return false
      const d = all[j] ?? []
      return d.some((y, m) => {
        if (!covers(y.prop, x.prop)) return false
        if (j === i) return m > k && (y.important || !x.important)
        if (j > i) return y.important || !x.important
        return y.important && !x.important
      })
    })
  return rules.map((r, i) => {
    const d = all[i]
    if (!d) return r
    const decls = d
      .slice(0, MAX_DECLS)
      .map(
        (x, k) =>
          `${x.prop}: ${x.value}${x.important ? ' !important' : ''}${beaten(i, k, x) ? ' [overloaded]' : ''}`,
      )
    if (d.length > MAX_DECLS) decls.push(`+${d.length - MAX_DECLS} more`)
    return { ...r, decls }
  })
}
