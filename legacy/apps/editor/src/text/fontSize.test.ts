import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { sizeKeyDelta, stepSize } from './fontSize.ts'
import { textKeyChange } from './textSteps.ts'

const key = (code: string, mods: { shift?: boolean; alt?: boolean; ctrl?: boolean } = {}) => ({
  code,
  ctrlKey: mods.ctrl ?? true,
  metaKey: false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
})

describe('font size keys', () => {
  it('Ctrl+Shift+> / < everywhere; Ctrl+Alt is font weight, not size', () => {
    expect(sizeKeyDelta(key('Period', { shift: true }), false)).toBe(1)
    expect(sizeKeyDelta(key('Comma', { shift: true }), false)).toBe(-1)
    expect(sizeKeyDelta(key('Period', { shift: true, alt: true }), false)).toBe(0)
  })
  it('Ctrl+= / Ctrl+- only while typing (otherwise they zoom)', () => {
    expect(sizeKeyDelta(key('Equal'), false)).toBe(0)
    expect(sizeKeyDelta(key('Equal'), true)).toBe(1)
    expect(sizeKeyDelta(key('Equal', { shift: true }), true)).toBe(1) // Ctrl++
    expect(sizeKeyDelta(key('Minus'), true)).toBe(-1)
    expect(sizeKeyDelta(key('NumpadAdd'), true)).toBe(1)
    expect(sizeKeyDelta(key('Equal', { ctrl: false }), true)).toBe(0)
  })
  it('stays inside 1–1000', () => {
    expect(stepSize(1, -1)).toBe(1)
    expect(stepSize(995, 10)).toBe(1000)
    expect(stepSize(12.5, 1)).toBe(13.5)
  })
  it('moves the layer size and every sized run', () => {
    const node = {
      id: 't',
      type: 'text',
      font: { size: 12 },
      text: {
        characters: 'Hello world',
        runs: [
          { start: 0, length: 5, style: { size: 24 } },
          { start: 5, length: 6, style: { weight: 700 } },
        ],
      },
    } as unknown as CanvasNode
    const change = textKeyChange(node, { kind: 'size', delta: 2 })
    expect(change?.set.font).toEqual({ size: 14 })
    expect(change?.set.text?.runs[0]?.style.size).toBe(26)
    expect(change?.set.text?.runs[1]?.style).toEqual({ weight: 700 })
    expect(
      textKeyChange({ ...node, type: 'rect' } as CanvasNode, { kind: 'size', delta: 1 }),
    ).toBeNull()
    expect(
      textKeyChange({ ...node, font: { size: 1 }, text: undefined } as CanvasNode, {
        kind: 'size',
        delta: -1,
      }),
    ).toBeNull()
  })
})
