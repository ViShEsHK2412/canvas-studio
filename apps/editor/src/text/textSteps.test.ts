import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import {
  stepLetterSpacing,
  stepLineHeight,
  stepWeight,
  textKeyChange,
  textKeyOf,
} from './textSteps.ts'

const key = (
  code: string,
  m: { ctrl?: boolean; alt?: boolean; shift?: boolean; altGr?: boolean },
) => ({
  code,
  ctrlKey: !!m.ctrl,
  metaKey: false,
  altKey: !!m.alt,
  shiftKey: !!m.shift,
  getModifierState: (k: string) => k === 'AltGraph' && !!m.altGr,
})

describe('Figma text keys', () => {
  it('maps the chords', () => {
    expect(textKeyOf(key('Period', { ctrl: true, shift: true }), false)).toEqual({
      kind: 'size',
      delta: 1,
    })
    expect(textKeyOf(key('Period', { ctrl: true, alt: true, shift: true }), false)).toEqual({
      kind: 'weight',
      dir: 1,
    })
    expect(textKeyOf(key('Comma', { alt: true, shift: true }), false)).toEqual({
      kind: 'lineHeight',
      dir: -1,
    })
    expect(textKeyOf(key('Period', { alt: true }), false)).toEqual({
      kind: 'letterSpacing',
      dir: 1,
    })
    expect(textKeyOf(key('KeyT', { ctrl: true, alt: true }), false)).toEqual({
      kind: 'align',
      value: 'center',
    })
    expect(textKeyOf(key('KeyL', { ctrl: true, alt: true, altGr: true }), true)).toBeNull()
    expect(textKeyOf(key('KeyL', { ctrl: true }), true)).toBeNull()
  })
  it('steps weight through the weights the font has', () => {
    expect(stepWeight(400, 1)).toBe(500)
    expect(stepWeight(400, 1, [300, 400, 700])).toBe(700)
    expect(stepWeight(700, 1, [300, 400, 700])).toBe(700)
    expect(stepWeight(400, -1, [300, 400, 700])).toBe(300)
  })
  it('letter spacing in 1% steps; line height in px, from Auto or a multiplier', () => {
    expect(stepLetterSpacing(undefined, 1)).toBe(0.01)
    expect(stepLetterSpacing(-1, -1)).toBe(-1)
    expect(stepLineHeight(undefined, 20, 1)).toBe(25)
    expect(stepLineHeight(1.5, 20, -1)).toBe(29)
    expect(stepLineHeight(5, 2, -1)).toBe(5)
  })
  it('align sets the layer; left (the default) clears it', () => {
    const node = { id: 't', type: 'text', font: { align: 'center' } } as unknown as CanvasNode
    expect(textKeyChange(node, { kind: 'align', value: 'left' })?.set.font).toEqual({})
    expect(textKeyChange(node, { kind: 'align', value: 'center' })).toBeNull()
  })
})
