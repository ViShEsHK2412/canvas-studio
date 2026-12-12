// Phase 1 runtime spike (planning/09): 100 stand-ins as cross-origin iframes on a bare canvas.
// URL params:
//   live=N        at most N objects live (nearest to the view centre); default 16; "all" = every object
//   park=mode     what happens to objects that drop out of live: unload | display | cv  (default unload)
//   parkcap=N     how many parked objects to keep before unloading the oldest (default 8)
//   stagger=ms    min ms between new mounts (default 150, Design Studio)
// window.__spike exposes camera control and stats for scripts/spike/bench.mjs.
const params = new URLSearchParams(location.search)
const LIVE = params.get('live') === 'all' ? Infinity : Number(params.get('live') ?? 16)
const PARK = params.get('park') ?? 'unload'
const PARKCAP = Number(params.get('parkcap') ?? 8)
const STAGGER = Number(params.get('stagger') ?? 150)
const MIN_LIVE_WIDTH = Number(params.get('minw') ?? 240) // screen px; smaller objects are never live
const PORT = location.port
const HOST = params.get('host') === 'flat' ? 'localhost' : 'obj.localhost' // planning/05 §2
const EVERYWHERE = params.get('everywhere') === '1' // mount every object regardless of view
const KINDS = params.get('kinds') // experiment: only these stand-in kinds may go live (e.g. static = staticCard,form)
const HIDEMOVE = params.get('hidemove') === '1' // experiment: hide live frames during camera motion
const HYBRID = params.get('motion') === 'hybrid' // pan: pause live frames; zoom: hide them (snapshots)
const originOf = (id) => `http://${id}.${HOST}:${PORT}`

const stage = document.getElementById('stage')
const world = document.getElementById('world')
const hud = document.getElementById('hud')
const ws = await (await fetch('/api/workspace')).json()
const cam = { x: 40, y: 40, zoom: 0.1 }

const objects = Object.entries(ws.objects).map(([id, r]) => {
  const el = document.createElement('div')
  el.className = 'obj'
  el.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px`
  const label = document.createElement('div')
  label.className = 'label'
  label.textContent = id
  el.append(label)
  world.append(el)
  return { id, r, el, frame: null, state: 'unloaded', lastSeen: 0, errors: 0, port: null }
})
for (const round of ws.rounds) {
  const el = document.createElement('div')
  el.className = 'round'
  el.style.cssText = `left:${round.origin.x}px;top:${round.origin.y}px`
  el.textContent = round.name
  world.append(el)
}

const apply = () => {
  world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.zoom})`
}
apply()

// --- camera input ------------------------------------------------------------------------------
let moving = 0
let motionZoom = 0
const touched = () => {
  if (!moving && HIDEMOVE) world.classList.add('moving')
  if (HYBRID) {
    if (!moving) {
      motionZoom = cam.zoom
      for (const o of objects) if (o.state === 'live') o.port?.postMessage({ type: 'pause' })
    } else if (cam.zoom !== motionZoom) world.classList.add('moving')
  }
  moving = performance.now()
  world.style.willChange = 'transform'
}
stage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    if (e.ctrlKey) zoomAt(Math.exp(-e.deltaY / 300), e.clientX, e.clientY)
    else {
      cam.x -= e.deltaX
      cam.y -= e.deltaY
    }
    touched()
    apply()
  },
  { passive: false },
)
let drag = null
stage.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY }
  stage.setPointerCapture(e.pointerId)
})
stage.addEventListener('pointermove', (e) => {
  if (!drag) return
  cam.x += e.clientX - drag.x
  cam.y += e.clientY - drag.y
  drag = { x: e.clientX, y: e.clientY }
  touched()
  apply()
})
stage.addEventListener('pointerup', () => (drag = null))
function zoomAt(f, sx, sy) {
  const z = Math.min(4, Math.max(0.02, cam.zoom * f))
  const wx = (sx - cam.x) / cam.zoom
  const wy = (sy - cam.y) / cam.zoom
  cam.zoom = z
  cam.x = sx - wx * z
  cam.y = sy - wy * z
}

// --- object messages ---------------------------------------------------------------------------
const byOrigin = new Map()
function connect(o) {
  const ch = new MessageChannel()
  o.port = ch.port1
  ch.port1.onmessage = (m) => {
    const d = m.data
    if (d?.type === 'error') o.errors++
    if (d?.type === 'wheel') {
      const rect = o.el.getBoundingClientRect()
      zoomAt(Math.exp(-d.dy / 300), rect.left + d.x * cam.zoom, rect.top + d.y * cam.zoom)
      touched()
      apply()
    }
  }
  o.frame.contentWindow.postMessage({ type: 'canvas:connect' }, originOf(o.id), [ch.port2])
}

// --- lifecycle ---------------------------------------------------------------------------------
let lastMount = 0
const parked = [] // ids, oldest first
function mount(o) {
  const f = document.createElement('iframe')
  f.src = `${originOf(o.id)}/`
  f.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads',
  )
  f.tabIndex = -1
  f.addEventListener('load', () => connect(o), { once: false })
  o.frame = f
  o.el.append(f)
  o.state = 'live'
  byOrigin.set(originOf(o.id), o)
}
function unload(o) {
  o.frame?.remove()
  o.frame = null
  o.port = null
  o.state = 'unloaded'
  o.el.classList.remove('parked', 'parked-cv')
}
function park(o) {
  if (PARK === 'unload') return unload(o)
  o.state = 'parked'
  o.el.classList.add(PARK === 'cv' ? 'parked-cv' : 'parked')
  parked.push(o.id)
  while (parked.length > PARKCAP) {
    const old = objects.find((x) => x.id === parked.shift())
    if (old && old.state === 'parked') unload(old)
  }
}
function wake(o) {
  o.el.classList.remove('parked', 'parked-cv')
  o.state = 'live'
  const i = parked.indexOf(o.id)
  if (i >= 0) parked.splice(i, 1)
}

function lod(now) {
  const vw = innerWidth
  const vh = innerHeight
  const cx = vw / 2
  const cy = vh / 2
  const want = []
  for (const o of objects) {
    if (KINDS === 'static' && !['staticCard', 'form', 'tailwindSection'].includes(o.r.standin))
      continue
    const sx = o.r.x * cam.zoom + cam.x
    const sy = o.r.y * cam.zoom + cam.y
    const sw = o.r.width * cam.zoom
    const sh = o.r.height * cam.zoom
    const visible = sx < vw + 200 && sy < vh + 200 && sx + sw > -200 && sy + sh > -200
    if (visible) o.lastSeen = now
    if (EVERYWHERE) want.push({ o, d: Math.hypot(sx - cx, sy - cy) })
    else if (visible && sw >= MIN_LIVE_WIDTH)
      want.push({ o, d: Math.hypot(sx + sw / 2 - cx, sy + sh / 2 - cy) })
  }
  want.sort((a, b) => a.d - b.d)
  const keep = new Set(want.slice(0, LIVE).map((w) => w.o))
  for (const o of objects) if (o.state === 'live' && !keep.has(o)) park(o)
  for (const { o } of want.slice(0, LIVE)) {
    if (o.state === 'live') continue
    if (o.state === 'parked') {
      wake(o)
      continue
    }
    if (now - lastMount < STAGGER) break
    lastMount = now
    mount(o)
  }
}

// --- frame-time stats --------------------------------------------------------------------------
let frames = []
let last = performance.now()
function tick(t) {
  frames.push(t - last)
  last = t
  if (frames.length > 600) frames = frames.slice(-600)
  if (moving && t - moving > 180) {
    world.style.willChange = ''
    world.classList.remove('moving')
    if (HYBRID)
      for (const o of objects) if (o.state === 'live') o.port?.postMessage({ type: 'resume' })
    moving = 0
  }
  if (!moving || t - moving > 150) lod(t)
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

setInterval(() => {
  const live = objects.filter((o) => o.state === 'live').length
  const p = objects.filter((o) => o.state === 'parked').length
  const recent = frames.slice(-60)
  const fps = recent.length
    ? Math.round(1000 / (recent.reduce((a, b) => a + b, 0) / recent.length))
    : 0
  hud.textContent = `live ${live} · parked ${p} · total ${objects.length} · zoom ${cam.zoom.toFixed(2)} · ${fps} fps · errors ${objects.reduce((a, o) => a + o.errors, 0)}`
}, 500)

window.__spike = {
  cam,
  setCamera(x, y, zoom) {
    cam.x = x
    cam.y = y
    cam.zoom = zoom
    touched()
    apply()
  },
  resetFrames() {
    frames = []
  },
  frameTimes: () => frames.slice(),
  stats: () => ({
    live: objects.filter((o) => o.state === 'live').length,
    parked: objects.filter((o) => o.state === 'parked').length,
    total: objects.length,
    errors: objects.reduce((a, o) => a + o.errors, 0),
  }),
  objects: () => objects.map((o) => ({ id: o.id, ...o.r, state: o.state })),
  pause: (id) => objects.find((o) => o.id === id)?.port?.postMessage({ type: 'pause' }),
  resume: (id) => objects.find((o) => o.id === id)?.port?.postMessage({ type: 'resume' }),
}
