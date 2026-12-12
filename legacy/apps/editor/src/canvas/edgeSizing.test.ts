import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { edgeSizing } from './edgeSizing.ts'

const node = (over: Partial<CanvasNode>): CanvasNode => ({
  id: 'n',
  type: 'text',
  name: 'N',
  parentId: 'f',
  children: [],
  ...over,
})
const plain = { alt: false, autoLayout: false, inFlow: false }

describe('double-click an edge handle (FEEL.md §5)', () => {
  const wrapped = node({ width: { mode: 'fixed', value: 120 }, height: { mode: 'hug' } })
  it('text: right or left edge → auto width, bottom or top edge → auto height', () => {
    expect(edgeSizing(wrapped, 'e', plain)).toEqual({
      width: { mode: 'hug' },
      height: { mode: 'hug' },
    })
    expect(edgeSizing(wrapped, 'w', plain)).toEqual({
      width: { mode: 'hug' },
      height: { mode: 'hug' },
    })
    const fixed = node({
      width: { mode: 'fixed', value: 120 },
      height: { mode: 'fixed', value: 60 },
    })
    expect(edgeSizing(fixed, 's', plain)).toEqual({ height: { mode: 'hug' } })
  })
  it('corners and changes that change nothing do nothing', () => {
    expect(edgeSizing(wrapped, 'se', plain)).toBeNull()
    expect(edgeSizing(node({}), 'e', plain)).toBeNull()
    expect(edgeSizing(wrapped, 's', plain)).toBeNull()
  })
  it('auto layout hugs; Alt fills inside auto layout; min / max are kept', () => {
    const frame = node({ type: 'frame', width: { mode: 'fixed', value: 300, min: 100 } })
    expect(edgeSizing(frame, 'e', { ...plain, autoLayout: true })).toEqual({
      width: { mode: 'hug', min: 100 },
    })
    expect(edgeSizing(frame, 'e', plain)).toBeNull()
    expect(edgeSizing(frame, 'w', { ...plain, alt: true, inFlow: true })).toEqual({
      width: { mode: 'fill', min: 100 },
    })
    expect(edgeSizing(frame, 'w', { ...plain, alt: true })).toBeNull()
  })
})
