import { describe, expect, it } from 'vitest'
import {
  clickValue,
  type SliderConfig,
  type SliderEvent,
  type SliderState,
  sliderTransition,
  stepDecimals,
  valueAt,
} from './sliderRow.machine.ts'

const config: SliderConfig = { min: 0, max: 100, step: 1, precision: 1 }
const idle: SliderState = { kind: 'idle' }
const mods = { shift: false, alt: false }

function run(events: SliderEvent[], c = config, state: SliderState = idle) {
  const effects = []
  for (const event of events) {
    const [next, effect] = sliderTransition(state, event, c)
    state = next
    if (effect) effects.push(effect)
  }
  return { state, effects }
}

describe('SliderRow machine', () => {
  it('maps positions to snapped values and clicks to deciles or steps', () => {
    expect(stepDecimals(1)).toBe(0)
    expect(stepDecimals(0.05)).toBe(2)
    expect(valueAt(0.426, config)).toBe(43)
    expect(valueAt(-1, config)).toBe(0)
    expect(valueAt(2, config)).toBe(100)
    expect(clickValue(0.52, config)).toBe(50) // within 3.125% of a decile
    expect(clickValue(0.45, config)).toBe(45)
    const few: SliderConfig = { min: 0, max: 4, step: 1, precision: 1 }
    expect(clickValue(0.6, few)).toBe(2) // ≤10 steps: nearest step
  })

  it('a click (under 3px of movement) jumps and commits once', () => {
    const { state, effects } = run([
      { type: 'POINTER_DOWN', x: 100, value: 10, jump: true },
      { type: 'POINTER_MOVE', x: 102, fraction: 0.31 },
      { type: 'POINTER_UP', fraction: 0.31 },
    ])
    expect(state).toEqual(idle)
    expect(effects).toEqual([{ type: 'commit', value: 30 }])
  })

  it('pressing on the value text does not jump (a double-click there edits)', () => {
    expect(
      run([
        { type: 'POINTER_DOWN', x: 100, value: 10, jump: false },
        { type: 'POINTER_UP', fraction: 0.9 },
      ]).effects,
    ).toEqual([])
  })

  it('drags with previews and one commit; Escape or lost capture restores', () => {
    const drag: SliderEvent[] = [
      { type: 'POINTER_DOWN', x: 100, value: 10, jump: true },
      { type: 'POINTER_MOVE', x: 110, fraction: 0.2 },
      { type: 'POINTER_MOVE', x: 150, fraction: 0.6 },
    ]
    expect(run([...drag, { type: 'POINTER_UP', fraction: 0.6 }]).effects).toEqual([
      { type: 'preview', value: 20 },
      { type: 'preview', value: 60 },
      { type: 'commit', value: 60 },
    ])
    for (const type of ['ESCAPE', 'POINTER_CANCEL'] as const) {
      const { state, effects } = run([...drag, { type }])
      expect(state).toEqual(idle)
      expect(effects.at(-1)).toEqual({ type: 'cancel' })
    }
    // Dragging back to where it started is a cancel, not a no-op commit.
    expect(
      run([
        ...drag,
        { type: 'POINTER_MOVE', x: 101, fraction: 0.1 },
        { type: 'POINTER_UP', fraction: 0.1 },
      ]).effects.at(-1),
    ).toEqual({ type: 'cancel' })
  })

  it('keys preview while held and commit once on release', () => {
    const key = (k: Extract<SliderEvent, { type: 'KEY' }>['key'], m = mods): SliderEvent => ({
      type: 'KEY',
      key: k,
      modifiers: m,
      value: 50,
    })
    expect(run([key('up'), key('up'), { type: 'KEY_UP' }]).effects).toEqual([
      { type: 'preview', value: 51 },
      { type: 'preview', value: 52 },
      { type: 'commit', value: 52 },
    ])
    expect(run([key('up', { shift: true, alt: false })]).effects).toEqual([
      { type: 'preview', value: 60 },
    ])
    expect(run([key('down', { shift: false, alt: true })]).effects).toEqual([
      { type: 'preview', value: 49.9 },
    ])
    expect(run([key('pageDown')]).effects).toEqual([{ type: 'preview', value: 40 }])
    expect(run([key('home')]).effects).toEqual([{ type: 'preview', value: 0 }])
    expect(run([key('end'), key('up'), { type: 'KEY_UP' }]).effects.at(-1)).toEqual({
      type: 'commit',
      value: 100,
    })
    expect(run([key('up'), { type: 'ESCAPE' }]).effects.at(-1)).toEqual({ type: 'cancel' })
  })

  it('edits with math, rejects garbage, cancels unchanged or empty input', () => {
    const edit = (draft: string, value: number | null = 10) =>
      run([{ type: 'EDIT', value }, { type: 'TYPE', draft }, { type: 'COMMIT' }])
    expect(edit('12*2').effects).toEqual([{ type: 'commit', value: 24 }])
    expect(edit('+5').effects).toEqual([{ type: 'commit', value: 15 }])
    expect(edit('500').effects).toEqual([{ type: 'commit', value: 100 }])
    expect(edit('10').effects).toEqual([{ type: 'cancel' }])
    expect(edit(' ').effects).toEqual([{ type: 'cancel' }])
    expect(edit('7', null).effects).toEqual([{ type: 'commit', value: 7 }])
    const bad = edit('abc')
    expect(bad.effects).toEqual([{ type: 'invalid' }])
    expect(bad.state.kind).toBe('editing')
    expect(
      run([{ type: 'EDIT', value: 10 }, { type: 'TYPE', draft: '90' }, { type: 'ESCAPE' }]).effects,
    ).toEqual([{ type: 'cancel' }])
  })

  it('mixed values: keys start from min, any committed value counts as a change', () => {
    expect(
      run([{ type: 'KEY', key: 'up', modifiers: mods, value: null }, { type: 'KEY_UP' }]).effects,
    ).toEqual([
      { type: 'preview', value: 1 },
      { type: 'commit', value: 1 },
    ])
  })
})
