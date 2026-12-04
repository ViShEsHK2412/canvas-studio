import { RunStyle } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { usableFamilies } from './fontPicker.tsx'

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
