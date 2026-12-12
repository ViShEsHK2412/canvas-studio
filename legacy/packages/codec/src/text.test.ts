import type { CanvasNode, ParagraphStyle } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { cssFor, runCss, TEXT_RULES } from './css.ts'
import { cleanFeatures, featureCss, featureOn, listMarks, paragraphAttrs } from './text.ts'

const text = (extra: Partial<CanvasNode>): CanvasNode => ({
  id: 't',
  type: 'text',
  name: 'T',
  parentId: 'f',
  children: [],
  ...extra,
})

describe('OpenType features → CSS', () => {
  it('emits one sorted font-feature-settings list, and kern as font-kerning', () => {
    expect(featureCss({ zero: true, tnum: true, liga: false })).toEqual({
      'font-feature-settings': '"liga" 0, "tnum" 1, "zero" 1',
    })
    expect(featureCss({ kern: false })).toEqual({ 'font-kerning': 'none' })
    expect(featureCss(undefined)).toEqual({})
    expect(featureCss({})).toEqual({})
  })

  it('the node font carries its features', () => {
    const css = cssFor(text({ font: { features: { frac: true, kern: false } } }), undefined)
    expect(css['font-feature-settings']).toBe('"frac" 1')
    expect(css['font-kerning']).toBe('none')
  })

  it('a run merges its features over the node font (a span replaces the whole list)', () => {
    expect(runCss({ features: { zero: true } }, { features: { tnum: true } })).toEqual({
      'font-feature-settings': '"tnum" 1, "zero" 1',
    })
    // The run turns the node's feature off.
    expect(runCss({ features: { tnum: false } }, { features: { tnum: true } })).toEqual({
      'font-feature-settings': '"tnum" 0',
    })
    // A run with no features inherits the node's list.
    expect(runCss({ weight: 700 }, { features: { tnum: true } })).toEqual({ 'font-weight': '700' })
    expect(runCss({ features: { kern: true } }, { features: { kern: false } })).toEqual({
      'font-feature-settings': 'normal',
      'font-kerning': 'normal',
    })
  })

  it('a link adds no CSS (it draws as the text does)', () => {
    expect(runCss({ link: 'https://example.com' })).toEqual({})
  })

  it('cleanFeatures keeps only what differs from the defaults', () => {
    expect(cleanFeatures({ liga: true, tnum: false, zero: true, kern: false })).toEqual({
      kern: false,
      zero: true,
    })
    expect(cleanFeatures({ liga: true })).toBeUndefined()
    expect(featureOn(undefined, 'liga')).toBe(true)
    expect(featureOn({ liga: false }, 'liga')).toBe(false)
    expect(featureOn(undefined, 'tnum')).toBe(false)
  })
})

describe('lists', () => {
  const marks = (characters: string, paragraphs: ParagraphStyle[]) =>
    listMarks({ characters, paragraphs })

  it('is null for every paragraph of text without lists', () => {
    expect(listMarks({ characters: 'a\nb' })).toEqual([null, null])
    expect(listMarks(undefined)).toEqual([null])
  })

  it('numbers each level on its own (open-pencil textListItems)', () => {
    const m = marks('a\nb\nc\nd\ne\nf', [
      { list: 'number' },
      { list: 'number', level: 2 },
      { list: 'number', level: 2 },
      { list: 'number' },
      { list: 'number', level: 2 },
      {},
    ])
    expect(m.map((x) => x && `${x.level}:${x.ordinal}`)).toEqual([
      '1:1',
      '2:1',
      '2:2',
      // the deeper items left level 1 running
      '1:2',
      // a shallower item restarted level 2
      '2:1',
      null,
    ])
  })

  it('a plain paragraph or the other kind restarts the count', () => {
    const m = marks('a\nb\nc\nd\ne', [
      { list: 'number' },
      { list: 'number' },
      {},
      { list: 'number' },
      { list: 'bullet' },
    ])
    expect(m.map((x) => x?.ordinal ?? null)).toEqual([1, 2, null, 1, 1])
  })

  it('paragraph attributes: data-list / data-level, and counter-set for numbers', () => {
    expect(paragraphAttrs(null)).toEqual({ attrs: {}, css: {} })
    expect(paragraphAttrs({ list: 'bullet', level: 2, ordinal: 3 })).toEqual({
      attrs: { 'data-list': 'bullet', 'data-level': '2' },
      css: {},
    })
    expect(paragraphAttrs({ list: 'number', level: 1, ordinal: 3 })).toEqual({
      attrs: { 'data-list': 'number', 'data-level': '1' },
      css: { 'counter-set': 'list-item 3' },
    })
  })

  it('text rules render list paragraphs as list items with a 1.5em indent per level', () => {
    expect(TEXT_RULES).toContain('p[data-list] { display: list-item;')
    expect(TEXT_RULES).toContain(
      'p[data-level="2"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 1.5em); }',
    )
    expect(TEXT_RULES).toContain(
      'p[data-list] + p[data-list] { margin-top: var(--cs-list-spacing, 0px); }',
    )
  })

  it('list spacing, hanging lists and the marker colour on gradient text', () => {
    const css = cssFor(
      text({
        font: { listSpacing: 6, hangingList: true },
        fills: [
          {
            type: 'linear',
            angle: 90,
            opacity: 1,
            visible: true,
            stops: [
              { position: 1, color: '#00f', opacity: 1 },
              { position: 0, color: '#f00', opacity: 1 },
            ],
          },
        ],
        text: { characters: 'a', runs: [], paragraphs: [{ list: 'bullet' }] },
      }),
      undefined,
    )
    expect(css['--cs-list-spacing']).toBe('6px')
    expect(css['--cs-list-hang']).toBe('0px')
    expect(css['--cs-marker-color']).toBe('#f00')
  })

  it('text without lists gets none of the list CSS', () => {
    const css = cssFor(text({ font: { size: 12 }, text: { characters: 'a', runs: [] } }), undefined)
    expect(
      Object.keys(css).some((k) => k.startsWith('--cs-list') || k === '--cs-marker-color'),
    ).toBe(false)
  })
})
