import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { opsFor } from './edit.ts'

const node = (props: Partial<CanvasNode>): CanvasNode => ({
  id: 'a',
  type: 'rect',
  name: 'A',
  parentId: 'p',
  children: [],
  ...props,
})

describe('opsFor', () => {
  it('sends nothing when the values are already there (no empty undo step)', () => {
    const n = node({ x: 10, radius: [1, 2, 3, 4] })
    expect(opsFor([n], () => ({ set: { x: 10, radius: [1, 2, 3, 4] } }))).toEqual([])
    expect(opsFor([n], () => ({ unset: ['opacity'] }))).toEqual([])
  })
  it('keeps only the values that change', () => {
    const n = node({ x: 10, y: 5 })
    expect(opsFor([n], () => ({ set: { x: 10, y: 6 } }))).toEqual([
      { op: 'update', id: 'a', set: { y: 6 } },
    ])
  })
})
