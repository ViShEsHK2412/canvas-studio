// A skill's own rules, read from its text (planning 20 C3): its checklists, rule lists and tables of
// mistakes, each with the line it came from. Skills write rules in those few forms, so this is plain
// parsing: no model, the same answer every time. A rule one of the canvas's checks already covers
// carries that check; the rest are for the agent to judge, a few at a time (C4).
import { createHash } from 'node:crypto'
import type { LintRule } from './objects/lint.ts'
import type { Metric } from './quality/measure.ts'

export type RuleKind = 'never' | 'must' | 'end-check'
export interface Rule {
  id: string
  kind: RuleKind
  text: string
  /** 1-indexed line in the source file. */
  line: number
  /** The automatic check that covers all of it. */
  check?: `lint:${LintRule}` | `measure:${Metric}`
}

const MAX_TEXT = 200
/** Headings whose lists and tables are rules. Anything else in a skill explains or shows how. */
const SECTIONS: [RegExp, RuleKind][] = [
  [/\bdo['’]?s\b/i, 'must'],
  [/\bchecklist\b|\bbefore you finish\b/i, 'end-check'],
  [
    /\bnever\b|\bmistakes?\b|\bfailure (?:modes|signatures)\b|\boffenders?\b|\bsymptoms?\b|\bon sight\b|\bescalation\b|\banti-?patterns?\b|\bdon['’]?ts?\b/i,
    'never',
  ],
  [/\brules?\b|^the pair$/i, 'must'],
]

/**
 * Wordings that mean exactly what a check tests. A rule with a second demand in it is left to the
 * agent: calling it checked would hide the half nothing looks at.
 */
export const CHECKS: [RegExp, NonNullable<Rule['check']>][] = [
  [/\btransition(?:-property)?:\s*all\b|\btransition-all\b/i, 'lint:transition-all'],
  [/\bprefers-reduced-motion\b|\breduced[- ]motion\b/i, 'lint:reduced-motion'],
  [/^(?!.*@theme).*(?:\braw hex\b|\bhex (?:values?|literals?|colou?rs?)\b)/i, 'lint:no-raw-colors'],
  [/(?=.*\b4\.5:1)(?=.*\btext\b)/i, 'measure:contrast'],
  [/\btext overflows its box\b|\btext runs past\b/i, 'measure:layout'],
  [/\b(?:one|more than one) (?:visually )?primary (?:action|button)/i, 'measure:hierarchy'],
]
const COMPOUND = /;|\b\d+ms\b|\band\b|\bplus\b|, or\b/i

const clean = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\\\|/g, '|')
    .replace(/\s+/g, ' ')
    .trim()

/** The rule itself: the first sentence, or two when the first is only a label. */
function gist(s: string): string {
  const parts = clean(s).split(/(?<=[.!?])\s+(?=[A-Z“"])/)
  let out = parts[0] ?? ''
  if (out.split(' ').length < 5 && parts[1]) out += ` ${parts[1]}`
  if (out.length <= MAX_TEXT) return out
  return `${out.slice(0, MAX_TEXT - 1).replace(/\s+\S*$/, '')}…`
}

export function compileRules(source: string, name: string): Rule[] {
  const rules: Rule[] = []
  const seen = new Set<string>()
  const add = (kind: RuleKind, raw: string, line: number, given?: string) => {
    const text = gist(raw)
    if (text.split(' ').length < 2 || seen.has(text.toLowerCase())) return
    seen.add(text.toLowerCase())
    const check = COMPOUND.test(text) ? undefined : CHECKS.find(([re]) => re.test(text))?.[1]
    const hash = createHash('sha256').update(text.toLowerCase()).digest('hex').slice(0, 6)
    rules.push({
      id: given ?? `${name}-${hash}`,
      kind: kind === 'must' && /^(?:never|no|don['’]t|do not|avoid)\b/i.test(text) ? 'never' : kind,
      text,
      line,
      ...(check ? { check } : {}),
    })
  }

  const lines = source.split(/\r?\n/)
  // The rule section each heading level opened; a deeper heading stays in its parent's.
  let section: { depth: number; kind: RuleKind } | null = null
  let fence: string | null = null
  let head: string[] | null = null
  // "Avoid animating:" above a list is part of every item in it.
  let lead = ''
  const cells = (l: string) =>
    l
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map(clean)
  for (const [i, raw] of lines.entries()) {
    const mark = /^\s*(```|~~~)/.exec(raw)?.[1]
    if (mark && (!fence || fence === mark)) fence = fence ? null : mark
    if (fence || mark) continue
    const h = /^(#+)\s+(.*)$/.exec(raw)
    if (h) {
      const depth = h[1]?.length ?? 0
      const kind = SECTIONS.find(([re]) => re.test(clean(h[2] ?? '')))?.[1]
      if (kind) section = { depth, kind }
      else if (section && depth <= section.depth) section = null
      head = null
      lead = ''
      continue
    }
    const box = /^\s*[-*]\s+\[[ xX]\]\s+(.*)$/.exec(raw)
    if (box) {
      add('end-check', box[1] ?? '', i + 1)
      continue
    }
    if (!/^\s*\|/.test(raw)) head = null
    if (!section) continue
    if (/^\s*\|/.test(raw)) {
      if (!head) {
        head = cells(raw)
        continue
      }
      if (/^[\s|:-]+$/.test(raw)) continue
      const row = cells(raw)
      // "| Rule | Broken | Replacement |" names its rules; every other table is wrong → right.
      const named = /^rule$/i.test(head[0] ?? '')
      const last = head.findLastIndex((c) => !/^(?:severity|why|reason)$/i.test(c))
      const [wrong, right] = named ? [row[1], row[2]] : [row[0], row[last]]
      if (wrong && right && wrong !== right)
        add(
          'never',
          `${wrong.replace(/[.\s]+$/, '')} → ${right}`,
          i + 1,
          named ? row[0] : undefined,
        )
      continue
    }
    const item = /^(\s*)(?:[-*]|\d+[.)])\s+(.*)$/.exec(raw)
    // A nested bullet details the rule above it.
    if (item && (item[1]?.length ?? 0) < 2) add(section.kind, `${lead}${item[2] ?? ''}`, i + 1)
    else if (!item && raw.trim())
      lead = /^(?:never|avoid|do not|don['’]t)\b.*:$/i.test(clean(raw)) ? `${clean(raw)} ` : ''
  }
  return rules
}
