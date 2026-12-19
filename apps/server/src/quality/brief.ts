// A round's brief (planning 19 step 2): what the design must have, written down before building. Code
// checks what it can see for itself, which is exact words and named controls. Everything else goes
// back as a list for the reviewer: a check that guesses would teach the agent to ignore it.
import { readFileSync } from 'node:fs'

export const BRIEF_LIMITS = { items: 20, length: 200 }

const ROLE_WORDS = {
  button: 'button',
  link: 'link',
  field: 'field',
  input: 'field',
  textbox: 'field',
  checkbox: 'checkbox',
  switch: 'switch',
  toggle: 'switch',
  tab: 'tab',
  heading: 'heading',
} as const
type Role = (typeof ROLE_WORDS)[keyof typeof ROLE_WORDS]

export interface MustCheck {
  /** Index into `must`. */
  i: number
  label: string
  /** Set when the item names a control, e.g. button "Upgrade". */
  role?: Role
}

const QUOTED = /["“]([^"“”]+)["”]/g
const WORDS = Object.keys(ROLE_WORDS).join('|')
const BEFORE = new RegExp(`\\b(${WORDS})\\s*(?:labell?ed|called|named|saying|:)?\\s*["“]`, 'i')
const AFTER = new RegExp(`["”]\\s*(${WORDS})\\b`, 'i')
/** Not something the page shows on load: an absence, or a state that comes later. */
const NOT_ON_LOAD =
  /\b(?:no|not|never|without|avoid|remove|instead of|don['’]t|after|when|once|until|while|if|then|on (?:hover|click|focus|submit|error))\b/i

/** The checks code can make for one brief, and the items left for the reviewer. */
export function parseBrief(must: string[]): { checks: MustCheck[]; review: string[] } {
  const checks: MustCheck[] = []
  const review: string[] = []
  must.forEach((item, i) => {
    const labels = [...item.matchAll(QUOTED)].map((m) => (m[1] as string).trim()).filter(Boolean)
    if (!labels.length || NOT_ON_LOAD.test(item.replace(QUOTED, ''))) {
      review.push(item)
      return
    }
    // With several labels it is unclear which one the word belongs to: check the words only.
    const word = labels.length === 1 ? (BEFORE.exec(item) ?? AFTER.exec(item))?.[1] : undefined
    const role = word ? ROLE_WORDS[word.toLowerCase() as keyof typeof ROLE_WORDS] : undefined
    for (const label of labels) checks.push({ i, label, ...(role ? { role } : {}) })
  })
  return { checks, review }
}

const pageSource = readFileSync(new URL('./brief-page.js', import.meta.url), 'utf8')
const pageFn = pageSource.slice(pageSource.indexOf('(checks) =>'))

/** Evaluated in an object's page: one answer per check. */
export const briefScript = (checks: MustCheck[]) => `(${pageFn})(${JSON.stringify(checks)})`

export type Seen = 'ok' | 'hidden' | 'not_control' | 'missing'

/** The must items an object does not meet, each with why. */
export function briefMissing(must: string[], checks: MustCheck[], seen: Seen[]) {
  return checks.flatMap((c, n) => {
    const s = seen[n]
    if (s === 'ok') return []
    const why =
      s === 'hidden'
        ? `"${c.label}" is there but hidden on load`
        : s === 'not_control'
          ? `"${c.label}" is there as text, not as a ${c.role}`
          : `"${c.label}" is not on the page`
    return [{ must: must[c.i] as string, why }]
  })
}
