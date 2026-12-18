// Summarises the MCP call log (planning 18b step 0): calls, errors, time and estimated tokens per tool.
// Costs no model usage: it only reads <workspace>/.canvas/mcp-calls.jsonl.
//   node scripts/mcp-log-report.mjs [--workspace dir] [--since 24h|7d|2026-12-18] [--json]
// Tokens are estimates: text bytes / 4, images width × height / 750.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    workspace: { type: 'string' },
    since: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
})
const repo = resolve(import.meta.dirname, '..')
const ws = resolve(values.workspace ?? process.env.CANVAS_WORKSPACE ?? join(repo, 'workspace'))
const file = join(ws, '.canvas', 'mcp-calls.jsonl')

const since = (() => {
  const s = values.since
  if (!s) return 0
  const rel = /^(\d+)([hd])$/.exec(s)
  if (rel) return Date.now() - Number(rel[1]) * (rel[2] === 'h' ? 3_600_000 : 86_400_000)
  const t = Date.parse(s)
  if (Number.isNaN(t)) throw new Error(`--since: expected 24h, 7d or a date, got ${s}`)
  return t
})()

const recs = [`${file}.1`, file]
  .filter(existsSync)
  .flatMap((f) => readFileSync(f, 'utf8').split('\n'))
  .filter(Boolean)
  .map((l) => {
    try {
      return JSON.parse(l)
    } catch {
      return null
    }
  })
  .filter((r) => r && Date.parse(r.t) >= since)

if (!recs.length) {
  console.log(`No calls logged${values.since ? ` since ${values.since}` : ''} in ${file}`)
  process.exit(0)
}

const tokens = (r) => Math.round((r.in + r.out) / 4) + (r.imgTok ?? 0)
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}
const kb = (n) => (n / 1024).toFixed(1)

const byTool = new Map()
for (const r of recs) {
  const list = byTool.get(r.tool) ?? []
  list.push(r)
  byTool.set(r.tool, list)
}
const rows = [...byTool].map(([tool, list]) => {
  const errs = {}
  for (const r of list) if (r.err) errs[r.err] = (errs[r.err] ?? 0) + 1
  return {
    tool,
    calls: list.length,
    errors: errs,
    p50_ms: pct(
      list.map((r) => r.ms),
      50,
    ),
    p95_ms: pct(
      list.map((r) => r.ms),
      95,
    ),
    avg_in_kb: Number(kb(list.reduce((a, r) => a + r.in, 0) / list.length)),
    avg_out_kb: Number(kb(list.reduce((a, r) => a + r.out, 0) / list.length)),
    tokens: list.reduce((a, r) => a + tokens(r), 0),
  }
})
rows.sort((a, b) => b.tokens - a.tokens)
const total = rows.reduce((a, r) => a + r.tokens, 0)
const errCount = recs.filter((r) => r.err).length

if (values.json) {
  console.log(
    JSON.stringify({ file, calls: recs.length, errors: errCount, tokens: total, rows }, null, 2),
  )
  process.exit(0)
}

const first = recs[0].t.slice(0, 16).replace('T', ' ')
const last = recs.at(-1).t.slice(0, 16).replace('T', ' ')
console.log(`${recs.length} calls, ${first} to ${last} (UTC)`)
console.log(
  `~${total.toLocaleString()} tokens in tool traffic; ${errCount} ${errCount === 1 ? 'error' : 'errors'} (${((errCount / recs.length) * 100).toFixed(1)}%)\n`,
)
console.log(
  '| Tool | Calls | Errors | p50 ms | p95 ms | Avg in KB | Avg out KB | ~Tokens | Share |',
)
console.log('| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |')
for (const r of rows) {
  const e = Object.entries(r.errors)
    .map(([k, n]) => `${k} ${n}`)
    .join(', ')
  console.log(
    `| ${r.tool} | ${r.calls} | ${e || '0'} | ${r.p50_ms} | ${r.p95_ms} | ${r.avg_in_kb} | ${r.avg_out_kb} | ${r.tokens.toLocaleString()} | ${((r.tokens / total) * 100).toFixed(0)}% |`,
  )
}
