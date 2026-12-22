import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { staticCss, styleProfile } from './style.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function repo(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'profile-'))
  dirs.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  return root
}

describe('styleProfile', () => {
  it('finds the Tailwind v4 entry first, then the global sheets, never component ones', () => {
    const root = repo({
      'src/fonts.css': '@font-face { font-family: X; src: url(x.woff2) }',
      'src/index.css': '@import "tailwindcss";\n@theme { --color-a: red; }',
      'src/button.css': '.button { color: red }',
      'app/globals.css': 'html, body { margin: 0 }',
    })
    expect(styleProfile(root)).toEqual({
      kind: 'tailwind4',
      entry: 'src/index.css',
      files: ['src/index.css', 'src/fonts.css', 'app/globals.css'],
      config: null,
    })
  })

  it('reads Tailwind v3 only with its config', () => {
    const css = { 'styles/main.css': '@tailwind base;\n@tailwind utilities;' }
    expect(styleProfile(repo(css)).kind).toBe('none')
    const root = repo({ ...css, 'tailwind.config.ts': 'export default {}' })
    expect(styleProfile(root)).toMatchObject({
      kind: 'tailwind3',
      entry: 'styles/main.css',
      config: 'tailwind.config.ts',
    })
  })

  it('plain CSS with variables, or nothing', () => {
    expect(styleProfile(repo({ 'global.css': ':root { --ink: #111 }' }))).toMatchObject({
      kind: 'css',
      files: ['global.css'],
    })
    expect(styleProfile(repo({ 'README.md': '' })).kind).toBe('none')
  })
})

describe('staticCss', () => {
  it('drops what only Tailwind understands and keeps the variables', () => {
    const out = staticCss(
      '@import "tailwindcss";\n@plugin "./p.js";\n@custom-variant dark (&:where(.dark, .dark *));\n@theme inline { --color-a: red; }\n.x{}',
      'src/index.css',
    )
    expect(out).not.toMatch(/tailwindcss|@plugin|@custom-variant|@theme/)
    expect(out).toContain(':root { --color-a: red; }')
    expect(out).toContain('.x{}')
  })

  it('points relative urls and imports at /_project/, leaves the rest', () => {
    const out = staticCss(
      [
        "@import './reset.css';",
        '@font-face { src: url(../fonts/a.woff2), url("b.woff") }',
        '.a { background: url(data:image/png;base64,AA) }',
        '.b { background: url(https://x.test/i.png) }',
        '.c { background: url(/root.png) }',
        '.d { background: url(../../outside.png) }',
      ].join('\n'),
      'src/index.css',
    )
    expect(out).toContain("@import '/_project/src/reset.css'")
    expect(out).toContain('url(/_project/fonts/a.woff2)')
    expect(out).toContain('url("/_project/src/b.woff")')
    expect(out).toContain('url(data:image/png;base64,AA)')
    expect(out).toContain('url(https://x.test/i.png)')
    expect(out).toContain('url(/root.png)')
    expect(out).toContain('url(../../outside.png)')
  })
})
