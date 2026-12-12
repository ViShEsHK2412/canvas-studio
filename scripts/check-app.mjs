// Drives the running app window (started with --open) over its CDP port for acceptance checks.
//   node scripts/check-app.mjs <workspaceDir> <step> [outDir]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const [ws = 'workspace-bench', step = 'state', out = '.'] = process.argv.slice(2)
const [port] = readFileSync(join(ws, '.canvas/chrome-profile/DevToolsActivePort'), 'utf8').split(
  /\r?\n/,
)
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => p.url().startsWith('http://127.0.0.1:4317'))
if (!page) throw new Error('app page not found')
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
const state = () => page.evaluate(() => window.__canvas.debug())
const wait = (ms) => page.waitForTimeout(ms)
const summary = (d) => {
  const by = {}
  for (const o of d.objects) by[o.state] = (by[o.state] ?? 0) + 1
  return {
    camera: d.camera,
    states: by,
    snaps: d.objects.filter((o) => o.hasSnap).length,
    selection: d.selection,
    entered: d.entered,
  }
}

const steps = {
  async state() {
    console.log(JSON.stringify(summary(await state())))
  },
  async shot() {
    await page.screenshot({ path: join(out, `app-${Date.now()}.png`) })
  },
  async fps() {
    // Scripted pan and zoom like bench S11, measured in the app page.
    const r = await page.evaluate(async () => {
      const st = document.querySelector('.stage')
      const b = st.getBoundingClientRect()
      const frames = []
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
          await new Promise((res) => requestAnimationFrame(res))
        }
        const f = frames.slice(2)
        const avg = f.reduce((a, x) => a + x, 0) / f.length
        const sorted = [...f].sort((a, x) => a - x)
        return {
          fps: Math.round(1000 / avg),
          p95ms: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 10) / 10,
        }
      }
      const pan = await run('pan')
      await new Promise((res) => setTimeout(res, 400))
      const zoom = await run('zoom')
      on = false
      return { pan, zoom }
    })
    console.log(JSON.stringify(r))
  },
}
for (const s of step.split('|')) {
  if (s.startsWith('wait')) await wait(Number(s.slice(4)))
  else if (s.startsWith('key:')) await page.keyboard.press(s.slice(4))
  else if (s.startsWith('click:') || s.startsWith('dbl:')) {
    const [x, y] = s.split(':')[1].split('_').map(Number)
    await page.mouse.click(x, y, { clickCount: s.startsWith('dbl:') ? 2 : 1 })
  } else if (s.startsWith('drag:')) {
    const [x, y, dx, dy] = s.slice(5).split('_').map(Number)
    await page.mouse.move(x, y)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10)
    await page.mouse.up()
  } else if (s.startsWith('down:')) {
    // Hold a gesture open (down:x_y | move:x_y | shot | up) to capture mid-drag states.
    const [x, y] = s.slice(5).split('_').map(Number)
    await page.mouse.move(x, y)
    await page.mouse.down()
  } else if (s.startsWith('move:')) {
    const [x, y] = s.slice(5).split('_').map(Number)
    await page.mouse.move(x, y, { steps: 10 })
  } else if (s === 'up') await page.mouse.up()
  else if (s.startsWith('eval:')) console.log(JSON.stringify(await page.evaluate(s.slice(5))))
  else await steps[s]()
}
if (errors.length) console.log('console errors:', errors.slice(0, 10))
await browser.close().catch(() => {})
