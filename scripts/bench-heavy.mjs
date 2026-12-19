// Heavy-page benchmark (planning 21): the built desktop app with N heavy pages on screen at once.
// Needs `npm run build -w @canvas/canvas` first. Close other heavy programs, or the numbers mean little.
//   node scripts/bench-heavy.mjs --n 3,12,24,48 [--mix webgl,scroll,video,css] [--label baseline]
// Writes bench/heavy-<label>-<N>.json and prints one Markdown row per N. It only starts a size that
// fits in free memory, and closes its own app when the computer runs low.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { _electron } from 'playwright-core'
import { limit, motion, presenting, sleep, switchArgs } from './bench-lib.mjs'
import { heavyWorkspace, KINDS } from './heavy-kit.mjs'

const { values } = parseArgs({
  options: {
    n: { type: 'string', default: '3,12,24,48' },
    mix: { type: 'string', default: Object.keys(KINDS).join(',') },
    port: { type: 'string', default: '4332' },
    label: { type: 'string', default: 'run' },
    /** New variants written while the app is open, timed until each one draws. 0 skips it. */
    write: { type: 'string', default: '12' },
    /** Start even when the memory estimate says no. It still closes the app when memory runs low. */
    force: { type: 'boolean', default: false },
    /** Chromium switches to try, e.g. --switches "enable-features=SkiaGraphite". Space separated. */
    switches: { type: 'string', default: '' },
  },
})
const repo = resolve(import.meta.dirname, '..')
const mix = values.mix.split(',')
for (const k of mix) if (!KINDS[k]) throw new Error(`unknown kind: ${k}`)
const step = (m) => console.error(`[${new Date().toLocaleTimeString()}] ${m}`)
const gb = (b) => Math.round((b / 2 ** 30) * 10) / 10

/** The app takes about 1 GB, each live heavy page up to 60 MB more; leave 1 GB for everything else. */
const needed = (n) => (2 + Math.min(n + Number(values.write), 40) * 0.06) * 2 ** 30
const STOP_BELOW = 0.6 * 2 ** 30

const round1 = (x) => Math.round(x * 10) / 10

/** Why pages could not be read, so a missing page is never mistaken for a fast one. */
const missed = []

/** Every mounted page's own counters, with the time they were read. Null for one that hangs. */
async function kits(page) {
  const frames = page.frames().filter((f) => f.url().includes('.localhost'))
  const read = await Promise.all(
    frames.map((f) =>
      limit(
        'page',
        f.evaluate(() => ({
          ...window.__kit,
          t: performance.now(),
          gl: !!document.querySelector('#scene'),
        })),
        5000,
      )
        .then((k) => ({ id: new URL(f.url()).hostname.split('.')[0], ...k }))
        .catch((e) => {
          missed.push(`${f.url()}: ${String(e).slice(0, 160)}`)
          return null
        }),
    ),
  )
  return read.filter(Boolean)
}

/** Each page's frame rate over `ms`, with long frames and lost WebGL contexts in that time. */
async function rates(page, ms = 4000) {
  missed.length = 0
  const a = new Map((await kits(page)).map((k) => [k.id, k]))
  await sleep(ms)
  const out = []
  for (const b of await kits(page)) {
    const k = a.get(b.id)
    if (!k) continue
    out.push({
      id: b.id,
      fps: Math.round(((b.drawn - k.drawn) / (b.t - k.t)) * 1000),
      runsPerFrame: round1((b.calls - k.calls) / Math.max(1, b.drawn - k.drawn)),
      blockedMs: Math.round(b.blocked - k.blocked),
      lost: b.lost,
      gl: b.gl,
    })
  }
  const fps = out.map((o) => o.fps).sort((x, y) => x - y)
  return {
    pages: out,
    missed: [...missed],
    slowest: fps[0] ?? 0,
    fastest: fps.at(-1) ?? 0,
    median: fps[Math.floor(fps.length / 2)] ?? 0,
    runsPerFrame: round1(out.reduce((s, o) => s + o.runsPerFrame, 0) / Math.max(1, out.length)),
    lost: out.reduce((s, o) => s + o.lost, 0),
    webgl: out.filter((o) => o.gl).length,
    blockedMs: out.reduce((s, o) => s + o.blockedMs, 0),
  }
}

/** Processor use since the last call, and memory, per kind of process. */
const metrics = (app) =>
  app.evaluate(({ app: a, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())
    const own = win?.webContents.getOSProcessId()
    const objects = new Set(
      (win?.webContents.mainFrame.framesInSubtree ?? [])
        .filter((f) => f.url.includes('.localhost'))
        .map((f) => f.osProcessId),
    )
    const out = {}
    for (const m of a.getAppMetrics()) {
      const kind =
        m.pid === own
          ? 'canvas'
          : objects.has(m.pid)
            ? 'objects'
            : m.type === 'GPU'
              ? 'gpu'
              : 'other'
      out[kind] ??= { processes: 0, mb: 0, cpu: 0 }
      out[kind].processes++
      out[kind].mb += Math.round((m.memory.privateBytes ?? m.memory.workingSetSize) / 1024)
      out[kind].cpu += m.cpu.percentCPUUsage
    }
    for (const k of Object.values(out)) k.cpu = Math.round(k.cpu * 10) / 10
    return out
  })

const states = (page) =>
  page.evaluate(() => {
    const d = window.__canvas.debug()
    const by = {}
    for (const o of d.objects) by[o.state] = (by[o.state] ?? 0) + 1
    return { zoom: Math.round(d.camera.zoom * 1000) / 1000, ...by }
  })

/** Waits until every page the canvas made live has drawn a frame. Returns how long that took.
 * The canvas starts pages one after another, so the set must also stay the same for a while.
 * Null when a page never draws, or when the canvas makes none live. */
async function settled(page, since, ids = null, ms = 60_000) {
  let seen = ''
  let seenAt = Date.now()
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const want = await page.evaluate(
      (only) =>
        window.__canvas
          .debug()
          .objects.filter((o) => (only ? only.includes(o.id) : o.state !== 'unloaded'))
          .map((o) => o.id),
      ids,
    )
    if (want.join() !== seen) {
      seen = want.join()
      seenAt = Date.now()
    }
    if (!want.length && Date.now() - seenAt > 5000) return null
    if (!ids && Date.now() - seenAt < 1500) continue
    const ready = new Map((await kits(page)).filter((k) => k.readyAt).map((k) => [k.id, k.readyAt]))
    if (want.length && want.every((id) => ready.has(id)))
      return Math.max(...want.map((id) => ready.get(id))) - since
  }
  return null
}

const show = (page, ids) =>
  page.evaluate((list) => {
    window.__canvas.select(list, false)
    window.__canvas.fitSelection()
  }, ids)

async function tool(name, args) {
  const t0 = Date.now()
  const r = await fetch(`http://127.0.0.1:${values.port}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      ...{ jsonrpc: '2.0', id: 1, method: 'tools/call' },
      params: { name, arguments: args },
    }),
    signal: AbortSignal.timeout(90_000),
  })
  const text = await r.text()
  if (text.includes('"isError":true')) throw new Error(`${name}: ${text.slice(0, 300)}`)
  return { ms: Date.now() - t0, t0, text }
}

async function bench(n) {
  const free = freemem()
  if (free < needed(n) && !values.force) {
    step(`n=${n}: skipped, ${gb(free)} GB free and it needs ${gb(needed(n))} GB`)
    return null
  }
  const ws = join(repo, 'workspace-heavy')
  heavyWorkspace(ws, n, mix)
  step(`n=${n}: launching (${gb(free)} of ${gb(totalmem())} GB free)`)
  const app = await _electron.launch({
    executablePath: join(repo, 'node_modules/electron/dist/electron.exe'),
    args: [
      join(repo, 'apps/desktop'),
      '--workspace',
      ws,
      '--port',
      values.port,
      ...switchArgs(values.switches),
    ],
    cwd: repo,
  })
  let low = free
  let stopped = false
  const guard = setInterval(() => {
    low = Math.min(low, freemem())
    if (freemem() > STOP_BELOW || stopped) return
    stopped = true
    step(`n=${n}: only ${gb(freemem())} GB free, closing the test app`)
    app.process().kill()
  }, 500)
  try {
    let page
    for (let i = 0; i < 600 && !page; i++) {
      page = app.windows().find((w) => w.url().startsWith(`http://127.0.0.1:${values.port}/`))
      if (!page) await sleep(100)
    }
    if (!page) throw new Error('app window not found')
    await page.waitForFunction((c) => window.__canvas?.debug().objects.length >= c, n, {
      timeout: 60_000,
      polling: 100,
    })
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.isVisible())
        ?.setBounds({ x: 40, y: 40, width: 1600, height: 900 }),
    )
    for (let i = 0; i < 30 && (await presenting(page)) < 50; i++) await sleep(1000)

    const r = { n, mix, freeGbBefore: gb(free) }
    const since = Date.now()
    await page.evaluate(() => window.__canvas.fitAll())
    r.allDrawnMs = await settled(page, since)
    r.gpu = await app.evaluate(({ app: a }) => a.getGPUInfo('complete')).catch(() => null)

    // The canvas needs a few seconds to see that it can't keep up and slow the other pages.
    await page
      .waitForFunction(() => window.__canvas.debug().objects.some((o) => o.hz), null, {
        timeout: 8000,
        polling: 200,
      })
      .catch(() => {})
    step(`n=${n}: all on screen, at rest`)
    await metrics(app)
    r.rest = { ...(await rates(page)), canvasFps: await presenting(page) }
    Object.assign(r.rest, { process: await metrics(app), states: await states(page) })
    step(`n=${n}: all on screen, moving`)
    r.move = await limit('motion', page.evaluate(motion))

    step(`n=${n}: one page filling the window`)
    await show(page, ['object-001'])
    await sleep(2500)
    const near = await rates(page)
    r.focus = { fps: near.pages.find((p) => p.id === 'object-001')?.fps ?? 0, lost: near.lost }
    r.focus.move = await limit('focus motion', page.evaluate(motion))

    step(`n=${n}: pictures`)
    r.captureMs = {}
    for (const [i, kind] of mix.entries())
      if (i < n)
        r.captureMs[kind] = (
          await tool('capture', { id: `object-${String(i + 1).padStart(3, '0')}` })
        ).ms

    const extra = Number(values.write)
    if (extra) {
      step(`n=${n}: ${extra} new variants`)
      // Rows of four: one row of twelve is too small on screen for any of them to run live.
      let toolMs = 0
      for (let at = 0; at < extra; at += 4)
        toolMs += (
          await tool('create_objects', {
            round: { name: `New variants ${at / 4 + 1}` },
            objects: Array.from({ length: Math.min(4, extra - at) }, (_, i) => ({
              name: `Variant ${at + i + 1}`,
              from: 'object-001',
              edits: [
                {
                  file: 'styles.css',
                  old_text: 'font-size:112px',
                  new_text: `font-size:${90 + at + i}px`,
                },
              ],
            })),
          })
        ).ms
      const written = Date.now()
      const ids = await page
        .waitForFunction(
          ({ c }) => {
            const all = window.__canvas.debug().objects.map((o) => o.id)
            return all.length >= c && all
          },
          { c: n + extra },
          { timeout: 30_000, polling: 50 },
        )
        .then((h) => h.jsonValue())
      const added = ids.filter((id) => Number(id.split('-')[1]) > n)
      await show(page, added)
      r.write = {
        count: added.length,
        toolMs,
        drawnMs: await settled(page, written, added),
        states: await states(page),
      }
      r.write.lost = (await rates(page, 2000)).lost
    }
    r.lowestFreeGb = gb(low)
    return r
  } catch (e) {
    if (stopped) return null
    throw e
  } finally {
    clearInterval(guard)
    await limit('close', app.close(), 15_000).catch(() => app.process().kill())
    for (let i = 0; i < 10; i++) {
      try {
        rmSync(ws, { recursive: true, force: true })
        break
      } catch {
        await sleep(500)
      }
    }
  }
}

const speed = (m) => `${m.pan.fps} (${m.pan.p95}) / ${m.zoom.fps} (${m.zoom.p95})`
const cell = (x) => (x === null || x === undefined ? 'never' : `${round1(x / 1000)} s`)
mkdirSync(join(repo, 'bench'), { recursive: true })
console.log(
  '| N | Live / paused | Pages that answered | Pages fps slowest / median / fastest | Runs per frame | WebGL lost | Canvas pan / zoom fps (p95 ms) | Focused fps | Around it pan / zoom | All drawn | New variants drawn | Object processes, MB, CPU % | GPU CPU % | Lowest free |',
)
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
for (const n of values.n.split(',').map(Number)) {
  const r = await bench(n)
  if (!r) break
  writeFileSync(
    join(repo, 'bench', `heavy-${values.label}-${n}.json`),
    `${JSON.stringify(r, null, 2)}\n`,
  )
  const o = r.rest.process.objects ?? { processes: 0, mb: 0, cpu: 0 }
  console.log(
    `| ${n} | ${r.rest.states.live ?? 0} / ${r.rest.states.paused ?? 0} | ${r.rest.pages.length} | ${r.rest.slowest} / ${r.rest.median} / ${r.rest.fastest} | ${r.rest.runsPerFrame} | ${r.rest.lost} of ${r.rest.webgl} | ` +
      `${speed(r.move)} | ${r.focus.fps} | ${speed(r.focus.move)} | ${cell(r.allDrawnMs)} | ` +
      `${r.write ? `${r.write.count}: ${cell(r.write.drawnMs)}` : '-'} | ${o.processes}, ${o.mb}, ${o.cpu} | ${r.rest.process.gpu?.cpu ?? '-'} | ${r.lowestFreeGb} GB |`,
  )
}
