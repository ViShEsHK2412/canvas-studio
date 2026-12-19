import { describe, expect, it } from 'vitest'
import { autofix } from '../objects/autofix.ts'
import { qualityDelta } from './delta.ts'
import type { QualityFinding } from './measure.ts'

const grey = (
  value = '3.2:1 (#999 on #fff), needs 4.5:1',
  selector = 'p.note',
): QualityFinding => ({
  metric: 'contrast',
  selector,
  text: 'Billed yearly',
  value,
  fix: 'color: #666',
})
const cut = (px: number): QualityFinding => ({
  metric: 'layout',
  selector: 'h2',
  value: `text cut off by ${px}px`,
  fix: 'Give its box room.',
})

describe('what an edit did to the measurements', () => {
  it('names a new problem, counts the ones that went', () => {
    expect(qualityDelta([], [grey()])).toMatchObject({ worse: [{ selector: 'p.note' }], better: 0 })
    expect(qualityDelta([grey(), cut(8)], [cut(8)])).toEqual({ worse: [], better: 1 })
  })
  it('says nothing when nothing changed, or only a pixel of noise', () => {
    expect(qualityDelta([grey(), cut(8)], [grey(), cut(9)])).toBeUndefined()
  })
  it('sees the same problem get worse or better', () => {
    expect(qualityDelta([grey()], [grey('2.1:1 (#bbb on #fff), needs 4.5:1')])?.worse).toHaveLength(
      1,
    )
    expect(qualityDelta([cut(40)], [cut(8)])).toEqual({ worse: [], better: 1 })
  })
  it('a renamed class is not a new problem; a second one like it is', () => {
    expect(qualityDelta([grey()], [grey(undefined, 'p.caption')])).toBeUndefined()
    expect(qualityDelta([grey()], [grey(), grey()])?.worse).toHaveLength(1)
  })
  it('leaves hints out', () => {
    expect(
      qualityDelta([], [{ metric: 'spacing', selector: 'ul', value: '13px gap', fix: '12px' }]),
    ).toBeUndefined()
  })
})

describe('autofix', () => {
  const css = (s: string, html = '<p class="a">x</p>') => ({ 'index.html': html, 'styles.css': s })
  const root = ':root { --ink: #222222; --accent: #4a5cff; --space-8: 8px; --space-16: 16px }\n'
  const fix = (s: string, isNew = true, html?: string) => {
    const r = autofix(css(root + s, html), undefined, [], isNew)
    return r.files['styles.css']?.slice(root.length)
  }
  it('writes the token a raw colour already is', () => {
    expect(fix('.a { color: #222 }', false)).toBe('.a { color: var(--ink) }')
    // One step away in a channel: nobody can see it, but an edit may have meant it.
    expect(fix('.a { color: #232222 }')).toBe('.a { color: var(--ink) }')
    expect(fix('.a { color: #232222 }', false)).toBeUndefined()
    expect(fix('.a { color: #555 }')).toBeUndefined()
    expect(fix('.a { color: #22222280 }')).toBeUndefined()
  })
  it('never picks between two roles, or a token a theme redefines', () => {
    expect(fix('.b { --line: #222 } .a { color: #222 }')).toBeUndefined()
    expect(fix('.dark { --ink: #eee } .a { color: #222 }')).toBeUndefined()
  })
  it('snaps spacing 1px off a step, on new objects only', () => {
    expect(fix('.a { padding: 17px 8px }')).toBe('.a { padding: var(--space-16) 8px }')
    expect(fix('.a { padding: 17px }', false)).toBeUndefined()
    expect(fix('.a { padding: 12px; margin: 7px }')).toBeUndefined()
  })
  it('names what transition: all stood for when the state rules say so', () => {
    expect(
      fix(
        '.a { transition: all 150ms cubic-bezier(0, 0, 0.2, 1) } .a:hover { opacity: 0.8; background: #4a5cff }',
      ),
    ).toContain(
      'opacity 150ms cubic-bezier(0, 0, 0.2, 1), background-color 150ms cubic-bezier(0, 0, 0.2, 1)',
    )
    expect(fix('.a { transition: all 150ms }')).toBeUndefined()
    expect(fix('.a { transition: all 150ms } .a:hover { width: 20px }')).toBeUndefined()
    expect(
      fix(
        '.a { transition: all 150ms } .a:hover { opacity: 1 }',
        true,
        '<script>el.style.top=1</script>',
      ),
    ).toBeUndefined()
  })
  it('leaves what was there before the edit', () => {
    const files = css(`${root}.a { color: #222 }`)
    const r = autofix(
      files,
      undefined,
      [{ rule: 'no-raw-colors', file: 'styles.css', line: 2, text: 'color: #222', fix: '' }],
      false,
    )
    expect(r.fixes).toEqual([])
  })
})
