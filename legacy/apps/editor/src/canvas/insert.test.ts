import { AssetRef, type CanvasNode, NodeId } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import type { Services } from '../state/app.ts'
import {
  drawOp,
  failedMessage,
  gridLayout,
  IMAGE_GAP,
  type InsertTarget,
  imageDisplaySize,
  isTextDrag,
  newNodeId,
  panToShow,
  rowLayout,
  skippedMessage,
} from './insert.ts'

const services = (nodes: Partial<CanvasNode>[]) =>
  ({
    store: { get: (id: string) => nodes.find((n) => n.id === id) as CanvasNode | undefined },
  }) as unknown as Services

const target = (over: Partial<InsertTarget> = {}): InsertTarget => ({
  parentId: 'f',
  beforeId: null,
  local: (p) => ({ x: p.x - 100, y: p.y - 50 }),
  flow: false,
  ...over,
})

describe('insert tools (2f)', () => {
  const s = services([{ id: 'f', type: 'frame', children: ['a'] }])
  it('new ids are valid node ids', () => {
    expect(NodeId.safeParse(newNodeId()).success).toBe(true)
  })
  it('a dragged rectangle lands in the parent space at its drawn size', () => {
    const op = drawOp(s, 'rect', target(), { x: 110, y: 60, width: 40, height: 30 }, true)
    expect(op).toMatchObject({
      op: 'create',
      parentId: 'f',
      node: {
        type: 'rect',
        name: 'Rectangle',
        x: 10,
        y: 10,
        width: { value: 40 },
        height: { value: 30 },
      },
    })
  })
  it('a click makes the default size; text hugs and starts empty', () => {
    expect(
      drawOp(s, 'frame', target(), { x: 100, y: 50, width: 0, height: 0 }, false),
    ).toMatchObject({
      node: { width: { value: 100 }, height: { value: 100 } },
    })
    const text = drawOp(s, 'text', target(), { x: 100, y: 50, width: 0, height: 0 }, false)
    expect(text).toMatchObject({
      node: {
        type: 'text',
        width: { mode: 'hug' },
        height: { mode: 'hug' },
        text: { characters: '' },
      },
    })
  })
  it('inside an auto layout the new layer joins the flow (no x/y)', () => {
    const op = drawOp(
      s,
      'rect',
      target({ flow: true, beforeId: 'a' }),
      { x: 1, y: 1, width: 5, height: 5 },
      true,
    )
    expect(op).toMatchObject({ beforeId: 'a' })
    expect(op.op === 'create' && 'x' in op.node).toBe(false)
  })
  it('asset names are content hashes of raster images only', () => {
    expect(AssetRef.safeParse(`${'a'.repeat(64)}.png`).success).toBe(true)
    expect(AssetRef.safeParse(`${'a'.repeat(64)}.svg`).success).toBe(false)
    expect(AssetRef.safeParse('../canvas.json').success).toBe(false)
  })
})

describe('text tool drag threshold (tldraw)', () => {
  it('needs 150 ms and 24 screen px sideways for fixed width', () => {
    expect(isTextDrag(149, 100, 1)).toBe(false)
    expect(isTextDrag(150, 23, 1)).toBe(false)
    expect(isTextDrag(150, 24, 1)).toBe(true)
    expect(isTextDrag(400, -30, 1)).toBe(true)
  })
  it('scales with zoom: 24 px on screen, in world units', () => {
    expect(isTextDrag(200, 12, 2)).toBe(true)
    expect(isTextDrag(200, 11, 2)).toBe(false)
    expect(isTextDrag(200, 47, 0.5)).toBe(false)
    expect(isTextDrag(200, 48, 0.5)).toBe(true)
  })
})

describe('image placement (Excalidraw, tldraw)', () => {
  it('first shows at most half the viewport height at the current zoom, never enlarged', () => {
    expect(imageDisplaySize({ width: 400, height: 300 }, 1000, 1)).toEqual({
      width: 400,
      height: 300,
    })
    expect(imageDisplaySize({ width: 1200, height: 900 }, 1000, 1)).toEqual({
      width: 666.67,
      height: 500,
    })
    expect(imageDisplaySize({ width: 1200, height: 900 }, 1000, 2)).toEqual({
      width: 333.33,
      height: 250,
    })
    // The 1600 px long-side cap still applies.
    expect(imageDisplaySize({ width: 4000, height: 100 }, 1000, 0.1)).toEqual({
      width: 1600,
      height: 40,
    })
  })
  it('lays several images out in a row, 20 px apart, centred on the point, tops aligned', () => {
    const spots = rowLayout(
      [
        { width: 100, height: 50 },
        { width: 200, height: 100 },
      ],
      { x: 0, y: 0 },
    )
    expect(IMAGE_GAP).toBe(20)
    // Row 100 + 20 + 200 = 320 wide, 100 tall → starts at (-160, -50).
    expect(spots).toEqual([
      { x: -160, y: -50 },
      { x: -40, y: -50 },
    ])
    expect(rowLayout([{ width: 80, height: 60 }], { x: 10, y: 10 })).toEqual([{ x: -30, y: -20 }])
  })
  it('wraps many images into a grid of ⌈√n⌉ columns, centred on the point (Excalidraw; break 2f L6)', () => {
    const one = { width: 100, height: 50 }
    // Up to three: one row, the same as rowLayout.
    expect(gridLayout([one], { x: 0, y: 0 })).toEqual(rowLayout([one], { x: 0, y: 0 }))
    // Four: 2 × 2. Grid 220 × 120 → rows start at x -110, y -60 and 10.
    expect(gridLayout([one, one, one, one], { x: 0, y: 0 })).toEqual([
      { x: -110, y: -60 },
      { x: 10, y: -60 },
      { x: -110, y: 10 },
      { x: 10, y: 10 },
    ])
    // Fifty: 8 columns, 7 rows; the last row (2 images) is centred too.
    const spots = gridLayout(
      Array.from({ length: 50 }, () => one),
      { x: 0, y: 0 },
    )
    expect(new Set(spots.map((p) => p.y)).size).toBe(7)
    expect(spots.filter((p) => p.y === spots[0]?.y)).toHaveLength(8)
    expect(spots.at(-1)).toEqual({ x: 10, y: (7 * 50 + 6 * 20) / 2 - 50 })
    expect(Math.min(...spots.map((p) => p.x))).toBe(-(8 * 100 + 7 * 20) / 2)
  })

  it('says which files were skipped and why, with plural rules (review 2f #1, #11)', () => {
    expect(skippedMessage('big', ['big.png'])).toBe(
      "“big.png” is larger than 20 MB, so it wasn't added. Make it smaller, then add it again.",
    )
    expect(skippedMessage('big', ['a.png', 'b.png'])).toBe(
      "“a.png” and “b.png” are larger than 20 MB, so they weren't added. Make them smaller, then add them again.",
    )
    expect(skippedMessage('empty', ['1', '2', '3', '4', '5'])).toMatch(/^5 files are empty/)
    expect(skippedMessage('unsupported', ['IMG_1.heic'])).toMatch(/^“IMG_1.heic” isn't a PNG/)
    // A long file name is cut in the middle, keeping its end.
    const long = `${'Quarterly report hero banner '.repeat(4)}final-v12.png`
    expect(skippedMessage('empty', [long])).toMatch(
      /^“Quarterly report hero bann…final-v12\.png” is empty/,
    )
    expect(failedMessage(1, 3, 'Try again.')).toBe("1 of 3 images wasn't added. Try again.")
    expect(failedMessage(2, 3, 'Try again.')).toBe("2 of 3 images weren't added. Try again.")
  })

  it('pans only when the result is not fully in view, centring it', () => {
    const camera = { x: 0, y: 0, zoom: 2 }
    const viewport = { width: 800, height: 600 }
    expect(panToShow(camera, viewport, { x: 10, y: 10, width: 100, height: 100 })).toBeNull()
    expect(panToShow(camera, viewport, { x: 1000, y: 0, width: 100, height: 100 })).toEqual({
      x: 400 - 1050 * 2,
      y: 300 - 50 * 2,
      zoom: 2,
    })
  })
})
