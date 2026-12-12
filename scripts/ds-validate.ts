// Checks product and design-system code against DESIGN.md and the components' *.meta.ts files.
// It keeps no list of its own: tokens come from the generated theme, rules from the metadata.
//
//   node scripts/ds-validate.ts            check; fails on any error not in ds-baseline.json, and
//                                          lowers the baseline when old errors are gone
//   node scripts/ds-validate.ts --ci       check only; also fails when the baseline holds fixed errors
//   node scripts/ds-validate.ts --baseline write every current error to ds-baseline.json
//   node scripts/ds-validate.ts --hook     read a Claude Code hook payload on stdin, check that file
//
// A line can opt out of one rule with a comment naming it and why, on the line or the one above:
//   /* ds-allow raw-color: the hue strip is the colour picker's content */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { generate, readDesign, THEME_PATH } from './ds-theme.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE = join(root, 'ds-baseline.json')
const COMPONENTS = join(root, 'packages/ui/src/components')
const KITCHEN = join(root, 'apps/canvas/kitchen-sink')
const SCAN = ['packages/ui/src', 'apps/canvas/src', 'apps/canvas/kitchen-sink']

interface Finding {
  file: string
  line: number
  rule: string
  text: string
  message: string
}
interface Meta {
  component: string
  whenNotToUse: { when: string; why: string; instead: string }[]
  replaces?: string[]
  allowedClasses?: string[]
}

const rel = (p: string) => relative(root, p).split(sep).join('/')
const walk = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? e.name === 'node_modules'
            ? []
            : walk(join(dir, e.name))
          : [join(dir, e.name)],
      )
    : []

const theme = readFileSync(THEME_PATH, 'utf8')
const tokens = new Set([...theme.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
// Custom properties a component sets from script (inline style), e.g. '--caret' in code.tsx.
for (const f of SCAN.flatMap((d) => walk(join(root, d))).filter((f) => /\.tsx?$/.test(f)))
  for (const m of readFileSync(f, 'utf8').matchAll(/['"`](--[\w-]+)['"`]\s*[:\],)]/g))
    tokens.add(m[1] as string)

async function metas(): Promise<Meta[]> {
  const out: Meta[] = []
  for (const f of walk(COMPONENTS).filter((f) => f.endsWith('.meta.ts'))) {
    const mod = await import(pathToFileURL(f).href)
    for (const v of Object.values(mod))
      if (v && typeof v === 'object' && 'component' in v) out.push(v as Meta)
  }
  return out
}

// Classes product code may put on a system component: ones whose every rule only places it
// (margin, width, flex, grid placement), read from the app's own CSS. Anything else restyles it.
const PLACEMENT =
  /^(margin(-[\w-]+)?|(min-|max-)?width|flex(-[\w-]+)?|order|align-self|justify-self|grid-(area|column|row)(-[\w-]+)?|font-variant-numeric|pointer-events)$/
const classProps = new Map<string, Set<string>>()
for (const f of SCAN.flatMap((d) => walk(join(root, d))).filter((f) => f.endsWith('.css')))
  for (const m of readFileSync(f, 'utf8').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const props = [...(m[2] as string).matchAll(/([\w-]+)\s*:/g)].map((p) => p[1] as string)
    for (const c of (m[1] as string).matchAll(/\.([\w-]+)(?=[^\w-]|$)/g)) {
      const set = classProps.get(c[1] as string) ?? new Set()
      for (const p of props) set.add(p)
      classProps.set(c[1] as string, set)
    }
  }
const places = (cls: string) => [...(classProps.get(cls) ?? [])].every((p) => PLACEMENT.test(p))

// A ds-allow comment covers its own line, the next one, or (in CSS) the whole rule it sits in.
function allowed(lines: string[], i: number, rule: string) {
  const tag = `ds-allow ${rule}`
  if (lines[i]?.includes(tag) || lines[i - 1]?.includes(tag)) return true
  for (let j = i; j >= 0; j--) {
    if (lines[j]?.includes(tag)) return true
    if (lines[j]?.includes('{') || lines[j]?.includes('}')) return j !== i && false
  }
  return false
}

function checkCss(file: string, src: string, out: Finding[]) {
  const lines = src.split('\n')
  const local = new Set([...src.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
  const generated = file === THEME_PATH
  let inMask = false
  lines.forEach((l, i) => {
    if (generated || /^\s*(\/\*|\*)/.test(l)) return
    // In a mask only alpha counts, so black there means "opaque", not a colour.
    if (/mask(-image)?\s*:/.test(l)) inMask = true
    const masked = inMask
    if (inMask && l.includes(';')) inMask = false
    for (const m of l.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/g)) {
      if (masked || allowed(lines, i, 'raw-color')) continue
      out.push({
        file: rel(file),
        line: i + 1,
        rule: 'raw-color',
        text: m[0],
        message: `raw colour ${m[0]}: use a role from DESIGN.md (or add one there)`,
      })
    }
    for (const m of l.matchAll(/var\((--[\w-]+)/g)) {
      const name = m[1] as string
      if (tokens.has(name) || local.has(name) || allowed(lines, i, 'unknown-token')) continue
      out.push({
        file: rel(file),
        line: i + 1,
        rule: 'unknown-token',
        text: name,
        message: `${name} is not a token in DESIGN.md and not defined in this file`,
      })
    }
  })
}

function checkTsx(file: string, src: string, ms: Meta[], out: Finding[]) {
  const lines = src.split('\n')
  const isSystem = file.startsWith(COMPONENTS)
  for (const meta of ms.flatMap((m) =>
    m.component.split(/,\s*/).map((component) => ({ ...m, component })),
  )) {
    // className on a system component only where its metadata lists what it accepts.
    if (!isSystem) {
      const re = new RegExp(`<${meta.component}\\b[^>]*?\\bclassName=["{]([^"}]*)`, 'gs')
      for (const m of src.matchAll(re)) {
        const line = src.slice(0, m.index).split('\n').length - 1
        const classes = (m[1] as string).replace(/[`'"]/g, ' ').split(/\s+/).filter(Boolean)
        if (classes.every((c) => meta.allowedClasses?.includes(c) || places(c))) continue
        if (allowed(lines, line, 'restyle')) continue
        out.push({
          file: rel(file),
          line: line + 1,
          rule: 'restyle',
          text: `<${meta.component} className`,
          message: `${meta.component} className restyles it (not only margin/width/flex): use its variants and sizes (see ${meta.component}'s .meta.ts)`,
        })
      }
    }
    // Raw HTML a component replaces, outside the design system itself.
    if (!isSystem)
      for (const tag of meta.replaces ?? []) {
        lines.forEach((l, i) => {
          if (!new RegExp(`<${tag}[\\s>]`).test(l) || allowed(lines, i, 'raw-element')) return
          out.push({
            file: rel(file),
            line: i + 1,
            rule: 'raw-element',
            text: `<${tag}>`,
            message: `raw <${tag}>: use <${meta.component}>`,
          })
        })
      }
  }
}

async function run(only?: string): Promise<Finding[]> {
  const out: Finding[] = []
  const ms = await metas()
  const files = only ? [join(root, only)] : SCAN.flatMap((d) => walk(join(root, d)))
  for (const f of files) {
    if (!existsSync(f)) continue
    const src = readFileSync(f, 'utf8')
    if (f.endsWith('.css')) checkCss(f, src, out)
    else if (/\.tsx?$/.test(f) && !f.endsWith('.meta.ts') && !f.endsWith('.test.ts'))
      checkTsx(f, src, ms, out)
  }
  if (only) return out
  // Every exported component has metadata, and the kitchen sink renders it.
  const described = new Set(ms.flatMap((m) => m.component.split(/,\s*/)))
  const kitchen = walk(KITCHEN)
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')
  for (const f of walk(COMPONENTS).filter((f) => f.endsWith('.tsx'))) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/^export function ([A-Z]\w*)/gm)) {
      const name = m[1] as string
      const line = src.slice(0, m.index).split('\n').length
      if (!described.has(name))
        out.push({
          file: rel(f),
          line,
          rule: 'no-meta',
          text: name,
          message: `${name} has no entry in a .meta.ts`,
        })
      if (!new RegExp(`\\b${name}\\b`).test(kitchen))
        out.push({
          file: rel(f),
          line,
          rule: 'not-in-kitchen-sink',
          text: name,
          message: `${name} is not rendered in apps/canvas/kitchen-sink`,
        })
    }
  }
  for (const m of ms)
    for (const w of m.whenNotToUse)
      if (!w.when || !w.why || !w.instead)
        out.push({
          file: 'packages/ui/src/components',
          line: 0,
          rule: 'meta-shape',
          text: m.component,
          message: `${m.component}: every whenNotToUse needs when, why and instead`,
        })
  // The generated theme matches DESIGN.md. Never baselined.
  if (generate(readDesign()) !== theme)
    out.push({
      file: rel(THEME_PATH),
      line: 1,
      rule: 'theme-drift',
      text: '',
      message: 'theme.css is out of date with DESIGN.md: run `node scripts/ds-theme.ts`',
    })
  return out
}

type Baseline = Record<string, number>
const key = (f: Finding) => `${f.file}|${f.rule}|${f.text}`
const count = (fs: Finding[]) => {
  const c: Baseline = {}
  for (const f of fs) if (f.rule !== 'theme-drift') c[key(f)] = (c[key(f)] ?? 0) + 1
  return c
}
const readBaseline = (): Baseline =>
  existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
const save = (b: Baseline) =>
  writeFileSync(
    BASELINE,
    `${JSON.stringify(Object.fromEntries(Object.entries(b).sort()), null, 2)}\n`,
  )

// Findings beyond what the baseline allows for each file|rule|text.
function fresh(fs: Finding[], b: Baseline) {
  const seen: Baseline = {}
  return fs.filter((f) => {
    const k = key(f)
    seen[k] = (seen[k] ?? 0) + 1
    return f.rule === 'theme-drift' || seen[k] > (b[k] ?? 0)
  })
}
const print = (fs: Finding[]) => {
  for (const f of fs) console.error(`${f.file}:${f.line} ${f.rule} ${f.message}`)
}

const args = process.argv.slice(2)
if (args.includes('--baseline')) {
  const fs = await run()
  save(count(fs))
  console.log(`ds-baseline.json: ${fs.length} findings recorded`)
} else if (args.includes('--hook')) {
  const input = readFileSync(0, 'utf8')
  const path = (JSON.parse(input || '{}').tool_input?.file_path as string | undefined) ?? ''
  const file = path ? rel(path) : ''
  if (!file || !SCAN.some((d) => file.startsWith(d)) || !/\.(css|tsx?)$/.test(file)) process.exit(0)
  const fs = await run(file)
  const b = readBaseline()
  const bad = fresh(fs, b)
  // Lower this file's counts when old errors are gone; other files weren't checked.
  const now = count(fs)
  for (const k of Object.keys(b)) {
    if (!k.startsWith(`${file}|`)) continue
    if (now[k] === undefined) delete b[k]
    else b[k] = Math.min(b[k] as number, now[k] as number)
  }
  save(b)
  if (bad.length) {
    print(bad)
    process.exit(2)
  }
} else {
  const fs = await run()
  const b = readBaseline()
  const bad = fresh(fs, b)
  const now = count(fs)
  const stale = Object.keys(b).filter((k) => (now[k] ?? 0) < (b[k] as number))
  print(bad)
  if (args.includes('--ci')) {
    if (stale.length)
      console.error(
        `ds-baseline.json still lists ${stale.length} fixed findings: run node scripts/ds-validate.ts and commit it`,
      )
    process.exit(bad.length || stale.length ? 1 : 0)
  }
  if (stale.length) {
    for (const k of stale) {
      if (now[k]) b[k] = now[k] as number
      else delete b[k]
    }
    save(b)
  }
  console.log(
    `${fs.length} findings, ${bad.length} new${stale.length ? `, baseline lowered by ${stale.length}` : ''}`,
  )
  process.exit(bad.length ? 1 : 0)
}
