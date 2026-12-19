// Directions, look-alikes, system use and worst-case content (planning 19 steps 8 to 11).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'
import { parseDesignMd } from '../objects/design-system.ts'
import { startServer } from '../server.ts'
import { tooClose } from './directions.ts'
import { alike, gridMatch, type Signature, shared } from './signature.ts'
import { systemDigest, systemUse } from './system.ts'

const sig = (over: Partial<Signature> = {}): Signature => ({
  grid: `${'t'.repeat(96)}${'b'.repeat(192)}${'.'.repeat(288)}`,
  paths: ['html>body>div', 'body>div>p'],
  colors: [
    [[255, 255, 255], 90000],
    [[20, 20, 20], 4000],
    [[74, 92, 255], 2500],
  ],
  font: 'inter',
  display: 'inter',
  text: 16,
  radius: 8,
  gap: 16,
  ...over,
})
const recoloured = sig({
  colors: [
    [[18, 18, 18], 90000],
    [[250, 240, 220], 4000],
  ],
})

describe('look-alikes, axis by axis', () => {
  it('a recoloured copy is a reskin, an equal page the same look, another layout neither', () => {
    const list = (b: Signature) => [
      { id: 'a', sig: sig() },
      { id: 'b', sig: b },
    ]
    expect(alike(list(sig()))[0]?.verdict).toBe('same look')
    expect(alike(list(recoloured))[0]).toMatchObject({ verdict: 'reskin' })
    expect(shared(sig(), recoloured)).not.toContain('colour')
    expect(alike(list(sig({ grid: `${'.'.repeat(288)}${'c'.repeat(288)}` })))).toEqual([])
  })
  it('a shift of one cell is still the same layout', () => {
    const a = `${'.'.repeat(24)}${'t'.repeat(240)}${'.'.repeat(312)}`
    const b = `${'.'.repeat(48)}${'t'.repeat(240)}${'.'.repeat(288)}`
    expect(gridMatch(a, b)).toBeGreaterThan(0.85)
  })
})

describe('direction contracts', () => {
  const pair = (a: object, b: object, s?: [Signature, Signature]) =>
    tooClose([
      { id: 'a', direction: a, sig: s?.[0] },
      { id: 'b', direction: b, sig: s?.[1] },
    ])
  it('two axes apart, one of them layout or density', () => {
    expect(pair({ layout: 'table', hue: 'green' }, { layout: 'cards', hue: 'blue' })).toEqual([])
    expect(pair({ layout: 'table', hue: 'green' }, { layout: 'Table ', hue: 'blue' })[0]?.why).toBe(
      'they differ only in hue',
    )
    expect(pair({ theme: 'dark', hue: 'red' }, { theme: 'light', hue: 'blue' })).toHaveLength(1)
  })
  it('what the pages show beats what was declared', () => {
    const said = [
      { layout: 'table', hue: 'green' },
      { layout: 'cards', hue: 'blue' },
    ] as const
    expect(pair(...said, [sig(), recoloured])[0]?.why).toContain('the pages share layout')
  })
})

const DESIGN =
  '---\ncolors:\n  ink: "#222222"\n  accent: "#4a5cff"\nspacing:\n  space-8: 8px\nrounded:\n  md: 6px\n---\n'

describe('the project system', () => {
  const d = parseDesignMd(DESIGN) as NonNullable<ReturnType<typeof parseDesignMd>>
  it('counts what was written with its tokens', () => {
    const css =
      '.a { color: var(--ink); padding: var(--space-8); margin: 0; gap: 13px; color: #f00 }'
    expect(systemUse({ 'styles.css': css }, d)).toEqual({ tokens: 2, raw: 2, share: 0.5 })
    expect(systemUse({ 'styles.css': '.a { margin: 0 }' }, d)).toBeUndefined()
  })
  it('fits in a few lines', () => {
    const s = systemDigest(d)
    expect(s).toContain('--accent #4a5cff')
    expect(s).toContain('--radius-md 6px')
  })
})

// In a real headless Chrome: SLOW_TESTS=1 npx vitest run variants
describe.skipIf(!process.env.SLOW_TESTS)('through the tools', () => {
  it('names directions that are too close, system use, and what long content breaks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-dir-'))
    writeFileSync(join(dir, 'DESIGN.md'), DESIGN)
    const port = 4860 + Math.floor(Math.random() * 30)
    const srv = await startServer({ workspaceDir: dir, port, log: () => {} })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
      )
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args })
        const first = (r.content as { type: string; text: string }[])[0]
        return first?.text ?? ''
      }
      expect(await call('guide', { topic: 'design' })).toContain('--accent #4a5cff')

      const page = (body: string, css: string) => ({
        'index.html': `<!doctype html><link rel="stylesheet" href="styles.css"><body>${body}`,
        'styles.css': `body { margin: 0; font: 16px/1.5 sans-serif } ${css}`,
      })
      const rows = '<main><h1>Team members</h1><ul><li>Ada</li><li>Lin</li><li>Sam</li></ul></main>'
      const viewport = { width: 600, height: 400 }
      const flat = 'main { padding: 32px } li { padding: 8px; border-top: 1px solid #888 }'
      const made = JSON.parse(
        await call('create_objects', {
          round: { name: 'Directions' },
          objects: [
            {
              name: 'Plain',
              viewport,
              direction: { layout: 'list', hue: 'grey' },
              files: page(rows, flat),
            },
            {
              name: 'Dark',
              viewport,
              direction: { layout: 'feed', hue: 'ink' },
              files: page(rows, `${flat} body { background: #111; color: #eee }`),
            },
            {
              name: 'Split',
              viewport,
              direction: { layout: 'split', hue: 'blue' },
              files: page(
                '<div class="s"><aside>Team</aside><section><button>Invite</button><p>Three people can edit this project.</p></section></div>',
                '.s { display: grid; grid-template-columns: 1fr 1fr; height: 400px } aside { background: #4a5cff; color: #fff; padding: 120px 40px } section { align-self: end; padding: 40px }',
              ),
            },
          ],
        }),
      )
      const [plain, dark] = made.objects
      expect(made.too_close).toHaveLength(1)
      expect(made.too_close[0].ids).toEqual([plain.id, dark.id])
      expect(plain.system).toContain('% of its values use DESIGN.md')

      const fragile = (css: string) => ({
        name: 'Row',
        viewport: { width: 300, height: 200 },
        files: page(
          '<div class="row"><span class="name">Ada Byron</span></div><ul class="list"><li>One</li><li>Two</li><li>Six</li></ul>',
          css,
        ),
      })
      const two = JSON.parse(
        await call('create_objects', {
          round: { name: 'Stress' },
          objects: [
            fragile(
              '.row { width: 120px; height: 24px; overflow: hidden; white-space: nowrap } .list { height: 80px; overflow: hidden; margin: 0 }',
            ),
            fragile('.name { overflow-wrap: anywhere } .list { margin: 0 }'),
          ],
        }),
      ).objects
      const inspect = async (id: string) =>
        JSON.parse(await call('inspect', { id, quality: true, stress: true }))
      const bad = await inspect(two[0].id)
      expect(bad.quality.gates).toEqual([])
      expect(new Set(bad.stress.breaks.map((b: { with: string }) => b.with))).toEqual(
        new Set(['longer text', 'twice the items']),
      )
      expect((await inspect(two[1].id)).stress.breaks).toEqual([])
    } finally {
      await client.close()
      await srv.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 90_000)
})
