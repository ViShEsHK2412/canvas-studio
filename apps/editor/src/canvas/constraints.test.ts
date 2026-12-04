import { describe, expect, it } from 'vitest'
import { type ConstrainedChild, constraintOps } from './constraints.ts'

const child = (over: Partial<ConstrainedChild>): ConstrainedChild => ({
  id: 'c',
  rect: { x: 10, y: 10, width: 50, height: 20 },
  constraints: { h: 'left', v: 'top' },
  fixedWidth: true,
  fixedHeight: true,
  ...over,
})

describe('constraintOps', () => {
  const from = { width: 200, height: 100 }
  const to = { width: 300, height: 100 }
  it('right keeps the distance to the right edge', () => {
    expect(constraintOps([child({ constraints: { h: 'right', v: 'top' } })], from, to)).toEqual([
      { op: 'update', id: 'c', set: { x: 110 } },
    ])
  })
  it('left and right stretch, so the width becomes Fixed at the new size', () => {
    expect(constraintOps([child({ constraints: { h: 'leftRight', v: 'top' } })], from, to)).toEqual(
      [{ op: 'update', id: 'c', set: { width: { mode: 'fixed', value: 150 } } }],
    )
  })
  it('nothing to do when the size did not change', () => {
    expect(constraintOps([child({ constraints: { h: 'scale', v: 'scale' } })], from, from)).toEqual(
      [],
    )
  })
})
