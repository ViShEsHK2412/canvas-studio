import type { CanvasNode, Op } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { applyOps, OpError } from './apply.ts'
import { Doc } from './doc.ts'
import { ConflictError, Engine } from './engine.ts'
import { Gesture, GestureError } from './gesture.ts'

const page = (id: string, children: string[] = []): CanvasNode => ({
  id,
  type: 'page',
  name: id,
  parentId: null,
  children,
})
const frame = (id: string, parentId: string, children: string[] = []): CanvasNode => ({
  id,
  type: 'frame',
  name: id,
  parentId,
  children,
  x: 0,
  y: 0,
})
const rect = (id: string, parentId: string): CanvasNode => ({
  id,
  type: 'rect',
  name: id,
  parentId,
  children: [],
})

function fixture(): Doc {
  return Doc.fromNodes([
    page('p1', ['f1', 'f2']),
    page('p2'),
    frame('f1', 'p1', ['r1', 'r2', 'f3']),
    frame('f2', 'p1'),
    rect('r1', 'f1'),
    rect('r2', 'f1'),
    frame('f3', 'f1', ['r3']),
    rect('r3', 'f3'),
  ])
}

function snapshot(doc: Doc) {
  return {
    rootIds: [...doc.rootIds],
    nodes: [...doc.nodes.entries()].sort(([a], [b]) => a.localeCompare(b)),
  }
}

describe('Doc.fromNodes', () => {
  it('rejects broken structure', () => {
    expect(() => Doc.fromNodes([page('p1', ['x'])])).toThrow(/missing/)
    expect(() => Doc.fromNodes([frame('f', 'p')])).toThrow(/missing parent/)
    expect(() => Doc.fromNodes([page('p'), page('p')])).toThrow(/duplicate/)
    expect(() => Doc.fromNodes([page('p', ['f', 'f']), frame('f', 'p')])).toThrow(/twice/)
    expect(() => Doc.fromNodes([frame('f', null as unknown as string)])).toThrow(/root/)
  })

  it('finds frames and subtrees', () => {
    const doc = fixture()
    expect(doc.frameOf('r3')).toBe('f1')
    expect(doc.frameOf('f1')).toBe('f1')
    expect(doc.frameOf('p1')).toBeNull()
    expect(doc.subtree('f1').map((n) => n.id)).toEqual(['f1', 'r1', 'r2', 'f3', 'r3'])
  })
})

describe('applyOps', () => {
  it('inverse restores the exact document for every op kind', () => {
    const doc = fixture()
    const before = snapshot(doc)
    const ops: Op[] = [
      { op: 'create', node: rect('n1', 'f2'), parentId: 'f2', beforeId: null },
      { op: 'update', id: 'r1', set: { name: 'Renamed', opacity: 0.5 } },
      { op: 'update', id: 'f1', set: {}, unset: ['x'] },
      { op: 'move', id: 'r2', parentId: 'f2', beforeId: 'n1' },
      { op: 'move', id: 'f2', parentId: 'p2', beforeId: null },
      { op: 'delete', id: 'f3' },
    ]
    const { inverse } = applyOps(doc, ops)
    expect(doc.get('r1')?.name).toBe('Renamed')
    expect(doc.get('f1')?.x).toBeUndefined()
    expect(doc.get('f2')?.children).toEqual(['r2', 'n1'])
    expect(doc.has('r3')).toBe(false)
    applyOps(doc, inverse)
    expect(snapshot(doc)).toEqual(before)
  })

  it('is atomic: a failing op rolls back earlier ones', () => {
    const doc = fixture()
    const before = snapshot(doc)
    expect(() =>
      applyOps(doc, [
        { op: 'update', id: 'r1', set: { name: 'x' } },
        { op: 'delete', id: 'r2' },
        { op: 'update', id: 'missing', set: { name: 'y' } },
      ]),
    ).toThrow(OpError)
    expect(snapshot(doc)).toEqual(before)
  })

  it('rejects invalid structure changes', () => {
    const doc = fixture()
    const cases: [Op, string][] = [
      [{ op: 'move', id: 'f1', parentId: 'r3', beforeId: null }, 'bad_parent'],
      [{ op: 'move', id: 'f1', parentId: 'f3', beforeId: null }, 'cycle'],
      [{ op: 'move', id: 'f1', parentId: 'f1', beforeId: null }, 'cycle'],
      [{ op: 'move', id: 'r1', parentId: 'f1', beforeId: 'r1' }, 'bad_anchor'],
      [{ op: 'move', id: 'r1', parentId: 'f1', beforeId: 'r3' }, 'bad_anchor'],
      [{ op: 'create', node: rect('r1', 'f1'), parentId: 'f1', beforeId: null }, 'exists'],
      [{ op: 'create', node: rect('z', 'p1'), parentId: 'p1', beforeId: null }, 'bad_parent'],
      [{ op: 'create', node: frame('z', 'p1'), parentId: null, beforeId: null }, 'bad_parent'],
      [{ op: 'update', id: 'r1', set: {}, unset: ['name'] }, 'invalid'],
    ]
    for (const [op, code] of cases) {
      const before = snapshot(doc)
      try {
        applyOps(doc, [op])
        expect.unreachable(`expected ${code} for ${JSON.stringify(op)}`)
      } catch (error) {
        expect((error as OpError).code).toBe(code)
      }
      expect(snapshot(doc)).toEqual(before)
    }
  })

  it('refuses to delete the last page', () => {
    const doc = Doc.fromNodes([page('only')])
    expect(() => applyOps(doc, [{ op: 'delete', id: 'only' }])).toThrow(/last page/)
  })

  it('moving within the same parent keeps order correct', () => {
    const doc = fixture()
    applyOps(doc, [{ op: 'move', id: 'f3', parentId: 'f1', beforeId: 'r1' }])
    expect(doc.get('f1')?.children).toEqual(['f3', 'r1', 'r2'])
    applyOps(doc, [{ op: 'move', id: 'f3', parentId: 'f1', beforeId: null }])
    expect(doc.get('f1')?.children).toEqual(['r1', 'r2', 'f3'])
  })

  it('fuzz: random op sequences always undo back to the start', () => {
    let seed = 42
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed / 2 ** 31
    }
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)] as T
    for (let round = 0; round < 200; round++) {
      const engine = new Engine(fixture())
      const start = snapshot(engine.doc)
      let n = 0
      for (let step = 0; step < 30; step++) {
        const ids = [...engine.doc.nodes.keys()]
        const id = pick(ids)
        const parent = pick([null, ...ids])
        const siblings = engine.doc.childIds(parent)
        const before = pick([null, ...siblings])
        const kind = pick(['create', 'update', 'move', 'delete'] as const)
        const op: Op =
          kind === 'create'
            ? {
                op: 'create',
                node: rect(`n${round}_${n++}`, parent ?? 'x'),
                parentId: parent,
                beforeId: before,
              }
            : kind === 'update'
              ? { op: 'update', id, set: { name: `v${step}`, x: step } }
              : kind === 'move'
                ? { op: 'move', id, parentId: parent, beforeId: before }
                : { op: 'delete', id }
        try {
          engine.commit({ ops: [op], author: 'user', label: kind })
        } catch (error) {
          expect(error).toBeInstanceOf(OpError)
        }
        // Structure must stay valid after every step.
        Doc.fromNodes(engine.doc.nodes.values())
      }
      while (engine.canUndo) engine.undo('user')
      expect(snapshot(engine.doc)).toEqual(start)
    }
  })
})

describe('Engine', () => {
  it('undo/redo, and a new edit clears redo', () => {
    const engine = new Engine(fixture())
    engine.commit({
      ops: [{ op: 'update', id: 'r1', set: { name: 'A' } }],
      author: 'user',
      label: 'a',
    })
    engine.commit({
      ops: [{ op: 'update', id: 'r1', set: { name: 'B' } }],
      author: 'agent',
      label: 'b',
    })
    expect(engine.rev).toBe(2)
    engine.undo('user')
    expect(engine.doc.get('r1')?.name).toBe('A')
    engine.redo('user')
    expect(engine.doc.get('r1')?.name).toBe('B')
    engine.undo('user')
    engine.commit({
      ops: [{ op: 'update', id: 'r2', set: { name: 'C' } }],
      author: 'user',
      label: 'c',
    })
    expect(engine.canRedo).toBe(false)
    expect(engine.rev).toBe(6)
  })

  it('undo on an empty history is a no-op', () => {
    const engine = new Engine(fixture())
    expect(engine.undo('user')).toBeNull()
    expect(engine.redo('user')).toBeNull()
    expect(engine.rev).toBe(0)
  })

  it('rejects stale writes to nodes changed since baseRev, accepts unrelated ones', () => {
    const engine = new Engine(fixture())
    engine.commit({
      ops: [{ op: 'update', id: 'r1', set: { name: 'human' } }],
      author: 'user',
      label: 'h',
    })
    expect(() =>
      engine.commit({
        ops: [{ op: 'update', id: 'r1', set: { name: 'agent' } }],
        author: 'agent',
        label: 'a',
        baseRev: 0,
      }),
    ).toThrow(ConflictError)
    expect(engine.doc.get('r1')?.name).toBe('human')
    engine.commit({
      ops: [{ op: 'update', id: 'r2', set: { name: 'ok' } }],
      author: 'agent',
      label: 'a',
      baseRev: 0,
    })
    expect(() =>
      engine.commit({
        ops: [{ op: 'update', id: 'r2', set: { name: 'x' } }],
        author: 'agent',
        label: 'a',
        baseRev: 99,
      }),
    ).toThrow(/outside/)
  })

  it('rejects empty transactions and notifies listeners once per commit', () => {
    const engine = new Engine(fixture())
    expect(() => engine.commit({ ops: [], author: 'user', label: 'x' })).toThrow(/at least one/)
    let calls = 0
    const off = engine.onCommit(() => calls++)
    engine.commit({ ops: [{ op: 'update', id: 'r1', set: { x: 1 } }], author: 'user', label: 'x' })
    off()
    engine.commit({ ops: [{ op: 'update', id: 'r1', set: { x: 2 } }], author: 'user', label: 'x' })
    expect(calls).toBe(1)
  })
})

describe('Gesture', () => {
  it('previews replace each other, cancel restores exactly', () => {
    const doc = fixture()
    const before = snapshot(doc)
    const g = new Gesture(doc)
    g.begin('drag')
    g.preview([{ op: 'update', id: 'f1', set: { x: 10 } }])
    g.preview([{ op: 'update', id: 'f1', set: { x: 20 } }])
    expect(doc.get('f1')?.x).toBe(20)
    g.cancel()
    expect(snapshot(doc)).toEqual(before)
    expect(g.state.kind).toBe('idle')
  })

  it('commit restores the doc and returns the final ops for one transaction', () => {
    const doc = fixture()
    const before = snapshot(doc)
    const g = new Gesture(doc)
    g.begin('scrub')
    for (let i = 1; i <= 50; i++) g.preview([{ op: 'update', id: 'f1', set: { x: i } }])
    const ops = g.commit()
    expect(snapshot(doc)).toEqual(before)
    expect(ops).toEqual([{ op: 'update', id: 'f1', set: { x: 50 } }])
  })

  it('an invalid preview keeps the last good one; misuse throws', () => {
    const doc = fixture()
    const g = new Gesture(doc)
    expect(() => g.preview([])).toThrow(GestureError)
    g.begin('a')
    expect(() => g.begin('b')).toThrow(GestureError)
    g.preview([{ op: 'update', id: 'f1', set: { x: 5 } }])
    expect(() => g.preview([{ op: 'update', id: 'nope', set: { x: 6 } }])).toThrow(OpError)
    expect(doc.get('f1')?.x).toBe(5)
    g.cancel()
    expect(doc.get('f1')?.x).toBe(0)
  })
})

describe('history as seen by listeners', () => {
  it('after undo, listeners already see a redo step (and vice versa)', () => {
    const engine = new Engine(fixture())
    const seen: string[] = []
    engine.onCommit(() =>
      seen.push(`undo=${engine.canUndo} redo=${engine.canRedo} next=${engine.redoLabel()}`),
    )
    engine.commit({
      ops: [{ op: 'update', id: 'r1', set: { name: 'A' } }],
      author: 'user',
      label: 'rename',
    })
    engine.undo('user')
    engine.redo('user')
    expect(seen).toEqual([
      'undo=true redo=false next=null',
      'undo=false redo=true next=rename',
      'undo=true redo=false next=null',
    ])
  })
})

describe('guides owner rule (research 20 §2.3)', () => {
  const guides = [{ id: 'g1', axis: 'x' as const, offset: 10 }]
  it('lets pages and top-level frames hold guides', () => {
    const doc = fixture()
    applyOps(doc, [
      { op: 'update', id: 'p1', set: { guides } },
      { op: 'update', id: 'f1', set: { guides } },
    ])
    expect(doc.get('f1')?.guides).toEqual(guides)
  })
  it('refuses guides on nested frames and other layers', () => {
    expect(() => applyOps(fixture(), [{ op: 'update', id: 'f3', set: { guides } }])).toThrow(
      OpError,
    )
    expect(() => applyOps(fixture(), [{ op: 'update', id: 'r1', set: { guides } }])).toThrow(
      OpError,
    )
  })
  it('keeps a frame’s guides when it moves inside another frame, and undo restores it', () => {
    const doc = fixture()
    applyOps(doc, [{ op: 'update', id: 'f2', set: { guides } }])
    const { inverse } = applyOps(doc, [{ op: 'move', id: 'f2', parentId: 'f1', beforeId: null }])
    expect(doc.get('f2')?.guides).toEqual(guides)
    applyOps(doc, inverse)
    const del = applyOps(doc, [{ op: 'delete', id: 'f1' }])
    applyOps(doc, del.inverse)
    expect(doc.get('f2')?.parentId).toBe('p1')
  })
})

describe('layout guides owner rule (research 20 §3.1)', () => {
  const layoutGrids = [
    { pattern: 'grid' as const, sectionSize: 8, color: '#ff0000', opacity: 0.1, visible: true },
  ]
  it('belong to frames at any depth, nothing else', () => {
    const doc = fixture()
    applyOps(doc, [{ op: 'update', id: 'f3', set: { layoutGrids } }])
    expect(doc.get('f3')?.layoutGrids).toEqual(layoutGrids)
    expect(() => applyOps(doc, [{ op: 'update', id: 'r1', set: { layoutGrids } }])).toThrow(OpError)
    expect(() => applyOps(doc, [{ op: 'update', id: 'p1', set: { layoutGrids } }])).toThrow(OpError)
  })
})
