// App code under the skill flow (planning 22 L12): which files count, and what kind of design work an
// edit to one is. Unlike canvas objects, most edits to app code design nothing, so an edit this
// can't place has no kind and passes.
import { posix } from 'node:path'
import { type Kinds, kindsOfChange, type TaskKind } from './kinds.ts'

export const CODE_PATHS = ['apps/**/*.{css,tsx,jsx,html,svg}', 'src/**/*.{css,tsx,jsx,html,svg}']
const NOT_UI =
  /(?:^|\/)(?:node_modules|dist|build|coverage|__tests__)\/|\.(?:test|spec|stories)\.\w+$/

export const isCodePath = (path: string, globs: readonly string[] = CODE_PATHS) =>
  !NOT_UI.test(path) && globs.some((g) => posix.matchesGlob(path, g))

const VALUE = String.raw`=(?:\{\{[^}]*\}\}|\{[^}]*\}|"[^"]*"|'[^']*')`
const STYLE = new RegExp(String.raw`\b(?:className|class|style)${VALUE}`, 'g')
const MOTION = new RegExp(
  String.raw`\b(?:initial|animate|exit|transition|variants|layout|layoutId|while[A-Z]\w+)${VALUE}`,
  'g',
)
const WORDS = new RegExp(String.raw`\b(?:aria-label|label|placeholder|title|alt)${VALUE}`, 'g')
/** A tag, not a comparison or a type argument: nothing a name could end with stands before it. */
const TAGS = /(?<![\w$)\].])<\/?[A-Za-z][\w.]*(?=[\s/>])/g
const TEXT = />([^<>{}();=&|]*\p{L}[^<>{}();=&|]*)</gu

const all = (re: RegExp, s: string) => (s.match(re) ?? []).join('\n')

function jsxKinds(before: string, after: string): Set<TaskKind> {
  if (!before.trim()) return new Set(all(TAGS, after) ? ['new-design'] : [])
  const out = new Set<TaskKind>()
  const differs = (re: RegExp) => all(re, before) !== all(re, after)
  if (differs(TAGS)) out.add('layout')
  if (differs(STYLE)) out.add('edit-style')
  if (differs(MOTION)) out.add('motion')
  if (differs(WORDS) || differs(TEXT)) out.add('edit-copy')
  return out
}

/** Null when the change designs nothing. */
export function kindsOfCode(path: string, before: string, after: string): Kinds | null {
  if (before === after) return null
  const as = path.endsWith('.css') ? 'a.css' : 'a.html'
  const out = /\.[jt]sx$/.test(path)
    ? jsxKinds(before, after)
    : kindsOfChange({ [as]: before }, { [as]: after })
  return out.size ? out : null
}
