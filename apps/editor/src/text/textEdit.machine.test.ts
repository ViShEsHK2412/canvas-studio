import { describe, expect, it } from 'vitest'
import {
  IDLE,
  type TextEditEffect,
  type TextEditEvent,
  type TextEditState,
  transition,
} from './textEdit.machine.ts'

function run(events: TextEditEvent[], from: TextEditState = IDLE) {
  let state = from
  const effects: TextEditEffect[] = []
  for (const e of events) {
    const [next, fx] = transition(state, e)
    state = next
    effects.push(...fx)
  }
  return { state, effects }
}

const end = (id: string, save: boolean, conflict = false): TextEditEffect => ({
  type: 'end',
  id,
  save,
  conflict,
})

describe('text edit session', () => {
  it('begin mounts; typing previews; commit ends once with save', () => {
    const { state, effects } = run([
      { type: 'BEGIN', id: 'a' },
      { type: 'CHANGE' },
      { type: 'CHANGE' },
      { type: 'COMMIT' },
    ])
    expect(state).toEqual(IDLE)
    expect(effects).toEqual([
      { type: 'mount', id: 'a' },
      { type: 'preview' },
      { type: 'preview' },
      end('a', true),
    ])
  })

  it('ignores everything but BEGIN while idle', () => {
    for (const type of ['CHANGE', 'COMMIT', 'CANCEL', 'REMOTE', 'GONE'] as const) {
      expect(transition(IDLE, { type })).toEqual([IDLE, []])
    }
  })

  it('BEGIN on the same layer is a no-op; on another saves the first', () => {
    expect(
      run([
        { type: 'BEGIN', id: 'a' },
        { type: 'BEGIN', id: 'a' },
      ]).effects,
    ).toHaveLength(1)
    const { state, effects } = run([
      { type: 'BEGIN', id: 'a' },
      { type: 'BEGIN', id: 'b' },
    ])
    expect(state).toMatchObject({ kind: 'editing', id: 'b' })
    expect(effects.slice(1)).toEqual([end('a', true), { type: 'mount', id: 'b' }])
  })

  it('IME: no previews mid-composition, one preview when it ends', () => {
    const { effects } = run([
      { type: 'BEGIN', id: 'a' },
      { type: 'COMPOSITION_START' },
      { type: 'CHANGE' },
      { type: 'CHANGE' },
      { type: 'COMPOSITION_END' },
    ])
    expect(effects).toEqual([{ type: 'mount', id: 'a' }, { type: 'preview' }])
  })

  it('IME: commit mid-composition waits for the composition to finish', () => {
    const mid = run([
      { type: 'BEGIN', id: 'a' },
      { type: 'COMPOSITION_START' },
      { type: 'CHANGE' },
      { type: 'COMMIT' },
    ])
    expect(mid.state).toMatchObject({ kind: 'editing', endPending: true })
    expect(mid.effects).toEqual([{ type: 'mount', id: 'a' }])
    const done = run([{ type: 'COMPOSITION_END' }], mid.state)
    expect(done.state).toEqual(IDLE)
    expect(done.effects).toEqual([{ type: 'preview' }, end('a', true)])
  })

  it('cancel discards, even mid-composition', () => {
    const { state, effects } = run([
      { type: 'BEGIN', id: 'a' },
      { type: 'COMPOSITION_START' },
      { type: 'CANCEL' },
    ])
    expect(state).toEqual(IDLE)
    expect(effects.at(-1)).toEqual(end('a', false))
  })

  it('a change from elsewhere notifies once and marks the save as a conflict', () => {
    const { effects } = run([
      { type: 'BEGIN', id: 'a' },
      { type: 'REMOTE' },
      { type: 'REMOTE' },
      { type: 'COMMIT' },
    ])
    expect(effects).toEqual([
      { type: 'mount', id: 'a' },
      { type: 'notify', message: 'conflict' },
      end('a', true, true),
    ])
  })

  it('the node disappearing ends without saving', () => {
    const { state, effects } = run([{ type: 'BEGIN', id: 'a' }, { type: 'GONE' }])
    expect(state).toEqual(IDLE)
    expect(effects.slice(1)).toEqual([end('a', false), { type: 'notify', message: 'gone' }])
  })
})
