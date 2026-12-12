/**
 * Numbers in a CSS declaration as draggable values (plan 11, "Scrub numbers"). Pure text in, text out:
 * a value is never held anywhere but the declaration, so code and ruler can't disagree.
 */

export interface ScrubToken {
  /** Index in the value string. */
  at: number
  text: string
  num: number
  unit: string
}

export interface ScrubRange {
  min: number
  max: number
  step: number
}

export interface ScrubKnob extends ScrubToken, ScrubRange {
  /** Which number of the value this is (0-based). */
  k: number
  /** What the number means, e.g. "inline" in `padding: 10px 16px`; null when the value has one. */
  sub: string | null
  /** Shown on the ruler, e.g. "padding inline". */
  name: string
}

const SIDES: Record<number, readonly (string | null)[]> = {
  1: [null],
  2: ['block', 'inline'],
  3: ['top', 'inline', 'bottom'],
  4: ['top', 'right', 'bottom', 'left'],
}
const SHADOW = ['x', 'y', 'blur', 'spread']
const UNITLESS = /opacity|z-index|font-weight|flex|order|line-height/

/** Numbers outside parentheses: var(), rgb(), clamp() and hex colours are not scrubbed. */
export function scrubTokens(value: string): ScrubToken[] {
  const out: ScrubToken[] = []
  const re = /[()]|-?\d*\.?\d+(px|em|rem|%|ms|s|deg)?/g
  let depth = 0
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (m[0] === '(') depth++
    else if (m[0] === ')') depth--
    else if (!depth && !/[#\w.-]/.test(value[m.index - 1] || ' '))
      out.push({ at: m.index, text: m[0], num: Number.parseFloat(m[0]), unit: m[1] || '' })
  }
  return out
}

function meaning(prop: string, toks: readonly ScrubToken[], k: number, value: string) {
  const t = toks[k]
  if (!t) return null
  if (prop === 'font')
    return !t.unit && t.num >= 100 ? 'weight' : value[t.at - 1] === '/' ? 'line height' : 'size'
  if (/^(padding|margin|inset|border-radius|gap)$/.test(prop))
    return SIDES[Math.min(toks.length, 4)]?.[k] ?? String(k + 1)
  if (/shadow/.test(prop)) return SHADOW[k] ?? String(k + 1)
  return toks.length > 1 ? String(k + 1) : null
}

/** A range that fits what the number is. Always includes the current value. */
export function scrubRange(
  prop: string,
  sub: string | null,
  unit: string,
  num: number,
): ScrubRange {
  let r: ScrubRange
  const lineHeight = sub === 'line height' || prop === 'line-height'
  if (sub === 'weight' || prop === 'font-weight') r = { min: 100, max: 900, step: 100 }
  else if (unit === 'em') r = { min: -0.05, max: 0.2, step: 0.005 }
  else if (unit === 'ms') r = { min: 0, max: 1000, step: 10 }
  else if (/opacity/.test(prop)) r = { min: 0, max: 1, step: 0.01 }
  else if (lineHeight && !unit) r = { min: 0.8, max: 3, step: 0.05 }
  else if (lineHeight) r = { min: 12, max: 48, step: 1 }
  else if (sub === 'size' || prop === 'font-size') r = { min: 8, max: 48, step: 1 }
  else if (sub === 'blur') r = { min: 0, max: 32, step: 1 }
  else
    r = {
      min: num < 0 || sub === 'x' || sub === 'y' ? -32 : 0,
      max: Math.max(48, Math.ceil(num * 2)),
      step: 1,
    }
  return { ...r, min: Math.min(r.min, num), max: Math.max(r.max, num) }
}

/** Every scrubbable number in one declaration. */
export function scrubKnobs(prop: string, value: string): ScrubKnob[] {
  const toks = scrubTokens(value)
  return toks.map((t, k) => {
    const sub = meaning(prop, toks, k, value)
    return {
      ...t,
      k,
      sub,
      name: sub ? `${prop} ${sub}` : prop,
      ...scrubRange(prop, sub, t.unit, t.num),
    }
  })
}

const decimals = (step: number) => (String(step).split('.')[1] || '').length
export const scrubFormat = (n: number, step: number) => String(+n.toFixed(decimals(step)))
export const scrubClamp = (r: ScrubRange, n: number) =>
  Math.min(r.max, Math.max(r.min, Math.round(n / r.step) * r.step))

/**
 * The value with its k-th number set to n (clamped to the range, rounded to the step). A bare 0 that
 * grows gets `px`, except where CSS takes plain numbers.
 */
export function scrubWrite(prop: string, value: string, knob: ScrubKnob, n: number): string {
  const t = scrubTokens(value)[knob.k]
  if (!t) return value
  const next = scrubClamp(knob, n)
  const unit =
    t.unit ||
    (next !== 0 &&
    t.num === 0 &&
    knob.sub !== 'weight' &&
    knob.sub !== 'line height' &&
    !UNITLESS.test(prop)
      ? 'px'
      : '')
  return (
    value.slice(0, t.at) + scrubFormat(next, knob.step) + unit + value.slice(t.at + t.text.length)
  )
}

/** `property: value;` split into parts, or null for a line that isn't one declaration. */
export function splitDeclaration(line: string) {
  const m = /^(\s*)([\w-]+)(\s*:\s*)(.*?)(\s*;?\s*)$/.exec(line)
  if (!m) return null
  const [, lead = '', prop = '', colon = '', value = '', end = ''] = m
  return { lead, prop, colon, value, end }
}
