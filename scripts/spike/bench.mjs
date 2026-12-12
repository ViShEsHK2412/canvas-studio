// Phase 1 runtime spike benchmark (planning/09 Phase 1, planning/07 §7).
// Needs the server running on the stand-in workspace:
//   node scripts/standins.mjs --out workspace-bench
//   npx --no-install node apps/server/src/main.ts --workspace workspace-bench
//   npx --no-install node scripts/spike/bench.mjs [--only S3] [--out result.json]
// Drives the installed Chrome (headed, real GPU) with playwright-core; no browser download.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    out: { type: 'string' },
    port: { type: 'string', default: '4317' },
  },
})
const BASE = `http://127.0.0.1:${values.port}/spike/index.html`

const FAR = { x: 40, y: 40, zoom: 0.15 } // ~30 objects on screen, 150–190 px wide
const NEAR = { x: 40, y: 60, zoom: 0.35 } // ~6–9 objects on screen, 350–450 px wide

const SCENARIOS = [
  { id: 'S0', name: 'no live objects (labels only)', q: 'live=0', cam: FAR, expect: 0 },
  { id: 'S1', name: 'far, 8 live, shared process', q: 'live=8&minw=100', cam: FAR, expect: 8 },
  { id: 'S2', name: 'far, 16 live, shared process', q: 'live=16&minw=100', cam: FAR, expect: 16 },
  { id: 'S3', name: 'far, 30 live, shared process', q: 'live=30&minw=100', cam: FAR, expect: 30 },
  { id: 'S4', name: 'near, 16 live budget, shared process', q: 'live=16', cam: NEAR, expect: -1 },
  {
    id: 'S5',
    name: 'all 100 live (offscreen throttled), shared',
    q: 'live=all&everywhere=1',
    cam: FAR,
    expect: 100,
  },
  {
    id: 'S6',
    name: 'far, 16 live, process per object',
    q: 'live=16&minw=100&host=flat',
    cam: FAR,
    expect: 16,
  },
  {
    id: 'S7',
    name: 'far, 30 live, process per object',
    q: 'live=30&minw=100&host=flat',
    cam: FAR,
    expect: 30,
  },
  {
    id: 'S8',
    name: 'far, 16 live, shared, all stub-paused',
    q: 'live=16&minw=100',
    cam: FAR,
    expect: 16,
    pauseAll: true,
  },
  {
    id: 'S9',
    name: 'near, 16 budget, shared, all stub-paused',
    q: 'live=16',
    cam: NEAR,
    expect: -1,
    pauseAll: true,
  },
  {
    id: 'S10',
    name: 'near, 16 budget, shared, static kinds only',
    q: 'live=16&kinds=static',
    cam: NEAR,
    expect: -1,
  },
  {
    id: 'S12',
    name: 'near, 16 budget, hybrid (pan pauses, zoom hides)',
    q: 'live=16&motion=hybrid',
    cam: NEAR,
    expect: -1,
  },
  {
    id: 'S13',
    name: 'far, 30 live, hybrid',
    q: 'live=30&minw=100&motion=hybrid',
    cam: FAR,
    expect: 30,
  },
  {
    id: 'S11',
    name: 'near, 16 budget, iframes hidden while moving',
    q: 'live=16&hidemove=1',
    cam: NEAR,
    expect: -1,
  },
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Chrome processes of this run (matched by profile dir): private bytes and CPU seconds. */
function processes(profile) {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${profile.replace(/\\/g, '\\\\').split('\\').pop()}*' } | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId, $_.PrivatePageCount, ($_.KernelModeTime + $_.UserModeTime), ($(if ($_.CommandLine -match '--type=(\\S+)') { $matches[1] } else { 'browser' })) }`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' })
  return out
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [pid, priv, cpu, type] = l.trim().split(' ')
      return { pid: Number(pid), mb: Number(priv) / 1048576, cpu: Number(cpu) / 1e7, type }
    })
}

function summarize(before, after, seconds) {
  const by = {}
  for (const p of after) {
    const b = before.find((x) => x.pid === p.pid)
    const t = p.type
    by[t] ??= { count: 0, mb: 0, cores: 0 }
    by[t].count++
    by[t].mb += p.mb
    by[t].cores += b ? (p.cpu - b.cpu) / seconds : 0
  }
  const total = Object.values(by).reduce(
    (a, v) => ({ mb: a.mb + v.mb, cores: a.cores + v.cores, count: a.count + v.count }),
    { mb: 0, cores: 0, count: 0 },
  )
  const r = (n) => Math.round(n * 100) / 100
  return {
    total: { count: total.count, mb: Math.round(total.mb), cores: r(total.cores) },
    renderer: by.renderer && {
      count: by.renderer.count,
      mb: Math.round(by.renderer.mb),
      cores: r(by.renderer.cores),
    },
    gpu: by['gpu-process'] && {
      mb: Math.round(by['gpu-process'].mb),
      cores: r(by['gpu-process'].cores),
    },
  }
}

const frameStats = (times) => {
  const t = times.slice(5).sort((a, b) => a - b)
  if (!t.length) return null
  const q = (p) => t[Math.min(t.length - 1, Math.floor(p * t.length))]
  const mean = t.reduce((a, b) => a + b, 0) / t.length
  return {
    frames: t.length,
    fps: Math.round(1000 / mean),
    medianMs: +q(0.5).toFixed(1),
    p95Ms: +q(0.95).toFixed(1),
    over33ms: t.filter((x) => x > 33.4).length,
  }
}

const results = []
for (const sc of SCENARIOS) {
  if (values.only && !values.only.split(',').includes(sc.id)) continue
  const profile = mkdtempSync(join(tmpdir(), 'canvas-spike-'))
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: false,
    viewport: null,
    args: [
      '--window-size=1600,900',
      '--window-position=0,0',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
  const page = ctx.pages()[0] ?? (await ctx.newPage())
  try {
    await page.goto(`${BASE}?${sc.q}`)
    await page.waitForFunction(() => window.__spike)
    await page.evaluate(({ x, y, zoom }) => window.__spike.setCamera(x, y, zoom), sc.cam)
    // Wait for mounts (one per 150 ms) to finish, then let pages load.
    const t0 = Date.now()
    let stats
    for (;;) {
      await sleep(500)
      stats = await page.evaluate(() => window.__spike.stats())
      if (sc.expect >= 0 ? stats.live >= sc.expect : Date.now() - t0 > 6000) break
      if (Date.now() - t0 > 30000) break
    }
    const mountMs = Date.now() - t0
    await sleep(4000)
    if (sc.pauseAll) {
      await page.evaluate(() => {
        for (const o of window.__spike.objects()) if (o.state === 'live') window.__spike.pause(o.id)
      })
      await sleep(1500)
    }
    // Idle cost while everything animates.
    const a = processes(profile)
    await sleep(5000)
    const b = processes(profile)
    const idle = summarize(a, b, 5)
    // Scripted pan: 4 s, ±1200 screen px, driven inside the page each frame.
    await page.evaluate(() => window.__spike.resetFrames())
    await page.evaluate(
      ({ x, y, zoom }) =>
        new Promise((done) => {
          const start = performance.now()
          const step = (t) => {
            const k = (t - start) / 4000
            window.__spike.setCamera(
              x - Math.sin(k * Math.PI * 2) * 1200,
              y - Math.sin(k * Math.PI) * 300,
              zoom,
            )
            if (k < 1) requestAnimationFrame(step)
            else done()
          }
          requestAnimationFrame(step)
        }),
      sc.cam,
    )
    const pan = frameStats(await page.evaluate(() => window.__spike.frameTimes().slice(-400)))
    // Scripted zoom: 3 s, 0.5× … 2× around the centre.
    await page.evaluate(() => window.__spike.resetFrames())
    await page.evaluate(
      ({ x, y, zoom }) =>
        new Promise((done) => {
          const start = performance.now()
          const cx = innerWidth / 2
          const cy = innerHeight / 2
          const step = (t) => {
            const k = (t - start) / 3000
            const z = zoom * 2 ** Math.sin(k * Math.PI * 2)
            const wx = (cx - x) / zoom
            const wy = (cy - y) / zoom
            window.__spike.setCamera(cx - wx * z, cy - wy * z, z)
            if (k < 1) requestAnimationFrame(step)
            else done()
          }
          requestAnimationFrame(step)
        }),
      sc.cam,
    )
    const zoom = frameStats(await page.evaluate(() => window.__spike.frameTimes().slice(-300)))
    const after = await page.evaluate(() => window.__spike.stats())
    const r = { id: sc.id, name: sc.name, liveAtStart: stats.live, mountMs, after, idle, pan, zoom }
    console.log(JSON.stringify(r))
    results.push(r)
  } finally {
    await ctx.close()
    await sleep(800)
    rmSync(profile, { recursive: true, force: true })
  }
}
if (values.out) writeFileSync(values.out, `${JSON.stringify(results, null, 2)}\n`)
