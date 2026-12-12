// THROWAWAY states workbench (state-machine skill). Renders the real <App /> with mocked /api and /ws.
// Delete the whole apps/canvas/states/ folder when done.
import '@fontsource-variable/inter'
import '@canvas/ui/tokens.css'
import '../src/styles.css'
import { createRoot } from 'react-dom/client'
import { App } from '../src/App.tsx'
import type { ObjectView, Round, WorkspaceView } from '../src/state/api.ts'

const params = new URLSearchParams(location.search)
const state = params.get('__state') ?? 'round-of-five'
const worst = params.get('__worst') === '1'

// --- fixtures (object-001…006 are real objects in the scratch workspace; others render placeholders)
const t = '2026-12-12T09:30:00.000Z'
const NAMES = worst
  ? [
      'Pricing card — annual billing with a very long promotional headline that keeps going and going',
      'W',
      'Ünïcödé 価格カード 🚀🚀🚀',
      'Card_without_any_spaces_whatsoever_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'سعر البطاقة',
    ]
  : ['Minimal Light', 'Dark Featured', 'Gradient Bold', 'Brutalist', 'Glass']
const ROUND_NAME = worst
  ? // 120 characters: the server's round-name limit (LIMITS.nameLength)
    'Make five wildly different variants of a pricing card for our enterprise tier with annual billing toggles and a comparis'
  : 'Pricing card variants'

const round = (id: string, name: string, y: number, extra: Partial<Round> = {}): Round => ({
  id,
  name,
  createdAt: t,
  origin: { x: 0, y },
  collapsed: false,
  ...extra,
})
const obj = (
  id: string,
  name: string,
  roundId: string,
  x: number,
  y: number,
  real = true,
): ObjectView => ({
  id,
  x,
  y,
  width: 400,
  height: 520,
  z: 1,
  hidden: false,
  name,
  round: roundId,
  revision: 1,
  contentHash: real ? 'real' : `fake-${id}`,
  viewport: { width: 400, height: 520 },
  updatedAt: t,
  lastEditBy: 'agent',
  snapshot: real ? 'real' : null,
})
const five = (roundId: string, y: number, real = true, prefix = 'object-') =>
  NAMES.map((n, i) =>
    obj(real ? `object-00${i + 1}` : `${prefix}${i + 1}`, n, roundId, i * 560, y + 80, real),
  )

const ws = (rounds: Round[], objects: ObjectView[]): WorkspaceView => ({
  camera: { x: 0, y: 0, zoom: 1 },
  rounds,
  objects,
  warnings: [],
})

// 24 real animated objects (object-007…030, round "Load test"), in a 6×4 grid so many are near at once.
const TICKERS = Array.from({ length: 24 }, (_, i) => {
  const o = obj(
    `object-${String(i + 7).padStart(3, '0')}`,
    worst ? (NAMES[i % NAMES.length] as string) : `Ticker ${i + 1}`,
    'rt',
    (i % 6) * 440,
    80 + Math.floor(i / 6) * 400,
  )
  return { ...o, width: 400, height: 300, viewport: { width: 400, height: 300 } }
})
const tickers = () => ws([round('rt', worst ? ROUND_NAME : 'Load test', 0)], TICKERS)

let arrived = false
let deleted: string[] = []
const FIXTURES: Record<string, () => WorkspaceView> = {
  empty: () => ws([], []),
  'one-object': () =>
    ws([round('r1', ROUND_NAME, 0)], [obj('object-001', NAMES[0] as string, 'r1', 0, 80)]),
  'round-of-five': () =>
    ws([round('r1', ROUND_NAME, 0, { prompt: '5 variants of a pricing card' })], five('r1', 0)),
  'many-rounds': () => {
    const rounds: Round[] = []
    const objects: ObjectView[] = []
    for (let r = 0; r < 12; r++) {
      rounds.push(round(`r${r}`, `${ROUND_NAME} ${r + 1}`, r * 840))
      objects.push(...five(`r${r}`, r * 840, r === 0, `fake-${r}-`))
    }
    return ws(rounds, objects)
  },
  'no-pictures': () => ws([round('r1', ROUND_NAME, 0)], five('r1', 0, false, 'fake-')),
  'round-collapsed': () =>
    ws(
      [round('r1', ROUND_NAME, 0, { collapsed: true }), round('r2', 'Header ideas', 840)],
      [...five('r1', 0), obj('object-006', 'Broken widget', 'r2', 0, 920)],
    ),
  'selected-one': () => FIXTURES['round-of-five']?.() as WorkspaceView,
  'selected-many': () => FIXTURES['round-of-five']?.() as WorkspaceView,
  interacting: () => FIXTURES['round-of-five']?.() as WorkspaceView,
  'object-error': () =>
    ws(
      [round('r1', 'Fixtures', 0)],
      [obj('object-006', worst ? (NAMES[0] as string) : 'Broken widget', 'r1', 0, 80)],
    ),
  reconnecting: () => FIXTURES['round-of-five']?.() as WorkspaceView,
  'load-failed': () => {
    throw new Error('load-failed')
  },
  'live-near': tickers,
  'paused-over-cap': tickers,
  'camera-moving': tickers,
  'overview-pictures': tickers,
  'hand-tool': () => FIXTURES['round-of-five']?.() as WorkspaceView,
  dragging: () => FIXTURES['round-of-five']?.() as WorkspaceView,
  resizing: () => FIXTURES['round-of-five']?.() as WorkspaceView,
  'deleted-undo': () => {
    const w = FIXTURES['round-of-five']?.() as WorkspaceView
    return { ...w, objects: w.objects.filter((o) => !deleted.includes(o.id)) }
  },
  'new-object': () => FIXTURES['round-of-five']?.() as WorkspaceView,
  'objects-arriving': () =>
    arrived
      ? ws([round('r1', ROUND_NAME, 0)], five('r1', 0))
      : ws([round('r1', ROUND_NAME, 0)], five('r1', 0).slice(0, 2)),
}

// --- request mocks: workspace from the fixture, writes are no-ops, pictures and source pass through.
const realFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : (input as Request).url, location.href)
  const method = init?.method ?? 'GET'
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (url.pathname === '/api/workspace') {
    try {
      return json((FIXTURES[state] ?? FIXTURES['round-of-five'])?.())
    } catch {
      return json({ error: 'internal', message: 'The workspace folder could not be read' }, 500)
    }
  }
  if (url.pathname.startsWith('/api/') && method === 'GET') {
    const real = /\/api\/objects\/(object-0(0[1-9]|[12]\d|30))\b/.test(url.pathname)
    return real ? realFetch(input, init) : json({ error: 'not_found' }, 404)
  }
  if (url.pathname === '/api/objects/delete') {
    deleted = JSON.parse(String(init?.body ?? '{}')).ids ?? []
    setTimeout(() => socket?.send({ type: 'objects.deleted', ids: deleted }), 30)
    return json({ trashed: deleted })
  }
  if (url.pathname === '/api/objects/restore') {
    const restored = deleted
    deleted = []
    return json({ restored })
  }
  if (url.pathname === '/api/objects' && method === 'POST')
    return json({ round: 'r1', ids: ['object-005'] })
  if (url.pathname.startsWith('/api/')) return json({ ok: true })
  return realFetch(input, init)
}

// --- events socket: connected, or never connecting.
let socket: MockSocket | null = null
class MockSocket {
  send(event: unknown) {
    this.onmessage?.({ data: JSON.stringify({ type: 'store', event }) })
  }
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  constructor() {
    socket = this
    if (state === 'reconnecting' || state === 'load-failed') {
      setTimeout(() => this.onclose?.(), 10)
      return
    }
    setTimeout(() => this.onopen?.(), 10)
    if (state === 'objects-arriving')
      setTimeout(() => {
        arrived = true
        const ids = ['object-003', 'object-004', 'object-005']
        this.onmessage?.({
          data: JSON.stringify({
            type: 'store',
            event: { type: 'objects.created', ids, round: 'r1' },
          }),
        })
      }, 1200)
  }
  close() {}
}
;(window as unknown as { WebSocket: unknown }).WebSocket = MockSocket

createRoot(document.getElementById('root') as HTMLElement).render(<App />)

// --- drive selection states once the engine has loaded.
type Engine = {
  select(ids: string[], a: boolean): void
  enter(id: string): void
  fitAll(): void
  fitSelection(): void
  setTool(t: string): void
  deleteSelection(): Promise<void>
  newObject(): Promise<void>
  setCamera(c: { x: number; y: number; zoom: number }): void
}
setTimeout(() => {
  const e = (window as unknown as { __canvas?: Engine }).__canvas
  if (!e) return
  e.fitAll()
  if (state === 'selected-one' || state === 'round-collapsed') e.select(['object-003'], false)
  if (state === 'round-collapsed') e.select(['object-006'], false)
  if (state === 'selected-many') e.select(['object-002', 'object-003', 'object-004'], false)
  // Runtime (Phase 1): camera positions that put objects live, over the live cap, moving, far out.
  if (state === 'live-near') e.setCamera({ x: 40, y: 0, zoom: 1.4 })
  if (state === 'paused-over-cap') e.setCamera({ x: 40, y: -20, zoom: 0.72 })
  if (state === 'camera-moving') {
    e.setCamera({ x: 40, y: -20, zoom: 0.72 })
    let k = 0
    // Let frames go live first, then hold the camera in motion: a 1px nudge every 50ms never lets
    // it settle (settle = 150ms).
    setTimeout(
      () => setInterval(() => e.setCamera({ x: 40 + (k++ % 2), y: -20, zoom: 0.72 }), 50),
      2500,
    )
  }
  // Interaction (Phase 2)
  if (state === 'hand-tool') e.setTool('hand')
  if (state === 'dragging' || state === 'resizing') e.select(['object-003'], false)
  if (state === 'deleted-undo') {
    e.select(['object-003'], false)
    void e.deleteSelection()
  }
  if (state === 'new-object') void e.newObject()
  if (state === 'interacting') {
    e.select(['object-003'], false)
    e.enter('object-003')
  }
}, 600)

// --- switcher (deliberately plain, outside the design system)
const GROUPS: Record<string, string[]> = {
  Workspace: ['empty', 'one-object', 'round-of-five', 'many-rounds', 'no-pictures'],
  Round: ['round-collapsed'],
  Selection: ['selected-one', 'selected-many', 'interacting'],
  Object: ['object-error'],
  Connection: ['reconnecting', 'load-failed'],
  Agent: ['objects-arriving'],
  'Runtime (phase 1)': ['live-near', 'paused-over-cap', 'camera-moving', 'overview-pictures'],
  'Interaction (phase 2)': ['hand-tool', 'dragging', 'resizing', 'deleted-undo', 'new-object'],
}
const nav = document.createElement('nav')
nav.setAttribute(
  'style',
  'position:fixed;left:8px;top:8px;z-index:99;background:#ffd;color:#000;font:12px/1.5 monospace;padding:8px 10px;border:1px dashed #000;max-height:90vh;overflow:auto',
)
const href = (s: string, w = worst) => `?__state=${s}${w ? '&__worst=1' : ''}`
nav.innerHTML =
  `<b>STATES (throwaway)</b><br>` +
  Object.entries(GROUPS)
    .map(
      ([g, list]) =>
        `<div style="margin-top:6px"><u>${g}</u>${list
          .map(
            (s) =>
              `<br><a href="${href(s)}" style="color:#000;${s === state ? 'font-weight:bold' : ''}">${s === state ? '▶ ' : ''}${s}</a>`,
          )
          .join('')}</div>`,
    )
    .join('') +
  `<div style="margin-top:8px"><a href="${href(state, !worst)}" style="color:#000">${worst ? '☑' : '☐'} worst-case data</a></div>`
// No room beside the canvas: the same groups as a select (state-machine switcher spec).
if (innerWidth < 700) {
  nav.innerHTML = `<select style="font:12px monospace;max-width:200px">${Object.entries(GROUPS)
    .map(
      ([g, list]) =>
        `<optgroup label="${g}">${list
          .map((x) => `<option value="${x}" ${x === state ? 'selected' : ''}>${x}</option>`)
          .join('')}</optgroup>`,
    )
    .join(
      '',
    )}</select> <a href="${href(state, !worst)}" style="color:#000">${worst ? '☑' : '☐'} worst</a>`
  nav.style.padding = '2px 4px'
  nav.style.top = 'auto'
  nav.style.bottom = '64px'
  nav.querySelector('select')?.addEventListener('change', (ev) => {
    location.search = href((ev.target as HTMLSelectElement).value)
  })
}
document.body.append(nav)
