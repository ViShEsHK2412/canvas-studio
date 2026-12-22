// Plan 17 B4 end to end: a project server reads the repo's tokens, and a token changed in the repo
// marks the objects that used the old value, in get_workspace and in their lint.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { Registry } from '@canvas/projects'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startServer } from './server.ts'

let srv: Awaited<ReturnType<typeof startServer>>
let client: Client
let dir: string
let root: string
const oldHome = process.env.CANVAS_HOME
const port = 7400 + Math.floor(Math.random() * 200)

const tokens = (brand: string) =>
  JSON.stringify({ color: { $type: 'color', brand: { $value: brand } } })
const writeTokens = (brand: string, bump: number) => {
  const f = join(root, 'tokens', 'color.json')
  writeFileSync(f, tokens(brand))
  utimesSync(f, new Date(), new Date(Date.now() + bump))
}

// biome-ignore lint/suspicious/noExplicitAny: JSON bodies
const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const r = await client.callTool({ name, arguments: args })
  const first = (r.content as { type: string; text: string }[])[0]
  return first?.text.startsWith('{') ? JSON.parse(first.text) : first?.text
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-design-srv-'))
  root = join(dir, 'shop')
  process.env.CANVAS_HOME = join(dir, 'home')
  mkdirSync(join(root, 'tokens'), { recursive: true })
  writeFileSync(join(root, 'DESIGN.md'), '---\ncolors:\n  surface: "#111111"\n---\n# Shop\n')
  writeTokens('#ff3366', 0)
  const id = new Registry(join(dir, 'home')).ensure(root).id
  srv = await startServer({
    workspaceDir: join(root, '.canvas'),
    port,
    thumbnails: false,
    project: { id, name: 'shop', root },
  })
  client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
})
afterAll(async () => {
  await client?.close()
  await srv?.stop()
  if (oldHome === undefined) delete process.env.CANVAS_HOME
  else process.env.CANVAS_HOME = oldHome
  rmSync(dir, { recursive: true, force: true })
})

it('a token changed in the repo marks the objects that used the old value', async () => {
  const made = await call('create_objects', {
    round: { name: 'Sale' },
    objects: [
      {
        name: 'Banner',
        files: {
          'index.html': '<link rel="stylesheet" href="styles.css"><h1>Sale</h1>',
          'styles.css': 'h1{background:#ff3366}',
        },
      },
      {
        name: 'Plain',
        files: {
          'index.html': '<link rel="stylesheet" href="styles.css"><h1>Hi</h1>',
          'styles.css': ':root{--color-brand:#ff3366}h1{color:var(--color-brand)}',
        },
      },
    ],
  })
  const [banner, plain] = made.objects.map((o: { id: string }) => o.id)

  const before = await call('get_workspace')
  expect(before.design).toEqual({ source: 'DESIGN.md + tokens/color.json (shop)' })

  writeTokens('#00aa55', 2000)
  await new Promise((ok) => setTimeout(ok, 350))
  const after = await call('get_workspace')
  expect(after.design.changed).toMatchObject([
    { token: '--color-brand', was: '#ff3366', now: '#00aa55' },
  ])
  expect(after.design.stale).toEqual([
    { id: banner, tokens: ['--color-brand was #ff3366, now #00aa55'] },
    { id: plain, tokens: ['--color-brand was #ff3366, now #00aa55'] },
  ])

  const lint = await call('inspect', { id: banner, lint: true })
  expect(JSON.stringify(lint)).toContain('#ff3366 was --color-brand until')
})
