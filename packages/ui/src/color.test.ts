import { describe, expect, it } from 'vitest'
import {
  channelsOf,
  formatOf,
  fromChannels,
  fromHsv,
  hexOf,
  hsvOf,
  inSrgb,
  parseColorInput,
  withAlpha,
} from './color.ts'

describe('color helpers', () => {
  it('reads hex input: short, long, with alpha, without #, and CSS colors the schema allows', () => {
    expect(parseColorInput('f00')).toEqual({ color: '#ff0000' })
    expect(parseColorInput('#0f08')).toEqual({ color: '#00ff00', opacity: 0.53 })
    expect(parseColorInput(' #3366CC ')).toEqual({ color: '#3366cc' })
    expect(parseColorInput('3366cc80')?.opacity).toBe(0.5)
    expect(parseColorInput('oklch(0.7 0.25 30)')).toEqual({ color: 'oklch(0.7 0.25 30)' })
    expect(parseColorInput('rgb(10 20 30)')).toEqual({ color: 'rgb(10 20 30)' })
    expect(parseColorInput('RebeccaPurple')).toEqual({ color: 'rebeccapurple' })
    // Alpha inside a function moves to opacity, so it doesn't apply twice (break L8).
    expect(parseColorInput('rgb(255 0 0 / 50%)')).toEqual({ color: 'rgb(255 0 0)', opacity: 0.5 })
    expect(parseColorInput('rgba(255, 0, 0, 0.25)')).toEqual({
      color: 'rgb(255, 0, 0)',
      opacity: 0.25,
    })
    expect(parseColorInput('oklch(0.7 0.2 30 / 0.4)')).toEqual({
      color: 'oklch(0.7 0.2 30)',
      opacity: 0.4,
    })
    expect(parseColorInput('transparent')).toEqual({ color: '#000000', opacity: 0 })
    for (const bad of ['', '#12', '#12345', 'banana', 'url(x)', 'var(--fg)', 'rgb(1 2 3);x']) {
      expect(parseColorInput(bad)).toBeNull()
    }
  })

  it('detects the format and whether a color fits sRGB', () => {
    expect(formatOf('#fff')).toBe('hex')
    expect(formatOf('red')).toBe('hex')
    expect(formatOf('rgb(1 2 3)')).toBe('rgb')
    expect(formatOf('hsl(1 2% 3%)')).toBe('hsl')
    expect(formatOf('oklch(0.5 0.1 20)')).toBe('oklch')
    expect(inSrgb('#ff0000')).toBe(true)
    expect(inSrgb('oklch(0.7 0.35 150)')).toBe(false)
    // Out-of-gamut colors map into sRGB for the hex readout instead of clipping garbage.
    expect(hexOf('oklch(0.7 0.35 150)')).toMatch(/^#[0-9A-F]{6}$/)
  })

  it('round-trips HSV and keeps the hue for grays', () => {
    expect(fromHsv({ h: 0, s: 1, v: 1 }, 'hex')).toBe('#ff0000')
    expect(fromHsv({ h: 120, s: 1, v: 1 }, 'rgb')).toBe('rgb(0 255 0)')
    expect(fromHsv({ h: 240, s: 1, v: 1 }, 'hsl')).toBe('hsl(240 100% 50%)')
    expect(fromHsv({ h: 210, s: 0, v: 0.5 }, 'hsl')).toBe('hsl(210 0% 50%)')
    expect(fromHsv({ h: 0, s: 1, v: 1 }, 'oklch')).toMatch(/^oklch\(0\.62\d+ 0\.25\d+ 29\.\d+\)$/)
    expect(hsvOf('#808080', 200).h).toBe(200)
    const { h, s, v } = hsvOf('#3366cc')
    expect([Math.round(h), Math.round(s * 100), Math.round(v * 100)]).toEqual([220, 75, 80])
  })

  it('reads and writes channels in display units', () => {
    expect(channelsOf('#ff8000', 'rgb').map(Math.round)).toEqual([255, 128, 0])
    expect(channelsOf('hsl(200 50% 40%)', 'hsl').map(Math.round)).toEqual([200, 50, 40])
    const [l, c, h] = channelsOf('oklch(0.7 0.35 150)', 'oklch')
    expect([l, c, h]).toEqual([70, 0.35, 150]) // read as is, even outside sRGB
    expect(channelsOf('#ffffff', 'oklch', 42)[2]).toBe(42)
    expect(fromChannels([255, 128, 0], 'rgb')).toBe('rgb(255 128 0)')
    expect(fromChannels([200, 50, 40], 'hsl')).toBe('hsl(200 50% 40%)')
    expect(fromChannels([70, 0.35, 150], 'oklch')).toBe('oklch(0.7 0.35 150)')
  })
  it('withAlpha changes only the alpha, in the notation the color was written in', () => {
    expect(withAlpha('#00000040', 1)).toBe('#000000')
    expect(withAlpha('#000000', 0.25)).toBe('#00000040')
    expect(withAlpha('oklch(0.7 0.25 30)', 0.5)).toBe('oklch(0.7 0.25 30 / 0.5)')
    expect(withAlpha('oklch(0.7 0.25 30 / 0.5)', 1)).toBe('oklch(0.7 0.25 30)')
    expect(withAlpha('color(display-p3 1 0 0 / 20%)', 0.4)).toBe('color(display-p3 1 0 0 / 0.4)')
    expect(withAlpha('rgba(1, 2, 3, 0.5)', 0.3)).toBe('rgba(1, 2, 3, 0.3)')
    expect(withAlpha('rgba(1, 2, 3, 0.5)', 1)).toBe('rgb(1, 2, 3)')
    expect(withAlpha('red', 1)).toBe('red')
    expect(withAlpha('transparent', 1)).toBe('#000000')
  })
})
