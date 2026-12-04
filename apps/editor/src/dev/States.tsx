import { type CanvasNode, FORMAT_VERSION, type ServerMessage } from '@canvas/schema'
import { useMemo, useSyncExternalStore } from 'react'
import { CameraStore } from '../canvas/cameraStore.ts'
import { FrameRegistry } from '../canvas/measure.ts'
import type { Nudger } from '../canvas/nudge.ts'
import { type Services, ServicesContext, useUi, withNudger } from '../state/app.ts'
import type { ConnectionState } from '../state/connection.machine.ts'
import { Connection } from '../state/connection.ts'
import { DocStore } from '../state/docStore.ts'
import type { TextEditing } from '../text/textEdit.ts'
import { Editor } from '../ui/Editor.tsx'

/**
 * State workbench for the editor shell (state-machine skill). Real <Editor/>, fed through the
 * app's own data seam (ServicesContext). Dev only: /#/states?__state=… — delete this file to remove.
 */

type Fixture = {
  group: string
  connection: ConnectionState
  pages?: { name: string; frames: string[] }[]
  selected?: 'first-frame' | null
  toasts?: { level: 'info' | 'warning' | 'error'; message: string }[]
  loaded?: boolean
}

const realFrames = [
  'Home — Desktop',
  'Home — Mobile',
  'Pricing',
  'Checkout / Step 2 of 3',
  'Settings › Billing',
]

const STATES: Record<string, Fixture> = {
  connecting: {
    group: 'Connection',
    connection: { kind: 'connecting', attempt: 0 },
    loaded: false,
  },
  'server-down': {
    group: 'Connection',
    connection: { kind: 'waiting', attempt: 4, delayMs: 4000, reason: 'server unreachable' },
    loaded: false,
  },
  'version-mismatch': {
    group: 'Connection',
    connection: {
      kind: 'failed',
      reason: 'The server runs a different version. Restart the dev server and reload.',
    },
    loaded: false,
  },
  'lost-while-editing': {
    group: 'Connection',
    connection: { kind: 'waiting', attempt: 1, delayMs: 500, reason: 'connection closed' },
    pages: [{ name: 'Marketing site', frames: realFrames }],
    selected: 'first-frame',
  },
  'new-project': {
    group: 'Data',
    connection: { kind: 'open' },
    pages: [{ name: 'Page 1', frames: [] }],
  },
  typical: {
    group: 'Data',
    connection: { kind: 'open' },
    pages: [
      { name: 'Marketing site', frames: realFrames },
      { name: 'App', frames: ['Dashboard', 'Empty state'] },
    ],
  },
  'many-frames': {
    group: 'Data',
    connection: { kind: 'open' },
    pages: [
      { name: 'Exploration', frames: Array.from({ length: 80 }, (_, i) => `Variant ${i + 1}`) },
    ],
  },
  'long-names': {
    group: 'Data',
    connection: { kind: 'open' },
    pages: [
      {
        name: 'A page with an extremely long name that will not fit in the sidebar at all',
        frames: ['Ünïcödé — 日本語のフレーム名 — émoji 🎨 and a very long tail that keeps going'],
      },
    ],
    selected: 'first-frame',
  },
  'frame-selected': {
    group: 'Selection',
    connection: { kind: 'open' },
    pages: [{ name: 'Marketing site', frames: realFrames }],
    selected: 'first-frame',
  },
  'only-page-selected': {
    group: 'Selection',
    connection: { kind: 'open' },
    pages: [{ name: 'Page 1', frames: ['Hero'] }],
  },
  'notice-info': {
    group: 'Notices',
    connection: { kind: 'open' },
    pages: [{ name: 'Page 1', frames: ['Hero'] }],
    toasts: [{ level: 'info', message: 'Applied an external edit to frames/hero.json' }],
  },
  'notice-errors': {
    group: 'Notices',
    connection: { kind: 'open' },
    pages: [{ name: 'Page 1', frames: ['Hero'] }],
    toasts: [
      {
        level: 'warning',
        message:
          'Ignored invalid edit to C:\\Users\\me\\project\\.canvas\\frames\\hero.json: node r1 lists child r9 which is missing or has another parent',
      },
      {
        level: 'error',
        message: 'Saving failed: EPERM: operation not permitted, rename …canvas.json. Retrying.',
      },
      { level: 'error', message: 'conflict: hero changed since your base revision' },
    ],
  },
}

function buildServices(fixture: Fixture): Services {
  const store = new DocStore()
  if (fixture.loaded !== false) {
    const nodes: CanvasNode[] = []
    const rootIds: string[] = []
    fixture.pages?.forEach((page, p) => {
      const pageId = `page${p}`
      rootIds.push(pageId)
      const frameIds = page.frames.map((_, f) => `p${p}f${f}`)
      nodes.push({ id: pageId, type: 'page', name: page.name, parentId: null, children: frameIds })
      for (const [f, name] of page.frames.entries()) {
        nodes.push({
          id: `p${p}f${f}`,
          type: 'frame',
          name,
          parentId: pageId,
          children: [],
          x: f * 1520,
          y: 0,
          width: { mode: 'fixed', value: 1440 },
          height: { mode: 'fixed', value: 900 },
        })
      }
    })
    const welcome: Extract<ServerMessage, { t: 'welcome' }> = {
      t: 'welcome',
      v: FORMAT_VERSION,
      sessionId: 'fixture',
      project: { name: 'acme-marketing', path: 'C:\\Users\\me\\work\\acme-marketing' },
      rev: 12,
      rootIds,
      nodes,
      history: { canUndo: true, canRedo: false, undoLabel: 'New frame', redoLabel: null },
    }
    store.reset(welcome)
  }
  const connection = new Connection(store, () => {})
  connection.state = fixture.connection
  return withNudger({
    store,
    connection,
    camera: new CameraStore(),
    viewport: { width: 0, height: 0 },
    frames: new FrameRegistry(),
    nudge: null as unknown as Nudger,
    textEdit: null as unknown as TextEditing,
  })
}

const subscribeUrl = (l: () => void) => {
  window.addEventListener('hashchange', l)
  window.addEventListener('popstate', l)
  return () => {
    window.removeEventListener('hashchange', l)
    window.removeEventListener('popstate', l)
  }
}

export default function States() {
  const search = useSyncExternalStore(subscribeUrl, () => location.search)
  const name = new URLSearchParams(search).get('__state') ?? 'typical'
  const fixture = STATES[name] ?? (STATES.typical as Fixture)
  const services = useMemo(() => {
    const s = buildServices(fixture)
    useUi.setState({
      pageId: fixture.pages?.length ? 'page0' : null,
      selectedId: fixture.selected === 'first-frame' ? 'p0f0' : null,
      selection: fixture.selected === 'first-frame' ? ['p0f0'] : [],
      toasts: (fixture.toasts ?? []).map((t, i) => ({ id: `fx${i}`, ...t })),
    })
    return s
  }, [fixture])

  const groups = Object.entries(STATES).reduce<Record<string, string[]>>((acc, [key, f]) => {
    acc[f.group] = [...(acc[f.group] ?? []), key]
    return acc
  }, {})

  return (
    <>
      <ServicesContext value={services}>
        <Editor key={name} />
      </ServicesContext>
      {/* Deliberately unstyled: this switcher is not part of the design system. */}
      <select
        aria-label="Workbench state"
        value={name}
        onChange={(e) => {
          history.pushState(null, '', `?__state=${e.currentTarget.value}#/states`)
          dispatchEvent(new PopStateEvent('popstate'))
        }}
        style={{
          position: 'fixed',
          left: 8,
          bottom: 8,
          zIndex: 100,
          font: '12px monospace',
          background: '#ff0',
          color: '#000',
        }}
      >
        {Object.entries(groups).map(([group, keys]) => (
          <optgroup key={group} label={group}>
            {keys.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </>
  )
}
