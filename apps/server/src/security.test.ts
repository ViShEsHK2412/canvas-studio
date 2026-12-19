import { POOLS, poolOf } from '@canvas/runtime'
import { describe, expect, it } from 'vitest'
import { classifyHost, isAppOrigin, objectOrigin } from './security.ts'

describe('classifyHost', () => {
  it('accepts loopback app hosts', () => {
    expect(classifyHost('127.0.0.1:4317', 4317)).toEqual({ kind: 'app' })
    expect(classifyHost('localhost:4317', 4317)).toEqual({ kind: 'app' })
    expect(classifyHost('[::1]:4317', 4317)).toEqual({ kind: 'app' })
  })
  it('accepts both object host schemes', () => {
    expect(classifyHost('object-007.obj.localhost:4317', 4317)).toEqual({
      kind: 'object',
      id: 'object-007',
    })
    expect(classifyHost('object-007.localhost:4317', 4317)).toEqual({
      kind: 'object',
      id: 'object-007',
    })
  })
  it('accepts every address objectOrigin gives out', () => {
    for (const id of [
      'object-001',
      'object-002',
      'object-003',
      'object-004',
      'object-1287',
      'hero',
    ])
      expect(classifyHost(new URL(objectOrigin(id, 4317)).host, 4317)).toEqual({
        kind: 'object',
        id,
      })
  })
  it('spreads objects made one after another over every process', () => {
    const ids = Array.from({ length: POOLS }, (_, i) => `object-${String(i + 41).padStart(3, '0')}`)
    expect(new Set(ids.map(poolOf)).size).toBe(POOLS)
  })
  it('rejects everything else', () => {
    for (const h of [
      'evil.com',
      'evil.com:4317',
      'obj.localhost:4317',
      'a.b.obj.localhost:4317',
      'object-007.h0.localhost:4317',
      'object-007.h5.localhost:4317',
      'a.b.h1.localhost:4317',
      '-x.obj.localhost:4317',
      'x_y.obj.localhost:4317',
      '127.0.0.1:9999',
      '',
      undefined,
    ]) {
      expect(classifyHost(h, 4317).kind).toBe('reject')
    }
  })
})

describe('isAppOrigin', () => {
  const app = new Set(['http://127.0.0.1:4317'])
  it('allows no Origin and the exact app origin only', () => {
    expect(isAppOrigin(undefined, app)).toBe(true)
    expect(isAppOrigin('http://127.0.0.1:4317', app)).toBe(true)
    expect(isAppOrigin('http://127.0.0.1:5173', app)).toBe(false)
    expect(isAppOrigin('http://object-1.obj.localhost:4317', app)).toBe(false)
    expect(isAppOrigin('null', app)).toBe(false)
  })
})
