// Canvas Studio desktop app (roadmap Phase 6, planning 17 A2). Electron main starts a server as a child
// with an IPC channel, opens a window on it and takes the pictures the server asks for: the app window
// with capturePage, objects in hidden offscreen windows (apps/server/src/frames/shell.ts).
//
// Two ways to run:
//   electron apps/desktop [--dev] [--workspace DIR] [--port 4317]   one workspace folder (as before)
//   electron apps/desktop [--dev] --project REPO                     a repo's own canvas (planning 17)
// With --project the app holds any number of repos at once: each gets its own server process (so one
// crashing never touches another) on its own fixed port, and its own window titled with the repo.
// Opening a repo that is already open brings its window forward.
//   electron apps/desktop --hub                                    no window: agents call the hub
// In projects mode the hub (hub.mjs) listens on 4317, so an agent in any repo reaches that repo's
// canvas; a project an agent asks for starts with no window and stops after a while unused.
import { fork } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Registry } from '@canvas/projects'
import { app, BrowserWindow, dialog, Menu, session } from 'electron'
import { runHook } from '../cli/src/hook/run.ts'
import { HUB_PORT, hubToken, startHub } from './hub.mjs'
import { startUpdates } from './updates.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const packaged = app.isPackaged
// Packaged: the server bundle and the built app sit next to this file (scripts/desktop-build.mjs).
const repo = resolve(here, '../..')
/** @param {string[]} argv */
const parse = (argv) =>
  parseArgs({
    args: argv,
    strict: false,
    options: {
      dev: { type: 'boolean', default: false },
      workspace: { type: 'string' },
      port: { type: 'string' },
      project: { type: 'string' },
      hub: { type: 'boolean', default: false },
    },
  }).values
const values = parse(process.argv.slice(packaged ? 1 : 2))
const dev = !packaged && values.dev === true
const firstProject = typeof values.project === 'string' ? resolve(values.project) : null
/** Projects mode: repos with their own canvases. Otherwise one workspace folder, as before. */
const projectsMode = !!firstProject || values.hub === true || process.env.CANVAS_PROJECTS === '1'
const canvasHome = process.env.CANVAS_HOME ?? join(homedir(), '.canvas-studio')
const workspaceDir = resolve(
  /** @type {string} */ (values.workspace) ??
    process.env.CANVAS_WORKSPACE ??
    (packaged ? join(app.getPath('documents'), 'Canvas Studio') : join(repo, 'workspace')),
)
const workspacePort = Number(values.port ?? process.env.CANVAS_PORT ?? 4317)
const log = (m) => console.error(`[desktop] ${m}`)
// Installed: agents and hooks run canvas.exe beside the app (planning 17 A9). The server writes it
// into agent settings when the user connects them.
if (packaged) process.env.CANVAS_CLI ??= join(dirname(process.execPath), 'canvas.exe')
/** A project with no window that no agent has called for this long is stopped. */
const IDLE_MS = Number(process.env.CANVAS_IDLE_MS ?? 15 * 60_000)

// A covered window must keep painting, or captures stall (Phase 6 must-handle 3).
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// Objects share one renderer, where Chromium keeps 16 WebGL contexts and drops the oldest beyond that.
// The canvas keeps up to 28 pages in memory (LIVE_CAP + PAUSED_CAP in engine.ts).
app.commandLine.appendSwitch('max-active-webgl-contexts', '32')
// One profile per workspace, like the Chrome window had (.canvas/chrome-profile). In projects mode one
// profile serves every repo: each repo has its own port, so its origins and storage are its own.
const userData = projectsMode
  ? join(canvasHome, 'electron')
  : join(workspaceDir, '.canvas/electron')
mkdirSync(userData, { recursive: true })
app.setPath('userData', userData)
// The default menu owns Ctrl+R (reload loses canvas state), Ctrl+W, zoom keys and more.
Menu.setApplicationMenu(null)

/**
 * One open canvas: its server process, its window and the hidden windows that take its pictures.
 * @typedef {{
 *   requested: string | null,
 *   server: import('node:child_process').ChildProcess | null,
 *   win: BrowserWindow | null,
 *   shotWins: Map<string, BrowserWindow>,
 *   full: boolean,
 *   port: number | null,
 *   info: { id: string, name: string, root: string, port: number } | null,
 *   closing: boolean,
 *   restarting: boolean,
 *   wantWindow: boolean,
 *   launching: boolean,
 *   lastUse: number,
 *   whenReady: Promise<Canvas>,
 *   markReady: (c: Canvas) => void,
 *   markFailed: (e: Error) => void,
 * }} Canvas
 */
/** @type {Set<Canvas>} */
const canvases = new Set()
let quitting = false

/** @type {{ ready(): boolean, install(): void, stop(): void }} */
let updates = { ready: () => false, install() {}, stop() {} }
const lockData = { project: firstProject }
if (!app.requestSingleInstanceLock(lockData)) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv, cwd, data) => {
    // A second launch hands its folder over and exits; open that repo here, or bring a window forward.
    const asked =
      /** @type {{ project?: string | null } | undefined} */ (data)?.project ??
      (typeof parse(argv.slice(packaged ? 1 : 2)).project === 'string'
        ? resolve(cwd, /** @type {string} */ (parse(argv.slice(packaged ? 1 : 2)).project))
        : null)
    if (asked && projectsMode) return void openProject(asked).catch(() => {})
    const any = [...canvases].find((c) => c.win && !c.win.isDestroyed())
    if (any) focus(any)
  })
  app.whenReady().then(start)
}

// --- guards ------------------------------------------------------------------------------------
const objectHost = /^[a-z0-9-]+\.(?:obj|h[1-4])\.localhost$/
/** Pages may only be the open canvases' own: the app and its objects, on those ports. */
function allowedUrl(raw) {
  if (raw === 'about:blank' || raw === 'about:srcdoc') return true
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:') return false
    const ports = new Set([...canvases].map((c) => String(c.port)))
    if (!ports.has(u.port)) return false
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

// --- canvases ----------------------------------------------------------------------------------
const lower = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
/** One spelling per folder (8.3 short names, links and junctions followed), as the server's own. */
const real = (p) => {
  try {
    return realpathSync.native(resolve(p))
  } catch {
    return resolve(p)
  }
}
/** `dir` is `root` or inside it. */
const inside = (dir, root) => {
  const d = lower(dir)
  const r = lower(root)
  return d === r || d.startsWith(r.endsWith(sep) ? r : r + sep)
}

/** @param {Canvas} c */
function focus(c) {
  if (!c.win || c.win.isDestroyed()) return
  if (c.win.isMinimized()) c.win.restore()
  c.win.show()
  c.win.focus()
}

/** @param {Canvas} c */
const hasWindow = (c) => !!c.win && !c.win.isDestroyed()

/**
 * @param {string | null} requested @param {number | null} port @param {boolean} wantWindow
 * @returns {Canvas}
 */
function newCanvas(requested, port, wantWindow) {
  /** @type {(c: Canvas) => void} */
  let markReady = () => {}
  /** @type {(e: Error) => void} */
  let markFailed = () => {}
  const whenReady = new Promise((ok, fail) => {
    markReady = ok
    markFailed = fail
  })
  // Nobody may be waiting (a window opened from the command line): a failure is shown, not thrown.
  whenReady.catch(() => {})
  return {
    requested,
    server: null,
    win: null,
    shotWins: new Map(),
    full: false,
    port,
    info: null,
    closing: false,
    restarting: false,
    wantWindow,
    launching: false,
    lastUse: Date.now(),
    whenReady,
    markReady,
    markFailed,
  }
}

/**
 * Opens the canvas of the repo `dir` belongs to, or brings it forward when it is open. With
 * `window: false` (an agent asked through the hub) it only makes sure the server runs.
 * @param {string} dir @param {{ window?: boolean }} [opts] @returns {Promise<Canvas>}
 */
function openProject(dir, { window = true } = {}) {
  const asked = real(dir)
  for (const c of canvases) {
    if (c.closing) continue
    if ((c.info && inside(asked, c.info.root)) || (!c.info && c.requested === asked)) {
      if (window) showWindow(c)
      return c.whenReady
    }
  }
  const c = newCanvas(asked, null, window)
  canvases.add(c)
  startServer(c)
  return c.whenReady
}

function openWorkspace() {
  const c = newCanvas(null, workspacePort, true)
  canvases.add(c)
  startServer(c)
}

/** Brings the canvas's window forward, or opens one (a fresh launch address signs it in). */
/** @param {Canvas} c */
function showWindow(c) {
  c.wantWindow = true
  if (hasWindow(c)) return focus(c)
  // Not ready yet: onReady opens it. Already asking: the answer opens it.
  if (!c.info || c.launching || !c.server?.connected) return
  c.launching = true
  c.server.send({ t: 'launch' })
}

/** @param {Canvas} c */
const closeShots = (c) => {
  for (const w of c.shotWins.values()) if (!w.isDestroyed()) w.destroy()
  c.shotWins.clear()
}

/**
 * One canvas closes: its server stops; the app ends with its last canvas.
 * @param {Canvas} c @param {{ keepApp?: boolean }} [opts]
 */
async function closeCanvas(c, opts = {}) {
  if (c.closing) return
  c.closing = true
  closeShots(c)
  await stopServer(c)
  canvases.delete(c)
  if (!canvases.size && !opts.keepApp) void quit()
}

// --- server ------------------------------------------------------------------------------------
function serverEntry() {
  const bundled = join(here, 'server/main.mjs')
  if (packaged || existsSync(bundled)) return bundled
  return join(repo, 'apps/server/src/main.ts')
}

/** @param {Canvas} c */
function startServer(c) {
  const args = c.requested
    ? ['--project', c.requested]
    : ['--workspace', workspaceDir, '--port', String(workspacePort)]
  if (dev) args.push('--dev')
  if (packaged) args.push('--app-dist', join(here, 'app'))
  let stderr = ''
  let ready = false
  const server = fork(serverEntry(), args, {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      CANVAS_SHELL: 'electron',
      CANVAS_PARENT_PID: String(process.pid),
      CANVAS_HOME: canvasHome,
      ...(packaged
        ? { CANVAS_RUNTIME_DIR: join(here, 'server/runtime'), CANVAS_FIRST_RUN: '1' }
        : {}),
    },
    stdio: ['ignore', 'inherit', 'pipe', 'ipc'],
  })
  c.server = server
  server.stderr?.on('data', (d) => {
    process.stderr.write(d)
    stderr = (stderr + d).slice(-4000)
  })
  // A send racing the server's exit fails with EPIPE; without a listener that is an uncaught error
  // dialog. The 'exit' handler below does the cleanup.
  server.on('error', (e) => log(`server: ${e.message}`))
  server.on('message', (m) => {
    if (m?.t === 'ready' && !ready) {
      ready = true
      onReady(c, m)
      return
    }
    if (m?.t === 'launch-url') {
      c.launching = false
      if (c.wantWindow && !hasWindow(c) && !c.closing) openWindow(c, m.url)
      return
    }
    void onServerMessage(c, m)
  })
  server.on('exit', (code) => {
    if (c.server === server) c.server = null
    if (!ready)
      c.markFailed(new Error(stderr.trim().split('\n').slice(-3).join(' ') || `exit ${code}`))
    if (quitting || c.closing || c.restarting) return
    const last = stderr.trim().split('\n').slice(-6).join('\n')
    const what = c.info?.name ?? c.requested ?? 'Canvas Studio'
    const heading = ready ? `${what} stopped` : `${what} could not start`
    const detail = `${last || `The server exited (${code}).`}`
    if (!projectsMode) {
      dialog.showErrorBox(heading, detail)
      app.exit(1)
      return
    }
    // One repo's server going down leaves the others open. The error box would block every other
    // window until dismissed, so this message waits on its own while the rest keeps working.
    if (c.win && !c.win.isDestroyed()) c.win.destroy()
    void closeCanvas(c, { keepApp: true })
    void dialog
      .showMessageBox({ type: 'error', title: heading, message: heading, detail })
      .then(() => {
        if (!canvases.size) void quit()
      })
  })
}

/** @param {Canvas} c */
function onReady(c, m) {
  // The server takes another free port when its own is in use: pages are allowed on the one it got.
  if (typeof m.port === 'number') c.port = m.port
  if (m.project) {
    // Two folders of one repo were asked for at once: keep the first canvas, drop this one.
    const twin = [...canvases].find((o) => o !== c && o.info?.id === m.project.id)
    if (twin) {
      void closeCanvas(c, { keepApp: true })
      if (c.wantWindow) showWindow(twin)
      twin.whenReady.then(c.markReady, c.markFailed)
      return
    }
    c.info = m.project
    c.port = m.project.port
  }
  c.markReady(c)
  // After a restart the window stays and loads the new server's address (it has a new app key).
  if (hasWindow(c)) void c.win.loadURL(m.url)
  else if (c.wantWindow) openWindow(c, m.url)
}

/**
 * Undoing trust (planning 17 B3): the repo's Tailwind and plugins can't be unloaded from a running
 * server, so it is replaced by a fresh one on the same port.
 * @param {Canvas} c
 */
async function restartServer(c) {
  if (c.restarting || quitting || c.closing) return
  c.restarting = true
  try {
    await stopServer(c)
  } finally {
    c.restarting = false
  }
  if (!quitting && !c.closing) startServer(c)
}

/** @param {Canvas} c */
function stopServer(c) {
  const child = c.server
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
    if (child.connected) child.send({ t: 'stop' }, (e) => e && child.kill())
    else child.kill()
  })
}

async function quit() {
  if (quitting) return
  quitting = true
  await Promise.all(
    [...canvases].map((c) => {
      closeShots(c)
      return stopServer(c)
    }),
  )
  updates.stop()
  if (updates.ready()) return updates.install()
  app.exit(0)
}

// --- pictures ----------------------------------------------------------------------------------
/** @param {Canvas} c */
async function onServerMessage(c, m) {
  if (!m || typeof m !== 'object') return
  if (m.t === 'idle') {
    closeShots(c)
    return
  }
  if (m.t === 'restart') return void restartServer(c)
  if (m.t !== 'req') return
  const reply = (r) => c.server?.connected && c.server.send({ t: 'res', id: m.id, ...r })
  try {
    if (m.op === 'window') {
      if (!c.win || c.win.isDestroyed()) return reply({ ok: false, error: 'no window' })
      const img = await c.win.webContents.capturePage()
      return reply({ ok: true, data: img.toJPEG(90).toString('base64') })
    }
    if (m.op === 'shoot') return reply({ ok: true, ...(await shoot(c, m)) })
    if (m.op === 'stop-objects') return reply({ ok: await stopObjects(c, m.pool) })
    if (m.op === 'full-screen') return reply({ ok: setFull(c, m.on === true) })
    reply({ ok: false, error: `unknown op ${m.op}` })
  } catch (e) {
    reply({ ok: false, error: String(e?.message ?? e) })
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// The canvas's full-screen view (planning/24). The window fills the monitor itself instead of the
// page asking the browser to: the browser would take Esc for its own, and the page never see it.
/** @param {Canvas} c @param {boolean} on */
function setFull(c, on) {
  if (!c.win || c.win.isDestroyed()) return false
  c.full = on
  c.win.setFullScreen(on)
  return true
}

// The canvas's hang guard: a page stuck in a loop freezes the renderer its pool of pages shares
// (poolOf in packages/runtime), never the app's own. End that renderer (each of its frames shows as crashed; the canvas reloads
// them). Returns whether one was found, once it has exited: a frame reloaded before then is put
// back in the dying process and never loads.
/** @param {Canvas} c @param {number} pool */
async function stopObjects(c, pool) {
  const win = c.win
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
/** @param {Canvas} c */
async function shoot(c, r) {
  const slot = Number(r.slot ?? 0)
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('the page stopped responding')), SHOT_LIMIT_MS)
  })
  try {
    return await Promise.race([shootIn(c, r, slot), limit])
  } catch (e) {
    const key = `${slot}:${r.dpr === 2 ? 2 : 1}`
    const stuck = c.shotWins.get(key)
    c.shotWins.delete(key)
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

/** @param {Canvas} c */
async function shootIn(c, r, slot) {
  const dpr = r.dpr === 2 ? 2 : 1
  // A window's pixel ratio is fixed when it is made, so each ratio gets its own window.
  const key = `${slot}:${dpr}`
  let shotWin = c.shotWins.get(key)
  if (!shotWin || shotWin.isDestroyed()) {
    shotWin = new BrowserWindow({
      show: false,
      width: r.width,
      height: r.height,
      useContentSize: true,
      webPreferences: { offscreen: { deviceScaleFactor: dpr }, backgroundThrottling: false },
    })
    shotWin.webContents.setAudioMuted(true)
    c.shotWins.set(key, shotWin)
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
/** @param {Canvas} c @param {string} url the server's launch address: it signs this window in, once */
function openWindow(c, url) {
  // Which repo a window is for must show in the taskbar, so the page can't retitle it.
  const title = c.info ? `${c.info.name} · Canvas Studio` : 'Canvas Studio'
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    title,
    backgroundColor: '#0a0a0a',
    // Keep a script's compiled code from its first run: variants of a round load the same libraries.
    webPreferences: { backgroundThrottling: false, v8CacheOptions: 'bypassHeatCheck' },
  })
  c.win = win
  const wc = win.webContents
  if (c.info) win.on('page-title-updated', (e) => e.preventDefault())
  win.once('ready-to-show', () => win.show())
  // Hidden windows keep rendering here (the backgrounding switches above), so tell the page and it
  // pauses every live object until the window is back.
  const visibility = (hidden) =>
    wc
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
    wc
      .executeJavaScript(`window.dispatchEvent(new Event('canvas:full-screen-ended'))`)
      .catch(() => {})
  win.on('leave-full-screen', () => {
    if (!c.full) return
    c.full = false
    void fullEnded()
  })
  // A page that (re)loads starts on the canvas.
  wc.on('did-finish-load', () => {
    if (c.full) setFull(c, false)
  })
  // Holding Esc always leaves, even when the design blocks its keys or hangs: they come here first.
  let escAt = 0
  wc.on('before-input-event', (_e, input) => {
    if (input.key === 'Escape') {
      if (input.type !== 'keyDown') escAt = 0
      else if (!input.isAutoRepeat) escAt = Date.now()
      else if (c.full && escAt && Date.now() - escAt >= 600) {
        escAt = 0
        void fullEnded()
      }
    }
    if (dev && input.type === 'keyDown' && input.key === 'F12') wc.toggleDevTools()
  })
  wc.on('render-process-gone', (_e, d) => log(`renderer gone: ${d.reason}`))
  win.on('closed', () => {
    c.win = null
    void closeCanvas(c)
  })
  void win.loadURL(url)
}

async function start() {
  guard()
  // Updates (planning 17 D3): installed builds only, and only once the user turned them on.
  if (packaged) {
    const { autoUpdater } = await import('electron-updater')
    updates = startUpdates({ updater: autoUpdater, version: app.getVersion(), log })
  }
  // Offscreen windows closing must not quit the app; the last canvas closing does.
  app.on('window-all-closed', () => {})
  app.on('before-quit', (e) => {
    if (quitting) return
    e.preventDefault()
    void quit()
  })
  if (!projectsMode) return openWorkspace()
  void runHub()
  if (firstProject) return void openProject(firstProject)
  if (values.hub === true) return
  // Projects mode with no folder given: ask for one.
  const picked = await dialog.showOpenDialog({
    title: 'Open a project folder',
    properties: ['openDirectory'],
  })
  if (picked.canceled || !picked.filePaths[0]) return app.exit(0)
  void openProject(picked.filePaths[0])
}

/** The hub on 4317 (hub.mjs). Another app holding the port leaves this one without it. */
async function runHub() {
  const port = Number(process.env.CANVAS_HUB_PORT ?? HUB_PORT)
  const byId = (id) => [...canvases].find((c) => !c.closing && c.info?.id === id)
  try {
    await startHub({
      port,
      token: hubToken(canvasHome),
      registry: new Registry(canvasHome),
      open: async (p) => {
        const c = await openProject(p.root, { window: false })
        return { port: /** @type {number} */ (c.port) }
      },
      status: (id) => {
        const c = byId(id)
        // The port it really runs on: a taken registry port moves the server to a free one.
        return {
          running: !!c?.server,
          window: !!c && hasWindow(c),
          ...(c?.server && c.port ? { port: c.port } : {}),
        }
      },
      touch: (id) => {
        const c = byId(id)
        if (c) c.lastUse = Date.now()
      },
      // Claude Code's HTTP hooks. The folder comes from the hook's input only: this app may have been
      // started from an agent session whose project folder is another repo.
      hook: async (agent, mode, input) => {
        const env = { ...process.env, CANVAS_HOME: canvasHome, CANVAS_HUB_PORT: String(port) }
        delete env.CLAUDE_PROJECT_DIR
        const cwd = typeof input.cwd === 'string' ? input.cwd : homedir()
        return (await runHook({ agent, mode, input, env, cwd })).out
      },
      log,
    })
    log(`hub on 127.0.0.1:${port}`)
  } catch (e) {
    log(`hub not started on ${port}: ${e?.message ?? e}`)
  }
  // Projects started for an agent, with no window, stop once nobody has called them for a while.
  setInterval(
    () => {
      for (const c of canvases)
        if (c.info && !hasWindow(c) && !c.launching && Date.now() - c.lastUse > IDLE_MS)
          void closeCanvas(c)
    },
    Math.min(60_000, Math.max(1000, IDLE_MS / 4)),
  ).unref()
}
