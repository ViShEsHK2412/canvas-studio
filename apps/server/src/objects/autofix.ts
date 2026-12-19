// Mechanical fixes the server makes itself (planning 19 step 7), so the agent never spends a turn on
// them. Only findings the write just added, and only where one answer is right:
// - a colour that is one token's value, when that token has a single definition in the object;
// - transition: all, when the object's own state rules say what changes;
// - on a new object, spacing 1px off a step of the scale. An edit may mean its odd pixel.
import postcss, { type Declaration, type Root, type Rule } from 'postcss'
import { normColor } from './design-system.ts'
import { type Finding, findingKey, KINDS, type LintOptions, lintObject, oklab, px } from './lint.ts'

export interface Fix {
  at: string
  from: string
  to: string
}

/** OKLab distance nobody can see. */
const SAME_COLOR = 0.01
const MIN_SPACING = 8
/** Opaque colours only: OKLab here ignores alpha. */
const PLAIN =
  /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b(?![0-9a-f])|\brgb\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+\s*\)/gi
const STATE =
  /:(?:hover|focus(?:-visible|-within)?|active|checked|disabled|target)\b|\[(?:data|aria)-[^\]]*\]|\.(?:is-|has-)[\w-]+|\.(?:open|active|selected|on|visible|show|shown|expanded|current|loading|disabled)\b/g
const ANIMATABLE =
  /^(?:color|background-color|opacity|transform|translate|scale|rotate|box-shadow|filter|backdrop-filter|border(?:-(?:top|right|bottom|left))?-color|outline-color|fill|stroke|text-decoration-color|clip-path)$/

const textOf = (d: Declaration) => {
  const s = `${d.prop}: ${d.value}`
  return s.length > 80 ? `${s.slice(0, 77)}…` : s
}

export function autofix(
  files: Record<string, string>,
  opts: LintOptions | undefined,
  before: Finding[],
  isNew: boolean,
): { files: Record<string, string>; fixes: Fix[] } {
  const had = new Set(before.map(findingKey))
  // Text that was already there may be the old one or the new one: leave both.
  const added = new Set(
    lintObject(files, opts)
      .map(findingKey)
      .filter((k) => !had.has(k)),
  )
  const out: Record<string, string> = {}
  const fixes: Fix[] = []
  if (!added.size) return { files: out, fixes }

  const roots: [string, Root][] = []
  for (const [file, src] of Object.entries(files)) {
    if (!file.endsWith('.css')) continue
    try {
      roots.push([file, postcss.parse(src)])
    } catch {
      return { files: out, fixes }
    }
  }
  const html = Object.entries(files)
    .filter(([f]) => !f.endsWith('.css'))
    .map(([, s]) => s)
    .join('\n')

  // A token defined twice (a dark theme) or set by a script can be another value where it is used.
  const defs = new Map<string, string[]>()
  for (const [, root] of roots)
    root.walkDecls(/^--/, (d) => {
      defs.set(d.prop, [...(defs.get(d.prop) ?? []), d.value.trim()])
    })
  const single = [...defs].flatMap(([name, values]) =>
    values.length === 1 && !html.includes(name) ? [{ name, value: values[0] as string }] : [],
  )
  const off = new Set([...(opts?.off ?? []), ...(opts?.design?.off ?? [])])

  const colorToken = (c: string): string | undefined => {
    const here = oklab(c)
    if (!here) return undefined
    const near = [...defs].flatMap(([name, values]) =>
      values.some((v) => {
        if (normColor(v) === normColor(c)) return true
        const t = oklab(v)
        return isNew && t && Math.hypot(t[0] - here[0], t[1] - here[1], t[2] - here[2]) < SAME_COLOR
      })
        ? [name]
        : [],
    )
    // Two roles share this colour: which one is a choice about the job, not a mechanical fix.
    return near.length === 1 && single.some((t) => t.name === near[0]) ? near[0] : undefined
  }
  const steps = single.flatMap((t) => {
    const n = KINDS.spacing.token.test(t.name) ? px(t.value) : undefined
    return n ? [{ n, use: `var(${t.name})` }] : []
  })

  /** What the states of this rule's element change: the properties "all" stood for. */
  const changing = (rule: Rule): string[] | undefined => {
    // A script that writes styles can change anything.
    if (/\.style\b|\.animate\(/.test(html)) return undefined
    const props = new Set<string>()
    for (const [, root] of roots)
      root.walkRules((r) => {
        const states = r.selectors.filter((s) => {
          const base = s.replace(STATE, '')
          return base !== s && rule.selectors.includes(base.trim())
        })
        if (states.length)
          r.walkDecls((d) => void props.add(d.prop === 'background' ? 'background-color' : d.prop))
      })
    const list = [...props].filter((p) => !p.startsWith('--') && p !== 'cursor')
    return list.length && list.every((p) => ANIMATABLE.test(p)) ? list : undefined
  }

  for (const [file, root] of roots) {
    let touched = false
    root.walkDecls((d) => {
      if (d.prop.startsWith('--')) return
      const was = textOf(d)
      const isAdded = (rule: string) => !off.has(rule) && added.has(`${rule}|${file}|${was}`)
      let value = d.value
      if (isAdded('no-raw-colors'))
        value = value.replace(PLAIN, (c) => {
          const name = colorToken(c)
          return name ? `var(${name})` : c
        })
      if (isNew && steps.length && KINDS.spacing.prop.test(d.prop) && isAdded('no-off-scale'))
        value = value
          .split(/(\s+)/)
          .map((part) => {
            const n = px(part)
            if (n === undefined || n < MIN_SPACING || steps.some((s) => s.n === n)) return part
            const near = steps.filter((s) => Math.abs(s.n - n) <= 1)
            return near.length === 1 ? (near[0]?.use ?? part) : part
          })
          .join('')
      if (d.prop === 'transition' && isAdded('transition-all') && d.parent?.type === 'rule') {
        const rest = value.trim().replace(/^all\s+/, '')
        // One transition only; the commas inside a timing function are its own.
        const one = !/\ball\b/.test(rest) && !/,(?![^(]*\))/.test(rest)
        const props = one ? changing(d.parent as Rule) : undefined
        if (props) value = props.map((p) => `${p} ${rest}`).join(', ')
      }
      if (value === d.value) return
      fixes.push({
        at: `${file}:${d.source?.start?.line ?? 0}`,
        from: was,
        to: value.length > 80 ? `${value.slice(0, 77)}…` : value,
      })
      d.value = value
      touched = true
    })
    if (touched) out[file] = root.toString()
  }
  return { files: out, fixes }
}
