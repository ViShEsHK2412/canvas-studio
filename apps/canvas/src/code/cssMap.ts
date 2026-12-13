// Maps the inspector's matched rules back to lines in the object's stylesheet files
// (planning/11 §3.5), works out which declarations are beaten, and writes the element's own rule
// back into the file text.
import type { MatchedRule } from '@canvas/runtime'
import type { CssDeclaration, CssRule } from '@canvas/ui'
import postcss, { type AtRule, type ChildNode, type Declaration, type Rule } from 'postcss'

export interface SourceDecl {
  property: string
  value: string
  important: boolean
  line: number
  /** Offsets of the declaration in the file (end is exclusive, before any `;`). */
  start: number
  end: number
}

export interface SourceRule {
  /** Index among the file's style rules, depth-first: the order the browser lists them. */
  index: number
  selector: string
  at: string[]
  line: number
  /** Offsets of the rule in the file; `open` is the `{`. */
  start: number
  end: number
  open: number
  decls: SourceDecl[]
}

/** The at-rules the browser keeps style rules inside (and the inspector walks into). */
const GROUPING = new Set(['media', 'supports', 'layer', 'container'])

/** Every style rule in a stylesheet, in the browser's order; null when it can't be parsed at all. */
/** Where a stylesheet stops parsing ("line 22: Missed semicolon"), or null when it parses. */
export function syntaxError(text: string): string | null {
  try {
    postcss.parse(text)
    return null
  } catch (e) {
    const err = e as { line?: number; reason?: string; message?: string }
    return err.line
      ? `line ${err.line}: ${err.reason ?? err.message}`
      : (err.message ?? 'syntax error')
  }
}

export function parseRules(text: string): SourceRule[] | null {
  let root: postcss.Root
  try {
    root = postcss.parse(text)
  } catch {
    return null
  }
  const out: SourceRule[] = []
  const walk = (nodes: ChildNode[], at: string[]) => {
    for (const n of nodes) {
      if (n.type === 'atrule') {
        const a = n as AtRule
        if (GROUPING.has(a.name.toLowerCase()) && a.nodes)
          walk(a.nodes, [...at, `@${a.name} ${a.params}`])
      } else if (n.type === 'rule') {
        const r = n as Rule
        const start = r.source?.start?.offset ?? 0
        const end = r.source?.end?.offset ?? start
        const decls: SourceDecl[] = []
        for (const c of r.nodes ?? []) {
          if (c.type !== 'decl') continue
          const d = c as Declaration
          const s = d.source?.start?.offset ?? start
          const e = d.source?.end?.offset ?? s
          // postcss's end may include the `;`: keep it out so a rewrite controls its own punctuation.
          const raw = text.slice(s, e)
          decls.push({
            property: d.prop.toLowerCase().startsWith('--') ? d.prop : d.prop.toLowerCase(),
            value: d.value,
            important: d.important === true,
            line: d.source?.start?.line ?? 0,
            start: s,
            end: raw.endsWith(';') ? e - 1 : e,
          })
        }
        out.push({
          index: out.length,
          selector: r.selector,
          at,
          line: r.source?.start?.line ?? 0,
          start,
          end,
          open: text.indexOf('{', start),
          decls,
        })
        if (r.nodes) walk(r.nodes, at)
      }
    }
  }
  walk(root.nodes, [])
  return out
}

const norm = (s: string) => s.replace(/\s+/g, '').replace(/'/g, '"').toLowerCase()

/**
 * The source rule for a matched rule. The browser drops rules it can't parse, so the index alone
 * can drift: the selector and at-rule conditions decide, the index only breaks ties.
 */
export function findRule(rules: readonly SourceRule[], m: MatchedRule): SourceRule | null {
  const sel = norm(m.selector)
  const at = m.at.map(norm).join('|')
  const same = (r: SourceRule) => norm(r.selector) === sel && r.at.map(norm).join('|') === at
  const direct = rules[m.index]
  if (direct && same(direct)) return direct
  let best: SourceRule | null = null
  for (const r of rules)
    if (same(r) && (!best || Math.abs(r.index - m.index) < Math.abs(best.index - m.index))) best = r
  return best
}

// Shorthands and the longhands they set. A later shorthand beats an earlier longhand; a later
// longhand only beats part of an earlier shorthand, so the shorthand isn't struck.
const SHORTHANDS: Record<string, RegExp> = {
  margin: /^margin-(top|right|bottom|left|block|inline)/,
  padding: /^padding-(top|right|bottom|left|block|inline)/,
  inset: /^(top|right|bottom|left|inset-)/,
  border: /^border-(top|right|bottom|left|width|style|color|block|inline)(?!-.*radius)/,
  'border-radius': /^border-.*-radius$/,
  background: /^background-/,
  font: /^(font-|line-height$)/,
  gap: /^(row|column)-gap$/,
  flex: /^flex-(grow|shrink|basis)$/,
  'flex-flow': /^flex-(direction|wrap)$/,
  grid: /^grid-/,
  'grid-template': /^grid-template-/,
  'grid-area': /^grid-(row|column)/,
  outline: /^outline-(width|style|color)$/,
  overflow: /^overflow-(x|y)$/,
  transition: /^transition-/,
  animation: /^animation-/,
  'text-decoration': /^text-decoration-/,
  'list-style': /^list-style-/,
  'place-items': /^(align|justify)-items$/,
  'place-content': /^(align|justify)-content$/,
  'place-self': /^(align|justify)-self$/,
}
/** Does a later `later` declaration replace an earlier `earlier` one entirely? */
export const replaces = (later: string, earlier: string) =>
  later === earlier || !!SHORTHANDS[later]?.test(earlier)

export interface BlockRule extends CssRule {
  /** Where the rule lives, when it was found in a file we can edit. */
  source: SourceRule | null
  match: MatchedRule
}

/** Rules in an HTML file's <style> blocks, with line numbers in the HTML file (read-only). */
function htmlStyleRules(html: string): SourceRule[] {
  const out: SourceRule[] = []
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const at = (m.index ?? 0) + m[0].indexOf('>') + 1
    const lineOffset = html.slice(0, at).split('\n').length - 1
    for (const r of parseRules(m[1] ?? '') ?? [])
      out.push({
        ...r,
        index: out.length,
        line: r.line + lineOffset,
        decls: r.decls.map((d) => ({ ...d, line: d.line + lineOffset })),
      })
  }
  return out
}

/** `style=""` as declarations. */
function inlineDecls(style: string): CssDeclaration[] {
  const rules = parseRules(`x{${style}}`)
  return (rules?.[0]?.decls ?? []).map((d) => ({
    property: d.property,
    value: d.important ? `${d.value} !important` : d.value,
  }))
}

/**
 * The block's rules: every matched rule found in a file, in cascade order, with beaten
 * declarations marked. State rules (`:hover`…) come after the element's own rule and never beat
 * anything; the element's `style=""` comes last, read-only, and beats every normal declaration.
 */
export function blockRules(
  matched: readonly MatchedRule[],
  files: Record<string, string>,
  inline: string | null = null,
): BlockRule[] {
  const parsed = new Map<string, SourceRule[] | null>()
  const sourceOf = (file: string) => {
    if (!parsed.has(file)) {
      const text = files[file] ?? ''
      parsed.set(
        file,
        file.endsWith('.css')
          ? parseRules(text)
          : file.endsWith('.html')
            ? htmlStyleRules(text)
            : null,
      )
    }
    return parsed.get(file) ?? null
  }
  const rules: BlockRule[] = []
  for (const m of matched) {
    const src = sourceOf(m.file)
    const source = src ? findRule(src, m) : null
    const decls: CssDeclaration[] = source
      ? source.decls.map((d) => ({
          property: d.property,
          value: d.important ? `${d.value} !important` : d.value,
          line: d.line,
        }))
      : []
    rules.push({
      selector: source?.selector ?? m.selector,
      file: m.file,
      line: source?.line ?? 0,
      declarations: decls,
      ...(m.state ? { state: true } : {}),
      ...(m.at.length ? { at: m.at } : {}),
      ...(m.others ? { others: m.others } : {}),
      // Only a rule in a stylesheet file can be written back.
      source: m.file.endsWith('.css') ? source : null,
      match: m,
    })
  }
  const base = rules.filter((r) => !r.state)
  const states = rules.filter((r) => r.state)
  const inlineRule: BlockRule | null = inline
    ? {
        selector: 'style=""',
        file: 'index.html',
        line: 0,
        declarations: inlineDecls(inline),
        state: true,
        source: null,
        match: {
          file: 'index.html',
          index: -1,
          selector: 'style=""',
          at: [],
          matched: 'style=""',
          specificity: [1, 0, 0],
          state: null,
          others: 0,
          layer: null,
          order: Number.MAX_SAFE_INTEGER,
          important: [],
        },
      }
    : null
  // A declaration is beaten by any later-or-stronger one that replaces it: !important beats normal
  // whatever the order; between equals, the later one wins. style="" counts as the latest.
  const contenders = inlineRule ? [...base, inlineRule] : base
  const flat = contenders.flatMap((r, ri) =>
    r.declarations.map((d, di) => ({
      ri,
      di,
      prop: d.property,
      important: /!important\s*$/.test(d.value),
    })),
  )
  const beaten = new Set<string>()
  flat.forEach((a, i) => {
    const lost = flat.some(
      (b, j) =>
        j !== i &&
        replaces(b.prop, a.prop) &&
        ((b.important && !a.important) || (b.important === a.important && j > i)),
    )
    if (lost) beaten.add(`${a.ri}:${a.di}`)
  })
  const mark = (r: BlockRule, ri: number): BlockRule => ({
    ...r,
    declarations: r.declarations.map((d, di) =>
      beaten.has(`${ri}:${di}`) ? { ...d, overridden: true } : d,
    ),
  })
  return [
    ...base.map((r, ri) => mark(r, ri)),
    ...states,
    ...(inlineRule ? [mark(inlineRule, base.length)] : []),
  ]
}

/**
 * The file with an empty rule for `selector` appended (Add rule / Only this one), in the file's own
 * line endings, and the line its selector lands on. Appended last so it wins ties.
 */
export function appendRule(fileText: string, selector: string): { text: string; line: number } {
  const nl = fileText.includes('\r\n') ? '\r\n' : '\n'
  const body = fileText.replace(/\s+$/, '')
  const gap = body ? `${nl}${nl}` : ''
  const text = `${body}${gap}${selector} {${nl}}${nl}`
  return { text, line: body ? body.split(/\r?\n/).length + 2 : 1 }
}

/** index.html with a stylesheet link for `file` added (before </head>, else at the very start). */
export function linkStylesheet(html: string, file: string): string {
  const tag = `<link rel="stylesheet" href="${file}">`
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${tag}\n</head>`) : `${tag}\n${html}`
}

/**
 * The file text with a rule's declarations replaced by `text` (one `prop: value;` per line, as the
 * block shows them). Nested rules and comments around the declarations stay where they are.
 */
export function writeRule(fileText: string, rule: SourceRule, text: string): string {
  // Written in the file's own line endings (a Windows file stays \r\n throughout).
  const nl = fileText.includes('\r\n') ? '\r\n' : '\n'
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const first = rule.decls[0]
  const last = rule.decls.at(-1)
  if (first && last) {
    const lineStart = fileText.lastIndexOf('\n', first.start - 1) + 1
    const indent = /^[ \t]*/.exec(fileText.slice(lineStart, first.start))?.[0] ?? '  '
    const sameLine = fileText.slice(rule.open, first.start).indexOf('\n') < 0
    // Swallow the last declaration's own `;`, the block's lines carry theirs.
    const end = fileText[last.end] === ';' ? last.end + 1 : last.end
    const joined = sameLine ? lines.join(' ') : lines.join(`${nl}${indent}`)
    return fileText.slice(0, first.start) + joined + fileText.slice(end)
  }
  // An empty rule: the declarations go on their own lines inside it.
  const close = fileText.lastIndexOf('}', rule.end)
  if (rule.open < 0 || close < rule.open) return fileText
  const lineStart = fileText.lastIndexOf('\n', rule.start - 1) + 1
  const outer = /^[ \t]*/.exec(fileText.slice(lineStart, rule.start))?.[0] ?? ''
  const body = lines.length
    ? `${nl}${lines.map((l) => `${outer}  ${l}`).join(nl)}${nl}${outer}`
    : ''
  return fileText.slice(0, rule.open + 1) + body + fileText.slice(close)
}
