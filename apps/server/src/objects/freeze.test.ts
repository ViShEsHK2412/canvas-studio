// Plan 17 C5: copying a live screen freezes its page into a normal object that looks the same and
// never asks the dev server for anything.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry } from '@canvas/projects'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'
import { startServer } from '../server.ts'
import { frozenFiles } from './freeze.ts'

describe('frozenFiles', () => {
  it('turns the page answer into files and keeps only asset paths', () => {
    const f = frozenFiles({
      html: '<p>x</p>',
      css: 'p{}',
      assets: { 'assets/a.png': Buffer.from('png').toString('base64'), '../evil': 'eA==' },
      left: ['https://cdn.example/x.png (too large)'],
    })
    expect(Object.keys(f.files).sort()).toEqual(['assets/a.png', 'index.html', 'styles.css'])
    expect(Buffer.from(f.files['assets/a.png'] as Uint8Array).toString()).toBe('png')
    expect(f.left).toHaveLength(1)
    expect(() => frozenFiles(null)).toThrow('could not be read')
    expect(() => frozenFiles({ html: 'x'.repeat(3 * 1024 * 1024), css: '' })).toThrow('2 MB')
  })
})

// A 1×1 red PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
)

const devApp = (): Promise<{ server: Server; port: number; hits: string[] }> =>
  new Promise((ok) => {
    const hits: string[] = []
    const server = createServer((q, r) => {
      hits.push(q.url ?? '')
      if (q.url === '/app.css') {
        r.writeHead(200, { 'content-type': 'text/css' })
        return r.end(
          '.card{padding:24px;background:url(/dot.png) repeat;color:#123}.card:hover{color:red}.never-used{color:blue}',
        )
      }
      if (q.url === '/dot.png') {
        r.writeHead(200, { 'content-type': 'image/png' })
        return r.end(PNG)
      }
      if (q.url === '/main.js') {
        r.writeHead(200, { 'content-type': 'text/javascript' })
        return r.end(
          'document.querySelector(\'#app\').insertAdjacentHTML(\'beforeend\', \'<div class="card"><img src="/dot.png" width="40" height="40" alt=""><input value=""></div>\'); document.querySelector(\'input\').value = \'typed\'',
        )
      }
      r.writeHead(200, { 'content-type': 'text/html' })
      r.end(
        '<!doctype html><html lang="en"><head><link rel="stylesheet" href="/app.css"><script type="module" src="/main.js"></script></head><body><div id="app"><h1>Billing</h1></div></body></html>',
      )
    })
    server.listen(0, '127.0.0.1', () =>
      ok({ server, port: (server.address() as { port: number }).port, hits }),
    )
  })

it.skipIf(!process.env.SLOW_TESTS)(
  'a copy of a live screen matches it and makes no requests to the dev server',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-freeze-'))
    const root = join(dir, 'shop')
    mkdirSync(root)
    const dev = await devApp()
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { dev: `vite --port ${dev.port}` } }),
    )
    const oldHome = process.env.CANVAS_HOME
    process.env.CANVAS_HOME = join(dir, 'home')
    const registry = new Registry(join(dir, 'home'))
    const id = registry.ensure(root).id
    registry.update(id, { trusted: true, asked: true })
    const port = 7990 + Math.floor(Math.random() * 40)
    const srv = await startServer({
      workspaceDir: join(root, '.canvas'),
      port,
      thumbnails: false,
      log: () => {},
      project: { id, name: 'shop', root },
    })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
      )
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args })
        return r.content as { type: string; text?: string; data?: string }[]
      }
      const json = async (name: string, args: Record<string, unknown>) =>
        JSON.parse((await call(name, args))[0]?.text ?? '{}')
      const made = await json('create_objects', {
        round: { name: 'Live' },
        objects: [{ name: 'Billing', live: { route: '/' }, viewport: { width: 400, height: 300 } }],
      })
      const live = made.objects[0].id as string
      const copied = await json('create_objects', {
        round: { name: 'Copy' },
        objects: [{ name: 'Billing copy', from: live }],
      })
      const copy = copied.objects[0].id as string
      expect(copied.objects[0].not_copied).toBeUndefined()

      const obj = await json('get_object', { id: copy })
      expect(obj.live).toBeUndefined()
      expect(obj.assets).toEqual(['assets/dot.png'])
      const html = obj.files['index.html'] as string
      expect(html).not.toContain('<script')
      expect(html).toContain('value="typed"')
      expect(html).toContain('src="assets/dot.png"')
      const css = obj.files['styles.css'] as string
      expect(css).toContain('.card:hover')
      expect(css).toContain('url("assets/dot.png")')
      expect(css).not.toContain('never-used')

      const picture = async (oid: string) =>
        (await call('capture', { id: oid, wait_ms: 300 })).find((c) => c.type === 'image')?.data
      const before = await picture(live)
      dev.hits.length = 0
      const after = await picture(copy)
      expect(dev.hits).toEqual([])
      expect(after).toBe(before)
    } finally {
      await client.close()
      await srv.stop()
      dev.server.close()
      if (oldHome === undefined) delete process.env.CANVAS_HOME
      else process.env.CANVAS_HOME = oldHome
      rmSync(dir, { recursive: true, force: true })
    }
  },
  60_000,
)
