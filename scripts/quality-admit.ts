// The admission harness (planning 19 step 4): which design measurements can be trusted to stop the
// agent, and which are only hints. Plants known defects in copies of the user's own objects and
// counts what each metric catches, whether it recovers on repair, and whether it holds still when
// nothing changed. No model usage, and the real workspace is only read. Needs Chrome.
//   npm run quality:admit -- [--workspace dir] [--objects 30] [--list]
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { designMdReader } from '../apps/server/src/objects/design-system.ts'
import { DEFECTS, plantScript } from '../apps/server/src/quality/defects.ts'
import {
  type Facts,
  isGate,
  judge,
  METRICS,
  type Metric,
  measureScript,
  type QualityFinding,
} from '../apps/server/src/quality/measure.ts'
import { startServer } from '../apps/server/src/server.ts'

const { values } = parseArgs({
  options: {
    workspace: { type: 'string' },
    objects: { type: 'string', default: '30' },
    list: { type: 'boolean', default: false },
  },
})
// This repo's own canvas since plan 17 is its .canvas folder; workspace/ was the canvas before it.
const own = join(import.meta.dirname, '..', '.canvas')
const ws = resolve(
  values.workspace ??
    process.env.CANVAS_WORKSPACE ??
    (existsSync(join(own, 'objects')) ? own : join(import.meta.dirname, '..', 'workspace')),
)
const design = designMdReader(join(ws, 'DESIGN.md'))()
const script = measureScript(design)

const copy = mkdtempSync(join(tmpdir(), 'canvas-admit-'))
for (const f of ['objects', 'workspace.json'])
  cpSync(join(ws, f), join(copy, f), { recursive: true })
const port = 4700 + Math.floor(Math.random() * 90)
const srv = await startServer({ workspaceDir: copy, port, thumbnails: false, log: () => {} })
const browser = await chromium.launch({ channel: 'chrome', headless: true })

// The newest objects still on the canvas: what the user kept last.
const file = JSON.parse(readFileSync(join(copy, 'workspace.json'), 'utf8')) as { objects: object }
const ids = Object.keys(file.objects).sort().slice(-Number(values.objects))

const tally = new Map(
  METRICS.map((m) => [m, { planted: 0, caught: 0, recovered: 0, same: 0, found: 0, objects: 0 }]),
)
const perDefect = new Map<string, { trap: boolean; caught: number; planted: number }>()
const missed: string[] = []
const ms: number[] = []
let gateFindings = 0
const only = (m: Metric, list: QualityFinding[]) => list.filter((f) => f.metric === m)
const total = (m: Metric, list: QualityFinding[]) =>
  only(m, list).reduce((a, f) => a + (f.count ?? 1), 0)
const keys = (m: Metric, list: QualityFinding[]) =>
  only(m, list)
    .map((f) => `${f.selector}|${f.text ?? ''}|${m === 'layout' ? f.fix : f.value}`)
    .sort()
    .join('\n')

try {
  const page = await browser.newPage()
  const measure = async () => {
    const facts = (await page.evaluate(script)) as Facts
    ms.push(facts.ms)
    return judge(facts, design)
  }
  for (const id of ids) {
    const { width, height } = srv.store.manifest(id).viewport
    const open = async (w: number) => {
      await page.setViewportSize({ width: w, height })
      await page.goto(`http://${id}.obj.localhost:${port}/`, { waitUntil: 'load' })
      await page.waitForTimeout(500)
    }
    await open(width)
    const base = await measure()
    if (values.list && base.length) {
      console.log(`\n${id}`)
      for (const f of base)
        console.log(
          `  ${f.metric} · ${f.selector}${f.text ? ` "${f.text}"` : ''} · ${f.value}${f.count ? ` ×${f.count}` : ''}`,
        )
    }
    gateFindings += base.filter(isGate).length
    for (const d of DEFECTS) {
      const before = total(d.metric, base)
      const was = keys(d.metric, base)
      for (const site of [0, 1]) {
        const planted = await page.evaluate(plantScript(d, site))
        if (!planted) break
        // More findings, or a finding that now says something else (four colours, not three).
        const now = await measure()
        const sum = total(d.metric, now)
        const caught = sum > before || (sum === before && keys(d.metric, now) !== was)
        await page.evaluate('window.__undo()')
        const p = perDefect.get(d.id) ?? { trap: !!d.trap, caught: 0, planted: 0 }
        perDefect.set(d.id, p)
        p.planted++
        if (caught) p.caught++
        else missed.push(`${d.id} · ${id} · ${planted}`)
        const t = tally.get(d.metric)
        if (d.trap || !t) continue
        t.planted++
        if (caught) t.caught++
        if (total(d.metric, await measure()) === before) t.recovered++
      }
    }
    const again: QualityFinding[][] = []
    for (const w of [width, width - 8, width + 8]) {
      await open(w)
      again.push(await measure())
    }
    for (const [m, t] of tally) {
      const want = keys(m, base)
      t.same += again.filter((a) => keys(m, a) === want).length
      t.found += only(m, base).length
      if (want) t.objects++
    }
  }
} finally {
  await browser.close()
  await srv.stop()
  rmSync(copy, { recursive: true, force: true })
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : 'n/a')
ms.sort((a, b) => a - b)
console.log(
  `\n${ids.length} objects, ${ms.length} measurements, p50 ${ms[ms.length >> 1]} ms, p95 ${ms[Math.floor(ms.length * 0.95)]} ms\n`,
)
console.log(
  '| Metric | Caught | Recovers on repair | Same on re-render | Findings per object | Objects with one | Passes |',
)
console.log('| --- | ---: | ---: | ---: | ---: | ---: | --- |')
for (const [m, t] of tally) {
  const ok =
    t.caught / t.planted >= 0.9 &&
    t.recovered / t.planted >= 0.9 &&
    t.same / (ids.length * 3) >= 0.9
  console.log(
    `| ${m} | ${t.caught}/${t.planted} (${pct(t.caught, t.planted)}) | ${pct(t.recovered, t.planted)} | ${pct(t.same, ids.length * 3)} | ${(t.found / ids.length).toFixed(2)} | ${t.objects} | ${t.planted < 10 ? 'too few to say' : ok ? 'yes' : 'no'} |`,
  )
}
console.log(`\nGate findings per object: ${(gateFindings / ids.length).toFixed(2)}`)
for (const trap of [false, true]) {
  console.log(`\n| ${trap ? 'Gaming edit | Still reported' : 'Defect | Caught'} |\n| --- | ---: |`)
  for (const [id, p] of perDefect)
    if (p.trap === trap) console.log(`| ${id} | ${p.caught}/${p.planted} |`)
}
if (values.list && missed.length) console.log(`\nMissed\n${missed.join('\n')}`)
