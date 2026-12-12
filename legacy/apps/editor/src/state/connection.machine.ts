/**
 * Editor ↔ server connection.
 *
 *            START                SOCKET_OPEN            WELCOME
 *   idle ───────────▶ connecting ───────────▶ syncing ───────────▶ open
 *                        │  ▲                   │                    │
 *     BOOTSTRAP_FAILED / │  │ RETRY             │ SOCKET_CLOSED      │ SOCKET_CLOSED / HEARTBEAT_LOST
 *     SOCKET_CLOSED      ▼  │                   ▼                    ▼
 *                      waiting (attempt n, backoff) ◀────────────────┘
 *
 *   FATAL (protocol mismatch) ─▶ failed     STOP ─▶ idle     ONLINE while waiting ─▶ connecting now
 */
export type ConnectionState =
  | { kind: 'idle' }
  | { kind: 'connecting'; attempt: number }
  | { kind: 'syncing'; attempt: number }
  | { kind: 'open' }
  | { kind: 'waiting'; attempt: number; delayMs: number; reason: string }
  | { kind: 'failed'; reason: string }

export type ConnectionEvent =
  | { type: 'START' }
  | { type: 'BOOTSTRAP_FAILED'; reason: string }
  | { type: 'SOCKET_OPEN' }
  | { type: 'WELCOME' }
  | { type: 'SOCKET_CLOSED'; reason: string }
  | { type: 'HEARTBEAT_LOST' }
  | { type: 'RETRY' }
  | { type: 'ONLINE' }
  | { type: 'FATAL'; reason: string }
  | { type: 'STOP' }

export function backoff(attempt: number, random = Math.random): number {
  const base = Math.min(5000, 250 * 2 ** attempt)
  return Math.round(base * (0.75 + random() * 0.5))
}

export function transition(
  state: ConnectionState,
  event: ConnectionEvent,
  random = Math.random,
): ConnectionState {
  if (event.type === 'STOP') return { kind: 'idle' }
  if (event.type === 'FATAL') return { kind: 'failed', reason: event.reason }
  const wait = (attempt: number, reason: string): ConnectionState => ({
    kind: 'waiting',
    attempt,
    delayMs: backoff(attempt, random),
    reason,
  })
  switch (state.kind) {
    case 'idle':
    case 'failed':
      return event.type === 'START' ? { kind: 'connecting', attempt: 0 } : state
    case 'connecting':
      if (event.type === 'SOCKET_OPEN') return { kind: 'syncing', attempt: state.attempt }
      if (event.type === 'BOOTSTRAP_FAILED') return wait(state.attempt + 1, event.reason)
      if (event.type === 'SOCKET_CLOSED') return wait(state.attempt + 1, event.reason)
      return state
    case 'syncing':
      if (event.type === 'WELCOME') return { kind: 'open' }
      if (event.type === 'SOCKET_CLOSED' || event.type === 'HEARTBEAT_LOST') {
        return wait(
          state.attempt + 1,
          event.type === 'SOCKET_CLOSED' ? event.reason : 'no response',
        )
      }
      return state
    case 'open':
      if (event.type === 'WELCOME') return state
      if (event.type === 'SOCKET_CLOSED') return wait(0, event.reason)
      if (event.type === 'HEARTBEAT_LOST') return wait(0, 'no response from server')
      return state
    case 'waiting':
      if (event.type === 'RETRY' || event.type === 'ONLINE')
        return { kind: 'connecting', attempt: state.attempt }
      return state
  }
}
