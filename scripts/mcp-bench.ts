// MCP size benchmark (planning 18b step 0): what the agent sends and reads back for common canvas
// jobs, measured by calling the tools directly. No model runs, so it costs no usage.
//   node scripts/mcp-bench.ts [--port 4333] [--label v0.3]
// Prints one Markdown row per job and writes bench/mcp-<label>.json. Tokens ≈ bytes / 4.
// Each later 18b step adds its new way of doing a job next to the old one, so the saving is a number.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { startServer } from '../apps/server/src/server.ts'

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '4333' },
    label: { type: 'string', default: 'v0.3' },
  },
})
const port = Number(values.port)
const repo = resolve(import.meta.dirname, '..')

// A realistic card: the size of a typical variant object (~5 KB of HTML and CSS).
const features = [
  'Unlimited projects',
  'Version history',
  'Shared libraries',
  'Priority support',
  'SSO and audit log',
  'Custom domains',
]
const cardHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><link rel="stylesheet" href="styles.css"></head>
<body>
<article class="card">
  <header class="card__head">
    <p class="eyebrow">Team</p>
    <h2 class="title">Studio plan</h2>
    <p class="lede">Everything a small design team needs to ship from one canvas, with room to grow.</p>
  </header>
  <div class="price"><span class="price__amount">$24</span><span class="price__unit">per editor / month</span></div>
  <ul class="features">
${features.map((f) => `    <li class="feature"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${f}</li>`).join('\n')}
  </ul>
  <footer class="card__foot">
    <button class="btn btn--primary" type="button">Start free trial</button>
    <button class="btn btn--ghost" type="button">Compare plans</button>
  </footer>
</article>
</body>
</html>
`
const rule = (sel: string, decls: string[]) =>
  `${sel} {\n${decls.map((d) => `  ${d};`).join('\n')}\n}\n`
const cardCss = [
  rule(':root', [
    '--bg: #f6f6f4',
    '--surface: #ffffff',
    '--ink: #1b1b18',
    '--muted: #6b6b63',
    '--line: rgb(0 0 0 / 0.08)',
    '--accent: #2f5bea',
    '--radius: 14px',
    '--space-1: 4px',
    '--space-2: 8px',
    '--space-3: 12px',
    '--space-4: 16px',
    '--space-6: 24px',
    '--space-8: 32px',
  ]),
  rule('*, *::before, *::after', ['box-sizing: border-box']),
  rule('body', [
    'margin: 0',
    'min-height: 100vh',
    'display: grid',
    'place-items: center',
    'background: var(--bg)',
    'font: 15px/1.5 system-ui, sans-serif',
    'color: var(--ink)',
    '-webkit-font-smoothing: antialiased',
  ]),
  rule('.card', [
    'width: 360px',
    'padding: var(--space-8)',
    'background: var(--surface)',
    'border-radius: var(--radius)',
    'box-shadow: 0 0 0 1px var(--line), 0 1px 3px rgb(0 0 0 / 0.05), 0 8px 24px -8px rgb(0 0 0 / 0.08)',
    'display: flex',
    'flex-direction: column',
    'gap: var(--space-6)',
  ]),
  rule('.card__head', ['display: flex', 'flex-direction: column', 'gap: var(--space-2)']),
  rule('.eyebrow', [
    'margin: 0',
    'font-size: 12px',
    'letter-spacing: 0.06em',
    'text-transform: uppercase',
    'color: var(--muted)',
  ]),
  rule('.title', [
    'margin: 0',
    'font-size: 24px',
    'line-height: 1.2',
    'letter-spacing: -0.01em',
    'text-wrap: balance',
  ]),
  rule('.lede', ['margin: 0', 'color: var(--muted)', 'text-wrap: pretty']),
  rule('.price', ['display: flex', 'align-items: baseline', 'gap: var(--space-2)']),
  rule('.price__amount', [
    'font-size: 40px',
    'font-weight: 600',
    'letter-spacing: -0.02em',
    'font-variant-numeric: tabular-nums',
  ]),
  rule('.price__unit', ['color: var(--muted)', 'font-size: 13px']),
  rule('.features', [
    'list-style: none',
    'margin: 0',
    'padding: 0',
    'display: flex',
    'flex-direction: column',
    'gap: var(--space-3)',
  ]),
  rule('.feature', ['display: flex', 'align-items: center', 'gap: var(--space-3)']),
  rule('.feature svg', ['width: 16px', 'height: 16px', 'flex-shrink: 0', 'color: var(--accent)']),
  rule('.card__foot', ['display: flex', 'gap: var(--space-3)']),
  rule('.btn', [
    'flex: 1',
    'height: 40px',
    'border-radius: 10px',
    'font: inherit',
    'font-weight: 500',
    'cursor: pointer',
    'transition: background-color 150ms ease-out, scale 150ms ease-out',
  ]),
  rule('.btn:active', ['scale: 0.97']),
  rule('.btn--primary', ['border: 0', 'background: var(--accent)', 'color: #fff']),
  rule('.btn--ghost', [
    'border: 1px solid var(--line)',
    'background: transparent',
    'color: var(--ink)',
  ]),
  rule('@media (hover: hover)', ['  .btn--ghost:hover { background: rgb(0 0 0 / 0.04) }'.trim()]),
].join('\n')
const card = { 'index.html': cardHtml, 'styles.css': cardCss }

interface Call {
  tool: string
  in: number
  out: number
}
const ws = mkdtempSync(join(tmpdir(), 'canvas-bench-'))
const srv = await startServer({ workspaceDir: ws, port, thumbnails: false, log: () => {} })
const client = new Client({ name: 'mcp-bench', version: '1.0.0' })
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))

let calls: Call[] = []
// biome-ignore lint/suspicious/noExplicitAny: tool results are loosely typed JSON
const call = async (tool: string, args: Record<string, unknown> = {}): Promise<any> => {
  const r = await client.callTool({ name: tool, arguments: args })
  let out = 0
  for (const c of r.content as { type: string; text?: string }[])
    if (c.type === 'text') out += Buffer.byteLength(c.text ?? '')
  calls.push({ tool, in: Buffer.byteLength(JSON.stringify(args)), out })
  const first = (r.content as { type: string; text?: string }[])[0]
  if (r.isError) throw new Error(`${tool}: ${first?.text}`)
  return first?.type === 'text' ? JSON.parse(first.text ?? 'null') : null
}

const jobs: { job: string; how: string; calls: Call[] }[] = []
const job = async (name: string, how: string, run: () => Promise<void>) => {
  calls = []
  await run()
  jobs.push({ job: name, how, calls })
}

try {
  // Setup, not measured: one card, then a big canvas of 200 objects in 20 rounds.
  const made = await call('create_objects', {
    round: { name: 'Source card' },
    objects: [{ name: 'Studio plan card', files: card, viewport: { width: 480, height: 640 } }],
  })
  const source = made.objects?.[0]?.id ?? made.ids?.[0]
  for (let r = 0; r < 20; r++)
    await call('create_objects', {
      round: { name: `Round ${r + 1}` },
      objects: Array.from({ length: 10 }, (_, i) => ({
        name: `Object ${r * 10 + i + 1}`,
        files: { 'index.html': `<p>${r}-${i}</p>` },
      })),
    })

  await job('Session start', 'tools/list + server instructions', async () => {
    const { tools } = await client.listTools()
    const out =
      Buffer.byteLength(JSON.stringify(tools)) + Buffer.byteLength(client.getInstructions() ?? '')
    calls.push({ tool: 'tools/list', in: 0, out })
  })

  await job(
    '3 variants of a card',
    'get_object + create_objects with every file copied',
    async () => {
      const o = await call('get_object', { id: source })
      const css: string = o.files['styles.css']
      const variants = [
        ['--accent: #2f5bea', '--accent: #0f8a5f'],
        ['--radius: 14px', '--radius: 0px'],
        ['padding: var(--space-8)', 'padding: var(--space-6)'],
      ]
      await call('create_objects', {
        round: { name: 'Card variants' },
        objects: variants.map(([a, b], i) => ({
          name: `Variant ${i + 1}`,
          files: {
            'index.html': o.files['index.html'],
            'styles.css': css.replace(a as string, b as string),
          },
          viewport: { width: 480, height: 640 },
        })),
      })
    },
  )

  await job('Change one CSS value', 'get_object (all files) + update_objects edit', async () => {
    const o = await call('get_object', { id: source })
    await call('update_objects', {
      updates: [
        {
          id: source,
          base_revision: o.revision,
          edits: [
            {
              file: 'styles.css',
              old_text: 'gap: var(--space-6)',
              new_text: 'gap: var(--space-8)',
            },
          ],
        },
      ],
    })
  })

  await job(
    'Change one CSS value',
    'get_object (styles.css only) + update_objects edit',
    async () => {
      const o = await call('get_object', { id: source, files: ['styles.css'] })
      await call('update_objects', {
        updates: [
          {
            id: source,
            base_revision: o.revision,
            edits: [
              {
                file: 'styles.css',
                old_text: 'gap: var(--space-8)',
                new_text: 'gap: var(--space-6)',
              },
            ],
          },
        ],
      })
    },
  )

  await job(
    '3 variants of a card',
    'get_object (styles.css) + create_objects from + edits',
    async () => {
      await call('get_object', { id: source, files: ['styles.css'] })
      const variants = [
        ['--accent: #2f5bea', '--accent: #0f8a5f'],
        ['--radius: 14px', '--radius: 0px'],
        ['padding: var(--space-8)', 'padding: var(--space-6)'],
      ]
      await call('create_objects', {
        round: { name: 'Card variants (from)' },
        objects: variants.map(([a, b], i) => ({
          name: `Variant ${i + 1}`,
          from: source,
          edits: [{ file: 'styles.css', old_text: a, new_text: b }],
        })),
      })
    },
  )

  await job('Change one CSS value', 'set_style (no read)', async () => {
    await call('set_style', { id: source, selector: '.card', set: { gap: 'var(--space-8)' } })
  })

  await job('Find one round on a 201-object canvas', 'get_workspace (no filter)', async () => {
    await call('get_workspace')
  })

  await job('Find one round on a 201-object canvas', 'get_workspace { query }', async () => {
    await call('get_workspace', { query: 'Round 7' })
  })

  await job(
    'Find one round on a 201-object canvas',
    'get_workspace { layout: true, query } (arrange)',
    async () => {
      await call('get_workspace', { query: 'Round 7', layout: true })
    },
  )

  await job('See where CSS rules live', 'get_object (all files)', async () => {
    await call('get_object', { id: source })
  })

  await job('See where CSS rules live', 'get_object { outline }', async () => {
    await call('get_object', { id: source, outline: true })
  })

  const rows = jobs.map((j) => {
    const inB = j.calls.reduce((a, c) => a + c.in, 0)
    const outB = j.calls.reduce((a, c) => a + c.out, 0)
    return { ...j, in: inB, out: outB, tokens: Math.round((inB + outB) / 4) }
  })
  console.log(`MCP size benchmark, ${values.label}\n`)
  console.log('| Job | How | Calls | Sent KB | Read KB | ~Tokens |')
  console.log('| --- | --- | ---: | ---: | ---: | ---: |')
  for (const r of rows)
    console.log(
      `| ${r.job} | ${r.how} | ${r.calls.length} | ${(r.in / 1024).toFixed(1)} | ${(r.out / 1024).toFixed(1)} | ${r.tokens.toLocaleString()} |`,
    )
  const outDir = join(repo, 'bench')
  mkdirSync(outDir, { recursive: true })
  const outFile = join(outDir, `mcp-${values.label}.json`)
  writeFileSync(
    outFile,
    JSON.stringify({ label: values.label, at: new Date().toISOString(), rows }, null, 2),
  )
  console.log(`\nWrote ${outFile}`)
} finally {
  await client.close()
  await srv.stop()
  rmSync(ws, { recursive: true, force: true })
}
