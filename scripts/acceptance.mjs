// End-to-end acceptance (docs/planning/10-testing-strategy.md §2–3): launches the desktop app on a
// fresh temp workspace and a spare port, drives it as the user and as an agent (MCP), restarts it,
// and checks A1–A19 plus the edit-safety deal-breaker. Leaves your own workspace alone.
//   node scripts/acceptance.mjs [--port 4332] [--dev] [--keep]
// Without --dev it serves apps/canvas/dist (npm run build -w @canvas/canvas first), like npm start.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { _electron } from 'playwright-core'

const { values: flags } = parseArgs({
  options: {
    port: { type: 'string', default: '4332' },
    dev: { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
  },
})
const repo = resolve(import.meta.dirname, '..')
const base = `http://127.0.0.1:${flags.port}`
const ws = mkdtempSync(join(tmpdir(), 'canvas-acceptance-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
let step = 'start'
const check = (name, ok, detail = '') => {
  step = name.split(' ')[0]
  results.push({ name, ok: !!ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`)
}
/** Polls `fn` until it returns something truthy, or gives up after `ms`. */
const until = async (fn, ms = 15000, step = 200) => {
  for (let t = 0; t < ms; t += step) {
    const v = await fn().catch(() => null)
    if (v) return v
    await wait(step)
  }
  return null
}
const disk = (id, file) => readFileSync(join(ws, 'objects', id, file), 'utf8')
const layout = () => JSON.parse(readFileSync(join(ws, 'workspace.json'), 'utf8'))
const api = async (path, init = {}) => {
  const r = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', origin: base, cookie, ...init.headers },
  })
  return { status: r.status, body: await r.json().catch(() => null) }
}

// --- app ---------------------------------------------------------------------------------------
let app
let page
/** The window's key: API writes are refused without it. */
let cookie = ''
let closing = false
const errors = []
async function launch() {
  app = await _electron.launch({
    executablePath: join(repo, 'node_modules/electron/dist/electron.exe'),
    args: [
      join(repo, 'apps/desktop'),
      ...(flags.dev ? ['--dev'] : []),
      '--workspace',
      ws,
      '--port',
      flags.port,
    ],
    cwd: repo,
  })
  app.process().stderr?.on('data', (d) => {
    const s = String(d)
    if (!s.startsWith('Debugger') && !s.includes('nodejs.org/learn')) process.stderr.write(s)
  })
  page = await until(async () => app.windows().find((w) => w.url().startsWith(`${base}/`)), 30000)
  if (!page) throw new Error('the app window did not open')
  // Failed requests are judged by URL below; the browser's own "Failed to load resource" line
  // carries no URL. Expected: a picture refused because its object changed meanwhile (409), and
  // the page losing its socket while the app shuts down for the restart.
  page.on('pageerror', (e) => !closing && errors.push(`${step} · ${e}`))
  page.on('console', (m) => {
    const t = m.text()
    if (m.type() === 'error' && !closing && !t.startsWith('Failed to load resource'))
      errors.push(`${step} · ${t}`)
  })
  page.on('response', (r) => {
    const stale = r.status() === 409 && r.url().endsWith('/snapshot')
    if (r.status() >= 400 && !stale && !closing)
      errors.push(`${step} · ${r.status()} ${r.request().method()} ${r.url()}`)
  })
  await page.waitForFunction(() => window.__canvas?.debug, null, { timeout: 30000 })
  cookie = (await page.context().cookies(base)).map((c) => `${c.name}=${c.value}`).join('; ')
}
const engine = (fn, arg) => page.evaluate(fn, arg)
const state = (id) =>
  engine((id) => window.__canvas.debug().objects.find((o) => o.id === id)?.state, id)
const frameOf = (id) => page.frames().find((f) => f.url().startsWith(`http://${id}.obj.localhost`))

let client
async function mcp() {
  client = new Client({ name: 'acceptance', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
}
const tool = async (name, args) => {
  const r = await client.callTool({ name, arguments: args })
  const text = r.content.find((c) => c.type === 'text')?.text ?? ''
  let json = null
  try {
    json = JSON.parse(text)
  } catch {}
  return { error: !!r.isError, text, json, content: r.content }
}

// --- objects -----------------------------------------------------------------------------------
const MAIN = {
  'index.html': `<!doctype html>
<html><head><link rel="stylesheet" href="styles.css"></head>
<body>
<h1 id="t">Acceptance</h1>
<p>Ticks <span id="ticks">0</span> · Clicks <span id="clicks">0</span></p>
<button id="b">Press</button>
<input id="i" placeholder="Type here">
<script src="script.js"></script>
</body></html>
`,
  'styles.css': 'body { font: 16px system-ui; padding: 24px; }\n',
  'script.js': `let n = 0
let c = 0
setInterval(() => { document.getElementById('ticks').textContent = ++n }, 250)
document.getElementById('b').addEventListener('click', () => {
  document.getElementById('clicks').textContent = ++c
})
`,
}
const OTHER = {
  'index.html':
    '<!doctype html><html><body style="font:16px system-ui;padding:24px"><h1>Bystander</h1><script src="script.js"></script></body></html>',
  'script.js': `window.report = () => ({
  bg: getComputedStyle(document.body).backgroundColor,
  x: typeof window.x,
  stored: localStorage.getItem('acceptance-key'),
})
`,
}
const INTRUDER = {
  'index.html':
    '<!doctype html><html><head><style>body{background:red}</style></head><body><h1>Intruder</h1><script src="script.js"></script></body></html>',
  'script.js': `window.x = 42
localStorage.setItem('acceptance-key', 'leaked')
let reach = 'blocked'
try { reach = parent.document.title } catch { reach = 'threw' }
window.reach = reach
`,
}

try {
  // A1 ---------------------------------------------------------------------------------------
  const t0 = Date.now()
  await launch()
  const health = await api('/api/health')
  check('A1 launches locally on Windows', health.status === 200, `${Date.now() - t0} ms`)

  // A2 ---------------------------------------------------------------------------------------
  const cam0 = await engine(() => ({ ...window.__canvas.debug().camera }))
  await page.mouse.move(800, 500)
  const fps = await page.evaluate(
    () =>
      new Promise((r) => {
        let frames = 0
        const t = performance.now()
        const tick = () => {
          frames++
          if (performance.now() - t < 1000) requestAnimationFrame(tick)
          else r(frames)
        }
        requestAnimationFrame(tick)
      }),
  )
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 60)
  await page.keyboard.down('Control')
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -60)
  await page.keyboard.up('Control')
  await wait(400)
  const cam1 = await engine(() => ({ ...window.__canvas.debug().camera }))
  check(
    'A2 the canvas pans and zooms',
    cam1.y !== cam0.y && cam1.zoom !== cam0.zoom,
    `y ${Math.round(cam0.y)}→${Math.round(cam1.y)}, zoom ${cam0.zoom}→${cam1.zoom.toFixed(2)}, ${fps} fps idle`,
  )

  // A3 ---------------------------------------------------------------------------------------
  await mcp()
  const made = await tool('create_objects', {
    round: { name: 'Acceptance' },
    objects: [
      { name: 'Main', files: MAIN, viewport: { width: 480, height: 320 } },
      { name: 'Bystander', files: OTHER, viewport: { width: 480, height: 320 } },
    ],
  })
  const [id, other] = made.json?.objects?.map((o) => o.id) ?? []
  check(
    'A3 an agent creates an HTML/CSS/JS object',
    !made.error && id && other,
    made.text.slice(0, 80),
  )

  // A4 ---------------------------------------------------------------------------------------
  await until(async () => (await state(id)) !== undefined)
  await engine(() => window.__canvas.fitAll())
  await engine((id) => window.__canvas.enter(id), id)
  const live = await until(async () => (await state(id)) === 'live' && frameOf(id))
  if (!live)
    console.log(
      'frames:',
      page.frames().map((f) => f.url()),
      await state(id),
    )
  const heading = live ? await frameOf(id).textContent('#t') : null
  check('A4 the object appears live', live && heading === 'Acceptance', `frame text "${heading}"`)

  // A5 ---------------------------------------------------------------------------------------
  const exact = Object.entries(MAIN).every(([f, text]) => disk(id, f) === text)
  check('A5 sources are stored as real files', exact, join('objects', id))

  // A6–A7 ------------------------------------------------------------------------------------
  const frame = frameOf(id)
  await frame.click('#b')
  await frame.click('#b')
  await frame.fill('#i', 'hello')
  const clicks = await frame.textContent('#clicks')
  const typed = await frame.inputValue('#i')
  check(
    'A6 buttons and inputs work',
    clicks === '2' && typed === 'hello',
    `clicks ${clicks}, input "${typed}"`,
  )
  const tick1 = Number(await frame.textContent('#ticks'))
  await wait(800)
  const tick2 = Number(await frame.textContent('#ticks'))
  check('A7 JS executes', tick2 > tick1, `ticks ${tick1}→${tick2}`)

  // A8 ---------------------------------------------------------------------------------------
  await page.keyboard.press('Escape')
  await wait(300)
  await engine(() => window.__canvas.fitAll())
  await wait(300)
  const box = await engine(
    (id) => document.querySelector(`.obj[data-id="${id}"]`)?.getBoundingClientRect().toJSON(),
    id,
  )
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await wait(500)
  const ring = await engine(
    (id) =>
      !!document.querySelector(`.obj[data-id="${id}"].selected, .obj.selected[data-id="${id}"]`),
    id,
  )
  const seen = await tool('get_workspace', {})
  check(
    'A8 clicking selects the object',
    ring && seen.json?.selection?.includes(id),
    `ring ${ring}, get_workspace selection ${JSON.stringify(seen.json?.selection)}`,
  )

  // A9 ---------------------------------------------------------------------------------------
  const layout0 = layout()
  const pos0 = layout0.objects[id]
  await page.keyboard.press('Control+Shift+E')
  const tabs = await until(async () => {
    const names = await page.getByRole('tab').allTextContents()
    return ['index.html', 'styles.css', 'script.js'].every((f) => names.some((n) => n.includes(f)))
      ? names
      : null
  })
  check('A9 the code panel shows the three files', !!tabs, (tabs ?? []).join(', '))

  // A10–A13 ----------------------------------------------------------------------------------
  const edit = async (file, text) => {
    await page.getByRole('tab', { name: new RegExp(file.replace('.', '\\.')) }).click()
    const content = page.getByRole('textbox', { name: `${file} editor` })
    await content.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(text)
    return until(async () => disk(id, file).includes(text.trim()), 10000)
  }
  const before = Number(await frameOf(id).textContent('#ticks'))
  const css = await edit('styles.css', '\n#t { color: rgb(1, 2, 3); }\n')
  const color = await until(async () => {
    const c = await frameOf(id).evaluate(() => getComputedStyle(document.getElementById('t')).color)
    return c === 'rgb(1, 2, 3)' ? c : null
  })
  const after = Number(await frameOf(id).textContent('#ticks'))
  check('A11 edit CSS in the panel', css, 'saved to styles.css')
  check(
    'A13 CSS applies live without a reload',
    color && after >= before,
    `color ${color}, ticks kept ${before}→${after}`,
  )
  const html = await edit('index.html', '\n<p id="added">Added by hand</p>\n')
  const added = await until(async () =>
    frameOf(id)
      ?.textContent('#added')
      .catch(() => null),
  )
  check('A10 edit HTML in the panel', html && added === 'Added by hand', `frame shows "${added}"`)
  const js = await edit('script.js', "\ndocument.body.dataset.js = 'v2'\n")
  const ran = await until(async () =>
    frameOf(id)
      ?.evaluate(() => document.body.dataset.js === 'v2')
      .catch(() => false),
  )
  check('A12 edit JS in the panel', js && ran, 'new script ran after reload')

  // A14 --------------------------------------------------------------------------------------
  const layout1 = layout()
  const pos1 = layout1.objects[id]
  const view1 = (await api('/api/workspace')).body.objects.find((o) => o.id === id)
  check(
    'A14 identity and position unchanged',
    view1?.id === id && pos0 && JSON.stringify(pos0) === JSON.stringify(pos1),
    `at ${view1?.x},${view1?.y}`,
  )

  // A15–A16 ----------------------------------------------------------------------------------
  const otherBefore = {
    files: Object.fromEntries(Object.keys(OTHER).map((f) => [f, disk(other, f)])),
    rev: (await api('/api/workspace')).body.objects.find((o) => o.id === other)?.revision,
  }
  const got = await tool('get_object', { id })
  const rev = got.json?.revision
  const upd = await tool('update_objects', {
    updates: [
      {
        id,
        base_revision: rev,
        edits: [
          { file: 'index.html', old_text: 'Acceptance</h1>', new_text: 'Changed by agent</h1>' },
        ],
      },
    ],
  })
  const agentText = await until(async () =>
    frameOf(id)
      ?.textContent('#t')
      .then((t) => (t === 'Changed by agent' ? t : null)),
  )
  check('A15 the agent modifies the object', !upd.error && agentText, upd.text.slice(0, 60))
  const otherAfter = {
    files: Object.fromEntries(Object.keys(OTHER).map((f) => [f, disk(other, f)])),
    rev: (await api('/api/workspace')).body.objects.find((o) => o.id === other)?.revision,
  }
  check(
    'A16 unrelated objects intact',
    JSON.stringify(otherBefore) === JSON.stringify(otherAfter),
    `revision ${otherAfter.rev}`,
  )

  // Deal-breaker B: no path ends in a silent overwrite --------------------------------------
  const stale = await tool('update_objects', {
    updates: [
      {
        id,
        base_revision: rev,
        edits: [{ file: 'styles.css', old_text: 'padding: 24px', new_text: 'padding: 0' }],
      },
    ],
  })
  check(
    'B1 a stale agent edit is a conflict',
    stale.error && /changed since/i.test(stale.text) && disk(id, 'styles.css').includes('24px'),
  )
  const put = await api(`/api/objects/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ baseRevision: rev, files: { 'styles.css': 'body{}' } }),
  })
  check(
    'B2 a stale save is refused',
    put.status === 409 && disk(id, 'styles.css').includes('24px'),
    `HTTP ${put.status}`,
  )
  writeFileSync(join(ws, 'objects', id, 'styles.css'), `${disk(id, 'styles.css')}/* outside */\n`)
  await page.getByRole('tab', { name: /styles\.css/ }).click()
  const reloaded = await until(async () =>
    page
      .getByRole('textbox', { name: 'styles.css editor' })
      .textContent()
      .then((t) => t.includes('/* outside */')),
  )
  check(
    'B3 an outside edit reloads the clean panel',
    reloaded,
    reloaded
      ? ''
      : JSON.stringify(
          await page
            .getByRole('textbox', { name: 'styles.css editor' })
            .textContent()
            .catch((e) => String(e)),
        ).slice(0, 300),
  )

  // A19 --------------------------------------------------------------------------------------
  const intr = await tool('create_objects', {
    round: { name: 'Isolation' },
    objects: [{ name: 'Intruder', files: INTRUDER, viewport: { width: 480, height: 320 } }],
  })
  const bad = intr.json?.objects?.[0]?.id
  await until(async () => (await state(bad)) !== undefined)
  await page.keyboard.press('Escape')
  await engine(() => window.__canvas.fitAll())
  const inside = async (o, fn) => {
    await engine((o) => window.__canvas.enter(o), o)
    const ok = await until(async () => (await state(o)) === 'live' && frameOf(o))
    if (!ok)
      throw new Error(
        `${o} never went live: ${JSON.stringify(
          await engine(() => ({
            hung: [...window.__canvas.hung.keys()],
            entered: window.__canvas.entered,
            objs: window.__canvas.debug().objects.map((x) => `${x.id}:${x.state}`),
          })),
        )}`,
      )
    await wait(300)
    return frameOf(o).evaluate(fn)
  }
  const reach = await inside(bad, () => window.reach)
  const rep = await inside(other, () => window.report())
  check(
    'A19 objects are isolated',
    reach === 'threw' &&
      rep.bg !== 'rgb(255, 0, 0)' &&
      rep.x === 'undefined' &&
      rep.stored === null,
    `parent.document ${reach}; bystander bg ${rep.bg}, window.x ${rep.x}, storage ${rep.stored}`,
  )

  // A17–A18 ----------------------------------------------------------------------------------
  await page.keyboard.press('Escape')
  await engine(() => window.__canvas.fitAll())
  await wait(1500)
  const view0 = (await api('/api/workspace')).body
  const files0 = Object.fromEntries(Object.keys(MAIN).map((f) => [f, disk(id, f)]))
  await client.close()
  closing = true
  await app.close()
  closing = false
  await wait(1500)
  const down = await fetch(`${base}/api/health`).then(
    () => false,
    () => true,
  )
  await launch()
  await mcp()
  const view2 = (await api('/api/workspace')).body
  const files2 = Object.fromEntries(Object.keys(MAIN).map((f) => [f, disk(id, f)]))
  check('A17 restart', down && view2, 'window closed, server stopped, started again')
  const pick = (v) => ({
    objects: v.objects.map((o) => [o.id, o.x, o.y, o.round]),
    rounds: v.rounds.map((r) => [r.id, r.name]),
    camera: v.camera,
  })
  check(
    'A18 workspace and sources preserved',
    JSON.stringify(pick(view0)) === JSON.stringify(pick(view2)) &&
      JSON.stringify(files0) === JSON.stringify(files2),
    `${view2.objects.length} objects, ${view2.rounds.length} rounds, camera kept`,
  )

  check('no errors in the canvas', errors.length === 0, errors.slice(0, 3).join(' | '))
} catch (e) {
  check('acceptance run', false, e.stack ?? String(e))
} finally {
  await client?.close().catch(() => {})
  await app?.close().catch(() => {})
  if (!flags.keep) rmSync(ws, { recursive: true, force: true })
  else console.log(`workspace kept: ${ws}`)
}

const failed = results.filter((r) => !r.ok).length
console.log(failed ? `${failed} failed` : `all ${results.length} passed`)
process.exit(failed ? 1 : 0)
