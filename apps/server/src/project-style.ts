// The repo's look for objects (planning 17 B3), served at /__canvas/project.css on object origins.
// Safe mode: the repo's own sheets as written, Tailwind lines dropped, nothing run. Trusted: the
// entry compiled with the repo's own Tailwind against the classes objects use (`.canvas` ignores
// itself in git, so the repo's build never sees them). Trusted but no compiler installed, or it
// fails: ours, with plugins and configs skipped, marked approximate.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { projectUrls, type StyleProfile, staticCss, styleProfile } from '@canvas/projects'

export type StyleMode = 'none' | 'static' | 'compiled' | 'approximate'

export interface StyleResult {
  css: string
  mode: StyleMode
  /** How long the last build took, ms. */
  ms: number
  error?: string | undefined
}

const TEXT = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.jsx', '.tsx', '.ts', '.svg'])
const MAX_FILE = 1_000_000
/** Class-like pieces of an object's files. Tailwind skips the ones that aren't classes. */
const tokensOf = (text: string) =>
  text.split(/[\s"'`<>]+/).filter((t) => t.length > 1 && t.length < 200)

type V4 = { build(candidates: string[]): string }

export interface StyleOptions {
  root: string
  objectsDir: string
  trusted: () => boolean
  /** Our own tailwindcss folder (index.css and friends), for the approximate build. */
  ourTailwind?: string | undefined
}

export class ProjectStyle {
  /** Repo code (its Tailwind, its plugins) was loaded into this process: undoing trust restarts it. */
  loadedRepoCode = false
  private tokens = new Map<string, string[]>()
  private all: string[] | null = null
  private gen = 0
  private profile: StyleProfile | null = null
  private stamp = ''
  private deps = new Set<string>()
  private v4: { stamp: string; compiler: V4; mode: StyleMode; error?: string | undefined } | null =
    null
  private last: { key: string; result: StyleResult } | null = null

  private readonly o: StyleOptions

  constructor(o: StyleOptions) {
    this.o = o
  }

  /** An object changed (or every object, with no id). */
  touch(id?: string): void {
    if (id) this.tokens.delete(id)
    else this.tokens.clear()
    this.all = null
  }

  /** Trust changed: forget every build. */
  reset(): void {
    this.v4 = null
    this.last = null
  }

  /** The repo's style profile as last read. */
  current(): StyleProfile {
    this.refresh()
    return this.profile as StyleProfile
  }

  async css(): Promise<StyleResult> {
    this.refresh()
    const p = this.profile as StyleProfile
    const trusted = this.o.trusted()
    const compiles = trusted && (p.kind === 'tailwind4' || p.kind === 'tailwind3')
    const candidates = compiles ? this.candidates() : []
    const key = `${trusted}|${this.stamp}|${compiles ? this.gen : 0}`
    if (this.last?.key === key) return this.last.result
    const t0 = performance.now()
    let result: StyleResult
    if (p.kind === 'none') result = { css: '', mode: 'none', ms: 0 }
    else if (!compiles) result = { css: this.statics(p.files), mode: 'static', ms: 0 }
    else if (p.kind === 'tailwind4') result = await this.tailwind4(p, candidates)
    else result = await this.tailwind3(p, candidates)
    result.ms = Math.round((performance.now() - t0) * 10) / 10
    this.last = { key, result }
    return result
  }

  // --- reading ---------------------------------------------------------------------------------

  /** Re-reads the profile when a style file, the config or a style folder changed. */
  private refresh(): void {
    const stamp = this.stampNow()
    if (this.profile && stamp === this.stamp) return
    this.profile = styleProfile(this.o.root)
    this.stamp = this.stampNow()
    this.v4 = null
  }

  private stampNow(): string {
    const { root } = this.o
    const mtime = (f: string) => {
      try {
        return statSync(f).mtimeMs
      } catch {
        return 0
      }
    }
    const files = this.profile
      ? [...this.profile.files, this.profile.config ?? ''].filter(Boolean).map((f) => join(root, f))
      : []
    const dirs = ['', 'src', 'app', 'styles', 'src/app', 'src/styles', 'css'].map((d) =>
      join(root, d),
    )
    return [...dirs, ...files, ...this.deps].map((f) => `${f}:${mtime(f)}`).join('|')
  }

  private candidates(): string[] {
    if (this.all) return this.all
    let ids: string[] = []
    try {
      ids = readdirSync(this.o.objectsDir)
    } catch {}
    const set = new Set<string>()
    for (const id of ids) {
      let list = this.tokens.get(id)
      if (!list) {
        list = [...new Set(this.objectTokens(join(this.o.objectsDir, id)))]
        this.tokens.set(id, list)
      }
      for (const t of list) set.add(t)
    }
    this.all = [...set].sort()
    this.gen++
    return this.all
  }

  private objectTokens(dir: string, depth = 0): string[] {
    const out: string[] = []
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return out
    }
    for (const e of entries) {
      const f = join(dir, e.name)
      if (e.isDirectory() && depth < 3 && !e.name.startsWith('.'))
        out.push(...this.objectTokens(f, depth + 1))
      else if (
        e.isFile() &&
        TEXT.has(extname(e.name).toLowerCase()) &&
        e.name !== 'manifest.json'
      ) {
        try {
          if (statSync(f).size <= MAX_FILE) out.push(...tokensOf(readFileSync(f, 'utf8')))
        } catch {}
      }
    }
    return out
  }

  private read(rel: string): string {
    try {
      return readFileSync(join(this.o.root, rel), 'utf8')
    } catch {
      return ''
    }
  }

  private statics(files: string[]): string {
    return files.map((rel) => `/* ${rel} */\n${staticCss(this.read(rel), rel)}`).join('\n')
  }

  /** The repo's other global sheets, the ones the entry didn't pull in itself. */
  private extras(p: StyleProfile): string {
    const rest = p.files.filter((f) => f !== p.entry && !this.deps.has(join(this.o.root, f)))
    return rest.length ? `\n${this.statics(rest)}` : ''
  }

  // --- Tailwind v4 ----------------------------------------------------------------------------

  private async tailwind4(p: StyleProfile, candidates: string[]): Promise<StyleResult> {
    const entry = p.entry as string
    try {
      if (!this.v4 || this.v4.stamp !== this.stamp) {
        const built = await this.compile4(entry)
        // The files the entry pulled in are part of the stamp from now on.
        this.stamp = this.stampNow()
        this.v4 = { stamp: this.stamp, ...built }
      }
      const v = this.v4
      const css = projectUrls(v.compiler.build(candidates), entry)
      const note = v.mode === 'approximate' ? `/* approximate: ${v.error} */\n` : ''
      return { css: note + css + this.extras(p), mode: v.mode, ms: 0, error: v.error }
    } catch (e) {
      const error = (e as Error).message
      return { css: this.statics(p.files), mode: 'static', ms: 0, error }
    }
  }

  private async compile4(
    entry: string,
  ): Promise<{ compiler: V4; mode: StyleMode; error?: string | undefined }> {
    const from = join(this.o.root, entry)
    const base = dirname(from)
    const css = this.read(entry)
    const deps = new Set<string>()
    let error: string
    try {
      const req = createRequire(from)
      const mod = await import(pathToFileURL(req.resolve('@tailwindcss/node')).href)
      this.loadedRepoCode = true
      const compile = (mod.compile ?? mod.default?.compile) as (
        css: string,
        o: {
          base: string
          from: string
          onDependency: (p: string) => void
          shouldRewriteUrls: boolean
        },
      ) => Promise<V4>
      const compiler = await compile(css, {
        base,
        from,
        onDependency: (d) => deps.add(resolve(d)),
        shouldRewriteUrls: true,
      })
      this.deps = deps
      return { compiler, mode: 'compiled' }
    } catch (e) {
      error = (e as Error).message.split('\n')[0] ?? String(e)
    }
    const ours = this.o.ourTailwind
    if (!ours) throw new Error(error)
    const { compile } = (await import('tailwindcss')) as unknown as {
      compile: (css: string, o: unknown) => Promise<V4>
    }
    const compiler = await compile(css, {
      base,
      from,
      loadStylesheet: async (id: string, at: string) => {
        const file = this.stylesheet(id, at, ours)
        if (file) deps.add(file)
        return {
          path: file ?? id,
          base: file ? dirname(file) : at,
          content: file ? readFileSync(file, 'utf8') : '',
        }
      },
      // The repo's plugins and configs are its code: skipped here.
      loadModule: async (id: string, at: string, hint: string) => ({
        path: id,
        base: at,
        module: hint === 'config' ? {} : () => {},
      }),
    })
    this.deps = deps
    return { compiler, mode: 'approximate', error: `the repo's Tailwind didn't load (${error})` }
  }

  /** A stylesheet for our own compiler: Tailwind's from our copy, the repo's own .css files. */
  private stylesheet(id: string, at: string, ours: string): string | null {
    const tw = /^tailwindcss(\/(index|theme|preflight|utilities)(\.css)?)?$/.exec(id)
    if (tw) return join(ours, `${tw[2] ?? 'index'}.css`)
    if (!id.startsWith('.') && !id.startsWith('/')) return null
    const file = resolve(at, id)
    const inside = file === this.o.root || file.startsWith(this.o.root + sep)
    return inside && file.endsWith('.css') && existsSync(file) ? file : null
  }

  // --- Tailwind v3 ----------------------------------------------------------------------------

  private async tailwind3(p: StyleProfile, candidates: string[]): Promise<StyleResult> {
    const entry = p.entry as string
    const from = join(this.o.root, entry)
    try {
      const req = createRequire(from)
      const version = JSON.parse(
        readFileSync(req.resolve('tailwindcss/package.json'), 'utf8'),
      ).version
      if (!String(version).startsWith('3.')) throw new Error(`tailwindcss ${version} is not v3`)
      const tailwind = req('tailwindcss')
      const loadConfig = req('tailwindcss/loadConfig')
      const postcss = req('postcss')
      this.loadedRepoCode = true
      const configFile = join(this.o.root, p.config as string)
      const config = loadConfig(configFile)
      this.deps = new Set([configFile])
      const plugin = tailwind({
        ...config,
        content: [{ raw: candidates.join(' '), extension: 'html' }],
      })
      const out = await postcss([plugin]).process(this.read(entry), { from })
      return { css: projectUrls(out.css, entry) + this.extras(p), mode: 'compiled', ms: 0 }
    } catch (e) {
      const error = (e as Error).message.split('\n')[0]
      return { css: this.statics(p.files), mode: 'static', ms: 0, error }
    }
  }
}

/** Our own tailwindcss folder: next to the server bundle when packaged, else node_modules. */
export function ourTailwind(bundleDir?: string): string | undefined {
  if (bundleDir && existsSync(join(bundleDir, 'tailwind', 'index.css')))
    return join(bundleDir, 'tailwind')
  try {
    return dirname(createRequire(import.meta.url).resolve('tailwindcss/package.json'))
  } catch {
    return undefined
  }
}
