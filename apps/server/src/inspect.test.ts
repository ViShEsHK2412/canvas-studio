// inspect in a real headless Chrome (needs Chrome installed): SLOW_TESTS=1 npx vitest run inspect
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { expect, it } from 'vitest'
import { startServer } from './server.ts'

it.skipIf(!process.env.SLOW_TESTS)(
  'finds overflow, clipping and overlap, flagging only the element that causes each',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-inspect-'))
    const port = 4800 + Math.floor(Math.random() * 100)
    const srv = await startServer({ workspaceDir: dir, port, log: () => {} })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
      )
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args })
        const first = (r.content as { type: string; text: string }[])[0]
        return JSON.parse(first?.text ?? 'null')
      }
      const made = await call('create_objects', {
        round: { name: 'Inspect' },
        objects: [
          {
            name: 'Broken card',
            viewport: { width: 400, height: 300 },
            files: {
              'index.html':
                '<!doctype html><link rel="stylesheet" href="styles.css"><div class="card"><h2 class="title">A very long title that will not fit in this narrow card</h2><div class="row"><span class="a">One</span><span class="b">Two</span></div><div class="clip"><div class="big">big</div></div></div>',
              'styles.css':
                'body{margin:0;font:16px system-ui} .card{width:200px;padding:16px} .title{white-space:nowrap} .row{display:flex} .a{width:120px} .b{margin-left:-40px;width:120px} .clip{width:100px;height:40px;overflow:hidden} .big{width:300px;height:80px}',
            },
          },
        ],
      })
      const r = await call('inspect', { id: made.objects[0].id })
      const issues = Object.fromEntries(r.issues.map((i: { s: string; f: string[] }) => [i.s, i.f]))
      expect(issues).toEqual({
        'h2.title': ['overflows-x'],
        'span.a': ['overlaps-sibling'],
        'span.b': ['overlaps-sibling'],
        'div.big': ['clipped-by-parent'],
        'div.clip': ['content-clipped'],
      })
      expect(r.tree[0].s).toBe('body')
      const narrow = await call('inspect', {
        id: made.objects[0].id,
        selectors: ['.row'],
        depth: 2,
      })
      expect(narrow.tree[0].c.map((n: { s: string }) => n.s)).toEqual(['span.a', 'span.b'])
      // The spacing check folded in from check_spacing: .card's 16px padding is on a 4px scale.
      const sp = await call('inspect', { id: made.objects[0].id, spacing: true, depth: 1 })
      expect(sp.spacing).toBeDefined()
      expect(sp.spacing.unavailable).toBeUndefined()
    } finally {
      await client.close()
      await srv.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  60_000,
)
