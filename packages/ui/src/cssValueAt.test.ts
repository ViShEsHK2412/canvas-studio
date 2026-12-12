import { describe, expect, it } from 'vitest'
import { colorAt, fontAt } from './cssValueAt.ts'

const isColor = (t: string) => /^(#|rgb|hsl|oklch|white|transparent)/.test(t)
const at = (text: string, mark: string) => text.indexOf(mark) + 1

describe('colorAt', () => {
  it('finds a hex', () => {
    const t = 'display: block;\nbackground: #111111;'
    expect(colorAt(t, at(t, '#1'), { isColor })).toEqual({ prop: 'background', from: 28, to: 35 })
  })
  it('finds the colour inside a shadow, not the lengths', () => {
    const t = 'box-shadow: 0 1px 2px rgb(0 0 0 / 0.2);'
    expect(colorAt(t, at(t, 'rgb'), { isColor })?.from).toBe(t.indexOf('rgb'))
    expect(colorAt(t, at(t, '1px'), { isColor })).toBeNull()
  })
  it('takes the whole value of a colour property with no colour yet', () => {
    const t = 'color: none;'
    expect(colorAt(t, 9, { isColor })).toEqual({ prop: 'color', from: 7, to: 11 })
  })
  it('ignores the property name', () => {
    expect(colorAt('color: white;', 2, { isColor })).toBeNull()
  })
})

describe('worst cases', () => {
  it('keeps !important and comments out of the range', () => {
    const t = 'color: red !important; /* brand */'
    expect(colorAt(t, 8)).toEqual({ prop: 'color', from: 7, to: 10 })
    const f = 'font-family: Georgia, serif !important;'
    expect(fontAt(f, 15)).toEqual({ prop: 'font-family', from: 13, to: 27 })
  })
  it('reads nested brackets as one token and opens nothing on what it cannot edit', () => {
    const t = 'color: color-mix(in srgb, rgb(255 0 0) 40%, white);'
    expect(colorAt(t, at(t, 'rgb'))).toBeNull()
    expect(colorAt('color: currentColor;', 9)).toBeNull()
    expect(colorAt('color: light-dark(#fff, #000);', 12)).toBeNull()
    expect(colorAt('color: color(display-p3 0.1 0.6 1);', 12)).toBeNull()
  })
  it('follows a value onto its next line', () => {
    const t = 'box-shadow: 0 1px 2px rgb(0 0 0 / 0.2),\n  inset 0 1px 0 hsl(0 0% 100% / 0.1);'
    expect(colorAt(t, at(t, 'hsl'))?.from).toBe(t.indexOf('hsl'))
  })
  it('ignores case in the property', () => {
    expect(colorAt('COLOR: #f00;', 8)).toEqual({ prop: 'color', from: 7, to: 11 })
  })
  it('finds the family after a clamp() size', () => {
    const t = 'font: 600 clamp(32px, 4vw, 48px)/1.1 var(--font-display);'
    expect(fontAt(t, at(t, 'var'))?.from).toBe(t.indexOf('var'))
  })
})

describe('fontAt', () => {
  it('finds a font-family value', () => {
    const t = 'font-family: Georgia, serif;'
    expect(fontAt(t, 15)).toEqual({ prop: 'font-family', from: 13, to: 27 })
  })
  it('finds the family after the size in the shorthand', () => {
    const t = 'font: 500 14px/20px var(--font-sans);'
    expect(fontAt(t, at(t, 'var'))?.from).toBe(t.indexOf('var'))
    expect(fontAt(t, at(t, '500'))).toBeNull()
  })
  it('needs a size with a unit', () => {
    expect(fontAt('font: 500 Inter;', 12)).toBeNull()
  })
})
