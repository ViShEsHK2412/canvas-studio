import { describe, expect, it } from 'vitest'
import {
  detectInstalledFonts,
  familyValue,
  fontEntries,
  matchFonts,
  mergeLocalFonts,
  quoteFamily,
} from './fonts.ts'

describe('fonts', () => {
  it('finds a family when it measures unlike a fallback', () => {
    // Only "Segoe UI" changes the width; everything else falls back to the generic's width.
    const found = detectInstalledFonts((f) => (f.includes('"Segoe UI"') ? 99 : 10), {
      'sans-serif': ['Segoe UI', 'Nope Sans'],
      serif: ['Not Here'],
    })
    expect(found).toEqual([{ name: 'Segoe UI', generic: 'sans-serif' }])
  })
  it('writes an installed family quoted, with its generic', () => {
    expect(familyValue('Segoe UI', 'sans-serif')).toBe('"Segoe UI", sans-serif')
    expect(quoteFamily('A "B"')).toBe('"A \\"B\\""')
  })
  it('merges local fonts once per family, sorted', () => {
    const merged = mergeLocalFonts(
      [{ name: 'Inter', generic: 'sans-serif' }],
      ['Zed', 'Inter', 'Abel', 'Zed'],
    )
    expect(merged.map((f) => f.name)).toEqual(['Abel', 'Inter', 'Zed'])
    expect(merged.find((f) => f.name === 'Abel')?.local).toBe(true)
  })
  it('groups document, installed, then generic fonts', () => {
    const rows = fontEntries(
      ['var(--font-sans)', ' var(--font-sans) ', ''],
      [{ name: 'Georgia', generic: 'serif' }],
    )
    expect(rows[0]).toMatchObject({ value: 'var(--font-sans)', group: 'In this file' })
    expect(rows[1]).toMatchObject({
      value: '"Georgia", serif',
      label: 'Georgia',
      group: 'Installed',
    })
    expect(rows.slice(2).every((r) => r.group === 'Generic')).toBe(true)
  })
  it('puts names that start with the query first', () => {
    const rows = [{ label: 'Fira Sans' }, { label: 'Sans' }, { label: 'Serif' }]
    expect(matchFonts(rows, ' sa ').map((r) => r.label)).toEqual(['Sans', 'Fira Sans'])
    expect(matchFonts(rows, '')).toHaveLength(3)
  })
})
