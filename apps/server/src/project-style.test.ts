import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ourTailwind, ProjectStyle } from './project-style.ts'

const modules = resolve(import.meta.dirname, '../../../node_modules')
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A repo with its own packages linked from ours: `links` maps a package name to our folder. */
function repo(files: Record<string, string>, links: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'style-'))
  dirs.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  for (const [name, target] of Object.entries(links)) {
    mkdirSync(join(root, 'node_modules', name, '..'), { recursive: true })
    symlinkSync(join(modules, target), join(root, 'node_modules', name), 'junction')
  }
  const objectsDir = join(root, 'objects')
  mkdirSync(join(objectsDir, 'object-001'), { recursive: true })
  return { root, objectsDir }
}

const object = (objectsDir: string, html: string, id = 'object-001') => {
  mkdirSync(join(objectsDir, id), { recursive: true })
  writeFileSync(join(objectsDir, id, 'index.html'), html)
}

const V4 = { '@tailwindcss/node': '@tailwindcss/node', tailwindcss: 'tailwindcss' }
// The plugin writes a file when it loads: proof of whether repo code ran.
const v4css = `@import "tailwindcss";
@plugin "./plugin.cjs";
@theme { --color-brand: #ff3366; --font-display: "Brand", sans-serif; }
@font-face { font-family: Brand; src: url("../fonts/brand.woff2"); }
body { font-family: var(--font-display); }
`
const plugin = (root: string) =>
  `const fs = require('node:fs'); fs.writeFileSync(${JSON.stringify(join(root, 'ran.txt'))}, 'x'); module.exports = function () {}`

function v4repo(links: Record<string, string> = V4) {
  const r = repo({ 'package.json': '{"name":"app"}', 'src/index.css': v4css }, links)
  writeFileSync(join(r.root, 'src/plugin.cjs'), plugin(r.root))
  object(r.objectsDir, '<div class="bg-brand p-4 font-display">Hi</div>')
  return r
}

describe('project style', () => {
  it('safe mode serves the repo sheets as written, and its plugin never runs', async () => {
    const { root, objectsDir } = v4repo()
    const style = new ProjectStyle({
      root,
      objectsDir,
      trusted: () => false,
      ourTailwind: ourTailwind(),
    })
    const r = await style.css()
    expect(r.mode).toBe('static')
    expect(r.css).toContain('--color-brand: #ff3366')
    expect(r.css).toContain('url("/_project/fonts/brand.woff2")')
    expect(r.css).not.toContain('@import "tailwindcss"')
    expect(r.css).not.toContain('@plugin')
    expect(r.css).not.toContain('.bg-brand')
    expect(existsSync(join(root, 'ran.txt'))).toBe(false)
    expect(style.loadedRepoCode).toBe(false)
  })

  it('trusted: the repo Tailwind compiles the classes only objects use', async () => {
    const { root, objectsDir } = v4repo()
    const style = new ProjectStyle({
      root,
      objectsDir,
      trusted: () => true,
      ourTailwind: ourTailwind(),
    })
    const r = await style.css()
    expect(r.error).toBeUndefined()
    expect(r.mode).toBe('compiled')
    expect(r.css).toContain('.bg-brand')
    expect(r.css).toContain('--color-brand: #ff3366')
    expect(r.css).toContain('/_project/fonts/brand.woff2')
    expect(existsSync(join(root, 'ran.txt'))).toBe(true)
    expect(style.loadedRepoCode).toBe(true)
  })

  it('a new class in an object compiles in under 50 ms', async () => {
    const { root, objectsDir } = v4repo()
    const style = new ProjectStyle({
      root,
      objectsDir,
      trusted: () => true,
      ourTailwind: ourTailwind(),
    })
    await style.css()
    const times: number[] = []
    for (const cls of ['text-brand', 'mt-7', 'grid-cols-5']) {
      object(objectsDir, `<div class="bg-brand ${cls}">Hi</div>`)
      style.touch('object-001')
      const r = await style.css()
      expect(r.css).toContain(`.${cls}`)
      times.push(r.ms)
    }
    expect(Math.max(...times), times.join(', ')).toBeLessThan(50)
  })

  it('changing the repo sheet rebuilds', async () => {
    const { root, objectsDir } = v4repo()
    const style = new ProjectStyle({
      root,
      objectsDir,
      trusted: () => true,
      ourTailwind: ourTailwind(),
    })
    await style.css()
    writeFileSync(join(root, 'src/index.css'), v4css.replace('#ff3366', '#00aa55'))
    // mtime resolution: make sure the change is seen as newer.
    await new Promise((r) => setTimeout(r, 20))
    writeFileSync(join(root, 'src/index.css'), v4css.replace('#ff3366', '#00aa55'))
    expect((await style.css()).css).toContain('#00aa55')
  })

  it('trusted without the repo compiler: ours, plugins skipped, marked approximate', async () => {
    const { root, objectsDir } = v4repo({})
    const style = new ProjectStyle({
      root,
      objectsDir,
      trusted: () => true,
      ourTailwind: ourTailwind(),
    })
    const r = await style.css()
    expect(r.mode).toBe('approximate')
    expect(r.css).toContain('approximate')
    expect(r.css).toContain('.bg-brand')
    expect(existsSync(join(root, 'ran.txt'))).toBe(false)
  })

  it('Tailwind v3 through the repo PostCSS and config', async () => {
    const { root, objectsDir } = repo(
      {
        'package.json': '{"name":"old"}',
        'tailwind.config.js':
          'module.exports = { content: ["./src/**/*.jsx"], theme: { extend: { colors: { brand: "#123456" } } } }',
        'src/index.css': '@tailwind base;\n@tailwind utilities;\n:root { --x: 1; }\n',
      },
      { tailwindcss: 'tailwindcss3', postcss: 'postcss' },
    )
    object(objectsDir, '<p class="text-brand">Hi</p>')
    const style = new ProjectStyle({ root, objectsDir, trusted: () => true })
    const r = await style.css()
    expect(r.error).toBeUndefined()
    expect(r.mode).toBe('compiled')
    expect(r.css).toContain('.text-brand')
    expect(r.css).toContain('rgb(18 52 86') // #123456, as v3 writes it
  })

  it('plain CSS repos serve their global sheets; none means none', async () => {
    const a = repo({ 'styles/global.css': ':root { --ink: #111 }', 'src/card.css': '.card{}' })
    const style = new ProjectStyle({ ...a, trusted: () => true })
    const r = await style.css()
    expect(r.mode).toBe('static')
    expect(r.css).toContain('--ink')
    expect(r.css).not.toContain('.card')
    const b = repo({ 'README.md': 'hi' })
    expect((await new ProjectStyle({ ...b, trusted: () => true }).css()).mode).toBe('none')
  })
})
