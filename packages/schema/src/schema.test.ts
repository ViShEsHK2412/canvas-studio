import { describe, expect, it } from 'vitest'
import { CanvasNode, FORMAT_VERSION, FormatError, migrate, Op, stableStringify } from './index.ts'

describe('CanvasNode', () => {
  it('accepts a minimal node and rejects unknown or invalid fields', () => {
    const base = { id: 'a1', type: 'frame', name: 'A', parentId: 'p', children: [] }
    expect(CanvasNode.safeParse(base).success).toBe(true)
    expect(CanvasNode.safeParse({ ...base, colour: 'red' }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, id: 'has space' }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, id: 'x'.repeat(65) }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, name: '' }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, x: Number.NaN }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, x: Number.POSITIVE_INFINITY }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, opacity: 2 }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, css: { 'background-color': 'red' } }).success).toBe(true)
    expect(CanvasNode.safeParse({ ...base, css: { 'bad key!': 'x' } }).success).toBe(false)
  })
})

describe('Op', () => {
  it('rejects created nodes that already claim children', () => {
    const op = {
      op: 'create',
      node: { id: 'a', type: 'frame', name: 'A', parentId: 'p', children: ['b'] },
      parentId: 'p',
      beforeId: null,
    }
    expect(Op.safeParse(op).success).toBe(false)
  })
})

describe('migrate', () => {
  it('passes the current version through and refuses others', () => {
    expect(migrate({ formatVersion: FORMAT_VERSION, pages: [] })).toMatchObject({ pages: [] })
    expect(() => migrate({ formatVersion: FORMAT_VERSION + 1 })).toThrow(/update the app/)
    expect(() => migrate({})).toThrow(FormatError)
    expect(() => migrate({ formatVersion: '1' })).toThrow(FormatError)
    expect(() => migrate([])).toThrow(FormatError)
    expect(() => migrate(null)).toThrow(FormatError)
  })
})

describe('stableStringify', () => {
  it('sorts keys deeply, drops undefined, ends with a newline', () => {
    expect(stableStringify({ b: 1, a: { d: undefined, c: [{ z: 1, y: 2 }] } })).toBe(
      '{\n  "a": {\n    "c": [\n      {\n        "y": 2,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n',
    )
  })
})
