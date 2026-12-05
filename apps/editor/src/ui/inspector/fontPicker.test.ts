import { RunStyle } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { indexFonts, primaryFamily, usableFamilies, weightOfStyle } from './fonts.ts'

describe('local font families (break 2g L7)', () => {
  it('keeps only names the schema stores, sorted and once each', () => {
    const local = [
      'Segoe UI',
      'Font Awesome 6 Free (Solid)',
      '@MS Gothic',
      'Noto Sans JP',
      'Fira Code',
      'Segoe UI',
      'AT&T Sans',
      'Helvetica Neue',
      'Ubuntu Mono 1.0',
    ]
    const kept = usableFamilies(local)
    expect(kept).toEqual(['Fira Code', 'Helvetica Neue', 'Noto Sans JP', 'Segoe UI'])
    for (const family of kept) expect(RunStyle.safeParse({ family }).success).toBe(true)
  })
})

describe('installed fonts (fonts.ts)', () => {
  it('reads weights from style names, longest name first', () => {
    expect(weightOfStyle('Regular')).toBe(400)
    expect(weightOfStyle('SemiBold Italic')).toBe(600)
    expect(weightOfStyle('Extra Bold')).toBe(800)
    expect(weightOfStyle('Bold')).toBe(700)
    expect(weightOfStyle('ExtraLight')).toBe(200)
    expect(weightOfStyle('Light Italic')).toBe(300)
    expect(weightOfStyle('Heavy')).toBe(900)
    expect(weightOfStyle('Book')).toBe(400)
  })
  it('indexes families with their weights, dropping names the schema refuses', () => {
    const { families, weights } = indexFonts([
      { family: 'Inter', style: 'Bold' },
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Italic' },
      { family: 'Font (Icons)', style: 'Regular' },
    ])
    expect(families).toEqual(['Inter'])
    expect(weights.get('Inter')).toEqual([400, 700])
  })
  it('takes the first family of a stack', () => {
    expect(primaryFamily("'Inter', sans-serif")).toBe('Inter')
    expect(primaryFamily('Roboto')).toBe('Roboto')
  })
})
