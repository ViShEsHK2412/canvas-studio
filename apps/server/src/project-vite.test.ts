// Planning 17 D2: an object with a .tsx file renders the repo's own components through the repo's
// Vite (its config, plugins and aliases), only once the repo is trusted, inside the project process.
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Registry } from '@canvas/projects'
import { objectHost } from '@canvas/runtime'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { startServer } from './server.ts'

const modules = resolve(import.meta.dirname, '../../../node_modules')
const get = (port: number, host: string, path: string) =>
  new Promise<{ status: number; type: string; body: string }>((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      let body = ''
      res.setEncoding('utf8').on('data', (d: string) => {
        body += d
      })
      res.on('end', () =>
        ok({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), body }),
      )
    })
    r.on('error', fail)
    r.end()
  })

let dir: string
let root: string
let oldHome: string | undefined
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-vite-'))
  root = join(dir, 'shop')
  const files: Record<string, string> = {
    'package.json': '{"name":"shop","type":"module"}',
    // The config writes a file when it loads: proof of whether repo code ran.
    'vite.config.mjs': `import react from '@vitejs/plugin-react'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
writeFileSync(fileURLToPath(new URL('./ran.txt', import.meta.url)), 'x')
export default {
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
}
`,
    'src/components/Button.tsx':
      'export function Button({ children }: { children: string }) {\n  return <button className="repo-btn">{children}</button>\n}\n',
  }
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  for (const name of ['vite', '@vitejs/plugin-react', 'react', 'react-dom']) {
    mkdirSync(join(root, 'node_modules', name, '..'), { recursive: true })
    symlinkSync(join(modules, name), join(root, 'node_modules', name), 'junction')
  }
  oldHome = process.env.CANVAS_HOME
  process.env.CANVAS_HOME = join(dir, 'home')
})
afterEach(() => {
  process.env.CANVAS_HOME = oldHome
  rmSync(dir, { recursive: true, force: true })
})

const MAIN = `import { createRoot } from 'react-dom/client'
import { Button } from '@/components/Button'
createRoot(document.getElementById('root')!).render(<Button>Buy now</Button>)
`

async function canvas(trusted: boolean) {
  const registry = new Registry(join(dir, 'home'))
  const id = registry.ensure(root).id
  registry.update(id, { trusted, asked: true })
  const port = 8150 + Math.floor(Math.random() * 40)
  const srv = await startServer({
    workspaceDir: join(root, '.canvas'),
    port,
    thumbnails: false,
    log: () => {},
    project: { id, name: 'shop', root },
  })
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
  const callRaw = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })).content as { type: string; text?: string }[]
  const call = async (name: string, args: Record<string, unknown>) =>
    JSON.parse(
      ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]?.text ??
        '{}',
    )
  const made = await call('create_objects', {
    round: { name: 'Real' },
    objects: [
      {
        name: 'Repo button',
        viewport: { width: 400, height: 200 },
        files: {
          'index.html':
            '<!doctype html><div id="root"></div><script type="module" src="./main.tsx"></script>',
          'main.tsx': MAIN,
        },
      },
    ],
  })
  const oid = made.objects[0].id as string
  const host = `${objectHost(oid)}:${port}`
  return {
    port,
    host,
    oid,
    call,
    callRaw,
    stop: async () => {
      await client.close()
      await srv.stop()
    },
  }
}

it('trusted: the object module and the repo component come through the repo Vite', async () => {
  const c = await canvas(true)
  try {
    const page = await get(c.port, c.host, '/')
    expect(page.status).toBe(200)
    expect(page.body).toContain('/@vite/client')
    expect(page.body).toContain('window.__canvasConfig')

    const main = await get(c.port, c.host, '/main.tsx')
    expect(main.status).toBe(200)
    expect(main.type).toContain('javascript')
    expect(main.body).not.toContain('<Button>')
    const button = main.body.match(/from\s+"([^"]*components\/Button\.tsx[^"]*)"/)?.[1]
    expect(button).toBeTruthy()

    const comp = await get(c.port, c.host, button as string)
    expect(comp.status).toBe(200)
    expect(comp.body).toContain('repo-btn')
    const react = main.body.match(/from\s+"([^"]*react-dom_client[^"]*)"/)?.[1]
    expect((await get(c.port, c.host, react as string)).status).toBe(200)

    const read = await c.call('get_object', { id: c.oid })
    expect(read.files['main.tsx']).toBe(MAIN)
    const ws = await c.call('get_workspace', {})
    expect(ws.project.components?.render ?? '').toMatch(/^real:/)
    expect(existsSync(join(root, 'ran.txt'))).toBe(true)

    // An edit to the object's module is what the next load gets, not Vite's cached copy.
    await c.call('update_objects', {
      updates: [
        {
          id: c.oid,
          base_revision: read.revision,
          edits: [{ file: 'main.tsx', old_text: 'Buy now', new_text: 'Pay later' }],
        },
      ],
    })
    let after = ''
    for (let i = 0; i < 20 && !after.includes('Pay later'); i++) {
      if (i) await new Promise((ok) => setTimeout(ok, 150))
      after = (await get(c.port, c.host, '/main.tsx')).body
    }
    expect(after).toContain('Pay later')

    // In a real browser the repo's button is on the page (needs Chrome: SLOW_TESTS=1).
    if (process.env.SLOW_TESTS) {
      const shot = await c.callRaw('capture', { id: c.oid, selector: '.repo-btn', wait_ms: 500 })
      expect(shot.find((p) => p.type === 'image')).toBeTruthy()
      expect(shot[0]?.text ?? '').toMatch(/\.repo-btn/)
    }
  } finally {
    await c.stop()
  }
}, 60_000)

it('not trusted: no repo code runs and the module is not compiled', async () => {
  const c = await canvas(false)
  try {
    const page = await get(c.port, c.host, '/')
    expect(page.body).not.toContain('/@vite/client')
    const main = await get(c.port, c.host, '/main.tsx')
    expect(main.body).toBe(MAIN)
    expect(main.type).not.toContain('javascript')
    expect((await get(c.port, c.host, '/@vite/client')).status).toBe(404)
    expect(existsSync(join(root, 'ran.txt'))).toBe(false)
  } finally {
    await c.stop()
  }
}, 60_000)
