import { PROTOCOL_VERSION, ServerMessage, WS_SUBPROTOCOL } from '@canvas/schema'
import { type ConnectionEvent, type ConnectionState, transition } from './connection.machine.ts'
import type { DocStore } from './docStore.ts'

export class CommandFailed extends Error {
  override name = 'CommandFailed'
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const REQUEST_TIMEOUT_MS = 10_000
const PING_EVERY_MS = 15_000
const PONG_DEADLINE_MS = 10_000

export type Notice = { level: 'info' | 'warning' | 'error'; message: string }

/**
 * Drives the connection state machine: bootstrap (token) → WebSocket → welcome snapshot → live
 * patches. Reconnects with backoff, resyncs on revision gaps, fails pending requests on close.
 */
export class Connection {
  state: ConnectionState = { kind: 'idle' }
  /** The session token from the last bootstrap (HTTP calls such as image uploads send it). */
  token: string | null = null
  private ws: WebSocket | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private readonly pending = new Map<string, Pending>()
  private readonly listeners = new Set<() => void>()
  private nextId = 0
  private readonly store: DocStore
  private readonly onNotice: (notice: Notice) => void

  constructor(store: DocStore, onNotice: (notice: Notice) => void) {
    this.store = store
    this.onNotice = onNotice
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = () => this.state

  private send(event: ConnectionEvent): void {
    const previous = this.state
    this.state = transition(this.state, event)
    if (this.state === previous) return
    for (const l of this.listeners) l()
    this.enter(previous)
  }

  private enter(previous: ConnectionState): void {
    const s = this.state
    if (s.kind === 'connecting' && previous.kind !== 'connecting') void this.open()
    if (s.kind === 'waiting') {
      this.teardown()
      this.retryTimer = setTimeout(() => this.send({ type: 'RETRY' }), s.delayMs)
    }
    if (s.kind === 'idle' || s.kind === 'failed') this.teardown()
    if (s.kind === 'open') this.startHeartbeat()
  }

  start(): void {
    window.addEventListener('online', this.handleOnline)
    this.send({ type: 'START' })
  }

  stop(): void {
    window.removeEventListener('online', this.handleOnline)
    this.send({ type: 'STOP' })
  }

  private handleOnline = () => this.send({ type: 'ONLINE' })

  private async open(): Promise<void> {
    let token: string
    try {
      const response = await fetch('/api/bootstrap', { cache: 'no-store' })
      if (!response.ok) throw new Error(`server answered ${response.status}`)
      const body = (await response.json()) as { token: string; protocol: number }
      if (body.protocol !== PROTOCOL_VERSION) {
        this.send({
          type: 'FATAL',
          reason: 'The server runs a different version. Restart the dev server and reload.',
        })
        return
      }
      token = body.token
      this.token = token
    } catch (error) {
      this.send({
        type: 'BOOTSTRAP_FAILED',
        reason: (error as Error).message || 'server unreachable',
      })
      return
    }
    if (this.state.kind !== 'connecting') return
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${scheme}://${location.host}/ws`, [WS_SUBPROTOCOL, `auth.${token}`])
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION }))
      this.send({ type: 'SOCKET_OPEN' })
    }
    ws.onmessage = (event) => {
      if (this.ws === ws) this.receive(event.data)
    }
    ws.onclose = (event) => {
      if (this.ws !== ws) return
      this.ws = null
      this.failPending('connection lost')
      if (event.code === 4000) {
        this.send({ type: 'FATAL', reason: 'Protocol version mismatch. Reload the page.' })
      } else {
        this.send({ type: 'SOCKET_CLOSED', reason: event.reason || 'connection closed' })
      }
    }
  }

  private receive(data: unknown): void {
    if (typeof data !== 'string') return
    let message: ServerMessage
    try {
      const parsed = ServerMessage.safeParse(JSON.parse(data))
      if (!parsed.success) throw new Error(parsed.error.message)
      message = parsed.data
    } catch (error) {
      // Never swallow silently: a message we can't read means editor and server disagree.
      console.error('[canvas] unreadable server message', error, data.slice(0, 500))
      if (this.state.kind === 'syncing') {
        this.send({
          type: 'FATAL',
          reason: 'The server sent data this editor cannot read. Reload the page.',
        })
      } else {
        this.onNotice({
          level: 'warning',
          message: 'Ignored a message from the server this editor cannot read.',
        })
      }
      return
    }
    switch (message.t) {
      case 'welcome':
        try {
          this.store.reset(message)
        } catch (error) {
          console.error('[canvas] invalid document from server', error)
          this.send({
            type: 'FATAL',
            reason: `The project could not be shown: ${(error as Error).message}`,
          })
          return
        }
        this.send({ type: 'WELCOME' })
        return
      case 'patch':
        if (!this.store.apply(message)) this.ws?.send(JSON.stringify({ t: 'resync' }))
        return
      case 'result': {
        const pending = this.pending.get(message.id)
        if (!pending) return
        clearTimeout(pending.timer)
        this.pending.delete(message.id)
        if (message.ok) pending.resolve(message.value)
        else {
          const error = message.error ?? { code: 'internal', message: 'unknown error' }
          pending.reject(new CommandFailed(error.code, error.message))
        }
        return
      }
      case 'notice':
        this.onNotice({ level: message.level, message: message.message })
        return
      case 'pong':
        if (this.pongTimer) clearTimeout(this.pongTimer)
        this.pongTimer = null
    }
  }

  /** Run a registry command on the server. Rejects with CommandFailed or a connection error. */
  run<T = unknown>(command: string, input: unknown = {}, baseRev?: number): Promise<T> {
    const ws = this.ws
    if (!ws || this.state.kind !== 'open')
      return Promise.reject(new CommandFailed('offline', 'Not connected to the server'))
    const id = `r${++this.nextId}`
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new CommandFailed('timeout', 'The server did not answer in time'))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      ws.send(
        JSON.stringify({
          t: 'cmd',
          id,
          command,
          input,
          ...(baseRev === undefined ? {} : { baseRev }),
        }),
      )
    })
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.pingTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
      this.ws.send(JSON.stringify({ t: 'ping' }))
      this.pongTimer ??= setTimeout(() => this.send({ type: 'HEARTBEAT_LOST' }), PONG_DEADLINE_MS)
    }, PING_EVERY_MS)
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) clearInterval(this.pingTimer)
    if (this.pongTimer) clearTimeout(this.pongTimer)
    this.pingTimer = null
    this.pongTimer = null
  }

  private failPending(reason: string): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(new CommandFailed('offline', reason))
      this.pending.delete(id)
    }
  }

  private teardown(): void {
    this.stopHeartbeat()
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    const ws = this.ws
    this.ws = null
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000)
    this.failPending('connection closed')
  }
}
