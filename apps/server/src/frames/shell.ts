// The desktop app (apps/desktop/main.mjs) starts this server as a child with an IPC channel. Pictures
// are taken by Electron in main: the app window with capturePage, objects in a hidden offscreen
// window. This file is the server's half of that channel. No IPC channel means plain Node: null.

import type { Shooter, ShotRequest } from './thumbs.ts'
import type { AppWindow } from './window.ts'

type Reply = {
  t: 'res'
  id: number
  ok: boolean
  data?: string
  errors?: string[]
  error?: string
  result?: unknown
  width?: number
  height?: number
}
export type ShellMessage =
  | { t: 'ready'; url: string; port: number; project?: ShellProject }
  | { t: 'req'; id: number; op: 'window' }
  | { t: 'req'; id: number; op: 'stop-objects'; pool: number }
  | { t: 'req'; id: number; op: 'full-screen'; on: boolean }
  | ({ t: 'req'; id: number; op: 'shoot' } & ShotRequest)
  | { t: 'idle' }
  | { t: 'launch-url'; url: string }

/** The repo a project server serves (planning 17), so the app can title and find its window. */
export interface ShellProject {
  id: string
  name: string
  root: string
  port: number
}

export interface Shell {
  window: AppWindow
  shooter: Shooter
  /** The server is up on `port` (not always the one asked for); `url` opens the app once, with its key. */
  ready(url: string, port: number, project?: ShellProject): void
  /** Main asked us to stop (window closed). */
  onStop(fn: () => void): void
  /** Main needs a fresh launch address: a project started with no window gets one later (planning 17). */
  onLaunch(fn: () => string): void
}

export function electronShell(): Shell | null {
  const send = process.send?.bind(process)
  if (!send || process.env.CANVAS_SHELL !== 'electron') return null
  let next = 0
  const pending = new Map<number, (r: Reply) => void>()
  const stops: (() => void)[] = []
  let launch: (() => string) | null = null
  process.on('message', (m: Reply | { t: 'stop' } | { t: 'launch' }) => {
    if (m.t === 'stop') for (const f of stops) f()
    else if (m.t === 'launch') {
      if (launch) send({ t: 'launch-url', url: launch() } satisfies ShellMessage)
    } else if (m.t === 'res') {
      pending.get(m.id)?.(m)
      pending.delete(m.id)
    }
  })
  // The channel must not keep the process alive by itself.
  process.channel?.unref()
  const ask = (
    msg:
      | { op: 'window' }
      | { op: 'stop-objects'; pool: number }
      | { op: 'full-screen'; on: boolean }
      | ({ op: 'shoot' } & ShotRequest),
    ms: number,
  ) =>
    new Promise<Reply>((resolve) => {
      const id = ++next
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve({ t: 'res', id, ok: false, error: 'timeout' })
      }, ms)
      pending.set(id, (r) => {
        clearTimeout(timer)
        resolve(r)
      })
      send({ t: 'req', id, ...msg } as ShellMessage)
    })
  return {
    window: {
      async capture() {
        const r = await ask({ op: 'window' }, 3000)
        return r.ok && r.data ? Buffer.from(r.data, 'base64') : null
      },
      close() {},
      async stopObjects(pool) {
        return (await ask({ op: 'stop-objects', pool }, 3000)).ok
      },
      async fullScreen(on) {
        return (await ask({ op: 'full-screen', on }, 3000)).ok
      },
    },
    shooter: {
      async shoot(req) {
        const r = await ask({ op: 'shoot', ...req }, 20_000)
        if (!r.ok || !r.data) throw new Error(r.error ?? 'capture failed')
        return {
          data: Buffer.from(r.data, 'base64'),
          errors: r.errors ?? [],
          result: r.result,
          ...(r.width ? { width: r.width, height: r.height } : {}),
        }
      },
      async idle() {
        send({ t: 'idle' } satisfies ShellMessage)
      },
      // Electron renders objects in a small pool of hidden windows (desktop main.mjs).
      slots: Number(process.env.CANVAS_THUMB_SLOTS ?? 3),
    },
    ready(url, port, project) {
      send({ t: 'ready', url, port, ...(project ? { project } : {}) } satisfies ShellMessage)
    },
    onLaunch(fn) {
      launch = fn
    },
    onStop(fn) {
      stops.push(fn)
    },
  }
}
