import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import type { Editor } from '../ui/inspector/edit.ts'
import { textStyleProps, viewOf } from '../ui/inspector/textStyle.ts'
import {
  numberPositionChanges,
  numberPositionOf,
  numberStyleChanges,
  numberStyleOf,
  withFeatures,
} from './features.ts'

describe('OpenType helpers (open-pencil features.ts port)', () => {
  it('withFeatures stores only what differs from the font default', () => {
    expect(withFeatures(undefined, { tnum: true })).toEqual({ tnum: true })
    expect(withFeatures({ tnum: true }, { tnum: null })).toBeUndefined()
    expect(withFeatures(undefined, { liga: false })).toEqual({ liga: false })
    expect(withFeatures({ liga: false }, { liga: true })).toBeUndefined()
  })

  it('number style writes exactly its pair', () => {
    const tab = withFeatures({ zero: true }, numberStyleChanges('tabular-lining'))
    expect(tab).toEqual({ lnum: true, tnum: true, zero: true })
    expect(numberStyleOf(tab)).toBe('tabular-lining')
    const old = withFeatures(tab, numberStyleChanges('proportional-oldstyle'))
    expect(old).toEqual({ onum: true, pnum: true, zero: true })
    expect(withFeatures(old, numberStyleChanges('default'))).toEqual({ zero: true })
    // One of a pair alone is no named style.
    expect(numberStyleOf({ tnum: true })).toBe('default')
  })

  it('number position switches sups and subs', () => {
    const sup = withFeatures(undefined, numberPositionChanges('sups'))
    expect(sup).toEqual({ sups: true })
    expect(numberPositionOf(sup)).toBe('sups')
    expect(withFeatures(sup, numberPositionChanges('subs'))).toEqual({ subs: true })
    expect(withFeatures(sup, numberPositionChanges('normal'))).toBeUndefined()
  })
})

describe('features through the Typography routing (textStyle.ts)', () => {
  const node: CanvasNode = {
    id: 't',
    type: 'text',
    name: 'T',
    parentId: 'f',
    children: [],
    font: { features: { tnum: true } },
    text: {
      characters: 'abcd',
      runs: [{ start: 0, length: 2, style: { features: { zero: true } } }],
    },
  }

  it('a view shows the layer features with the range own over them', () => {
    expect(viewOf(node, { features: { zero: true } }).font?.features).toEqual({
      tnum: true,
      zero: true,
    })
    expect(viewOf(node, { features: { tnum: false } }).font).toEqual({})
  })

  it('a layer-wide change sets the font features and clears them from runs', () => {
    let built: ReturnType<Parameters<Editor['commit']>[0]> = null
    const ed: Editor = {
      preview: () => {},
      cancel: () => {},
      commit: (change) => {
        built = change(node)
        return Promise.resolve()
      },
    }
    const props = textStyleProps([node], ed, null, null)
    void props.ed.commit(
      (n) => ({ set: { font: { ...n.font, features: { frac: true } } } }),
      'OpenType features',
    )
    expect(built).toEqual({
      set: {
        font: { features: { frac: true } },
        text: { characters: 'abcd', runs: [] },
      },
    })
  })
})
