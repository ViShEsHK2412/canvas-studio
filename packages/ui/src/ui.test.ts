import { describe, expect, it } from 'vitest'
import { evaluate } from './math.ts'
import {
  type NumberFieldConfig,
  type NumberFieldState,
  resolvePercent,
  transition,
} from './numberField.machine.ts'

describe('evaluate', () => {
  it('does arithmetic, relative edits and rejects everything else', () => {
    expect(evaluate('12*2')).toBe(24)
    expect(evaluate(' (1 + 2) * 3 ')).toBe(9)
    expect(evaluate('-5')).toBe(-5)
    expect(evaluate('--5')).toBe(5)
    expect(evaluate('1,5')).toBe(1.5)
    expect(evaluate('.5')).toBe(0.5)
    expect(evaluate('+10', 5)).toBe(15)
    expect(evaluate('*2', 5)).toBe(10)
    expect(evaluate('/4', 10)).toBe(2.5)
    expect(evaluate('-3', 10)).toBe(-3)
    for (const bad of [
      '',
      'abc',
      '1/0',
      '2**3',
      'alert(1)',
      '1+',
      '(1',
      '1)',
      '1e999',
      `${'(('.repeat(60)}1`,
    ]) {
      expect(evaluate(bad)).toBeNull()
    }
    expect(evaluate('1'.repeat(250))).toBeNull()
  })
})

const config: NumberFieldConfig = { step: 1, min: 0, max: 100, precision: 2, pxPerStep: 2 }
const idle: NumberFieldState = { kind: 'idle' }
const mods = { shift: false, alt: false }

function run(state: NumberFieldState, events: Parameters<typeof transition>[1][]) {
  const effects = []
  for (const event of events) {
    const [next, effect] = transition(state, event, config)
    state = next
    if (effect) effects.push(effect)
  }
  return { state, effects }
}

describe('NumberField machine', () => {
  it('a click without movement is not a scrub', () => {
    const { state, effects } = run(idle, [
      { type: 'POINTER_DOWN', value: 10 },
      { type: 'POINTER_MOVE', movementX: 2, modifiers: mods },
      { type: 'POINTER_UP' },
    ])
    expect(state.kind).toBe('idle')
    expect(effects).toEqual([])
  })

  it('scrubs with previews, clamps, then commits once', () => {
    const { effects } = run(idle, [
      { type: 'POINTER_DOWN', value: 10 },
      { type: 'POINTER_MOVE', movementX: 4, modifiers: mods },
      { type: 'POINTER_MOVE', movementX: 400, modifiers: mods },
      { type: 'POINTER_UP' },
    ])
    expect(effects).toEqual([
      { type: 'preview', value: 12 },
      { type: 'preview', value: 100 },
      { type: 'commit', value: 100 },
    ])
  })

  it('shift scrubs 10x, alt 0.1x; Escape and lost capture cancel', () => {
    expect(
      run(idle, [
        { type: 'POINTER_DOWN', value: 10 },
        { type: 'POINTER_MOVE', movementX: 4, modifiers: { shift: true, alt: false } },
      ]).effects,
    ).toEqual([{ type: 'preview', value: 30 }])
    expect(
      run(idle, [
        { type: 'POINTER_DOWN', value: 10 },
        { type: 'POINTER_MOVE', movementX: 40, modifiers: { shift: false, alt: true } },
      ]).effects,
    ).toEqual([{ type: 'preview', value: 12 }])
    for (const end of ['ESCAPE', 'POINTER_CANCEL'] as const) {
      const { state, effects } = run(idle, [
        { type: 'POINTER_DOWN', value: 10 },
        { type: 'POINTER_MOVE', movementX: 10, modifiers: mods },
        { type: end },
      ])
      expect(state.kind).toBe('idle')
      expect(effects.at(-1)).toEqual({ type: 'cancel' })
    }
  })

  it('scrubbing back to the start value cancels instead of committing a no-op', () => {
    const { effects } = run(idle, [
      { type: 'POINTER_DOWN', value: 10 },
      { type: 'POINTER_MOVE', movementX: 10, modifiers: mods },
      { type: 'POINTER_MOVE', movementX: -10, modifiers: mods },
      { type: 'POINTER_UP' },
    ])
    expect(effects.at(-1)).toEqual({ type: 'cancel' })
  })

  it('typing commits math, rejects garbage, ignores unchanged and empty values', () => {
    const edit = (draft: string, start: number | null = 10) =>
      run(idle, [{ type: 'FOCUS', value: start }, { type: 'TYPE', draft }, { type: 'COMMIT' }])
        .effects
    expect(edit('20*2')).toEqual([{ type: 'commit', value: 40 }])
    expect(edit('+5')).toEqual([{ type: 'commit', value: 15 }])
    expect(edit('500')).toEqual([{ type: 'commit', value: 100 }])
    expect(edit('-3')).toEqual([{ type: 'commit', value: 0 }])
    expect(edit('10')).toEqual([{ type: 'cancel' }])
    expect(edit('   ')).toEqual([{ type: 'cancel' }])
    expect(edit('banana')).toEqual([{ type: 'invalid' }])
    const kept = run(idle, [
      { type: 'FOCUS', value: 1 },
      { type: 'TYPE', draft: 'abc' },
      { type: 'COMMIT' },
    ])
    expect(kept.state).toEqual({ kind: 'editing', draft: 'abc', startValue: 1 })
    expect(edit('33.3333')).toEqual([{ type: 'commit', value: 33.33 }])
    expect(edit('5', null)).toEqual([{ type: 'commit', value: 5 }])
    expect(
      run(idle, [{ type: 'FOCUS', value: 1 }, { type: 'TYPE', draft: '9' }, { type: 'ESCAPE' }])
        .effects,
    ).toEqual([{ type: 'cancel' }])
  })

  it('ignores events that make no sense in the current state', () => {
    const { state, effects } = run(idle, [
      { type: 'POINTER_UP' },
      { type: 'COMMIT' },
      { type: 'TYPE', draft: 'x' },
      { type: 'ESCAPE' },
    ])
    expect(state).toEqual(idle)
    expect(effects).toEqual([])
  })

  it('discards drag past a limit, so dragging back responds at once (Graphite)', () => {
    const { effects } = run(idle, [
      { type: 'POINTER_DOWN', value: 90 },
      { type: 'POINTER_MOVE', movementX: 400, modifiers: mods },
      { type: 'POINTER_MOVE', movementX: -4, modifiers: mods },
    ])
    expect(effects).toEqual([
      { type: 'preview', value: 100 },
      { type: 'preview', value: 98 },
    ])
    const low = run(idle, [
      { type: 'POINTER_DOWN', value: 5 },
      { type: 'POINTER_MOVE', movementX: -400, modifiers: mods },
      { type: 'POINTER_MOVE', movementX: 2, modifiers: mods },
    ])
    expect(low.effects.at(-1)).toEqual({ type: 'preview', value: 1 })
  })

  it('ignores the first movement after the pointer lock starts (Graphite)', () => {
    const { effects } = run(idle, [
      { type: 'POINTER_DOWN', value: 10 },
      { type: 'POINTER_LOCKED' },
      { type: 'POINTER_MOVE', movementX: 1000, modifiers: mods },
      { type: 'POINTER_MOVE', movementX: 4, modifiers: mods },
      { type: 'POINTER_UP' },
    ])
    expect(effects).toEqual([
      { type: 'preview', value: 12 },
      { type: 'commit', value: 12 },
    ])
  })

  it('an unchanged result commits nothing', () => {
    const scrub = run(idle, [
      { type: 'POINTER_DOWN', value: 100 },
      { type: 'POINTER_MOVE', movementX: 40, modifiers: mods },
      { type: 'POINTER_UP' },
    ])
    expect(scrub.effects.at(-1)).toEqual({ type: 'cancel' })
    const typed = run(idle, [
      { type: 'FOCUS', value: 50 },
      { type: 'TYPE', draft: '100/2' },
      { type: 'COMMIT' },
    ])
    expect(typed.effects).toEqual([{ type: 'cancel' }])
  })

  it('reads 50% as half of max (open-pencil), or as the unit itself', () => {
    const edit = (draft: string, c: NumberFieldConfig = config) => {
      let state: NumberFieldState = idle
      const effects = []
      for (const event of [
        { type: 'FOCUS', value: 1 },
        { type: 'TYPE', draft },
        { type: 'COMMIT' },
      ] as const) {
        const [next, effect] = transition(state, event, c)
        state = next
        if (effect) effects.push(effect)
      }
      return effects
    }
    expect(edit('50%')).toEqual([{ type: 'commit', value: 50 }])
    expect(edit('25%', { ...config, max: 400 })).toEqual([{ type: 'commit', value: 100 }])
    expect(edit('25 % + 10', { ...config, max: 400 })).toEqual([{ type: 'commit', value: 110 }])
    expect(edit('150%', { ...config, max: 1000, unit: '%' })).toEqual([
      { type: 'commit', value: 150 },
    ])
    expect(edit('50%', { ...config, max: Number.POSITIVE_INFINITY })).toEqual([{ type: 'invalid' }])
    expect(resolvePercent('12', config)).toBe('12')
  })
})
