// The repo's components (plan 17 B5), so an agent building a variant knows what already exists.
// Read from Storybook's built components manifest when there is one, else from the repo's
// *.stories.* files, else from a scan of its component folders. Only reads files, never runs
// repo code, so it works for repos that aren't trusted too.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative } from 'node:path'

export interface RepoComponent {
  name: string
  /** Repo-relative, forward slashes. */
  path: string
  props?: string[]
  /** Storybook's title, e.g. "Forms/Button". */
  title?: string
  stories?: string[]
}

export interface ComponentList {
  source: string
  components: RepoComponent[]
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  'storybook-static',
  'target',
])
const COMPONENT_DIR = /^(?:components?|ui|primitives|design-system)$/i
const SOURCE = /\.(?:tsx|jsx|vue|svelte)$/
const STORIES = /\.stories\.(?:tsx|ts|jsx|js|mjs|svelte|vue)$/
const NOT_COMPONENT = /\.(?:stories|test|spec)\.[^.]+$|\.d\.ts$/
const RESOLVE_EXT = ['', '.tsx', '.ts', '.jsx', '.js', '.vue', '.svelte']
const MANIFESTS = [
  'storybook-static/manifests/components.json',
  'build/storybook/manifests/components.json',
]
const MAX_ENTRIES = 8000
const MAX_DEPTH = 8
const MAX_BYTES = 300_000
const MAX_COMPONENTS = 400
const MAX_PROPS = 16
const MAX_STORIES = 8

const slash = (p: string) => p.replace(/\\/g, '/')
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Splits a type or object body at its top level, on `;`, `,` and new lines. */
function topLevel(body: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string
    if (quote) {
      cur += c
      if (c === quote && body[i - 1] !== '\\') quote = ''
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    else if ('{[(<'.includes(c)) depth++
    else if ('}])>'.includes(c) && !(c === '>' && body[i - 1] === '='))
      depth = Math.max(0, depth - 1)
    if (depth === 0 && (c === ';' || c === ',' || c === '\n')) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
    .map((s) =>
      s
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
}

/** The text between the brace at `open` and its match. */
function braced(src: string, open: number): string | undefined {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i)
  }
  return undefined
}

/** `name?: type` for each member of a TS object type. */
function members(body: string): string[] {
  const out: string[] = []
  for (const part of topLevel(body)) {
    const m = /^(?:readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:\s*(.+)$/.exec(part)
    if (m) out.push(`${m[1]}${m[2] ?? ''}: ${clip(m[3] as string, 60)}`)
  }
  return out
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A named type's members, from `interface T {…}` or `type T = {…}` in the file. */
function typeMembers(src: string, type: string): string[] | undefined {
  const re = new RegExp(`(?:interface\\s+${esc(type)}\\b[^{]*|type\\s+${esc(type)}\\s*=[^{;]*?)\\{`)
  const m = re.exec(src)
  if (!m) return undefined
  const body = braced(src, m.index + m[0].length - 1)
  return body === undefined ? undefined : members(body)
}

/** A React component's props: its props type, else its destructured parameters. */
function reactProps(src: string, name: string): string[] | undefined {
  const n = esc(name)
  const decl = new RegExp(
    `(?:function\\s+${n}\\s*(?:<[^>]*>)?\\s*\\(|(?:const|let)\\s+${n}\\s*(?::\\s*([\\w.]+)\\s*<\\s*(\\w+)[^=]*)?=\\s*(?:[\\w.]+\\(\\s*)*(?:function\\s*\\w*\\s*)?\\()`,
  ).exec(src)
  const candidates: string[] = []
  if (decl?.[2]) candidates.push(decl[2])
  let params: string | undefined
  if (decl) {
    const start = decl.index + decl[0].length
    let depth = 1
    let i = start
    for (; i < src.length && depth; i++) {
      if (src[i] === '(') depth++
      else if (src[i] === ')') depth--
    }
    params = src.slice(start, i - 1)
    const typed = /\}\s*:\s*([A-Z][\w]*)/.exec(params) ?? /^\s*\w+\s*:\s*([A-Z][\w]*)/.exec(params)
    if (typed?.[1]) candidates.push(typed[1])
  }
  candidates.push(`${name}Props`, 'Props')
  for (const t of candidates) {
    const got = typeMembers(src, t)
    if (got?.length) return got
  }
  const open = params?.indexOf('{') ?? -1
  if (params && open >= 0 && !params.slice(0, open).trim()) {
    const body = braced(params, open)
    if (body)
      return topLevel(body)
        .filter((p) => !p.startsWith('...'))
        .map((p) => /^([A-Za-z_$][\w$]*)/.exec(p)?.[1])
        .filter((p): p is string => !!p)
  }
  return undefined
}

function vueProps(src: string): string[] | undefined {
  const typed = /defineProps\s*<\s*\{/.exec(src)
  if (typed) {
    const body = braced(src, typed.index + typed[0].length - 1)
    if (body) return members(body)
  }
  const named = /defineProps\s*<\s*([A-Z]\w*)\s*>/.exec(src)
  if (named?.[1]) return typeMembers(src, named[1])
  const obj = /(?:defineProps\s*\(\s*|\bprops\s*:\s*)\{/.exec(src)
  if (obj) {
    const body = braced(src, obj.index + obj[0].length - 1)
    if (body)
      return topLevel(body)
        .map((p) => /^['"]?([A-Za-z_$][\w$-]*)['"]?\s*:/.exec(p)?.[1])
        .filter((p): p is string => !!p)
  }
  const arr = /defineProps\s*\(\s*\[([^\]]*)\]/.exec(src)
  if (arr?.[1]) return [...arr[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1] as string)
  return undefined
}

function svelteProps(src: string): string[] | undefined {
  const runes = /let\s*\{/.exec(src)
  if (runes && /\}\s*(?::[^=]+)?=\s*\$props\(\)/.test(src.slice(runes.index))) {
    const body = braced(src, runes.index + runes[0].length - 1)
    if (body)
      return topLevel(body)
        .map((p) => /^([A-Za-z_$][\w$]*)/.exec(p)?.[1])
        .filter((p): p is string => !!p)
  }
  const lets = [...src.matchAll(/export\s+let\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1] as string)
  return lets.length ? lets : undefined
}

/** The components a source file defines: exported PascalCase functions and consts, or the file itself. */
function componentsIn(src: string, file: string): { name: string; props?: string[] }[] {
  const base =
    file
      .split('/')
      .pop()
      ?.replace(/\.[^.]+$/, '') ?? file
  if (file.endsWith('.vue') || file.endsWith('.svelte')) {
    const props = file.endsWith('.vue') ? vueProps(src) : svelteProps(src)
    return [{ name: base, ...(props?.length ? { props: props.slice(0, MAX_PROPS) } : {}) }]
  }
  const names = new Set<string>()
  for (const m of src.matchAll(
    /export\s+(?:default\s+)?(?:async\s+)?(?:function\s+([A-Z][\w$]*)|(?:const|let)\s+([A-Z][\w$]*))/g,
  ))
    names.add((m[1] ?? m[2]) as string)
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g))
    for (const part of (m[1] as string).split(',')) {
      const n = /(?:\bas\s+)?([A-Z][\w$]*)\s*$/.exec(part.trim())?.[1]
      if (
        n &&
        new RegExp(`(?:function|const|let)\\s+${esc(part.trim().split(/\s+/)[0] ?? '')}\\b`).test(
          src,
        )
      )
        names.add(n)
    }
  return [...names].map((name) => {
    const props = reactProps(src, name)
    return { name, ...(props?.length ? { props: props.slice(0, MAX_PROPS) } : {}) }
  })
}

export class ProjectComponents {
  private readonly root: string
  private readonly throttleMs: number
  private checked = 0
  private list: ComponentList | undefined
  private readonly parsed = new Map<string, { key: string; value: unknown }>()

  constructor(o: { root: string; throttleMs?: number }) {
    this.root = o.root
    this.throttleMs = o.throttleMs ?? 10_000
  }

  /** The components now, looked at again at most every few seconds. */
  current(): ComponentList | undefined {
    const t = Date.now()
    if (this.checked && t - this.checked < this.throttleMs) return this.list
    this.checked = t
    this.list = this.fromManifest() ?? this.fromStories() ?? this.fromScan()
    return this.list
  }

  /** A file's parse, kept until the file changes. */
  private cached<T>(rel: string, parse: (text: string) => T): T | undefined {
    const path = join(this.root, rel)
    try {
      const s = statSync(path)
      if (s.size > MAX_BYTES) return undefined
      const key = `${s.mtimeMs}:${s.size}`
      const hit = this.parsed.get(rel)
      if (hit?.key === key) return hit.value as T
      const value = parse(readFileSync(path, 'utf8'))
      this.parsed.set(rel, { key, value })
      return value
    } catch {
      return undefined
    }
  }

  private rel(p: string) {
    const abs = isAbsolute(p) ? p : join(this.root, p)
    const r = slash(relative(this.root, abs))
    return r.startsWith('..') ? slash(p) : r
  }

  private fromManifest(): ComponentList | undefined {
    for (const m of MANIFESTS) {
      if (!existsSync(join(this.root, m))) continue
      const list = this.cached(m, (text) => {
        const json = JSON.parse(text) as { components?: Record<string, ManifestEntry> }
        if (!json.components || typeof json.components !== 'object') return undefined
        return Object.values(json.components).map((c): RepoComponent => {
          const doc = c.reactDocgen
          const props = Object.entries(doc?.props ?? {}).map(
            ([k, p]) =>
              `${k}${p.required ? '' : '?'}: ${clip(p.tsType?.raw ?? p.tsType?.name ?? p.type?.name ?? 'unknown', 60)}`,
          )
          const stories = (c.stories ?? []).map((s) => s.name).filter(Boolean)
          return {
            name: doc?.displayName ?? doc?.exportName ?? c.name ?? c.id ?? '?',
            path: this.rel(doc?.definedInFile ?? c.path ?? ''),
            ...(props.length ? { props: props.slice(0, MAX_PROPS) } : {}),
            ...(c.name && c.name !== doc?.displayName ? { title: c.name } : {}),
            ...(stories.length ? { stories: stories.slice(0, MAX_STORIES) } : {}),
          }
        })
      })
      if (list?.length)
        return { source: `Storybook manifest (${m})`, components: list.slice(0, MAX_COMPONENTS) }
    }
    return undefined
  }

  /** Every file under the root, skipping dependencies, builds and dot folders. */
  private walk(keep: (rel: string) => boolean): string[] {
    const out: string[] = []
    let seen = 0
    const look = (dir: string, depth: number) => {
      let names: string[]
      try {
        names = readdirSync(join(this.root, dir))
      } catch {
        return
      }
      for (const n of names.sort()) {
        if (++seen > MAX_ENTRIES) return
        if (n.startsWith('.') || SKIP_DIRS.has(n)) continue
        const rel = dir ? `${dir}/${n}` : n
        if (/\.[a-z]+$/i.test(n)) {
          if (keep(rel)) out.push(rel)
        } else if (depth > 0)
          try {
            if (statSync(join(this.root, rel)).isDirectory()) look(rel, depth - 1)
          } catch {}
      }
    }
    look('', MAX_DEPTH)
    return out
  }

  private fromStories(): ComponentList | undefined {
    if (!existsSync(join(this.root, '.storybook'))) return undefined
    const files = this.walk((f) => STORIES.test(f))
    if (!files.length) return undefined
    const out: RepoComponent[] = []
    for (const f of files) {
      const story = this.cached(f, (src) => {
        const component = /\bcomponent\s*:\s*([A-Z][\w$]*)/.exec(src)?.[1]
        const title = /\btitle\s*:\s*['"`]([^'"`]+)['"`]/.exec(src)?.[1]
        const stories = [...src.matchAll(/export\s+const\s+([A-Z][\w$]*)/g)].map(
          (m) => m[1] as string,
        )
        let from: string | undefined
        if (component)
          from = new RegExp(
            `import\\s+(?:${esc(component)}\\b[^;]*?|[^;]*?\\{[^}]*\\b${esc(component)}\\b[^}]*\\}[^;]*?)from\\s*['"]([^'"]+)['"]`,
          ).exec(src)?.[1]
        return { component, title, stories, from }
      })
      if (!story?.component) continue
      const path = story.from?.startsWith('.') ? this.resolve(dirname(f), story.from) : undefined
      const props = path
        ? this.cached(
            path,
            (src) => componentsIn(src, path).find((c) => c.name === story.component)?.props,
          )
        : undefined
      out.push({
        name: story.component,
        path: path ?? f,
        ...(props?.length ? { props } : {}),
        ...(story.title ? { title: story.title } : {}),
        ...(story.stories.length ? { stories: story.stories.slice(0, MAX_STORIES) } : {}),
      })
      if (out.length >= MAX_COMPONENTS) break
    }
    return out.length
      ? { source: `Storybook stories (${files.length} files)`, components: out }
      : undefined
  }

  private resolve(dir: string, spec: string): string | undefined {
    const base = slash(join(dir, spec))
    for (const c of [
      ...RESOLVE_EXT.map((e) => base + e),
      ...RESOLVE_EXT.slice(1).map((e) => `${base}/index${e}`),
    ])
      try {
        if (statSync(join(this.root, c)).isFile()) return c
      } catch {}
    return undefined
  }

  private fromScan(): ComponentList | undefined {
    const files = this.walk(
      (f) =>
        SOURCE.test(f) &&
        !NOT_COMPONENT.test(f) &&
        f
          .split('/')
          .slice(0, -1)
          .some((d) => COMPONENT_DIR.test(d)),
    )
    const out: RepoComponent[] = []
    for (const f of files) {
      for (const c of this.cached(f, (src) => componentsIn(src, f)) ?? []) {
        out.push({ name: c.name, path: f, ...(c.props ? { props: c.props } : {}) })
        if (out.length >= MAX_COMPONENTS) break
      }
      if (out.length >= MAX_COMPONENTS) break
    }
    return out.length
      ? { source: `scan of ${files.length} files in component folders`, components: out }
      : undefined
  }
}

interface ManifestEntry {
  id?: string
  name?: string
  path?: string
  stories?: { name: string }[]
  reactDocgen?: {
    displayName?: string
    exportName?: string
    definedInFile?: string
    props?: Record<
      string,
      { required?: boolean; tsType?: { name?: string; raw?: string }; type?: { name?: string } }
    >
  }
}
