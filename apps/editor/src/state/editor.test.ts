import type { ServerMessage } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { matchShortcut } from '../ui/shortcuts.ts'
import {
  backoff,
  type ConnectionEvent,
  type ConnectionState,
  transition,
} from './connection.machine.ts'
import { DocStore } from './docStore.ts'

const fixed = () => 0.5

function run(events: ConnectionEvent['type'][], start: ConnectionState = { kind: 'idle' }) {
  let state = start
  for (const type of events) {
    const event = (
      type === 'BOOTSTRAP_FAILED' || type === 'SOCKET_CLOSED' || type === 'FATAL'
        ? { type, reason: 'x' }
        : { type }
    ) as ConnectionEvent
    state = transition(state, event, fixed)
  }
  return state
}

describe('connection machine', () => {
  it('connects, syncs, opens', () => {
    expect(run(['START', 'SOCKET_OPEN', 'WELCOME'])).toEqual({ kind: 'open' })
  })

  it('backs off with growing, capped delays while the server is down', () => {
    const delays: number[] = []
    let state: ConnectionState = run(['START'])
    for (let i = 0; i < 8; i++) {
      state = transition(state, { type: 'BOOTSTRAP_FAILED', reason: 'down' }, fixed)
      if (state.kind === 'waiting') delays.push(state.delayMs)
      state = transition(state, { type: 'RETRY' }, fixed)
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 5000, 5000, 5000, 5000])
    expect(backoff(0, () => 0)).toBe(188)
    expect(backoff(0, () => 0.999)).toBe(312)
  })

  it('a drop while open retries quickly; ONLINE skips the wait', () => {
    const dropped = run(['START', 'SOCKET_OPEN', 'WELCOME', 'SOCKET_CLOSED'])
    expect(dropped).toMatchObject({ kind: 'waiting', attempt: 0, delayMs: 250 })
    expect(transition(dropped, { type: 'ONLINE' })).toEqual({ kind: 'connecting', attempt: 0 })
    expect(run(['START', 'SOCKET_OPEN', 'WELCOME', 'HEARTBEAT_LOST'])).toMatchObject({
      kind: 'waiting',
    })
  })

  it('fatal errors stop retrying until restarted; stray events are ignored', () => {
    const failed = run(['START', 'FATAL', 'RETRY', 'SOCKET_OPEN', 'WELCOME'])
    expect(failed.kind).toBe('failed')
    expect(transition(failed, { type: 'START' })).toEqual({ kind: 'connecting', attempt: 0 })
    expect(run(['WELCOME', 'SOCKET_OPEN', 'RETRY'])).toEqual({ kind: 'idle' })
    expect(run(['START', 'SOCKET_OPEN', 'WELCOME', 'STOP'])).toEqual({ kind: 'idle' })
  })
})

const welcome: Extract<ServerMessage, { t: 'welcome' }> = {
  t: 'welcome',
  v: 1,
  sessionId: 's',
  project: { name: 'p', path: '/p' },
  rev: 5,
  rootIds: ['p2', 'p1'],
  nodes: [
    { id: 'p1', type: 'page', name: 'One', parentId: null, children: ['f1'] },
    { id: 'p2', type: 'page', name: 'Two', parentId: null, children: [] },
    { id: 'f1', type: 'frame', name: 'F', parentId: 'p1', children: [] },
  ],
  history: { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null },
}

const patch = (rev: number, name: string): Extract<ServerMessage, { t: 'patch' }> => ({
  t: 'patch',
  rev,
  txId: `t${rev}`,
  author: 'user',
  label: 'x',
  ops: [{ op: 'update', id: 'f1', set: { name } }],
  history: { canUndo: true, canRedo: false, undoLabel: 'x', redoLabel: null },
})

describe('DocStore', () => {
  it('keeps the server page order and applies patches in revision order', () => {
    const store = new DocStore()
    store.reset(welcome)
    expect(store.doc.rootIds).toEqual(['p2', 'p1'])
    let frameRenders = 0
    let otherRenders = 0
    store.subscribeNode('f1', () => frameRenders++)
    store.subscribeNode('p2', () => otherRenders++)
    expect(store.apply(patch(6, 'A'))).toBe(true)
    expect(store.get('f1')?.name).toBe('A')
    expect(frameRenders).toBe(1)
    expect(otherRenders).toBe(0)
    // Duplicate delivery is harmless; a gap asks for a resync.
    expect(store.apply(patch(6, 'B'))).toBe(true)
    expect(store.get('f1')?.name).toBe('A')
    expect(store.apply(patch(8, 'C'))).toBe(false)
    expect(store.rev).toBe(6)
  })

  it('a patch that cannot apply asks for a resync and leaves the mirror intact', () => {
    const store = new DocStore()
    store.reset(welcome)
    const bad = { ...patch(6, 'x'), ops: [{ op: 'delete' as const, id: 'ghost' }] }
    expect(store.apply(bad)).toBe(false)
    expect(store.rev).toBe(5)
    expect(store.get('f1')?.name).toBe('F')
  })
})

describe('shortcuts', () => {
  const key = (code: string, extra: Partial<KeyboardEvent> = {}) =>
    matchShortcut({
      code,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      repeat: false,
      target: null,
      ...extra,
    })
  it('maps by physical key and never fires single-key shortcuts while typing', () => {
    expect(key('KeyZ', { ctrlKey: true })).toBe('undo')
    expect(key('KeyZ', { metaKey: true, shiftKey: true })).toBe('redo')
    expect(key('KeyY', { ctrlKey: true })).toBe('redo')
    expect(key('KeyF')).toBe('tool.frame')
    expect(key('KeyF', { repeat: true })).toBeNull()
    expect(key('KeyF', { ctrlKey: true })).toBe('findLayers') // Figma find
    expect(key('Delete')).toBe('delete')
    expect(key('Escape')).toBe('deselect')
    expect(key('KeyZ', { ctrlKey: true, altKey: true })).toBeNull()
    const input = { tagName: 'INPUT', type: 'text' } as unknown as EventTarget
    const checkbox = { tagName: 'input', type: 'checkbox' } as unknown as EventTarget
    expect(key('KeyF', { target: input })).toBeNull()
    expect(key('Delete', { target: input })).toBeNull()
    expect(key('KeyZ', { ctrlKey: true, target: input })).toBeNull()
    // Single-key shortcuts only on the page itself or inside the canvas (WCAG 2.1.4).
    expect(key('KeyF', { target: checkbox })).toBeNull()
    const body = { tagName: 'BODY' } as unknown as EventTarget
    const inCanvas = { tagName: 'DIV', closest: () => ({}) } as unknown as EventTarget
    const inPanel = { tagName: 'BUTTON', closest: () => null } as unknown as EventTarget
    expect(key('KeyF', { target: body })).toBe('tool.frame')
    expect(key('Delete', { target: inCanvas })).toBe('delete')
    expect(key('KeyF', { target: inPanel })).toBeNull()
    expect(key('KeyZ', { ctrlKey: true, target: inPanel })).toBe('undo')
  })
})

describe('DocStore previews', () => {
  const frameWelcome = {
    ...welcome,
    nodes: welcome.nodes.map((n) => (n.id === 'f1' ? { ...n, x: 0 } : n)),
  }

  it('shows a preview instantly and clears it exactly', () => {
    const store = new DocStore()
    store.reset(frameWelcome)
    store.setPreview([{ op: 'update', id: 'f1', set: { x: 50 } }])
    expect(store.get('f1')?.x).toBe(50)
    store.setPreview([{ op: 'update', id: 'f1', set: { x: 80 } }])
    expect(store.get('f1')?.x).toBe(80)
    store.clearPreview()
    expect(store.get('f1')?.x).toBe(0)
    expect(store.rev).toBe(5)
  })

  it('a committed preview is replaced by the server patch with no flicker or double-apply', () => {
    const store = new DocStore()
    store.reset(frameWelcome)
    const seen: (number | undefined)[] = []
    store.subscribeNode('f1', () => seen.push(store.get('f1')?.x))
    store.setPreview([{ op: 'update', id: 'f1', set: { x: 80 } }])
    store.commitPending()
    store.apply({ ...patch(6, 'F'), ops: [{ op: 'update', id: 'f1', set: { x: 80 } }] })
    expect(seen).toEqual([80, 80])
    expect(store.hasPreview).toBe(false)
  })

  it('a preview in progress survives patches from elsewhere and stays on top', () => {
    const store = new DocStore()
    store.reset(frameWelcome)
    store.setPreview([{ op: 'update', id: 'f1', set: { x: 80 } }])
    store.apply(patch(6, 'Renamed elsewhere'))
    expect(store.get('f1')).toMatchObject({ x: 80, name: 'Renamed elsewhere' })
    store.clearPreview()
    expect(store.get('f1')).toMatchObject({ x: 0, name: 'Renamed elsewhere' })
  })

  it('a preview that no longer applies (node deleted) is dropped safely', () => {
    const store = new DocStore()
    store.reset(frameWelcome)
    store.setPreview([{ op: 'update', id: 'f1', set: { x: 80 } }])
    expect(store.apply({ ...patch(6, 'x'), ops: [{ op: 'delete', id: 'f1' }] })).toBe(true)
    expect(store.get('f1')).toBeUndefined()
    expect(store.hasPreview).toBe(false)
    expect(store.setPreview([{ op: 'update', id: 'ghost', set: { x: 1 } }])).toBe(false)
  })
})

describe('committed previews vs. patches from elsewhere (break M2)', () => {
  const frameWelcome = {
    ...welcome,
    nodes: welcome.nodes.map((n) => (n.id === 'f1' ? { ...n, x: 0 } : n)),
  }
  it('a dropped frame never snaps back when another change lands first', () => {
    const store = new DocStore()
    store.reset(frameWelcome)
    store.setPreview([{ op: 'update', id: 'f1', set: { x: 80 } }])
    store.commitPending()
    expect(store.gestureActive).toBe(false)
    // Someone else's change arrives before ours.
    store.apply(patch(6, 'Renamed elsewhere'))
    expect(store.get('f1')).toMatchObject({ x: 80, name: 'Renamed elsewhere' })
    // Ours arrives: the preview is now redundant and is dropped.
    store.apply({
      ...patch(7, 'Renamed elsewhere'),
      ops: [{ op: 'update', id: 'f1', set: { x: 80 } }],
    })
    expect(store.hasPreview).toBe(false)
    expect(store.get('f1')?.x).toBe(80)
  })
  it('settlePending drops a committed preview without changing what is shown', () => {
    const store = new DocStore()
    store.reset(frameWelcome)
    store.setPreview([{ op: 'update', id: 'f1', set: { x: 80 } }])
    expect(store.gestureActive).toBe(true)
    store.commitPending()
    store.apply({ ...patch(6, 'F'), ops: [{ op: 'update', id: 'f1', set: { x: 80 } }] })
    store.settlePending()
    expect(store.get('f1')?.x).toBe(80)
    expect(store.hasPreview).toBe(false)
  })
})
