import { describe, expect, it } from 'vitest'
import { classifyHost, isAppOrigin } from './security.ts'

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
  it('rejects everything else', () => {
    for (const h of [
      'evil.com',
      'evil.com:4317',
      'obj.localhost:4317',
      'a.b.obj.localhost:4317',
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
