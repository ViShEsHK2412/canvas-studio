// The repo's dev server for live screens (planning 17 C2): polled while the app is open, faster while
// it starts so its log streams; Start, Retry and Trust and start come from the live screens' cards.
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
  /** A start is in flight: the server says "stopped" until it has spawned, which isn't news. */
  const pressed = useRef(false)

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
        if (!(pressed.current && s.state === 'stopped')) show(s)
      } catch {
        // Not a project (one workspace folder): there is no dev server to watch.
        if (!last.current) return
      }
      if (stop) return
      timer = window.setTimeout(tick, last.current?.state === 'starting' ? STARTING_MS : IDLE_MS)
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
    async (withTrust: boolean) => {
      try {
        if (withTrust) await trust()
        // At once, not at the next poll: the press is answered where it was made.
        pressed.current = true
        show({ ...(last.current ?? { state: 'starting' }), state: 'starting', log: [] })
        wake.current()
        show(await api.startDevServer())
      } catch (e) {
        notify(`Couldn't start the dev server: ${(e as Error).message.replace(/\.+$/, '')}.`)
      } finally {
        pressed.current = false
        wake.current()
      }
    },
    [show, trust, notify],
  )
}
