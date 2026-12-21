// "Connect your agents" (planning 17 A9, design object-306): shown once, on the installed app's first
// start. One row per agent with what connecting changes; the server writes the files (apps/cli connect).
import { Button, Dialog } from '@canvas/ui'
import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type AgentRow, api } from '../state/api.ts'
import s from './connectAgents.module.css'

const canConnect = (r: AgentRow) => r.state === 'ready' || r.state === 'replace'

/** onDone: the dialog closed, or wasn't needed, so the next first-run question can ask. */
export function ConnectAgents({ onDone }: { onDone: () => void }) {
  const [rows, setRows] = useState<AgentRow[] | null>(null)
  const [busy, setBusy] = useState<string[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .agents()
      .then((r) => (r.show ? setRows(r.agents) : onDone()))
      .catch(onDone)
  }, [onDone])

  const close = () => {
    setRows(null)
    onDone()
    void api.agentsSeen().catch(() => {})
  }
  const connect = async (ids: string[]) => {
    setBusy(ids)
    setError('')
    try {
      setRows((await api.connectAgents(ids)).agents)
      return true
    } catch (e) {
      setError(
        `Couldn't connect: ${(e as Error).message.replace(/\.+$/, '')}. Try again, or run canvas connect.`,
      )
      return false
    } finally {
      setBusy([])
    }
  }

  const ready = (rows ?? []).filter(canConnect)
  return (
    <Dialog
      open={rows !== null}
      onClose={close}
      wide
      title="Connect your agents"
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            {ready.length ? 'Skip' : 'Close'}
          </Button>
          {ready.length ? (
            <Button
              variant="primary"
              disabled={busy.length > 0}
              onClick={async () => {
                if (await connect(ready.map((r) => r.id))) close()
              }}
            >
              Connect all
            </Button>
          ) : null}
        </>
      }
    >
      <ul className={s.list}>
        {(rows ?? []).map((r) => (
          <li key={r.id} className={s.row} data-state={r.state}>
            <div className={s.text}>
              <span className={s.name}>{r.name}</span>
              <span id={`agent-${r.id}`} className={s.detail}>
                {r.detail}
              </span>
            </div>
            {canConnect(r) ? (
              <Button
                variant="secondary"
                aria-describedby={`agent-${r.id}`}
                disabled={busy.length > 0}
                onClick={() => void connect([r.id])}
              >
                {r.state === 'replace'
                  ? busy.includes(r.id)
                    ? 'Replacing…'
                    : 'Replace'
                  : busy.includes(r.id)
                    ? 'Connecting…'
                    : 'Connect'}
              </Button>
            ) : r.state === 'connected' ? (
              <span className={s.done}>
                <Check size={14} aria-hidden="true" />
                Connected
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <p className={s.error} role="status">
        {error}
      </p>
    </Dialog>
  )
}
