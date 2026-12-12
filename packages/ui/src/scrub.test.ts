import { describe, expect, it } from 'vitest'
import { scrubKnobs, scrubTokens, scrubWrite, splitDeclaration } from './scrub.ts'

describe('scrub numbers', () => {
  it('skips numbers inside functions and hex colours', () => {
    expect(scrubTokens('0 1px 2px rgb(0 0 0 / 0.2)').map((t) => t.text)).toEqual([
      '0',
      '1px',
      '2px',
    ])
    expect(scrubTokens('1px solid #e4e4e4').map((t) => t.text)).toEqual(['1px'])
  })
  it('names each part of a shorthand', () => {
    expect(scrubKnobs('padding', '10px 16px').map((k) => k.name)).toEqual([
      'padding block',
      'padding inline',
    ])
    expect(scrubKnobs('font', '500 14px/20px var(--f)').map((k) => k.sub)).toEqual([
      'weight',
      'size',
      'line height',
    ])
  })
  it('writes one number, clamped to its range and step', () => {
    const [, inline] = scrubKnobs('padding', '10px 16px')
    if (!inline) throw new Error('no knob')
    expect(scrubWrite('padding', '10px 16px', inline, 21.4)).toBe('10px 21px')
    expect(scrubWrite('padding', '10px 16px', inline, -5)).toBe('10px 0px')
  })
  it('gives a growing bare 0 px, but not where CSS takes plain numbers', () => {
    const [m] = scrubKnobs('margin-top', '0')
    const [o] = scrubKnobs('opacity', '0')
    if (!m || !o) throw new Error('no knob')
    expect(scrubWrite('margin-top', '0', m, 4)).toBe('4px')
    expect(scrubWrite('opacity', '0', o, 0.5)).toBe('0.5')
  })
  it('splits a declaration line', () => {
    expect(splitDeclaration('  gap: 12px;')).toEqual({
      lead: '  ',
      prop: 'gap',
      colon: ': ',
      value: '12px',
      end: ';',
    })
    expect(splitDeclaration('not css')).toBeNull()
  })
})
