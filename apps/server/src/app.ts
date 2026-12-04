import { randomBytes } from 'node:crypto'
import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import { type CommandContext, CommandError, type CommandRegistry } from '@canvas/commands'
import { ConflictError, type Engine, OpError } from '@canvas/ops'
import {
  ASSET_MAX_BYTES,
  ClientMessage,
  type HistoryState,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  type ServerMessage,
  WS_SUBPROTOCOL,
} from '@canvas/schema'
import { Hono } from 'hono'
import type { Logger } from 'pino'
import { type WebSocket, WebSocketServer } from 'ws'
import { AssetStore, contentTypeOf } from './assets.ts'
import { isAllowedOrigin, isLocalHost, tokenFromProtocols, tokensMatch } from './security.ts'

export interface AppOptions {
  engine: Engine
  registry: CommandRegistry
  token: string
  project: { name: string; path: string }
  log: Logger
}

/** Above this many queued bytes a client is too slow to keep up; drop it so it reconnects and resyncs. */
const MAX_BUFFERED = 16 * 1024 * 1024

/** 64 random bits as lowercase hex: a valid NodeId, unique, and safe as a file name everywhere. */
export const newId = () => randomBytes(8).toString('hex')

export function historyState(engine: Engine): HistoryState {
  return {
    canUndo: engine.canUndo,
    canRedo: engine.canRedo,
    undoLabel: engine.undoLabel(),
    redoLabel: engine.redoLabel(),
  }
}

export function errorInfo(error: unknown): { code: string; message: string } {
  if (error instanceof ConflictError) return { code: 'conflict', message: error.message }
  if (error instanceof OpError) return { code: error.code, message: error.message }
  if (error instanceof CommandError) return { code: error.code, message: error.message }
  return { code: 'internal', message: 'internal error' }
}

export function createApp(options: AppOptions) {
  const { engine, registry, token, project, log } = options
  const app = new Hono()

  app.use('*', async (c, next) => {
    if (!isLocalHost(c.req.header('host')) || !isAllowedOrigin(c.req.header('origin'))) {
      return c.json({ error: 'forbidden' }, 403)
    }
    const length = Number(c.req.header('content-length') ?? 0)
    const limit = c.req.path === '/api/assets' ? ASSET_MAX_BYTES : MAX_MESSAGE_BYTES
    if (length > limit) return c.json({ error: 'too large' }, 413)
    await next()
  })

  app.get('/api/health', (c) => c.json({ ok: true, rev: engine.rev }))

  // Images (PLAN 2f). Uploads need the session token; reads are by content hash.
  const assets = new AssetStore(project.path)
  app.post('/api/assets', async (c) => {
    if (!tokensMatch(token, c.req.header('x-canvas-token')))
      return c.json({ error: 'forbidden' }, 403)
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    try {
      return c.json({ src: await assets.put(bytes) })
    } catch (error) {
      const reason = error instanceof Error ? error.message : ''
      if (reason === 'empty') return c.json({ error: 'empty' }, 400)
      if (reason === 'size') return c.json({ error: 'too large' }, 413)
      if (reason === 'format') return c.json({ error: 'unsupported image' }, 415)
      log.error({ err: error }, 'asset write failed')
      return c.json({ error: 'internal' }, 500)
    }
  })
  app.get('/assets/:name', async (c) => {
    const name = c.req.param('name')
    const bytes = await assets.get(name)
    if (!bytes) return c.json({ error: 'not found' }, 404)
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      'content-type': contentTypeOf(name),
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    })
  })

  // Browsers on this machine fetch the token here. Cross-site pages are blocked by the Origin
  // check above and can't read the response anyway (no CORS headers).
  app.get('/api/bootstrap', (c) => {
    if (c.req.header('sec-fetch-site') === 'cross-site') return c.json({ error: 'forbidden' }, 403)
    c.header('cache-control', 'no-store')
    return c.json({ token, protocol: PROTOCOL_VERSION, project })
  })

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    handleProtocols: (protocols) => (protocols.has(WS_SUBPROTOCOL) ? WS_SUBPROTOCOL : false),
  })
  const clients = new Map<WebSocket, { sessionId: string }>()

  const send = (ws: WebSocket, message: ServerMessage) => {
    if (ws.readyState !== ws.OPEN) return
    if (ws.bufferedAmount > MAX_BUFFERED) {
      ws.terminate()
      return
    }
    ws.send(JSON.stringify(message))
  }

  const broadcast = (message: ServerMessage) => {
    const data = JSON.stringify(message)
    for (const ws of clients.keys()) {
      if (ws.readyState !== ws.OPEN) continue
      if (ws.bufferedAmount > MAX_BUFFERED) ws.terminate()
      else ws.send(data)
    }
  }

  const welcome = (ws: WebSocket, sessionId: string) =>
    send(ws, {
      t: 'welcome',
      v: PROTOCOL_VERSION,
      sessionId,
      project,
      rev: engine.rev,
      rootIds: [...engine.doc.rootIds],
      nodes: [...engine.doc.nodes.values()],
      history: historyState(engine),
    })

  const unsubscribe = engine.onCommit(({ tx }) => {
    broadcast({
      t: 'patch',
      rev: tx.rev,
      txId: tx.id,
      author: tx.author,
      label: tx.label,
      ops: tx.ops,
      history: historyState(engine),
    })
  })

  wss.on('connection', (ws) => {
    const sessionId = newId()
    clients.set(ws, { sessionId })
    log.info({ sessionId }, 'client connected')
    welcome(ws, sessionId)

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        ws.close(1003, 'binary not supported')
        return
      }
      let message: ClientMessage
      let raw: unknown
      try {
        raw = JSON.parse(data.toString())
        const parsed = ClientMessage.safeParse(raw)
        if (!parsed.success) throw new Error('bad message')
        message = parsed.data
      } catch {
        // If the message carried a request id, answer it so the caller doesn't wait for a timeout.
        const id = (raw as { id?: unknown } | undefined)?.id
        if (typeof id === 'string' && id.length > 0 && id.length <= 64) {
          send(ws, {
            t: 'result',
            id,
            ok: false,
            error: { code: 'invalid_input', message: 'malformed request' },
          })
          return
        }
        send(ws, { t: 'notice', level: 'error', message: 'malformed message ignored' })
        return
      }
      switch (message.t) {
        case 'hello':
          if (message.v !== PROTOCOL_VERSION) ws.close(4000, 'protocol version mismatch')
          return
        case 'ping':
          send(ws, { t: 'pong' })
          return
        case 'resync':
          welcome(ws, sessionId)
          return
        case 'cmd': {
          const ctx: CommandContext = {
            engine,
            author: 'user',
            newId,
            ...(message.baseRev === undefined ? {} : { baseRev: message.baseRev }),
          }
          try {
            const value = registry.execute(message.command, message.input, ctx)
            send(ws, { t: 'result', id: message.id, ok: true, value: value ?? null })
          } catch (error) {
            const info = errorInfo(error)
            if (info.code === 'internal')
              log.error({ err: error, command: message.command }, 'command failed')
            send(ws, { t: 'result', id: message.id, ok: false, error: info })
          }
        }
      }
    })

    ws.on('close', () => {
      clients.delete(ws)
      log.info({ sessionId }, 'client disconnected')
    })
    ws.on('error', (error) => log.warn({ err: error, sessionId }, 'socket error'))
  })

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const reject = (status: number, text: string) => {
      socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      socket.destroy()
    }
    const path = (req.url ?? '').split('?')[0]
    if (path !== '/ws') return reject(404, 'Not Found')
    if (!isLocalHost(req.headers.host) || !isAllowedOrigin(req.headers.origin))
      return reject(403, 'Forbidden')
    const provided = tokenFromProtocols(req.headers['sec-websocket-protocol'])
    if (!tokensMatch(token, provided)) return reject(401, 'Unauthorized')
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  }

  return {
    app,
    attach(server: Server) {
      server.on('upgrade', handleUpgrade)
    },
    notify(level: 'info' | 'warning' | 'error', message: string) {
      broadcast({ t: 'notice', level, message })
    },
    clientCount: () => clients.size,
    close() {
      unsubscribe()
      for (const ws of clients.keys()) ws.close(1001, 'server shutting down')
      wss.close()
    },
  }
}
