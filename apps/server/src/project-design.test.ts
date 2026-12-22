import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseDesignMd } from './objects/design-system.ts'
import { mergeDesign, parseDtcg } from './objects/dtcg.ts'
import { lintObject } from './objects/lint.ts'
import { ProjectDesign } from './project-design.ts'

const TOKENS = {
  color: {
    $type: 'color',
    brand: { $value: '#ff3366' },
    accent: { $value: '{color.brand}' },
    ink: { $value: { colorSpace: 'srgb', components: [0, 0, 0], hex: '#101010' } },
  },
  spacing: {
    $type: 'dimension',
    sm: { $value: { value: 8, unit: 'px' } },
    md: { $value: '1rem' },
  },
  radius: { card: { $type: 'dimension', $value: '6px' } },
  type: { body: { $type: 'typography', $value: { fontSize: '15px', fontFamily: 'Inter' } } },
  fontFamily: { ui: { $type: 'fontFamily', $value: ['Inter', 'sans-serif'] } },
}

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const repo = () => {
  const d = mkdtempSync(join(tmpdir(), 'b4-'))
  dirs.push(d)
  mkdirSync(join(d, '.canvas'))
  return d
}
const write = (path: string, text: string, bump = 0) => {
  writeFileSync(path, text)
  if (bump) utimesSync(path, new Date(), new Date(Date.now() + bump))
}

describe('DTCG tokens', () => {
  it('reads nested groups, inherited types, aliases and the value objects', () => {
    const d = parseDtcg(TOKENS, 'tokens.json')
    expect(d?.tokens.get('--color-accent')).toBe('#ff3366')
    expect(d?.tokens.get('--color-ink')).toBe('#101010')
    expect(d?.tokens.get('--spacing-sm')).toBe('8px')
    expect(d?.tokens.get('--font-family-ui')).toBe('Inter, sans-serif')
    expect(d?.colors.get('#ff3366')).toBe('--color-accent')
    expect(d?.spacing.map((s) => s.px)).toEqual([8, 16])
    expect(d?.radius.map((s) => s.name)).toEqual(['--radius-card'])
    expect(d?.fontSize).toEqual([{ px: 15, name: '--type-body', use: 'font: var(--type-body)' }])
    expect(parseDtcg({ a: { b: 1 } })).toBeUndefined()
  })

  it('merges with DESIGN.md, which wins on a name both define', () => {
    const md = parseDesignMd('---\ncolors:\n  color-brand: "#00aa55"\n---\n')
    const d = mergeDesign([md, parseDtcg(TOKENS)], 'both')
    expect(d?.tokens.get('--color-brand')).toBe('#00aa55')
    expect(d?.tokens.get('--color-ink')).toBe('#101010')
    expect(d?.spacing.length).toBe(2)
  })
})

describe('the repo design system', () => {
  it('reads DESIGN.md and token files from the repo root, not the canvas folder', () => {
    const r = repo()
    write(join(r, 'DESIGN.md'), '---\ncolors:\n  surface: "#111111"\n---\n# Shop\n')
    mkdirSync(join(r, 'tokens'))
    write(join(r, 'tokens', 'color.json'), JSON.stringify(TOKENS))
    write(join(r, '.canvas', 'DESIGN.md'), '---\ncolors:\n  wrong: "#123456"\n---\n')
    const d = new ProjectDesign({
      root: r,
      label: 'shop',
      stateFile: join(r, '.canvas', 's.json'),
      throttleMs: 0,
    })
    const now = d.current()
    expect(now?.source).toBe('DESIGN.md + tokens/color.json (shop)')
    expect(now?.tokens.get('--surface')).toBe('#111111')
    expect(now?.tokens.has('--wrong')).toBe(false)
    expect(d.changes()).toEqual([])
  })

  it('a token changed in the repo marks the objects that used the old value', () => {
    const r = repo()
    const file = join(r, 'design.tokens.json')
    const state = join(r, '.canvas', 's.json')
    write(file, JSON.stringify(TOKENS))
    const d = new ProjectDesign({ root: r, label: 'shop', stateFile: state, throttleMs: 0 })
    d.current()
    const next = structuredClone(TOKENS)
    next.color.brand.$value = '#00aa55'
    write(file, JSON.stringify(next), 2000)
    const design = d.current()
    expect(d.changes().map((c) => [c.token, c.was, c.now])).toEqual([
      ['--color-accent', '#ff3366', '#00aa55'],
      ['--color-brand', '#ff3366', '#00aa55'],
    ])

    const old = { 'styles.css': '.buy{background:#FF3366;padding:8px}' }
    const copy = { 'styles.css': ':root{--color-brand:#ff3366}.buy{color:var(--color-brand)}' }
    const fresh = { 'styles.css': '.buy{background:var(--color-brand)}' }
    expect(d.stale(old).map((c) => c.token)).toEqual(['--color-accent'])
    expect(d.stale(copy).length).toBe(1)
    expect(d.stale(fresh)).toEqual([])

    const raw = lintObject(old, { design }).find((f) => f.rule === 'no-raw-colors')
    expect(raw?.fix).toContain(
      '#FF3366 was --color-accent until design.tokens.json (shop) changed it to #00aa55',
    )
    const drift = lintObject(copy, { design }).find((f) => f.rule === 'no-new-tokens')
    expect(drift?.fix).toBe(
      '--color-brand changed from #ff3366 to #00aa55 in design.tokens.json (shop): copy the new value.',
    )

    // A change made while the app was closed counts too: the last read is kept.
    const again = new ProjectDesign({ root: r, label: 'shop', stateFile: state, throttleMs: 0 })
    expect(again.changes().length).toBe(2)

    // Back to the old value: it isn't stale any more; the value in between is now the old one.
    write(file, JSON.stringify(TOKENS), 4000)
    d.current()
    expect(new Set(d.changes().map((c) => c.was))).toEqual(new Set(['#00aa55']))
    expect(d.stale(old)).toEqual([])
    expect(d.stale(fresh)).toEqual([])
  })

  it('a removed token retires its value too; a missing design records nothing', () => {
    const r = repo()
    const file = join(r, 'tokens.json')
    const state = join(r, '.canvas', 's.json')
    write(
      file,
      JSON.stringify({ c: { $type: 'color', a: { $value: '#abcdef' }, b: { $value: '#222222' } } }),
    )
    const d = new ProjectDesign({ root: r, label: 'x', stateFile: state, throttleMs: 0 })
    d.current()
    rmSync(file)
    expect(d.current()).toBeUndefined()
    write(file, JSON.stringify({ c: { $type: 'color', b: { $value: '#222222' } } }))
    d.current()
    expect(d.changes().map((c) => [c.token, c.now])).toEqual([['--c-a', undefined]])
    expect(d.stale({ 'index.html': '<p style="color:#ABCDEF">x</p>' }).length).toBe(1)
  })
})
