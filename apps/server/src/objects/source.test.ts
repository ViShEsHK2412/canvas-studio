import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileSource, lineSegments, originalPosition, sourceOf } from './source.ts'

// "AAAA;AACA,UAAU" → line 0: col 0 → src 0 line 0 col 0; line 1: col 0 → line 1 col 0, col 10 → line 1 col 10.
const MAP = { version: 3, sources: ['/src/App.tsx'], mappings: 'AAAA;AACA,UAAU' }

describe('source maps', () => {
  it('decodes segments and finds the original position', () => {
    expect(lineSegments(MAP.mappings, 1)).toEqual([
      [0, 0, 1, 0],
      [10, 0, 1, 10],
    ])
    expect(originalPosition(MAP, 2, 12)).toEqual({ source: '/src/App.tsx', line: 2, column: 11 })
    expect(originalPosition(MAP, 2, 3)).toEqual({ source: '/src/App.tsx', line: 2, column: 1 })
    expect(originalPosition(MAP, 9, 1)).toBeNull()
  })
})

describe('sourceOf: a frame on a live screen → a repo file', () => {
  let root: string
  let dev: Server
  let base: string
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'canvas-source-'))
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'App.tsx'), 'export const App = () => <b/>\n')
    writeFileSync(join(root, 'src', 'plain.js'), 'export {}\n')
    const inline = Buffer.from(JSON.stringify(MAP)).toString('base64')
    const lib = Buffer.from(
      JSON.stringify({ ...MAP, sources: ['/node_modules/ui/Button.tsx'] }),
    ).toString('base64')
    dev = createServer((req, res) => {
      if (req.url?.startsWith('/src/App.tsx'))
        return res.end(`a\nb\n//# sourceMappingURL=data:application/json;base64,${inline}\n`)
      if (req.url === '/src/plain.js') return res.end('export {}\n')
      if (req.url === '/node_modules/ui/Button.js')
        return res.end(`a\nb\n//# sourceMappingURL=data:application/json;base64,${lib}`)
      res.statusCode = 404
      res.end()
    })
    await new Promise<void>((r) => dev.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(dev.address() as AddressInfo).port}`
  })
  afterAll(() => {
    dev.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('maps through the dev server, whatever origin the page had', async () => {
    const url = 'http://object-001.h2.localhost:4336/src/App.tsx?t=123'
    expect(await sourceOf({ url, line: 2, column: 12 }, base, root)).toBe('src/App.tsx:2:11')
  })
  it('a file served as is keeps its own line', async () => {
    const url = 'http://x.localhost/src/plain.js'
    expect(await sourceOf({ url, line: 1, column: 3 }, base, root)).toBe('src/plain.js:1:3')
  })
  it('never points into packages or outside the repo', async () => {
    const lib = 'http://x.localhost/node_modules/ui/Button.js'
    expect(await sourceOf({ url: lib, line: 2, column: 1 }, base, root)).toBeNull()
    expect(
      await sourceOf({ url: 'webpack-internal:///./a.js', line: 1, column: 1 }, base, root),
    ).toBeNull()
    expect(
      await sourceOf({ url: 'http://x.localhost/missing.js', line: 1, column: 1 }, base, root),
    ).toBeNull()
  })
  it('React 18 _debugSource: a repo file, never one outside', () => {
    expect(fileSource(join(root, 'src', 'App.tsx'), { line: 1, column: 20 }, root)).toBe(
      'src/App.tsx:1:20',
    )
    expect(fileSource(join(root, '..', 'elsewhere.tsx'), { line: 1, column: 1 }, root)).toBeNull()
  })
})
