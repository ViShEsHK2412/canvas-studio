import { describe, expect, it } from 'vitest'
import {
  featureDiff,
  foldRuns,
  fromLines,
  linkPatch,
  normalText,
  patchStyle,
  sameStyle,
  sameText,
  styleRange,
  type TextContent,
  toLines,
  trimParagraphs,
} from './runs.ts'

/* The run model for research 21: list state per paragraph, links and OpenType features. */

describe('paragraphs pass through the run model', () => {
  const listed: TextContent = {
    characters: 'one\ntwo\nthree',
    runs: [{ start: 0, length: 3, style: { weight: 700 } }],
    paragraphs: [{ list: 'bullet' }, { list: 'number', level: 2 }],
  }

  it('fromLines keeps paragraphs, trimmed; text without lists has no key', () => {
    expect(fromLines(toLines(listed), listed.paragraphs)).toEqual(listed)
    expect(fromLines(toLines(listed), [{}, {}, {}])).not.toHaveProperty('paragraphs')
    expect(fromLines(toLines(listed))).not.toHaveProperty('paragraphs')
    // More styles than paragraphs: the extra ones go.
    expect(fromLines([[]], [{ list: 'bullet' }, { list: 'bullet' }]).paragraphs).toEqual([
      { list: 'bullet' },
    ])
  })

  it('normal form: level 1 left out, levels without a list dropped, trailing plain trimmed', () => {
    expect(
      trimParagraphs([{ list: 'bullet', level: 1 }, {}, { list: 'number', level: 3 }, {}], 4),
    ).toEqual([{ list: 'bullet' }, {}, { list: 'number', level: 3 }])
    expect(trimParagraphs([{}, {}], 2)).toBeUndefined()
  })

  it('styling a range, folding runs and comparing keep the lists', () => {
    const styled = styleRange(listed, 4, 7, { italic: true })
    expect(styled.paragraphs).toEqual(listed.paragraphs)
    expect(foldRuns(listed).text.paragraphs).toEqual(listed.paragraphs)
    expect(normalText(listed)).toEqual(listed)
    expect(sameText(listed, { ...listed, paragraphs: [{ list: 'bullet' }] })).toBe(false)
    expect(
      sameText(listed, {
        ...listed,
        paragraphs: [{ list: 'bullet', level: 1 }, { list: 'number', level: 2 }, {}],
      }),
    ).toBe(true)
  })

  it('text written before lists keeps its runs exactly', () => {
    const old: TextContent = {
      characters: 'Bold\nplain',
      runs: [{ start: 0, length: 4, style: { weight: 700, color: '#ff0000' } }],
    }
    expect(normalText(old)).toEqual(old)
    expect(foldRuns(old, { size: 20 }).text).toEqual(old)
  })
})

describe('OpenType features on runs', () => {
  it('a range stores only its difference from the node', () => {
    expect(featureDiff({ tnum: true }, undefined)).toEqual({ tnum: true })
    expect(featureDiff({ tnum: true }, { tnum: true })).toBeUndefined()
    // The node has tnum; the range shows none: it turns tnum off.
    expect(featureDiff(undefined, { tnum: true })).toEqual({ tnum: false })
    expect(featureDiff({ liga: false }, undefined)).toEqual({ liga: false })
    expect(patchStyle(null, { features: { tnum: true } }, { features: { tnum: true } })).toBeNull()
    expect(patchStyle(null, { features: { zero: true } }, { features: { tnum: true } })).toEqual({
      features: { tnum: false, zero: true },
    })
    expect(patchStyle({ features: { zero: true } }, { features: undefined })).toBeNull()
  })

  it('equal feature maps are the same style (runs merge)', () => {
    expect(sameStyle({ features: { tnum: true } }, { features: { tnum: true } })).toBe(true)
    expect(sameStyle({ features: { tnum: true } }, { features: { zero: true } })).toBe(false)
    const text = fromLines([
      [
        { text: 'a', style: { features: { tnum: true } } },
        { text: 'b', style: { features: { tnum: true } } },
      ],
    ])
    expect(text.runs).toEqual([{ start: 0, length: 2, style: { features: { tnum: true } } }])
  })

  it('features every character has fold into the node font', () => {
    const folded = foldRuns(
      { characters: 'ab', runs: [{ start: 0, length: 2, style: { features: { zero: true } } }] },
      { features: { tnum: true } },
    )
    expect(folded.font.features).toEqual({ tnum: true, zero: true })
    expect(folded.text.runs).toEqual([])
  })
})

describe('links', () => {
  it('creating a link underlines the range; removing it takes the underline away', () => {
    const url = 'https://example.com'
    const linked = styleRange({ characters: 'go there', runs: [] }, 3, 8, linkPatch(url))
    expect(linked.runs).toEqual([
      { start: 3, length: 5, style: { link: url, decoration: 'underline' } },
    ])
    const unlinked = styleRange(linked, 0, 8, linkPatch(null))
    expect(unlinked.runs).toEqual([])
  })

  it('keeps a decoration the range already had', () => {
    const struck = {
      characters: 'go',
      runs: [{ start: 0, length: 2, style: { decoration: 'strike' as const } }],
    }
    expect(styleRange(struck, 0, 2, linkPatch('mailto:a@b.co')).runs).toEqual([
      { start: 0, length: 2, style: { decoration: 'strike', link: 'mailto:a@b.co' } },
    ])
  })

  it('neighbouring ranges with different links never merge', () => {
    const text = fromLines([
      [
        { text: 'a', style: { link: 'https://a.example' } },
        { text: 'b', style: { link: 'https://b.example' } },
      ],
    ])
    expect(text.runs).toHaveLength(2)
  })
})
