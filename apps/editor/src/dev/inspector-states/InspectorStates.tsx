import { CanvasNode, FORMAT_VERSION, type ServerMessage } from '@canvas/schema'
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { CameraStore } from '../../canvas/cameraStore.ts'
import { FrameRegistry } from '../../canvas/measure.ts'
import type { Nudger } from '../../canvas/nudge.ts'
import { type Services, ServicesContext, useUi, withNudger } from '../../state/app.ts'
import { Connection } from '../../state/connection.ts'
import { DocStore } from '../../state/docStore.ts'
import type { TextEditing } from '../../text/textEdit.ts'
import editor from '../../ui/editor.module.css'
import { SelectionInspector } from '../../ui/inspector/Inspector.tsx'
import { type Fixture, nodesOf, STATES } from './fixtures.ts'
import { Switcher } from './Switcher.tsx'

/**
 * State workbench for the Properties panel (state-machine + break-ui skills). The real
 * <SelectionInspector/>, fed through the DocStore and `useUi` selection, in the production right
 * panel (280px). Dev only: /?__state=…#/inspector-states — delete this folder to remove.
 */

const DEFAULT = 'layout-column'

function buildServices(fixture: Fixture): { services: Services; problems: string[] } {
  const nodes = nodesOf(fixture)
  // Every fixture must be a document the server would accept.
  const problems = nodes.flatMap((n) => {
    const r = CanvasNode.safeParse(n)
    return r.success
      ? []
      : [`${n.id}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`]
  })
  const welcome: Extract<ServerMessage, { t: 'welcome' }> = {
    t: 'welcome',
    v: FORMAT_VERSION,
    sessionId: 'fixture',
    project: { name: 'acme-marketing', path: 'C:\\Users\\me\\work\\acme-marketing' },
    rev: 3,
    rootIds: ['page0'],
    nodes,
    history: { canUndo: true, canRedo: false, undoLabel: 'Change fill', redoLabel: null },
  }
  const store = new DocStore()
  store.reset(welcome)
  const connection = new Connection(store, () => {})
  connection.state = fixture.connection ?? { kind: 'open' }
  const services = withNudger({
    store,
    connection,
    camera: new CameraStore(),
    viewport: { width: 0, height: 0 },
    frames: new FrameRegistry(),
    nudge: null as unknown as Nudger,
    textEdit: null as unknown as TextEditing,
  })
  return { services, problems }
}

const subscribeUrl = (l: () => void) => {
  window.addEventListener('popstate', l)
  return () => window.removeEventListener('popstate', l)
}

export default function InspectorStates() {
  const search = useSyncExternalStore(subscribeUrl, () => location.search)
  const requested = new URLSearchParams(search).get('__state') ?? DEFAULT
  const name = requested in STATES ? requested : DEFAULT
  const fixture = STATES[name] as Fixture
  const { services, problems } = useMemo(() => buildServices(fixture), [fixture])
  // The selection goes into `useUi` after render (never during it); the panel mounts once it's there.
  const [applied, setApplied] = useState<Fixture | null>(null)
  useLayoutEffect(() => {
    useUi.setState({
      pageId: 'page0',
      selection: fixture.select,
      selectedId: fixture.select.at(-1) ?? null,
      toasts: [],
    })
    setApplied(fixture)
  }, [fixture])

  return (
    <div style={{ display: 'flex', height: '100vh', background: '#e5e5e5' }} data-state={name}>
      <Switcher
        states={STATES}
        current={name}
        problems={requested === name ? problems : [`Unknown state "${requested}"`, ...problems]}
      />
      <ServicesContext value={services}>
        {/* The production right panel: same classes, same 280px column. */}
        <aside
          className={`${editor.panel} ${editor.right}`}
          aria-label="Properties"
          data-testid="inspector-panel"
          style={{ width: 280, flexShrink: 0, height: '100vh' }}
        >
          {applied === fixture ? <SelectionInspector key={name} /> : null}
        </aside>
      </ServicesContext>
    </div>
  )
}
