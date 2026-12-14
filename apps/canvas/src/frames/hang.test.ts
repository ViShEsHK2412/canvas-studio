import { describe, expect, it } from 'vitest'
import { ALONE_MS, blame } from './hang.ts'

const NOW = 100_000

describe('blame', () => {
  it('blames nobody with no suspects', () => {
    expect(blame([], NOW)).toBeNull()
  })

  it('blames the only page running', () => {
    expect(blame([{ id: 'a', touchedAt: 10 }], NOW)).toBe('a')
  })

  it('blames the page touched well after the others', () => {
    const late = 1000 + ALONE_MS + 1
    expect(
      blame(
        [
          { id: 'a', touchedAt: 1000 },
          { id: 'b', touchedAt: late },
        ],
        NOW,
      ),
    ).toBe('b')
  })

  it('blames nobody when pages started together', () => {
    expect(
      blame(
        [
          { id: 'a', touchedAt: 1000 },
          { id: 'b', touchedAt: 1400 },
        ],
        NOW,
      ),
    ).toBeNull()
  })

  it('clears pages started after the renderer last answered', () => {
    // A loops from 6 s after loading; B starts at 8 s, behind the hang, and is not the cause.
    const s = [
      { id: 'looper', touchedAt: 0 },
      { id: 'next', touchedAt: 8000 },
    ]
    expect(blame(s, 7000)).toBe('looper')
  })

  it('blames nobody when every suspect started after the last answer', () => {
    expect(blame([{ id: 'a', touchedAt: 9000 }], 7000)).toBeNull()
  })
})
