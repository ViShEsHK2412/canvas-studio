import { describe, expect, it } from 'vitest'
import { spacingReport } from './mcp.ts'

describe('spacingReport', () => {
  const scale = { source: 'base', values: [4, 8, 12, 16], tokens: {} }
  it('counts on-scale spacing and lists each off-scale fix once', () => {
    const r = spacingReport({
      scale,
      bands: [
        { value: 16, kind: 'padding', side: 'top', axis: 'y', ok: true },
        {
          value: 14,
          kind: 'padding',
          side: 'left',
          axis: 'x',
          ok: false,
          suggestion: 16,
          token: '--space-4',
          selector: '.card',
        },
        {
          value: 14,
          kind: 'padding',
          side: 'left',
          axis: 'x',
          ok: false,
          suggestion: 16,
          token: '--space-4',
          selector: '.card',
        },
        {
          value: 6,
          kind: 'gap',
          side: null,
          axis: 'y',
          ok: false,
          suggestion: 8,
          selector: '.list',
        },
      ],
    })
    expect(r.scale).toEqual({ source: 'base', step: 4 })
    expect(r.on_scale).toBe(1)
    expect(r.off_scale).toBe(2)
    expect(r.issues).toEqual([
      {
        selector: '.card',
        spacing: 'padding-left',
        value: 14,
        suggest: 'var(--space-4) = 16px',
        count: 2,
      },
      { selector: '.list', spacing: 'gap (row)', value: 6, suggest: '8px', count: 1 },
    ])
    expect(r).not.toHaveProperty('more')
  })
})
