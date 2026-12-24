// The repo's dev server for live screens (planning 17 C2), and each worktree's (C8b): polled while the
// app is open, faster while one starts so its log streams; Start, Retry and Trust and start come from
// the live screens' cards.
import { useCallback, useEffect, useRef } from 'react'
import type { CanvasEngine } from '../canvas/engine.ts'
import { api, type DevStatus } from './api.ts'

const IDLE_MS = 4000
const STARTING_MS = 700

export function useDevServer(
  engine: () => CanvasEngine | null,
  trusted: boolean,
  trust: () => Promise<void>,
  notify: (message: string) => void,
) {
  const last = useRef<DevStatus | null>(null)
  const trustedRef = useRef(trusted)
  trustedRef.current = trusted
  const wake = useRef<() => void>(() => {})
  /** A start is in flight ('' for the main checkout, else the worktree): the server says "stopped"
   * until it has spawned, which isn't news. */
  const pressed = useRef<string | null>(null)

  const show = useCallback(
    (s: DevStatus | null) => {
      last.current = s
      engine()?.setDev(s, trustedRef.current)
    },
    [engine],
  )

  useEffect(() => {
    let stop = false
    let timer = 0
    const tick = async () => {
      window.clearTimeout(timer)
      try {
        const s = await api.devServer()
        const p = pressed.current
        const one = p === null ? null : p ? s.worktrees?.[p] : s
        if (one?.state !== 'stopped') show(s)
      } catch {
        // Not a project (one workspace folder): there is no dev server to watch.
        if (!last.current) return
      }
      if (stop) return
      const all = [last.current, ...Object.values(last.current?.worktrees ?? {})]
      timer = window.setTimeout(
        tick,
        all.some((x) => x?.state === 'starting') ? STARTING_MS : IDLE_MS,
      )
    }
    wake.current = () => void tick()
    void tick()
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [show])

  // Trusting changes what the cards offer.
  useEffect(() => {
    if (last.current) engine()?.setDev(last.current, trusted)
  }, [trusted, engine])

  return useCallback(
    async (withTrust: boolean, worktree?: string) => {
      /** The status with this server's entry replaced. */
      const put = (one: DevStatus): DevStatus => {
        const all = last.current ?? { state: 'none' }
        return worktree
          ? { ...all, worktrees: { ...all.worktrees, [worktree]: one } }
          : { ...one, ...(all.worktrees ? { worktrees: all.worktrees } : {}) }
      }
      try {
        if (withTrust) await trust()
        // At once, not at the next poll: the press is answered where it was made.
        pressed.current = worktree ?? ''
        const before = worktree ? last.current?.worktrees?.[worktree] : last.current
        show(put({ ...(before ?? { state: 'starting' }), state: 'starting', log: [] }))
        wake.current()
        show(put(await api.startDevServer(worktree)))
      } catch (e) {
        notify(`Couldn't start the dev server: ${(e as Error).message.replace(/\.+$/, '')}.`)
      } finally {
        pressed.current = null
        wake.current()
      }
    },
    [show, trust, notify],
  )
}
