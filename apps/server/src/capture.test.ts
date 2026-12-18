// capture options in a real headless Chrome (needs Chrome installed): SLOW_TESTS=1 npx vitest run capture
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { expect, it } from 'vitest'
import { jpegSize } from './mcp-log.ts'
import { startServer } from './server.ts'

type Part = { type: string; text?: string; data?: string }

it.skipIf(!process.env.SLOW_TESTS)(
  'crops sharply, forces states, shows full pages, widths and themes, and says what it left out',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-capture-'))
    const port = 4900 + Math.floor(Math.random() * 100)
    const srv = await startServer({ workspaceDir: dir, port, log: () => {} })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
      )
      const raw = async (args: Record<string, unknown>) =>
        (await client.callTool({ name: 'capture', arguments: args })).content as Part[]
      const made = JSON.parse(
        (
          (await client.callTool({
            name: 'create_objects',
            arguments: {
              round: { name: 'Capture' },
              objects: [
                {
                  name: 'Tall page',
                  viewport: { width: 400, height: 300 },
                  files: {
                    'index.html':
                      '<!doctype html><link rel="stylesheet" href="styles.css"><button class="btn">Buy now</button><div class="tall"></div>',
                    'styles.css':
                      'body{margin:0;font:16px system-ui} .btn{margin:20px;padding:8px 16px;background:#fff;transition:background 2s} .btn:hover{background:#f00} .tall{height:900px;background:linear-gradient(#eee,#333)} @media (prefers-color-scheme:dark){body{background:#000}}',
                  },
                },
              ],
            },
          })) as { content: Part[] }
        ).content[0]?.text ?? '{}',
      )
      const id = made.objects[0].id
      const size = (p: Part[]) =>
        jpegSize(Buffer.from(p.find((x) => x.type === 'image')?.data ?? '', 'base64'))

      const plain = await raw({ id })
      expect(plain[0]?.text).toContain('below the viewport not shown')
      expect(size(plain)).toEqual({ width: 400, height: 300 })

      const crop = await raw({ id, selector: '.btn' })
      const c = size(crop)
      expect(c?.width).toBeGreaterThan(150) // ~ (button + 16px pad) at 2x
      expect(crop[0]?.text).toMatch(/\.btn · .*≈\d+ tokens/)

      const hover = await raw({ id, selector: '.btn', state: 'hover' })
      expect(hover[0]?.text).toContain('.btn:hover')
      expect(hover[1]?.data).not.toBe(crop[1]?.data) // finished transition: red, not white

      const full = await raw({ id, full_page: true })
      expect(size(full)?.height).toBeGreaterThan(900)

      const widths = await raw({ id, widths: [320, 800] })
      expect(widths.filter((p) => p.type === 'image')).toHaveLength(2)
      expect(widths[0]?.text).toContain('viewport 320×300')

      const dark = await raw({ id, theme: 'dark' })
      expect(dark[1]?.data).not.toBe(plain[1]?.data)

      const missing = await raw({ id, selector: '.nope' })
      expect(missing[0]?.text).toContain('No element matches .nope')
    } finally {
      await client.close()
      await srv.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  120_000,
)
