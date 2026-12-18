// The comments Stop hook keeps waiting through long idle (plan 23 step 1): long-poll windows stay
// under undici's 300 s headersTimeout, and dropped connections are retried, not taken as "no server".
import { spawn } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const hook = resolve(import.meta.dirname, '../../../scripts/comments-hook.mjs')

type Handler = (req: IncomingMessage, res: ServerResponse, n: number) => void
let close: (() => void) | undefined

async function fake(handler: Handler) {
  let n = 0
  const timeouts: number[] = []
  const srv = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/api/hook/wait') timeouts.push(Number(url.searchParams.get('timeout')))
    handler(req, res, n++)
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  close = () => {
    srv.closeAllConnections()
    srv.close()
  }
  return { port: (srv.address() as AddressInfo).port, timeouts }
}

const send = (res: ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const runHook = (port: number, env: Record<string, string> = {}) =>
  new Promise<{ code: number | null; err: string; ms: number }>((ok) => {
    const start = Date.now()
    const p = spawn(process.execPath, [hook, 'wait'], {
      env: { ...process.env, CANVAS_PORT: String(port), ...env },
    })
    let err = ''
    p.stderr.on('data', (d) => (err += d))
    p.stdin.end('{"hook_event_name":"Stop"}')
    p.on('close', (code) => ok({ code, err, ms: Date.now() - start }))
  })

afterEach(() => {
  close?.()
  close = undefined
})

describe('comments hook: wait', () => {
  it('exits 0 at once when the canvas server was never reachable', async () => {
    const { port } = await fake(() => {})
    close?.()
    const r = await runHook(port)
    expect(r.code).toBe(0)
    expect(r.ms).toBeLessThan(5000)
  })

  it('polls in windows under 300 s and wakes when a batch arrives', async () => {
    const { port, timeouts } = await fake((_req, res, n) =>
      n < 3 ? send(res, {}) : send(res, { text: 'Call get_comments' }),
    )
    const r = await runHook(port)
    expect(r.code).toBe(2)
    expect(r.err).toContain('get_comments')
    expect(timeouts.length).toBe(4)
    for (const t of timeouts) expect(t).toBeLessThanOrEqual(240_000)
  })

  it('keeps waiting through a dropped connection or a server error', async () => {
    const { port } = await fake((req, res, n) => {
      if (n === 0) send(res, {})
      else if (n === 1) req.socket.destroy()
      else if (n === 2) send(res, { error: 'busy' }, 503)
      else send(res, { text: 'Call get_comments' })
    })
    const r = await runHook(port)
    expect(r.code).toBe(2)
  }, 15_000)

  it('stops on a refusal or when a newer hook replaces it', async () => {
    const refused = await fake((_req, res) => send(res, { error: 'forbidden' }, 403))
    expect((await runHook(refused.port)).code).toBe(0)
    close?.()
    const replaced = await fake((_req, res) => send(res, { replaced: true }))
    expect((await runHook(replaced.port)).code).toBe(0)
  })

  it('stops at its deadline', async () => {
    const { port } = await fake((_req, res) => setTimeout(() => send(res, {}), 200))
    const r = await runHook(port, { CANVAS_HOOK_WAIT_MS: '1500' })
    expect(r.code).toBe(0)
    expect(r.ms).toBeLessThan(5000)
  })

  // The real failure from 2026-12-16: a server that holds headers for the whole window. Before the
  // fix the hook asked for 600 s windows and fetch died at 300 s. About 4 minutes: SLOW_TESTS=1.
  it.skipIf(!process.env.SLOW_TESTS)(
    'survives a full long-poll window with no headers (real undici timeout)',
    async () => {
      const { port } = await fake((req, res, n) => {
        if (n > 0) return send(res, { text: 'Call get_comments' })
        const ms = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('timeout'))
        setTimeout(() => send(res, {}), ms)
      })
      const r = await runHook(port)
      expect(r.code).toBe(2)
    },
    400_000,
  )
})
