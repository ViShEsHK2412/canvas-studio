import { describe, expect, it } from 'vitest'
import {
  applyHint,
  type CssHint,
  filterHints,
  findHint,
  hintParts,
  hintTag,
  previewHint,
  valuesFor,
} from './cssHints.ts'

// The caret goes where `|` is.
const at = (s: string) => ({ text: s.replace('|', ''), caret: s.indexOf('|') })
const find = (s: string, explicit = false) => {
  const { text, caret } = at(s)
  return findHint(text, caret, { explicit })
}
const need = (h: CssHint | null): CssHint => {
  if (!h) throw new Error('no hint')
  return h
}

describe('css hints: finding', () => {
  it('opens property names while one is typed at the start of a line', () => {
    const h = need(find('color: red;\n  disp|'))
    expect(h.kind).toBe('prop')
    expect(h.typed).toBe('disp')
    expect(h.items[0]).toBe('display')
    expect([h.from, h.to]).toEqual([14, 18])
  })
  it('does not open a property list mid-line or with nothing typed', () => {
    expect(find('|')).toBeNull()
    expect(find('disp|lay: flex;')).toBeNull()
  })
  it('opens a property list anywhere in the name when asked', () => {
    const h = need(find('disp|lay: flex;', true))
    expect(h.kind).toBe('prop')
    expect(h.typed).toBe('')
    expect(h.current).toBe('display')
  })
  it('opens values after the colon, filtered by what is typed, starts first', () => {
    const h = need(find('display: fl|'))
    expect(h).toMatchObject({ kind: 'value', prop: 'display', typed: 'fl', from: 9, to: 11 })
    expect(h.items).toEqual(['flex', 'flow', 'flow-root', 'inline-flex'])
  })
  it('opens every value right after the colon', () => {
    const h = need(find('position: |'))
    expect(h.items).toEqual(['static', 'relative', 'absolute', 'fixed', 'sticky'])
  })
  it('closes when nothing matches or only the typed value is left', () => {
    expect(find('display: zz|')).toBeNull()
    expect(find('display: contents|')).toBeNull()
  })
  it('only opens values at the end of the word unless asked, then tags the current one', () => {
    expect(find('display: fl|ex;')).toBeNull()
    const h = need(find('display: fl|ex;', true))
    expect(h.current).toBe('flex')
    expect(h.typed).toBe('')
    expect(hintTag(h, 'flex')).toBe('current')
  })
  it('lists a written value the table lacks first on an explicit open', () => {
    const h = need(find('opacity: 0.42|;', true))
    expect(h.items[0]).toBe('0.42')
  })
  it('lets the host block a spot', () => {
    const { text, caret } = at('color: |')
    expect(findHint(text, caret, { isBlocked: (p) => p === 'color' })).toBeNull()
  })
})

describe('css hints: values', () => {
  it('merges values other rules use, colours by kind', () => {
    const others = [
      { property: 'gap', value: '20px' },
      { property: 'border', value: '1px solid #abcdef' },
      { property: 'color', value: 'var(--ink)' },
    ]
    expect(valuesFor('gap', others)).toContain('20px')
    expect(valuesFor('color', others)).toEqual(expect.arrayContaining(['var(--ink)']))
    expect(valuesFor('padding', others)).not.toContain('20px')
    expect(valuesFor('unknown-prop')).toEqual(['inherit', 'initial', 'unset', 'revert'])
    expect(valuesFor('--custom')).toEqual([])
  })
  it('filters starts before contains and marks the typed part', () => {
    expect(filterHints(['inline-flex', 'flex', 'grid'], 'fl')).toEqual(['flex', 'inline-flex'])
    expect(hintParts('inline-flex', 'FL')).toEqual({ before: 'inline-', match: 'fl', after: 'ex' })
  })
  it('tags defaults and the no-shadow none', () => {
    const pos = need(find('position: |'))
    expect(hintTag(pos, 'static')).toBe('default')
    expect(hintTag(pos, 'fixed')).toBeNull()
    const sh = need(find('box-shadow: |', true))
    expect(hintTag(sh, 'none')).toBe('no shadow')
  })
})

describe('css hints: picking', () => {
  it('a property writes ": " and puts the caret after it', () => {
    const { text, caret } = at('gap: 4px;\ndisp|')
    const h = need(findHint(text, caret))
    const r = applyHint(text, h, 'display')
    expect(r).toEqual({ text: 'gap: 4px;\ndisplay: ', caret: 19 })
    // ...and its values open next.
    expect(findHint(r.text, r.caret)?.kind).toBe('value')
  })
  it('a property keeps an existing colon', () => {
    const { text } = at('disp: flex;')
    const h = need(findHint(text, 2, { explicit: true }))
    const r = applyHint(text, h, 'display')
    expect(r.text).toBe('display: flex;')
    expect(r.caret).toBe('display: '.length)
  })
  it('a value writes ";" once', () => {
    const { text, caret } = at('display: fl|\ngap: 4px;')
    const r = applyHint(text, need(findHint(text, caret)), 'flex')
    expect(r).toEqual({ text: 'display: flex;\ngap: 4px;', caret: 14 })
    const t2 = 'display: fl;'
    const r2 = applyHint(t2, need(findHint(t2, 11, { explicit: true })), 'grid')
    expect(r2).toEqual({ text: 'display: grid;', caret: 14 })
  })
  it("does not take the next line's semicolon for its own", () => {
    const t = 'display: fl\n;'
    const r = applyHint(t, need(findHint(t, 11)), 'flex')
    expect(r.text).toBe('display: flex;\n;')
  })
  it('previews by swapping only the range', () => {
    const t = 'display: fl\ngap: 4px;'
    expect(previewHint(t, need(findHint(t, 11)), 'inline-flex')).toBe(
      'display: inline-flex\ngap: 4px;',
    )
  })
})
