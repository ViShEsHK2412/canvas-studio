// The trust question (planning 17 B1, design object-308, decided 2026-12-22): asked once per repo,
// the first time it opens, when the repo has code that would run. "Open in safe mode" leaves a
// "Safe mode" mark in the status corner whose Trust… asks again, so the untrusted state stays
// visible. The answer lives in the registry, shared with `canvas trust`.
import { Button, Dialog } from '@canvas/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type ProjectInfo } from '../state/api.ts'
import s from './trust.module.css'

/** ready: nothing else is asking first (the Connect your agents dialog). */
export function useTrust(ready: boolean) {
  const [info, setInfo] = useState<ProjectInfo | null>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .project()
      .then(setInfo)
      .catch(() => {})
  }, [])

  const runs = info?.facts.runs.length ?? 0
  const first = !!info && !info.asked && runs > 0
  useEffect(() => {
    if (ready && first) setOpen(true)
  }, [ready, first])

  const answer = useCallback(async (trusted: boolean) => {
    setError('')
    try {
      const r = await api.setTrust(trusted)
      setInfo((i) => (i ? { ...i, ...r } : i))
      setOpen(false)
    } catch (e) {
      setError(`Couldn't save: ${(e as Error).message.replace(/\.+$/, '')}. Try again.`)
    }
  }, [])

  return {
    info,
    open,
    first,
    error,
    /** Safe mode is worth showing only when trusting would change something. */
    safe: !!info && info.asked && !info.trusted && runs > 0,
    ask: () => setOpen(true),
    close: () => setOpen(false),
    answer,
  }
}

type Trust = ReturnType<typeof useTrust>

const NOT_FOUND = 'Not found'

export function TrustDialog({ trust }: { trust: Trust }) {
  const { info, open, first, error, answer, close } = trust
  const safeRef = useRef<HTMLButtonElement>(null)
  const notNowRef = useRef<HTMLButtonElement>(null)
  // The calm answer has focus, so Enter never trusts by accident. Runs after the dialog's showModal.
  useEffect(() => {
    if (open) (first ? safeRef : notNowRef).current?.focus()
  }, [open, first])
  if (!info) return null
  const f = info.facts
  const styles = [
    ...f.styles.slice(0, 3),
    ...(f.styles.length > 3 ? [`${f.styles.length - 3}\u00a0more`] : []),
    ...(f.tailwind ? [f.tailwind] : []),
    ...(f.designMd ? ['DESIGN.md'] : []),
  ]
  const rows: [string, string, boolean][] = [
    ['Styles', styles.join(' · ') || NOT_FOUND, !styles.length],
    ['Tokens', f.tokens ?? NOT_FOUND, !f.tokens],
    ['App', f.dev ?? NOT_FOUND, !f.dev],
    [
      'Agents',
      info.agents.length ? `${info.agents.join(', ')} connected` : 'None connected',
      !info.agents.length,
    ],
  ]
  return (
    <Dialog
      open={open}
      // Escape the first time is the focused answer: safe mode. Later it just closes.
      onClose={() => (first ? void answer(false) : close())}
      wide
      title={first ? `Open ${info.name}` : `Trust ${info.name}?`}
      actions={
        first ? (
          <>
            <Button variant="ghost" onClick={() => window.close()}>
              Cancel
            </Button>
            <span className={s.grow} />
            <Button ref={safeRef} variant="secondary" onClick={() => void answer(false)}>
              Open in safe mode
            </Button>
            <Button variant="primary" onClick={() => void answer(true)}>
              Trust
            </Button>
          </>
        ) : (
          <>
            <Button ref={notNowRef} variant="ghost" onClick={close}>
              Not now
            </Button>
            <Button variant="primary" onClick={() => void answer(true)}>
              Trust
            </Button>
          </>
        )
      }
    >
      <p className={s.root} dir="ltr">
        {info.root}
      </p>
      <dl className={s.list}>
        {rows.map(([label, value, missing]) => (
          <div key={label} className={s.row}>
            <dt>{label}</dt>
            <dd data-missing={missing || undefined}>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={s.runs}>
        <h3 className={s.heading}>{first ? "Run this repo's code?" : 'Trust runs'}</h3>
        <p className={s.files}>
          {f.runs.map((r, i) => (
            <span key={r}>
              {i ? ' · ' : ''}
              <span className={s.file}>{r}</span>
            </span>
          ))}
        </p>
      </div>
      <p className={s.error} role="status">
        {error}
      </p>
    </Dialog>
  )
}

/** The status-corner mark after "Open in safe mode": what's off, and the way to turn it on. */
export function SafeMode({ trust }: { trust: Trust }) {
  if (!trust.safe || !trust.info) return null
  return (
    <span className={s.safe}>
      <span title="This repo's code doesn't run. Only its stylesheets, fonts and images are used.">
        Safe mode
      </span>
      <Button variant="ghost" aria-label={`Trust ${trust.info.name}`} onClick={trust.ask}>
        Trust…
      </Button>
    </span>
  )
}
