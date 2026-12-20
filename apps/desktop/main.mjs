// Canvas Studio desktop app (roadmap Phase 6). Electron main starts the same server as a child with an
// IPC channel, opens one window on http://127.0.0.1:<port>/ and takes the pictures the server asks for:
// the app window with capturePage, objects in a hidden offscreen window (apps/server/src/frames/shell.ts).
//   electron apps/desktop [--dev] [--workspace DIR] [--port 4317]
import { fork } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { app, BrowserWindow, dialog, Menu, session } from 'electron'

const here = dirname(fileURLToPath(import.meta.url))
const packaged = app.isPackaged
// Packaged: the server bundle and the built app sit next to this file (scripts/desktop-build.mjs).
const repo = resolve(here, '../..')
const { values } = parseArgs({
  args: process.argv.slice(packaged ? 1 : 2),
  strict: false,
  options: {
    dev: { type: 'boolean', default: false },
    workspace: { type: 'string' },
    port: { type: 'string' },
  },
})
const dev = !packaged && values.dev === true
const workspaceDir = resolve(
  /** @type {string} */ (values.workspace) ??
    process.env.CANVAS_WORKSPACE ??
    (packaged ? join(app.getPath('documents'), 'Canvas Studio') : join(repo, 'workspace')),
)
const port = Number(values.port ?? process.env.CANVAS_PORT ?? 4317)
const log = (m) => console.error(`[desktop] ${m}`)

// A covered window must keep painting, or captures stall (Phase 6 must-handle 3).
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// Objects share one renderer, where Chromium keeps 16 WebGL contexts and drops the oldest beyond that.
// The canvas keeps up to 28 pages in memory (LIVE_CAP + PAUSED_CAP in engine.ts).
app.commandLine.appendSwitch('max-active-webgl-contexts', '32')
// One profile per workspace, like the Chrome window had (.canvas/chrome-profile).
mkdirSync(join(workspaceDir, '.canvas'), { recursive: true })
app.setPath('userData', join(workspaceDir, '.canvas/electron'))
// The default menu owns Ctrl+R (reload loses canvas state), Ctrl+W, zoom keys and more.
Menu.setApplicationMenu(null)

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.whenReady().then(start)
}

/** @type {BrowserWindow | null} */
let win = null
/** Hidden offscreen windows that render objects, one per slot (thumbs.ts runs them at once). */
/** @type {Map<number, BrowserWindow>} */
const shotWins = new Map()
const closeShots = () => {
  for (const w of shotWins.values()) if (!w.isDestroyed()) w.destroy()
  shotWins.clear()
}
/** @type {import('node:child_process').ChildProcess | null} */
let server = null
let quitting = false

// --- guards ------------------------------------------------------------------------------------
const objectHost = /^[a-z0-9-]+\.(?:obj|h[1-4])\.localhost$/
function allowedUrl(raw) {
  if (raw === 'about:blank' || raw === 'about:srcdoc') return true
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' || u.port !== String(port)) return false
    return u.hostname === '127.0.0.1' || objectHost.test(u.hostname)
  } catch {
    return false
  }
}

function guard() {
  // Electron grants every permission by default; objects must not get camera, mic or location.
  const ok = new Set(['clipboard-sanitized-write', 'fullscreen'])
  const fromUs = (url) => !!url && allowedUrl(url)
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) =>
    cb(ok.has(permission) && fromUs(details.requestingUrl ?? wc.getURL())),
  )
  session.defaultSession.setPermissionCheckHandler(
    (_wc, permission, requestingOrigin) => ok.has(permission) && fromUs(requestingOrigin),
  )
  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-attach-webview', (e) => e.preventDefault())
    wc.on('will-navigate', (e) => {
      if (!allowedUrl(e.url)) e.preventDefault()
    })
    wc.on('will-frame-navigate', (e) => {
      if (!allowedUrl(e.url)) e.preventDefault()
    })
    wc.on('will-redirect', (e) => {
      if (!allowedUrl(e.url)) e.preventDefault()
    })
  })
}

// --- server ------------------------------------------------------------------------------------
function serverEntry() {
  const bundled = join(here, 'server/main.mjs')
  if (packaged || existsSync(bundled)) return bundled
  return join(repo, 'apps/server/src/main.ts')
}

function startServer() {
  const args = ['--workspace', workspaceDir, '--port', String(port)]
  if (dev) args.push('--dev')
  if (packaged) args.push('--app-dist', join(here, 'app'))
  let stderr = ''
  let ready = false
  server = fork(serverEntry(), args, {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      CANVAS_SHELL: 'electron',
      CANVAS_PARENT_PID: String(process.pid),
      ...(packaged ? { CANVAS_RUNTIME_DIR: join(here, 'server/runtime') } : {}),
    },
    stdio: ['ignore', 'inherit', 'pipe', 'ipc'],
  })
  server.stderr?.on('data', (d) => {
    process.stderr.write(d)
    stderr = (stderr + d).slice(-4000)
  })
  server.on('message', (m) => void onServerMessage(m))
  server.on('exit', (code) => {
    server = null
    if (quitting) return
    const last = stderr.trim().split('\n').slice(-6).join('\n')
    dialog.showErrorBox(
      ready ? 'Canvas Studio stopped' : 'Canvas Studio could not start',
      `${last || `The server exited (${code}).`}`,
    )
    app.exit(1)
  })
  return {
    onReady: (fn) =>
      server?.on('message', (m) => {
        if (m?.t === 'ready' && !ready) {
          ready = true
          fn(m.url)
        }
      }),
  }
}

function stopServer() {
  const child = server
  if (!child) return Promise.resolve()
  return new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill()
      done()
    }, 5000)
    child.once('exit', () => {
      clearTimeout(timer)
      done()
    })
    // Lets the server answer pending long-polls (comments hook) and save before it exits.
    if (child.connected) child.send({ t: 'stop' })
    else child.kill()
  })
}

async function quit() {
  if (quitting) return
  quitting = true
  closeShots()
  await stopServer()
  app.exit(0)
}

// --- pictures ----------------------------------------------------------------------------------
async function onServerMessage(m) {
  if (!m || typeof m !== 'object') return
  if (m.t === 'idle') {
    closeShots()
    return
  }
  if (m.t !== 'req') return
  const reply = (r) => server?.connected && server.send({ t: 'res', id: m.id, ...r })
  try {
    if (m.op === 'window') {
      if (!win || win.isDestroyed()) return reply({ ok: false, error: 'no window' })
      const img = await win.webContents.capturePage()
      return reply({ ok: true, data: img.toJPEG(90).toString('base64') })
    }
    if (m.op === 'shoot') return reply({ ok: true, ...(await shoot(m)) })
    if (m.op === 'stop-objects') return reply({ ok: await stopObjects(m.pool) })
    if (m.op === 'full-screen') return reply({ ok: setFull(m.on === true) })
    reply({ ok: false, error: `unknown op ${m.op}` })
  } catch (e) {
    reply({ ok: false, error: String(e?.message ?? e) })
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// The canvas's full-screen view (planning/24). The window fills the monitor itself instead of the
// page asking the browser to: the browser would take Esc for its own, and the page never see it.
let full = false
/** @param {boolean} on */
function setFull(on) {
  if (!win || win.isDestroyed()) return false
  full = on
  win.setFullScreen(on)
  return true
}

// The canvas's hang guard: a page stuck in a loop freezes the renderer its pool of pages shares
// (poolOf in packages/runtime), never the app's own. End that renderer (each of its frames shows as crashed; the canvas reloads
// them). Returns whether one was found, once it has exited: a frame reloaded before then is put
// back in the dying process and never loads.
/** @param {number} pool */
async function stopObjects(pool) {
  if (!win || win.isDestroyed()) return false
  const own = win.webContents.getOSProcessId()
  const pids = new Set()
  for (const f of win.webContents.mainFrame.framesInSubtree) {
    let host = ''
    try {
      host = new URL(f.url).hostname
    } catch {}
    if (host.endsWith(`.h${pool}.localhost`) && f.osProcessId && f.osProcessId !== own)
      pids.add(f.osProcessId)
  }
  const alive = (pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  for (const pid of pids) {
    try {
      process.kill(pid)
      log(`ended the object renderer ${pid} (a page stopped responding)`)
    } catch {}
  }
  for (let i = 0; i < 30 && [...pids].some(alive); i++) await wait(100)
  return pids.size > 0
}

/** A page that never lets go (a loop in its script) would hold its slot for good: past this, the
 * slot's window is ended and made again for the next picture. */
const SHOT_LIMIT_MS = 15_000

/** One object in a hidden offscreen window at scale 1 (what headless Chrome did in thumbs.ts). */
async function shoot(r) {
  const slot = Number(r.slot ?? 0)
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('the page stopped responding')), SHOT_LIMIT_MS)
  })
  try {
    return await Promise.race([shootIn(r, slot), limit])
  } catch (e) {
    const key = `${slot}:${r.dpr === 2 ? 2 : 1}`
    const stuck = shotWins.get(key)
    shotWins.delete(key)
    if (stuck && !stuck.isDestroyed()) {
      // Closing a window its debugger is still attached to takes the whole app down.
      const dbg = stuck.webContents.debugger
      if (dbg.isAttached()) dbg.detach()
      stuck.webContents.forcefullyCrashRenderer()
      stuck.destroy()
    }
    throw e
  } finally {
    clearTimeout(timer)
  }
}

/** CSS states forced on the first match over the DevTools protocol (mirrors forceState, thumbs.ts). */
async function forceState(dbg, force) {
  await dbg.sendCommand('DOM.enable')
  await dbg.sendCommand('CSS.enable')
  const doc = await dbg.sendCommand('DOM.getDocument', { depth: 0 })
  const found = await dbg.sendCommand('DOM.querySelector', {
    nodeId: doc.root.nodeId,
    selector: force.selector,
  })
  if (!found.nodeId) throw new Error(`No element matches ${force.selector}`)
  await dbg.sendCommand('CSS.forcePseudoState', {
    nodeId: found.nodeId,
    forcedPseudoClasses: force.states,
  })
}

async function shootIn(r, slot) {
  const dpr = r.dpr === 2 ? 2 : 1
  // A window's pixel ratio is fixed when it is made, so each ratio gets its own window.
  const key = `${slot}:${dpr}`
  let shotWin = shotWins.get(key)
  if (!shotWin || shotWin.isDestroyed()) {
    shotWin = new BrowserWindow({
      show: false,
      width: r.width,
      height: r.height,
      useContentSize: true,
      webPreferences: { offscreen: { deviceScaleFactor: dpr }, backgroundThrottling: false },
    })
    shotWin.webContents.setAudioMuted(true)
    shotWins.set(key, shotWin)
    // Until a first page is loaded, the debugger below gets no answers.
    await shotWin.webContents.loadURL('about:blank')
  }
  const wc = shotWin.webContents
  shotWin.setContentSize(r.width, r.height)
  const dbg = wc.debugger
  const needDbg = !!(r.colorScheme || r.force)
  if (needDbg && !dbg.isAttached()) dbg.attach('1.3')
  const errors = []
  const onConsole = (e) => {
    if (e.level === 'error') errors.push(String(e.message).slice(0, 300))
  }
  wc.on('console-message', onConsole)
  try {
    if (dbg.isAttached())
      await dbg
        .sendCommand('Emulation.setEmulatedMedia', {
          features: r.colorScheme ? [{ name: 'prefers-color-scheme', value: r.colorScheme }] : [],
        })
        .catch(() => {})
    await Promise.race([wc.loadURL(r.url).catch(() => {}), wait(8000)])
    await wait(r.waitMs)
    if (r.force) await forceState(dbg, r.force)
    const result = r.script ? await wc.executeJavaScript(r.script) : undefined
    const clip = r.clipFromScript && result?.clip ? result.clip : r.clip
    const rect = {
      x: Math.round(clip.x),
      y: Math.round(clip.y),
      width: Math.round(clip.width),
      height: Math.round(clip.height),
    }
    // Past the bottom of the window (a full-page picture): grow the window to the content.
    if (rect.y + rect.height > r.height) {
      shotWin.setContentSize(r.width, Math.min(8000, rect.y + rect.height))
      await wait(200)
      wc.invalidate()
      await wait(100)
    }
    let img
    try {
      img = await wc.capturePage(rect)
    } catch {
      // The first capture needs a painted frame (UnknownVizError otherwise).
      wc.invalidate()
      await wait(150)
      img = await wc.capturePage(rect)
    }
    const scale =
      r.clipFromScript && r.maxEdge
        ? Math.min(1, r.maxEdge / (Math.max(rect.width, rect.height) * dpr))
        : r.scale
    const want = {
      width: Math.max(1, Math.round(rect.width * dpr * scale)),
      height: Math.max(1, Math.round(rect.height * dpr * scale)),
    }
    const got = img.getSize()
    if (got.width !== want.width || got.height !== want.height)
      img = img.resize({ ...want, quality: 'best' })
    const data = r.format === 'png' ? img.toPNG() : img.toJPEG(r.quality)
    return { data: data.toString('base64'), errors, result, ...img.getSize() }
  } finally {
    wc.off('console-message', onConsole)
    await wc.loadURL('about:blank').catch(() => {})
  }
}

// --- window ------------------------------------------------------------------------------------
/** @param {string} url the server's launch address: it signs this window in, once */
function openWindow(url) {
  win = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    title: 'Canvas Studio',
    backgroundColor: '#0a0a0a',
    // Keep a script's compiled code from its first run: variants of a round load the same libraries.
    webPreferences: { backgroundThrottling: false, v8CacheOptions: 'bypassHeatCheck' },
  })
  const wc = win.webContents
  win.once('ready-to-show', () => win?.show())
  // Hidden windows keep rendering here (the backgrounding switches above), so tell the page and it
  // pauses every live object until the window is back.
  const visibility = (hidden) =>
    win?.webContents
      .executeJavaScript(
        `window.dispatchEvent(new CustomEvent('canvas:visibility',{detail:{hidden:${hidden}}}))`,
      )
      .catch(() => {})
  win.on('minimize', () => visibility(true))
  win.on('hide', () => visibility(true))
  win.on('restore', () => visibility(false))
  win.on('show', () => visibility(false))
  // Pinch arrives as Ctrl+wheel for the canvas; page zoom would break capture crops.
  wc.on('did-finish-load', () => void wc.setVisualZoomLevelLimits(1, 1))
  // The system can end full screen too; the page then puts the design back on the canvas.
  const fullEnded = () =>
    win?.webContents
      .executeJavaScript(`window.dispatchEvent(new Event('canvas:full-screen-ended'))`)
      .catch(() => {})
  win.on('leave-full-screen', () => {
    if (!full) return
    full = false
    void fullEnded()
  })
  // A page that (re)loads starts on the canvas.
  wc.on('did-finish-load', () => {
    if (full) setFull(false)
  })
  // Holding Esc always leaves, even when the design blocks its keys or hangs: they come here first.
  let escAt = 0
  wc.on('before-input-event', (_e, input) => {
    if (input.key === 'Escape') {
      if (input.type !== 'keyDown') escAt = 0
      else if (!input.isAutoRepeat) escAt = Date.now()
      else if (full && escAt && Date.now() - escAt >= 600) {
        escAt = 0
        void fullEnded()
      }
    }
    if (dev && input.type === 'keyDown' && input.key === 'F12') wc.toggleDevTools()
  })
  wc.on('render-process-gone', (_e, d) => log(`renderer gone: ${d.reason}`))
  win.on('closed', () => {
    win = null
    void quit()
  })
  void win.loadURL(url)
}

function start() {
  guard()
  // Offscreen windows closing must not quit the app; the main window's 'closed' does.
  app.on('window-all-closed', () => {})
  app.on('before-quit', (e) => {
    if (quitting) return
    e.preventDefault()
    void quit()
  })
  startServer().onReady(openWindow)
}
