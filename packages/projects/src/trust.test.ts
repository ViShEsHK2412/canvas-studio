// Planning 17 B2: the trust question's facts come from the repo's files, never from running them.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Registry, repoFacts } from './index.ts'

let tmp: string
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'canvas-trust-'))
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const put = (rel: string, text = '') => {
  const f = join(tmp, rel)
  mkdirSync(join(f, '..'), { recursive: true })
  writeFileSync(f, text)
}

describe('repoFacts', () => {
  it('a plain folder runs nothing, so there is nothing to ask', () => {
    put('index.html', '<h1>hi</h1>')
    expect(repoFacts(tmp)).toEqual({
      styles: [],
      tailwind: null,
      designMd: false,
      tokens: null,
      dev: null,
      runs: [],
    })
  })

  it('a Tailwind v4 app: the CSS, tailwindcss and the dev command', () => {
    put(
      'package.json',
      JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { tailwindcss: '^4.1.0' } }),
    )
    put('pnpm-lock.yaml')
    put('src/index.css', '@import "tailwindcss";')
    put('DESIGN.md', '# Design')
    put('design-tokens.json', '{}')
    put('vite.config.ts', 'export default {}')
    const f = repoFacts(tmp)
    expect(f.styles).toEqual(['src/index.css'])
    expect(f.tailwind).toBe('Tailwind v4')
    expect(f.designMd).toBe(true)
    expect(f.tokens).toBe('design-tokens.json')
    expect(f.dev).toBe('pnpm run dev')
    expect(f.runs).toEqual(['vite.config.ts', 'tailwindcss', 'pnpm run dev'])
  })

  it('a Tailwind config file is what runs, not a bare tailwindcss', () => {
    put('package.json', JSON.stringify({ dependencies: { tailwindcss: '3.4.1' } }))
    put('tailwind.config.js', 'module.exports = {}')
    put('postcss.config.cjs', 'module.exports = {}')
    expect(repoFacts(tmp).runs).toEqual(['postcss.config.cjs', 'tailwind.config.js'])
    expect(repoFacts(tmp).tailwind).toBe('Tailwind v3')
  })

  it('a broken package.json is read as none', () => {
    put('package.json', '{ not json')
    expect(repoFacts(tmp).runs).toEqual([])
  })
})

describe('Registry asked', () => {
  it('keeps the answer so the question is not asked again', () => {
    const reg = new Registry(join(tmp, 'home'))
    const p = reg.ensure(join(tmp, 'repo'))
    expect(p.asked).toBeUndefined()
    reg.update(p.id, { trusted: false, asked: true })
    expect(new Registry(join(tmp, 'home')).get(p.id)).toMatchObject({ trusted: false, asked: true })
  })
})
