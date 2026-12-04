import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { collectColors, colorKey, recolor } from './colors.tsx'

const node = (extra: Partial<CanvasNode>): CanvasNode =>
  ({ id: 't', type: 'text', name: 'T', parentId: 'f', children: [], ...extra }) as CanvasNode

describe('selection colors and text ranges (break 2g L3)', () => {
  const text = node({
    fills: [{ type: 'solid', color: '#000000', opacity: 1, visible: true }],
    text: {
      characters: 'Red and blue',
      runs: [
        { start: 0, length: 3, style: { color: '#FF0000' } },
        { start: 8, length: 4, style: { color: '#0000ff', weight: 700 } },
      ],
    },
  })

  it('lists a range colour next to the fills', () => {
    expect(collectColors([text]).map((g) => g.key)).toEqual(
      expect.arrayContaining([colorKey('#000000'), colorKey('#ff0000'), colorKey('#0000ff')]),
    )
  })

  it('recolours the matching ranges and keeps their other styles', () => {
    const change = recolor(colorKey('#0000ff'), { color: '#00ff00', opacity: 1 })
    const result = change(text)
    expect(result?.set?.fills).toBeUndefined()
    expect(result?.set?.text?.runs).toEqual([
      { start: 0, length: 3, style: { color: '#FF0000' } },
      { start: 8, length: 4, style: { color: '#00FF00', weight: 700 } },
    ])
  })
})
