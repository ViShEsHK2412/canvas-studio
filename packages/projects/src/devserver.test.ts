import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { detectDevServer } from './devserver.ts'

let dir: string
const dirs: string[] = []
const put = (rel: string, text = '') => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), text)
}
const pkg = (scripts: Record<string, string>, deps: Record<string, string> = {}) =>
  put('package.json', JSON.stringify({ scripts, devDependencies: deps }))
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-devserver-'))
  dirs.push(dir)
})
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

it('a Vite repo: npm run dev on 5173, or the port its script or config names', () => {
  pkg({ dev: 'vite', build: 'vite build' })
  expect(detectDevServer(dir)).toEqual({
    kind: 'Vite',
    command: ['npm', 'run', 'dev'],
    display: 'npm run dev',
    port: 5173,
  })
  put('vite.config.ts', 'export default { server: { host: true, port: 5300 } }')
  expect(detectDevServer(dir)?.port).toBe(5300)
  pkg({ dev: 'vite --port 5180' })
  expect(detectDevServer(dir)?.port).toBe(5180)
})

it('a Next.js repo with pnpm, a SvelteKit one, and a start-only Node app', () => {
  pkg({ dev: 'next dev' })
  put('pnpm-lock.yaml')
  expect(detectDevServer(dir)).toEqual({
    kind: 'Next.js',
    command: ['pnpm', 'run', 'dev'],
    display: 'pnpm run dev',
    port: 3000,
  })
  pkg({ dev: 'vite dev' }, { '@sveltejs/kit': '^2' })
  expect(detectDevServer(dir)?.kind).toBe('SvelteKit')
  pkg({ start: 'node server.js -p 4000' })
  expect(detectDevServer(dir)).toMatchObject({
    kind: 'Node',
    display: 'pnpm run start',
    port: 4000,
  })
})

it('Django and Rails by their entry scripts, before any package.json', () => {
  put('manage.py')
  pkg({ dev: 'tailwindcss -w' })
  expect(detectDevServer(dir)).toMatchObject({
    kind: 'Django',
    display: 'python manage.py runserver',
    port: 8000,
  })
  expect(detectDevServer(dir)?.command?.slice(1)).toEqual([
    'manage.py',
    'runserver',
    '127.0.0.1:8000',
  ])
  rmSync(join(dir, 'manage.py'))
  put('bin/rails')
  expect(detectDevServer(dir)).toMatchObject({ kind: 'Rails', port: 3000 })
})

it('an Electron app is not a dev server', () => {
  pkg({ dev: 'electron apps/desktop --dev' })
  expect(detectDevServer(dir)).toBeNull()
})

it('a plain index.html is a static site; nothing at all is null', () => {
  expect(detectDevServer(dir)).toBeNull()
  put('index.html', '<h1>Hi</h1>')
  expect(detectDevServer(dir)).toEqual({
    kind: 'static site',
    command: null,
    display: null,
    port: null,
  })
})
