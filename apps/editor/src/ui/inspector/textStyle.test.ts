import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import type { Editor } from './edit.ts'
import { formatChange, splitChange, textStyleProps, viewOf } from './textStyle.ts'

const node: CanvasNode = {
  id: 't',
  type: 'text',
  name: 'T',
  parentId: 'f',
  children: [],
  font: { size: 16, align: 'center' },
  fills: [{ type: 'solid', color: '#000', opacity: 1, visible: true }],
  text: {
    characters: 'abcd',
    runs: [{ start: 0, length: 2, style: { size: 30, color: '#f00' } }],
  },
}

describe('per-range panel edits (textStyle.ts)', () => {
  it('a view lays a run over the layer font and fills', () => {
    const v = viewOf(node, { size: 30, color: '#f00' })
    expect(v.font).toEqual({ size: 30, align: 'center' })
    expect(v.fills).toEqual([{ type: 'solid', color: '#f00', opacity: 1, visible: true }])
    expect(viewOf(node, null)).toBe(node)
  })

  it('splits run keys from paragraph keys', () => {
    const v = viewOf(node, { size: 30 })
    const split = splitChange(
      v,
      { set: { font: { ...v.font, weight: 700, align: 'right' }, name: 'X' } },
      true,
    )
    expect(split.run).toEqual({ weight: 700 })
    expect(split.font).toEqual({ align: 'right' })
    expect(split.set).toEqual({ name: 'X' })
  })

  it('one opaque solid fill becomes the range colour; anything else stays a layer fill', () => {
    const solid = { type: 'solid' as const, color: '#00f', opacity: 1, visible: true }
    expect(splitChange(node, { set: { fills: [solid] } }, true).run).toEqual({ color: '#00f' })
    const faded = { ...solid, opacity: 0.5 }
    expect(splitChange(node, { set: { fills: [faded] } }, true).set.fills).toEqual([faded])
    expect(splitChange(node, { set: { fills: [solid] } }, false).set.fills).toEqual([solid])
  })

  it('not typing: a change is layer-wide and clears that key from every run', () => {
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
    // Two styles in the text: the panel sees two views (Size reads "Mixed").
    expect(props.nodes.map((n) => n.font?.size)).toEqual([30, 16])
    void props.ed.commit((n) => ({ set: { font: { ...n.font, size: 24 } } }), 'font size')
    expect(built).toEqual({
      set: {
        font: { size: 24, align: 'center' },
        text: {
          characters: 'abcd',
          runs: [{ start: 0, length: 2, style: { color: '#f00' } }],
        },
      },
    })
  })
})

describe('Ctrl+B / I / U on selected text layers (break 2g L5)', () => {
  const bold = {
    ...node,
    text: { characters: 'abcd', runs: [{ start: 0, length: 2, style: { weight: 700 } }] },
  }

  it('bolds the whole layer when some of it is regular, and clears the bold range', () => {
    const change = formatChange([bold], 'bold')
    expect(change?.(bold)).toEqual({
      set: {
        font: { size: 16, align: 'center', weight: 700 },
        text: { characters: 'abcd', runs: [] },
      },
    })
  })

  it('turns bold off when every character of every selected layer is bold', () => {
    const allBold = { ...node, id: 'u', font: { weight: 700 } }
    const change = formatChange([allBold], 'bold')
    expect(change?.(allBold)?.set?.font).toEqual({})
  })

  it('ignores non-text layers, and gives nothing when no text layer is selected', () => {
    const rect = { ...node, id: 'r', type: 'rect' } as CanvasNode
    expect(formatChange([rect], 'italic')).toBeNull()
    expect(formatChange([rect, node], 'italic')?.(rect)).toBeNull()
  })
})
