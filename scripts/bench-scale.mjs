// Phase 8 scale benchmark (planning 15): the built desktop app with N stand-ins, measured the same way
// every run. Needs `npm run build -w @canvas/canvas` first.
//   node scripts/bench-scale.mjs --n 10,50,100 [--port 4331] [--out bench] [--thumbs 30]
// Writes <out>/bench-<N>.json and prints one Markdown row per N.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { _electron } from 'playwright-core'

const { values } = parseArgs({
  options: {
    n: { type: 'string', default: '10,50,100' },
    port: { type: 'string', default: '4331' },
    out: { type: 'string', default: 'bench' },
    // Seconds to let the thumbnail queue work before the views are measured.
    thumbs: { type: 'string', default: '30' },
    // Heavy animated landing pages added as their own round (scripts/heavy-landing.mjs).
    heavy: { type: 'string', default: '0' },
  },
})
const repo = resolve(import.meta.dirname, '..')
const out = resolve(values.out)
mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const step = (m) => console.error(`[${new Date().toLocaleTimeString()}] ${m}`)
/** Never hang: a step that takes longer than `ms` fails with its name. */
const limit = (name, p, ms = 90_000) =>
  Promise.race([
    p,
    sleep(ms).then(() => Promise.reject(new Error(`${name} timed out after ${ms / 1000} s`))),
  ])

/** Working set (MB) and CPU seconds of a process and everything under it (Windows). */
function tree(rootPid) {
  const rows = JSON.parse(
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime | ConvertTo-Json -Compress',
      ],
      { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
    ).toString(),
  )
  const kids = new Map()
  for (const r of rows) kids.set(r.ParentProcessId, [...(kids.get(r.ParentProcessId) ?? []), r])
  const all = []
  const walk = (pid) => {
    for (const r of kids.get(pid) ?? []) {
      all.push(r)
      walk(r.ProcessId)
    }
  }
  const root = rows.find((r) => r.ProcessId === rootPid)
  if (root) all.push(root)
  walk(rootPid)
  return {
    processes: all.length,
    mb: Math.round(all.reduce((a, r) => a + Number(r.WorkingSetSize), 0) / 2 ** 20),
    cpuS: all.reduce((a, r) => a + (Number(r.KernelModeTime) + Number(r.UserModeTime)) / 1e7, 0),
  }
}
/** CPU cores in use over `ms`, and memory at the end. */
async function idle(pid, ms = 5000) {
  const a = tree(pid)
  await sleep(ms)
  const b = tree(pid)
  return {
    cores: Math.round(((b.cpuS - a.cpuS) / (ms / 1000)) * 100) / 100,
    mb: b.mb,
    processes: b.processes,
  }
}

// Pan then zoom with wheel events in the app page; frame times from its own rAF (check-app.mjs fps).
const motion = () =>
  new Promise((done) => {
    const st = document.querySelector('.stage')
    const b = st.getBoundingClientRect()
    const frames = []
    const loaf = []
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        loaf.push({
          d: Math.round(e.duration),
          block: Math.round(e.blockingDuration),
          scripts: e.scripts
            ?.slice(0, 2)
            .map(
              (s) =>
                `${s.invoker} ${s.sourceFunctionName}@${s.sourceURL?.split('/').pop()}:${Math.round(s.duration)}`,
            ),
        })
    }).observe({ type: 'long-animation-frame' })
    let last = performance.now()
    let on = true
    const loop = (t) => {
      frames.push(t - last)
      last = t
      if (on) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
    const fire = (o) =>
      st.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: b.width / 2,
          clientY: b.height / 2,
          ...o,
        }),
      )
    const run = async (kind) => {
      frames.length = 0
      const t0 = performance.now()
      while (performance.now() - t0 < 2000) {
        const k = Math.floor((performance.now() - t0) / 500) % 2 ? -1 : 1
        fire(
          kind === 'zoom' ? { deltaY: 8 * k, ctrlKey: true } : { deltaX: 30 * k, deltaY: 10 * k },
        )
        await new Promise((r) => requestAnimationFrame(r))
      }
      const f = frames.slice(2).sort((x, y) => x - y)
      const avg = f.reduce((a, x) => a + x, 0) / f.length
      return {
        vis: document.visibilityState,
        loaf: loaf
          .splice(0)
          .filter((x) => x.d > 100)
          .slice(0, 4),
        focus: document.hasFocus(),
        worst: f.slice(-3).map(Math.round),
        fps: Math.round(1000 / avg),
        p95: Math.round(f[Math.floor(f.length * 0.95)] * 10) / 10,
        slow: f.filter((x) => x > 33).length,
      }
    }
    ;(async () => {
      const pan = await run('pan')
      await new Promise((r) => setTimeout(r, 400))
      const zoom = await run('zoom')
      on = false
      done({ pan, zoom })
    })()
  })

/** What the engine shows now: states, pictures, and objects on screen with neither. */
const view = () => {
  const d = window.__canvas.debug()
  const by = {}
  for (const o of d.objects) by[o.state] = (by[o.state] ?? 0) + 1
  const st = document.querySelector('.stage').getBoundingClientRect()
  let onScreen = 0
  let blank = 0
  for (const o of d.objects) {
    const el = document.querySelector(`[data-id="${CSS.escape(o.id)}"]`)
    const r = el?.getBoundingClientRect()
    if (!r || r.right < st.left || r.left > st.right || r.bottom < st.top || r.top > st.bottom)
      continue
    onScreen++
    if (!o.hasSnap && o.state !== 'live' && o.state !== 'paused') blank++
  }
  return {
    zoom: Math.round(d.camera.z * 1000) / 1000,
    states: by,
    snaps: d.objects.filter((o) => o.hasSnap).length,
    onScreen,
    blank,
    dom: document.querySelectorAll('*').length,
  }
}

async function bench(n) {
  const ws = join(repo, `workspace-scale-${n}`)
  const rounds = Math.ceil(n / 5)
  execFileSync(
    'node',
    [
      'scripts/standins.mjs',
      ...['--out', ws, '--rounds', String(rounds), '--per', '5', '--offline'],
      ...['--heavy', values.heavy],
    ],
    { cwd: repo },
  )
  step(`n=${rounds * 5}: launching`)
  const url = `http://127.0.0.1:${values.port}`
  const t0 = Date.now()
  const app = await _electron.launch({
    executablePath: join(repo, 'node_modules/electron/dist/electron.exe'),
    args: [join(repo, 'apps/desktop'), '--workspace', ws, '--port', values.port],
    cwd: repo,
  })
  const pid = app.process().pid
  try {
    let page
    for (let i = 0; i < 600 && !page; i++) {
      page = app.windows().find((w) => w.url().startsWith(`${url}/`))
      if (!page) await sleep(100)
    }
    if (!page) throw new Error('app window not found')
    await page.waitForFunction(
      (want) => window.__canvas?.debug().objects.length >= want,
      rounds * 5 + Number(values.heavy),
      { timeout: 120000, polling: 100 },
    )
    const loadMs = Date.now() - t0
    // Fixed size, not pinned on top: it may sit behind other windows (covered windows keep
    // painting with the app's backgrounding switches), but it must not be minimized.
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.isVisible())
      w?.setBounds({ x: 40, y: 40, width: 1600, height: 900 })
    })
    // A sleeping display or a covered window delivers ~1 frame a second; numbers from then are
    // meaningless. Wait until a bare rAF loop runs at 50+ fps (2 min at most) and record it.
    const presenting = async () =>
      page.evaluate(
        () =>
          new Promise((done) => {
            let n = 0
            const t0 = performance.now()
            const loop = () => {
              if (performance.now() - t0 >= 500) return done(n * 2)
              n++
              requestAnimationFrame(loop)
            }
            requestAnimationFrame(loop)
          }),
      )
    let rate = await presenting()
    for (let i = 0; i < 60 && rate < 50; i++) {
      await sleep(2000)
      rate = await presenting()
    }
    if (rate < 50)
      throw new Error(`window is not presenting frames (${rate} fps); is the display asleep?`)
    const atLoad = await page.evaluate(view)
    const thumbStart = atLoad.snaps
    // Timeline: window frame rate next to pictures done, every 2 s while the thumbnail queue works.
    const timeline = []
    const until = Date.now() + Number(values.thumbs) * 1000
    while (Date.now() < until) {
      const fps = await presenting()
      const v = await page.evaluate(view)
      const w = await app.evaluate(({ BrowserWindow, screen }) =>
        BrowserWindow.getAllWindows().map((x) => {
          const b = x.getBounds()
          return `${x.isVisible() ? 'V' : 'h'}${x.isMinimized() ? 'M' : ''}${x.isFocused() ? 'F' : ''}${x.webContents.isOffscreen() ? 'O' : ''}@${b.x},${b.y} ${b.width}x${b.height} d${screen.getDisplayMatching(b).id}`
        }),
      )
      timeline.push([Math.round((Date.now() - t0) / 1000), fps, v.snaps, w.join(' | ')])
      await sleep(1500)
    }
    console.error(`timeline n=${rounds * 5} [s, fps, pictures]: ${JSON.stringify(timeline)}`)
    const afterThumbs = await page.evaluate(view)
    const thumbRate =
      Math.round(((afterThumbs.snaps - thumbStart) / Number(values.thumbs)) * 100) / 100

    // Fit all: every object on screen, pictures only.
    await page.evaluate(() => window.__canvas.fitAll())
    await sleep(2500)
    step(`n=${rounds * 5} fit-all: idle`)
    const fit = {
      ...(await limit('fit view', page.evaluate(view))),
      ...(await limit('fit idle', idle(pid))),
    }
    step(`n=${rounds * 5} fit-all: motion`)
    fit.motion = await limit('fit motion', page.evaluate(motion))

    // Near: the first two objects fill the window, so some go live.
    await page.evaluate(() => {
      const ids = window.__canvas
        .debug()
        .objects.slice(0, 2)
        .map((o) => o.id)
      window.__canvas.select(ids, false)
      window.__canvas.fitSelection()
    })
    await sleep(4000)
    step(`n=${rounds * 5} near: idle`)
    const near = {
      ...(await limit('near view', page.evaluate(view))),
      ...(await limit('near idle', idle(pid))),
    }
    step(`n=${rounds * 5} near: motion`)
    near.motion = await limit('near motion', page.evaluate(motion))

    // Heavy: one landing page fills the window. Its own frame rate is read inside its frame.
    let heavy = null
    if (Number(values.heavy) > 0) {
      const hid = await page.evaluate(() => {
        const o = window.__canvas.debug().objects.at(-1)
        window.__canvas.select([o.id], false)
        window.__canvas.fitSelection()
        return o.id
      })
      await sleep(5000)
      const frame = page.frames().find((f) => f.url().includes(`${hid}.`))
      const inner = (ms) =>
        frame
          ? frame
              .evaluate(
                (ms) =>
                  new Promise((done) => {
                    const f = []
                    let last = performance.now()
                    const t0 = last
                    const loop = (t) => {
                      f.push(t - last)
                      last = t
                      if (t - t0 < ms) requestAnimationFrame(loop)
                      else {
                        const s = f.slice(2).sort((a, b) => a - b)
                        const avg = s.reduce((a, x) => a + x, 0) / s.length
                        done({
                          fps: Math.round(1000 / avg),
                          p95: Math.round(s[Math.floor(s.length * 0.95)] * 10) / 10,
                        })
                      }
                    }
                    requestAnimationFrame(loop)
                  }),
                ms,
              )
              .catch((e) => ({ error: String(e).slice(0, 120) }))
          : Promise.resolve({ error: 'frame not found' })
      step(`n=${rounds * 5} heavy: own rate`)
      const own = await limit('heavy own', inner(3000))
      const res = {
        ...(await limit('heavy view', page.evaluate(view))),
        ...(await limit('heavy idle', idle(pid))),
      }
      step(`n=${rounds * 5} heavy: motion`)
      // The canvas moving while the landing page is live, and the page's own rate at the same time.
      // (The page itself is paused while the canvas moves, by design; its rate is measured at rest.)
      const motionR = await limit('heavy motion', page.evaluate(motion))
      heavy = { id: hid, own, motion: motionR, ...res }
    }

    const r = {
      n: rounds * 5,
      heavyN: Number(values.heavy),
      loadMs,
      atLoad,
      afterThumbs,
      thumbRate,
      fit,
      near,
      heavy,
    }
    writeFileSync(join(out, `bench-${r.n}.json`), `${JSON.stringify(r, null, 2)}\n`)
    return r
  } finally {
    await app.close().catch(() => {})
  }
}

const row = (r) =>
  `| ${r.n} | ${(r.loadMs / 1000).toFixed(1)} s | ${r.afterThumbs.snaps}/${r.n} (${r.thumbRate}/s) | ` +
  `${r.fit.motion.pan.fps} (${r.fit.motion.pan.p95}) / ${r.fit.motion.zoom.fps} (${r.fit.motion.zoom.p95}) | ${r.fit.blank} | ` +
  `${r.near.motion.pan.fps} (${r.near.motion.pan.p95}) / ${r.near.motion.zoom.fps} (${r.near.motion.zoom.p95}) | ` +
  `${r.near.states.live ?? 0} / ${r.near.states.paused ?? 0} | ${r.fit.mb} / ${r.near.mb} MB | ${r.fit.cores} / ${r.near.cores} | ${r.fit.dom} |`

console.log(
  '| N | Load | Pictures after wait (rate) | Fit all pan / zoom fps (p95 ms) | Blank on screen | Near pan / zoom fps (p95 ms) | Live / paused near | Memory fit / near | Idle cores fit / near | DOM nodes |',
)
console.log('|---|---|---|---|---|---|---|---|---|---|')
for (const n of values.n.split(',').map(Number)) {
  const r = await bench(n)
  console.log(row(r))
  if (r.heavy)
    console.log(
      'heavy:',
      JSON.stringify({
        own: r.heavy.own,
        pan: r.heavy.motion.pan,
        zoom: r.heavy.motion.zoom,
        live: r.heavy.states.live,
        mb: r.heavy.mb,
        cores: r.heavy.cores,
      }),
    )
}
