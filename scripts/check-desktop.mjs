// Acceptance check for the desktop app (roadmap Phase 6): launches Electron through Playwright on a
// spare port and a workspace you name, then checks window, guards, pictures, MCP and shutdown.
//   node scripts/check-desktop.mjs <workspaceDir> [port=4330] [outDir=.] [--dev] [--exe PATH]
// From source it serves apps/canvas/dist (build it first) unless --dev (Vite). --exe runs a packaged
// build instead, e.g. "apps/desktop/build/dist/win-unpacked/Canvas Studio.exe".
import { execSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { _electron } from 'playwright-core'

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: { dev: { type: 'boolean', default: false }, exe: { type: 'string' } },
})
const dev = flags.dev
const [wsArg, portArg = '4330', outArg = '.'] = positionals
if (!wsArg) throw new Error('usage: check-desktop.mjs <workspaceDir> [port] [outDir]')
const repo = resolve(import.meta.dirname, '..')
const ws = resolve(wsArg)
const out = resolve(outArg)
mkdirSync(out, { recursive: true })
const base = `http://127.0.0.1:${portArg}`
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`)
}
/** Headless Chromes started anywhere under this Electron process (yours elsewhere don't count). */
const headlessChromes = (root) => {
  const rows = JSON.parse(
    execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress"`,
      { maxBuffer: 64 * 1024 * 1024 },
    ).toString(),
  )
  const parent = new Map(rows.map((r) => [r.ProcessId, r.ParentProcessId]))
  const under = (pid) => {
    for (let p = pid, i = 0; p && i < 50; p = parent.get(p), i++) if (p === root) return true
    return false
  }
  return rows.filter((r) => /chrome.*--headless/.test(r.CommandLine ?? '') && under(r.ProcessId))
    .length
}

// Fresh thumbnails, so they must come from the offscreen window.
rmSync(join(ws, '.canvas/thumbs'), { recursive: true, force: true })
const t0 = Date.now()
const app = await _electron.launch({
  executablePath: flags.exe
    ? resolve(flags.exe)
    : join(repo, 'node_modules/electron/dist/electron.exe'),
  args: [
    ...(flags.exe ? [] : [join(repo, 'apps/desktop')]),
    ...(dev && !flags.exe ? ['--dev'] : []),
    '--workspace',
    ws,
    '--port',
    portArg,
  ],
  cwd: repo,
})
app.process().stderr?.on('data', (d) => {
  const s = String(d)
  if (!s.startsWith('Debugger') && !s.includes('nodejs.org/learn')) process.stderr.write(s)
})
// The hidden thumbnail window can open first; find the app's own page.
const appPage = async () => {
  for (let i = 0; i < 300; i++) {
    const p = app.windows().find((w) => w.url().startsWith(`${base}/`))
    if (p) return p
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('app window did not open')
}
const page = await appPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.waitForFunction(() => window.__canvas?.debug, null, { timeout: 30000 })
// The window's key: API writes are refused without it.
const cookie = (await page.context().cookies(base)).map((c) => `${c.name}=${c.value}`).join('; ')
check('window opens on the app origin', page.url() === `${base}/`, `${Date.now() - t0} ms`)
await page.waitForTimeout(5000)

const d = await page.evaluate(() => window.__canvas.debug())
check(
  'objects load live',
  d.objects.length > 0 && d.objects.some((o) => o.state === 'live'),
  `${d.objects.length} objects, ${d.objects.filter((o) => o.state === 'live').length} live`,
)

// Guards
const geo = await page.evaluate(
  async () => (await navigator.permissions.query({ name: 'geolocation' })).state,
)
check('permissions denied (geolocation)', geo === 'denied', geo)
const opened = await page.evaluate(() => !!window.open('https://example.com'))
check('window.open blocked', !opened && !app.windows().some((w) => w.url().includes('example.com')))
await page.evaluate(() => {
  location.href = 'https://example.com/'
})
await page.waitForTimeout(800)
check('navigation off the app blocked', page.url() === `${base}/`, page.url())
const zoom = await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0].webContents.getZoomFactor(),
)
await page.keyboard.press('Control+Equal')
const zoom2 = await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0].webContents.getZoomFactor(),
)
check('Ctrl+= does not zoom the page', zoom === 1 && zoom2 === 1)
const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu())
check('no application menu (Ctrl+R / Ctrl+W go to the canvas)', menu === null)

// Pictures
const cap = await page.evaluate(async () => {
  const r = await fetch('/api/window/capture', { method: 'POST' })
  return [r.status, (await r.arrayBuffer()).byteLength]
})
check('window capture over IPC', cap[0] === 200 && cap[1] > 1000, `${cap[1]} bytes`)
let thumbs = []
for (let i = 0; i < 20 && thumbs.length < d.objects.length; i++) {
  await page.waitForTimeout(500)
  try {
    thumbs = readdirSync(join(ws, '.canvas/thumbs'))
  } catch {}
}
check('thumbnails rendered offscreen', thumbs.length === d.objects.length, `${thumbs.length}`)
check('no headless Chrome started', headlessChromes(app.process().pid) === 0)

const first = d.objects[0].id
const post = async (target) => {
  const r = await fetch(`${base}/api/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, cookie },
    body: JSON.stringify({ target, text: 'desktop check' }),
  })
  const j = await r.json()
  return j.comment ?? j
}
const bare = await fetch(`${base}/api/comments`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: base },
  body: JSON.stringify({ target: { kind: 'object', object: first }, text: 'no key' }),
})
check('API writes need the window', bare.status === 403, String(bare.status))
const made = [
  await post({ kind: 'object', object: first }),
  await post({
    kind: 'element',
    object: first,
    path: 'body',
    label: 'body',
    rect: { x: 10, y: 10, width: 160, height: 60 },
  }),
]
await page.waitForTimeout(4000)
for (const c of made) {
  const r = await fetch(`${base}/api/comments/${c.id}/capture`, { headers: { origin: base } })
  const buf = Buffer.from(await r.arrayBuffer())
  writeFileSync(join(out, `desktop-comment-${c.target.kind}.jpg`), buf)
  check(
    `comment capture (${c.target.kind})`,
    r.status === 200 && buf.length > 500,
    `${buf.length} bytes`,
  )
  await fetch(`${base}/api/comments/${c.id}`, {
    method: 'DELETE',
    headers: { origin: base, cookie },
  })
}

const client = new Client({ name: 'check-desktop', version: '1' })
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
const tc = Date.now()
const res = await client.callTool({ name: 'capture', arguments: { ids: [first] } })
const img = res.content.find((c) => c.type === 'image')
if (img) writeFileSync(join(out, 'desktop-mcp.jpg'), Buffer.from(img.data, 'base64'))
check('MCP capture', !!img, `${Date.now() - tc} ms · ${res.content[0]?.text ?? ''}`)
await client.close()

await page.screenshot({ path: join(out, 'desktop-window.png') })
check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '))

await app.close()
await new Promise((r) => setTimeout(r, 1500))
const alive = await fetch(`${base}/api/health`).then(
  () => true,
  () => false,
)
check('closing the window stops the server', !alive)

const failed = results.filter((r) => !r.ok).length
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
