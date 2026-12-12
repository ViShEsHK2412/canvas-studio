import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { firstChild, parentOf, pathTo, pick, sibling, toggle } from './selection.ts'

const nodes: CanvasNode[] = [
  { id: 'p', type: 'page', name: 'P', parentId: null, children: ['f'] },
  { id: 'f', type: 'frame', name: 'F', parentId: 'p', children: ['card', 'card2', 'lockd'] },
  { id: 'card', type: 'frame', name: 'Card', parentId: 'f', children: ['title', 'btn'] },
  { id: 'title', type: 'text', name: 'Title', parentId: 'card', children: [] },
  { id: 'btn', type: 'frame', name: 'Button', parentId: 'card', children: ['label'] },
  { id: 'label', type: 'text', name: 'Label', parentId: 'btn', children: [] },
  { id: 'card2', type: 'frame', name: 'Card 2', parentId: 'f', children: ['title2'] },
  { id: 'title2', type: 'text', name: 'Title 2', parentId: 'card2', children: [] },
  { id: 'lockd', type: 'rect', name: 'Locked', parentId: 'f', children: [], locked: true },
]
const byId = new Map(nodes.map((n) => [n.id, n]))
const get = (id: string) => byId.get(id)
const labelPath = pathTo(get, 'f', 'label')

describe('pick (Figma selection rules)', () => {
  it('builds the path from the frame down', () => {
    expect(labelPath).toEqual(['f', 'card', 'btn', 'label'])
    expect(pathTo(get, 'f', 'nope')).toEqual([])
  })

  it('a plain click selects the topmost direct child of the frame', () => {
    expect(pick(get, labelPath, [], 'click')).toBe('card')
    expect(pick(get, ['f'], [], 'click')).toBe('f')
  })

  it('stays at the current depth on the selected node or its siblings', () => {
    expect(pick(get, labelPath, ['btn'], 'click')).toBe('btn')
    // A selected top-level frame doesn't capture clicks on its children.
    expect(pick(get, labelPath, ['f'], 'click')).toBe('card')
    expect(pick(get, ['f'], ['f'], 'click')).toBe('f')
    expect(pick(get, pathTo(get, 'f', 'title'), ['btn'], 'click')).toBe('title')
    // Clicking another card while a card's child is selected goes back to the top level.
    expect(pick(get, pathTo(get, 'f', 'title2'), ['title'], 'click')).toBe('card2')
  })

  it('Ctrl+click goes to the deepest; double-click goes one level deeper', () => {
    expect(pick(get, labelPath, [], 'deep')).toBe('label')
    expect(pick(get, labelPath, ['card'], 'descend')).toBe('btn')
    expect(pick(get, labelPath, ['btn'], 'descend')).toBe('label')
    expect(pick(get, labelPath, ['label'], 'descend')).toBe('label')
  })

  it('children of a locked layer are skipped too', () => {
    const lockedCard = (id: string) =>
      id === 'card' ? { ...(get(id) as CanvasNode), locked: true } : get(id)
    expect(pick(lockedCard, labelPath, [], 'deep')).toBe('f')
    expect(firstChild(lockedCard, 'f')).toBe('card2')
  })

  it('locked nodes are skipped by walking up', () => {
    expect(pick(get, ['f', 'lockd'], [], 'click')).toBe('f')
    expect(pick(get, ['f', 'lockd'], [], 'deep')).toBe('f')
  })
})

describe('keyboard navigation', () => {
  it('Enter, parent, siblings and toggling', () => {
    expect(firstChild(get, 'card')).toBe('title')
    expect(firstChild(get, 'title')).toBeNull()
    expect(parentOf(get, 'btn')).toBe('card')
    expect(parentOf(get, 'f')).toBeNull()
    expect(sibling(get, 'card', 1)).toBe('card2')
    // No wrap-around (locked 'lockd' is skipped), so Tab can leave the canvas.
    expect(sibling(get, 'card2', 1)).toBeNull()
    expect(sibling(get, 'card', -1)).toBeNull()
    expect(sibling(get, 'card2', -1)).toBe('card')
    expect(toggle(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggle(['a'], 'b')).toEqual(['a', 'b'])
  })
})
