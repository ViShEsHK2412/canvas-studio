/**
 * Safe arithmetic for number inputs: + - * / ( ) and decimals. No eval.
 * A leading "+", "*" or "/" applies to `current` ("+10", "*2"); a leading "-" is a negative number.
 * Returns null for anything that isn't a finite number.
 */
export function evaluate(input: string, current?: number): number | null {
  let text = input.trim().replace(/,/g, '.')
  if (text === '') return null
  if (current !== undefined && /^[+*/]/.test(text)) text = `${current}${text}`
  if (text.length > 200) return null

  let pos = 0
  const peek = () => text[pos]
  const skip = () => {
    while (text[pos] === ' ') pos++
  }

  const number = (): number => {
    skip()
    const match = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(pos))
    if (!match) throw new Error('number expected')
    pos += match[0].length
    return Number(match[0])
  }

  const factor = (depth: number): number => {
    if (depth > 50) throw new Error('too deep')
    skip()
    const c = peek()
    if (c === '-') {
      pos++
      return -factor(depth + 1)
    }
    if (c === '+') {
      pos++
      return factor(depth + 1)
    }
    if (c === '(') {
      pos++
      const value = expr(depth + 1)
      skip()
      if (peek() !== ')') throw new Error(') expected')
      pos++
      return value
    }
    return number()
  }

  const term = (depth: number): number => {
    let value = factor(depth)
    for (;;) {
      skip()
      const c = peek()
      if (c !== '*' && c !== '/') return value
      pos++
      const rhs = factor(depth)
      value = c === '*' ? value * rhs : value / rhs
    }
  }

  const expr = (depth: number): number => {
    let value = term(depth)
    for (;;) {
      skip()
      const c = peek()
      if (c !== '+' && c !== '-') return value
      pos++
      const rhs = term(depth)
      value = c === '+' ? value + rhs : value - rhs
    }
  }

  try {
    const value = expr(0)
    skip()
    if (pos !== text.length) return null
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}
