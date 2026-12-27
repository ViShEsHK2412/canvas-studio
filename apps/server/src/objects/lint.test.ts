import { describe, expect, it } from 'vitest'
import { parseDesignMd } from './design-system.ts'
import { lintDelta, lintObject, lintReport } from './lint.ts'

const html = (body = '') =>
  `<!doctype html><link rel="stylesheet" href="styles.css"><body>${body}</body>`

describe('design lint', () => {
  it('names the token a raw colour already is, and the choices when it is none', () => {
    const f = lintObject({
      'index.html': html(),
      'styles.css': `:root { --color-accent: #0D99FF; --color-ink: #111; }
.a { color: #0d99ff; }
.b { background: #ff00aa; box-shadow: 0 1px 2px rgba(0,0,0,.1); border-color: #fff; }`,
    })
    const raw = f.filter((x) => x.rule === 'no-raw-colors')
    expect(raw).toHaveLength(2)
    expect(raw[0]).toMatchObject({ file: 'styles.css', line: 2 })
    expect(raw[0]?.fix).toContain('var(--color-accent)')
    expect(raw[1]?.fix).toContain('closest are var(--color-accent) #0d99ff and var(--color-ink)')
  })

  it('leaves black and white alone in oklch and oklab too, as shadows and outlines use them', () => {
    const f = lintObject({
      'index.html': html(),
      'styles.css': `.a { box-shadow: 0 1px 2px oklch(0 0 0 / 0.12); outline: 1px solid oklch(1 0 0 / 0.1); }
.b { color: oklab(0 0 0); background: oklch(0.5 0 0); }`,
    })
    const raw = f.filter((x) => x.rule === 'no-raw-colors')
    expect(raw.map((x) => x.text)).toEqual(['1 raw colour and no colour tokens'])
  })

  it('says to define tokens once, not per colour, when the object has none', () => {
    const f = lintObject({
      'index.html': html(),
      'styles.css': '.a{color:#123456}.b{color:#654321}',
    })
    const raw = f.filter((x) => x.rule === 'no-raw-colors')
    expect(raw).toHaveLength(1)
    expect(raw[0]?.text).toBe('2 raw colours and no colour tokens')
  })

  it('checks spacing against --space tokens, else a 4px grid, and radius only with tokens', () => {
    const tokens = lintObject({
      'styles.css': `:root{--space-2:8px;--space-4:16px;--radius-md:8px}
.a{padding:14px 16px;gap:8px;border-radius:6px}`,
    }).filter((x) => x.rule === 'no-off-scale')
    const fixes = tokens.map((x) => x.fix).join('\n')
    expect(fixes).toContain('14px is off the spacing scale: nearest is var(--space-4) = 16px')
    expect(fixes).not.toContain('16px is')
    expect(fixes).toContain('6px is off the radius scale')
    const grid = lintObject({ 'styles.css': '.a{margin:0 10px 2px;border-radius:5px}' }).filter(
      (x) => x.rule === 'no-off-scale',
    )
    expect(grid).toHaveLength(1)
    expect(grid[0]?.fix).toContain('use 8px or 12px')
    const many = lintObject({ 'styles.css': '.a{margin:10px}.b{padding:14px}.c{gap:22px}' }).filter(
      (x) => x.rule === 'no-off-scale',
    )
    expect(many).toHaveLength(1)
    expect(many[0]?.text).toBe('3 spacing values off the 4px grid, first margin: 10px')
  })

  it('flags undefined tokens unless a fallback or a script sets them', () => {
    const f = lintObject({
      'index.html': html('<script>el.style.setProperty("--js-set", "1px")</script>'),
      'styles.css':
        ':root{--color-a:#000}.a{color:var(--color-b);margin:var(--gap, 8px);top:var(--js-set)}',
    }).filter((x) => x.rule === 'no-unknown-tokens')
    expect(f).toHaveLength(1)
    expect(f[0]?.fix).toContain('--color-b is never defined')
    expect(f[0]?.fix).toContain('--color-a')
  })

  it('stays quiet on unknown tokens when a script builds token names', () => {
    const f = lintObject({
      'index.html': html('<script src="app.js"></script>'),
      'app.js': "for (const k of keys) vars[`--${k}-text`] = c[k]; const vk = (k) => '--r-' + k",
      'styles.css': '.a{color:var(--brand-text);background:var(--r-surface)}',
    })
    expect(f.filter((x) => x.rule === 'no-unknown-tokens')).toEqual([])
  })

  it('caps inline styles at 3 per file with a count', () => {
    const divs = Array.from({ length: 6 }, (_, i) => `<i style="left:${i}px"></i>`).join('')
    const f = lintObject({ 'index.html': html(divs) }).filter((x) => x.rule === 'no-inline-styles')
    expect(f).toHaveLength(4)
    expect(f.map((x) => x.text)).toContain('3 more inline styles')
  })

  it('lints <style> blocks at their real line, and inline styles but not inline tokens', () => {
    const f = lintObject({
      'index.html': `<!doctype html>
<style>
:root{--color-a:#000}
.x{color:#abcdef}
</style>
<div style="--i: 2"></div>
<div style="color: red; --i: 3"></div>`,
    })
    expect(f.find((x) => x.rule === 'no-raw-colors')).toMatchObject({ file: 'index.html', line: 4 })
    const inline = f.filter((x) => x.rule === 'no-inline-styles')
    expect(inline).toHaveLength(1)
    expect(inline[0]?.line).toBe(7)
  })

  it('catches transition all (written or implied) and motion with no reduced-motion guard', () => {
    const f = lintObject({
      'styles.css':
        '.a{transition:all .2s}.b{transition:.2s ease}.c{transition:opacity 150ms ease-out}.d{animation:spin 1s}',
    })
    expect(f.filter((x) => x.rule === 'transition-all')).toHaveLength(2)
    expect(f.filter((x) => x.rule === 'reduced-motion')).toHaveLength(1)
    const guarded = lintObject({
      'styles.css':
        '.d{animation:spin 1s}@media (prefers-reduced-motion: reduce){.d{animation:none}}',
    })
    expect(guarded.some((x) => x.rule === 'reduced-motion')).toBe(false)
  })

  it('takes its rules from DESIGN.md: suggestions, scales, minted and drifted tokens, policy', () => {
    const design = parseDesignMd(
      `---
colors:
  blue-500: "#0d99ff"
  accent: "{colors.blue-500}"
  content: "#dcdcdc"
spacing:
  space-8: 8px
  space-16: 16px
typography:
  text-body: { fontFamily: sans, fontSize: 13px, fontWeight: 500, lineHeight: 18px }
lint:
  off: [transition-all]
---
# Prose`,
    )
    expect(design?.tokens.get('--accent')).toBe('#0d99ff')
    const f = lintObject(
      {
        'styles.css': `:root { --accent: #ff0000; --mine: #123456; --space-8: 8px; }
.a { color: #0D99FF; padding: 12px; font-size: 13px; transition: all 1s; background: var(--content); }`,
      },
      { design },
    )
    const fixes = f.map((x) => `${x.rule}: ${x.fix}`)
    // The role, not the primitive, is suggested; the object's own --mine is not a rule.
    expect(fixes).toContain('no-raw-colors: #0D99FF is --accent: write var(--accent).')
    expect(fixes.some((x) => x.includes('--mine') && x.startsWith('no-new-tokens'))).toBe(true)
    expect(fixes.some((x) => x.includes('--accent is #0d99ff in DESIGN.md'))).toBe(true)
    expect(
      fixes.some((x) => x.includes('12px is off the spacing scale: nearest is var(--space-8)')),
    ).toBe(true)
    // 13px is on the type scale: right value, no finding.
    expect(f.some((x) => x.text.includes('font-size: 13px'))).toBe(false)
    expect(fixes.some((x) => x.includes('add --content: #dcdcdc;'))).toBe(true)
    expect(f.some((x) => x.rule === 'transition-all')).toBe(false)
    expect(
      lintObject({ 'styles.css': ':root{--mine:#123}' }, { design, off: ['no-new-tokens'] }),
    ).toEqual([])
    expect(parseDesignMd('# no front matter')).toBeUndefined()
  })

  it('stays silent on what it cannot resolve and on clean objects', () => {
    expect(
      lintObject({
        'styles.css': `:root{--space-4:16px;--color-a:oklch(0.6 0.2 250)}
.a{padding:calc(var(--space-4) * 2);margin:auto;width:50%;color:var(--color-a);gap:1em}
@media (prefers-reduced-motion: no-preference){.a{transition:transform 200ms ease-out}}`,
      }),
    ).toEqual([])
    expect(lintObject({ 'styles.css': '.a{color:red;}{{{' })).toEqual([])
  })

  it('finds links between screens that go nowhere, or that the keyboard cannot reach', () => {
    const linked = (to: string) => to === 'Terms & rules'
    const html = `<!-- <div data-go="Old"> -->
<button data-go="Terms &amp; rules">ok</button><a href="#" data-go='back'>ok</a>
<form data-go="Home"></form>
<div class="card" data-go="Terms &amp; rules"></div>
<script>x = \`<button data-go="\${name}">\`</script>`
    const f = lintObject({ 'index.html': html }, { linked })
    expect(f.map((x) => [x.rule, x.line, x.text])).toEqual([
      ['broken-link', 3, 'data-go="Home"'],
      ['broken-link', 4, '<div data-go="Terms & rules">'],
    ])
    expect(lintObject({ 'index.html': '<button data-go="Home">' })).toEqual([])
  })

  it('groups repeats and reports only what an edit added', () => {
    const before = lintObject({ 'styles.css': ':root{--c:#000}.a{color:#111}.b{color:#111}' })
    expect(before).toHaveLength(1)
    expect(before[0]?.count).toBe(2)
    expect(lintReport(before).count).toBe(2)
    const after = lintObject({ 'styles.css': ':root{--c:#000}.a{color:#111}.b{margin:7px}' })
    const d = lintDelta(before, after)
    expect(d?.fixed).toBe(1)
    expect(d?.new?.map((x) => x.rule)).toEqual(['no-off-scale'])
    expect(lintDelta(after, after)).toBeUndefined()
  })
})
