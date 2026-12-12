import type { CanvasNode, NodeType } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import {
  ancestorsBelowPage,
  dragOrder,
  dropTarget,
  flattenTree,
  indentOf,
  isNoopMove,
  keyMove,
  type LayerRow,
  rangeIds,
  reuseRows,
  searchTree,
} from './tree.ts'

type Spec = { id: string; type?: NodeType; hidden?: boolean; children?: Spec[] }

/** Builds a lookup from a nested spec. `children` lists array order (last = topmost). */
function build(page: Spec): (id: string) => CanvasNode | undefined {
  const nodes = new Map<string, CanvasNode>()
  const visit = (spec: Spec, parentId: string | null, fallback: NodeType) => {
    const node: CanvasNode = {
      id: spec.id,
      type: spec.type ?? fallback,
      name: spec.id,
      parentId,
      children: (spec.children ?? []).map((c) => c.id),
      ...(spec.hidden ? { hidden: true } : {}),
    }
    nodes.set(spec.id, node)
    for (const child of spec.children ?? []) visit(child, spec.id, 'frame')
  }
  visit(page, null, 'page')
  return (id) => nodes.get(id)
}

const ids = (rows: LayerRow[]) => rows.map((r) => r.id)

// Array order: f1, f2, f3 (f3 on top). f2 holds r1 (bottom) and t1 (top).
const get = build({
  id: 'p',
  children: [
    { id: 'f1' },
    {
      id: 'f2',
      hidden: true,
      children: [
        { id: 'r1', type: 'rect' },
        { id: 't1', type: 'text' },
      ],
    },
    { id: 'f3' },
  ],
})

describe('flattenTree', () => {
  it('shows topmost first and hides collapsed children', () => {
    const rows = flattenTree(get, 'p', new Set())
    expect(ids(rows)).toEqual(['f3', 'f2', 'f1'])
    expect(rows[1]).toMatchObject({ depth: 0, index: 1, posInSet: 2, setSize: 3 })
    expect(rows[1]?.hasChildren).toBe(true)
    expect(rows[1]?.expanded).toBe(false)
  })

  it('expands, indents and passes hidden down', () => {
    const rows = flattenTree(get, 'p', new Set(['f2']))
    expect(ids(rows)).toEqual(['f3', 'f2', 't1', 'r1', 'f1'])
    expect(rows[2]).toMatchObject({ depth: 1, parentId: 'f2', index: 1, hiddenAbove: true })
    expect(rows[4]?.hiddenAbove).toBe(false)
  })

  it('is empty for a missing page and ignores expanded leaves', () => {
    expect(flattenTree(get, null, new Set())).toEqual([])
    expect(flattenTree(get, 'f1', new Set(['f1']))).toEqual([])
    expect(flattenTree(get, 'p', new Set(['f1']))[2]?.expanded).toBe(false)
  })

  it('reuses the previous rows when nothing visible changed', () => {
    const a = flattenTree(get, 'p', new Set(['f2']))
    const b = flattenTree(get, 'p', new Set(['f2']))
    expect(reuseRows(a, b)).toBe(a)
    const c = flattenTree(get, 'p', new Set())
    expect(reuseRows(a, c)).toBe(c)
  })

  it('handles 10,000 nodes quickly', () => {
    // 100 frames × 99 children each = 10,000 layers (+ the page), everything expanded.
    const page: Spec = { id: 'page', children: [] }
    for (let f = 0; f < 100; f++) {
      const kids: Spec[] = []
      for (let c = 0; c < 99; c++) kids.push({ id: `n${f}-${c}`, type: 'rect' })
      page.children?.push({ id: `f${f}`, children: kids })
    }
    const big = build(page)
    const all = new Set(Array.from({ length: 100 }, (_, f) => `f${f}`))
    flattenTree(big, 'page', all) // warm up
    const t0 = performance.now()
    const rows = flattenTree(big, 'page', all)
    const flat = performance.now() - t0
    const t1 = performance.now()
    reuseRows(rows, flattenTree(big, 'page', all))
    const compare = performance.now() - t1
    expect(rows.length).toBe(10_000)
    console.info(
      `layers: flatten 10k ${flat.toFixed(2)} ms, flatten+compare ${compare.toFixed(2)} ms`,
    )
    expect(flat).toBeLessThan(50)
  })
})

describe('ancestorsBelowPage', () => {
  it('lists parents up to (not including) the page', () => {
    expect(ancestorsBelowPage(get, 't1')).toEqual(['f2'])
    expect(ancestorsBelowPage(get, 'f1')).toEqual([])
  })
})

describe('rangeIds', () => {
  const rows = flattenTree(get, 'p', new Set(['f2']))
  it('selects visible rows between anchor and target, target last', () => {
    expect(rangeIds(rows, 'f3', 't1')).toEqual(['f3', 'f2', 't1'])
    expect(rangeIds(rows, 'f1', 't1')).toEqual(['f1', 'r1', 't1'])
  })
  it('falls back to the target alone without a visible anchor', () => {
    expect(rangeIds(rows, null, 'r1')).toEqual(['r1'])
    expect(rangeIds(rows, 'gone', 'r1')).toEqual(['r1'])
    expect(rangeIds(rows, 'f3', 'gone')).toEqual([])
  })
})

describe('dragOrder', () => {
  const rows = flattenTree(get, 'p', new Set(['f2']))
  it('drops pages and carried descendants; bottom-most row first', () => {
    expect(dragOrder(get, rows, ['f3', 'f1', 'p'])).toEqual(['f1', 'f3'])
    expect(dragOrder(get, rows, ['t1', 'f2'])).toEqual(['f2'])
    expect(dragOrder(get, rows, ['t1', 'r1'])).toEqual(['r1', 't1'])
  })
})

describe('dropTarget (rows: f3, f2, f1; array order f1, f2, f3)', () => {
  const rows = flattenTree(get, 'p', new Set())
  const at = (dragged: string[], y: number, r: LayerRow[] = rows) =>
    dropTarget(get, r, 'p', dragged, y, 28)

  it('above a row = later in the array', () => {
    // Above f2 (row 1): between f3 and f2 → array index 2 → before f3.
    expect(at(['f1'], 28 + 2)).toEqual({
      parentId: 'p',
      beforeId: 'f3',
      indicator: { kind: 'line', y: 28, depth: 0 },
    })
    // Above the top row: the very top → append.
    expect(at(['f1'], 1)?.beforeId).toBeNull()
  })

  it('below a row = just before it in the array', () => {
    expect(at(['f3'], 28 + 26)).toMatchObject({ parentId: 'p', beforeId: 'f2' })
  })

  it('middle of a frame = into it, on top', () => {
    expect(at(['f1'], 28 + 14)).toEqual({
      parentId: 'f2',
      beforeId: null,
      indicator: { kind: 'inside', rowIndex: 1 },
    })
  })

  it('skips the dragged layers when choosing the anchor', () => {
    // f3 dragged above f2: the slot is f3's own place → anchor skips f3 → append; a no-op.
    const t = at(['f3'], 28 + 2)
    expect(t?.beforeId).toBeNull()
    expect(isNoopMove(get, ['f3'], 'p', t?.beforeId ?? null)).toBe(true)
  })

  it('refuses its own subtree and type rules (no indicator)', () => {
    const open = flattenTree(get, 'p', new Set(['f2']))
    expect(at(['f2'], 28 + 14, open)).toBeNull() // into itself
    expect(at(['f2'], 2 * 28 + 2, open)).toBeNull() // above its own child t1
    expect(at(['t1'], 2)).toBeNull() // text onto the page
    expect(at(['p'], 28 + 14)).toBeNull() // a page into a frame
  })

  it('leaf rows split in halves; open containers take "below" as their top', () => {
    const open = flattenTree(get, 'p', new Set(['f2']))
    // Rows: f3, f2, t1, r1, f1. Below f2 → into f2 on top.
    expect(at(['f1'], 28 + 26, open)).toMatchObject({
      parentId: 'f2',
      beforeId: null,
      indicator: { kind: 'line', y: 56, depth: 1 },
    })
    // Lower half of t1 (row 2) → before t1 in f2 (between t1 and r1).
    expect(at(['f3'], 2 * 28 + 20, open)).toMatchObject({ parentId: 'f2', beforeId: 't1' })
    // Upper half of r1 (row 3) → above r1 → index 1 → before t1.
    expect(at(['f3'], 3 * 28 + 5, open)).toMatchObject({ parentId: 'f2', beforeId: 't1' })
    // Lower half of r1 → bottom of f2.
    expect(at(['f3'], 3 * 28 + 20, open)).toMatchObject({ parentId: 'f2', beforeId: 'r1' })
  })

  it('below the last row = the bottom of the page', () => {
    expect(at(['f3'], 10 * 28)).toEqual({
      parentId: 'p',
      beforeId: 'f1',
      indicator: { kind: 'line', y: 84, depth: 0 },
    })
    expect(at(['f1'], 10 * 28)?.beforeId).toBe('f2')
  })
})

describe('isNoopMove', () => {
  it('detects moves that change nothing', () => {
    expect(isNoopMove(get, ['f2'], 'p', 'f3')).toBe(true)
    expect(isNoopMove(get, ['f2'], 'p', 'f1')).toBe(false)
    expect(isNoopMove(get, ['f1', 'f2'], 'p', 'f3')).toBe(true)
    expect(isNoopMove(get, ['f2', 'f1'], 'p', 'f3')).toBe(false)
    expect(isNoopMove(get, ['t1'], 'p', null)).toBe(false)
  })
})

describe('keyMove (Ctrl+arrows in the tree)', () => {
  // p: a (frame), b (rect), c (frame holding x, y). Array order a, b, c: c is on top.
  const g = build({
    id: 'p',
    children: [
      { id: 'a' },
      { id: 'b', type: 'rect' },
      {
        id: 'c',
        children: [
          { id: 'x', type: 'rect' },
          { id: 'y', type: 'rect' },
        ],
      },
    ],
  })
  it('moves one slot up or down in z-order, inside the parent', () => {
    expect(keyMove(g, ['b'], 'up')).toEqual({
      parentId: 'p',
      beforeId: null,
      ids: ['b'],
      targetId: 'c',
    })
    expect(keyMove(g, ['b'], 'down')).toEqual({
      parentId: 'p',
      beforeId: 'a',
      ids: ['b'],
      targetId: 'a',
    })
    expect(keyMove(g, ['a'], 'up')).toEqual({
      parentId: 'p',
      beforeId: 'c',
      ids: ['a'],
      targetId: 'b',
    })
    expect(keyMove(g, ['c'], 'up')).toBeNull()
    expect(keyMove(g, ['a'], 'down')).toBeNull()
  })
  it('keeps a multi-selection together, in its order', () => {
    expect(keyMove(g, ['b', 'a'], 'up')?.ids).toEqual(['a', 'b'])
    expect(keyMove(g, ['a', 'b'], 'up')?.beforeId).toBeNull()
  })
  it('moves out to the grandparent, just above the parent', () => {
    expect(keyMove(g, ['x'], 'out')).toEqual({
      parentId: 'p',
      beforeId: null,
      ids: ['x'],
      targetId: 'c',
    })
    expect(keyMove(g, ['a'], 'out')).toBeNull()
  })
  it('moves into the frame shown just above, on top of its children', () => {
    expect(keyMove(g, ['b'], 'in')).toEqual({
      parentId: 'c',
      beforeId: null,
      ids: ['b'],
      targetId: 'c',
    })
    // a's neighbour above is b, a rect: nothing to move into.
    expect(keyMove(g, ['a'], 'in')).toBeNull()
    expect(keyMove(g, ['c'], 'in')).toBeNull()
  })
  it('refuses layers with different parents', () => {
    expect(keyMove(g, ['b', 'x'], 'up')).toBeNull()
  })
})

describe('indentOf', () => {
  it('stops growing, so deep rows keep room for their names', () => {
    expect(indentOf(0)).toBe(0)
    expect(indentOf(8)).toBe(128)
    expect(indentOf(9)).toBe(132)
    expect(indentOf(30)).toBe(indentOf(16))
  })
})

describe('searchTree (layer search)', () => {
  const none = new Set<never>()
  it('keeps matches and their ancestors, open, topmost first', () => {
    const result = searchTree(get, 'p', 'T1', none)
    expect(ids(result.rows)).toEqual(['f2', 't1'])
    expect(result.matches).toEqual(['t1'])
    expect(result.rows[0]).toMatchObject({ context: true, expanded: true })
    expect(result.rows[1]).toMatchObject({ match: [0, 2] })
  })
  it('a match with no matching children stays closed', () => {
    const result = searchTree(get, 'p', 'f2', none)
    expect(ids(result.rows)).toEqual(['f2'])
    expect(result.rows[0]?.expanded).toBe(false)
  })
  it('filters by type, alone or with text', () => {
    expect(searchTree(get, 'p', '', new Set(['rect'])).matches).toEqual(['r1'])
    expect(searchTree(get, 'p', 'f', new Set(['frame'])).matches).toEqual(['f3', 'f2', 'f1'])
    expect(searchTree(get, 'p', 'zzz', none).rows).toEqual([])
    expect(searchTree(get, 'p', '  ', none).rows).toEqual([])
  })
})
