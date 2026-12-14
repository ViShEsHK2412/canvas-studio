// The skill-flow templates menu (planning 14): save the flow under a name, use a saved one here.
// Templates live in the user's folder, so every workspace sees the same list. A flow that already
// has steps asks first: replace it (the host offers Undo) or add the template's steps after its own.

import { Button, IconButton } from '@canvas/ui'
import { BookmarkPlus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { FlowStep, FlowTemplate, FlowTemplates } from '../state/api.ts'
import s from './flow.module.css'

const MAX_NAME = 60
const count = (n: number) => `${n} ${n === 1 ? 'step' : 'steps'}`

export function TemplateMenu({
  list,
  steps,
  onSave,
  onUse,
  onDelete,
}: {
  /** null while loading. */
  list: FlowTemplates | null
  steps: FlowStep[]
  /** Rejects with the reason when the server refuses; the menu shows it. */
  onSave: (name: string) => Promise<void>
  onUse: (t: FlowTemplate, how: 'replace' | 'add') => void
  onDelete: (t: FlowTemplate) => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState<FlowTemplate | null>(null)
  const templates = list?.templates ?? []
  const n = name.trim()
  const taken = templates.some((t) => t.name.toLowerCase() === n.toLowerCase())

  if (asking)
    return (
      <div className={s.picker}>
        <div className={s.tplAsk}>
          <p className={s.tplAskTitle}>Use “{asking.name}”</p>
          <p className={s.tplAskText}>
            This flow has {count(steps.length)}. Replace them, or add the template’s{' '}
            {count(asking.steps.length)} after them.
          </p>
          <div className={s.tplActions}>
            <Button variant="ghost" onClick={() => setAsking(null)}>
              Back
            </Button>
            <Button variant="secondary" onClick={() => onUse(asking, 'replace')}>
              Replace flow
            </Button>
            <Button variant="primary" data-autofocus onClick={() => onUse(asking, 'add')}>
              Add to flow
            </Button>
          </div>
        </div>
      </div>
    )

  const save = () => {
    if (!n || saving) return
    setSaving(true)
    setError(null)
    onSave(n)
      .then(() => setName(''))
      .catch((e: Error) => setError(e.message))
      .finally(() => setSaving(false))
  }

  return (
    <div className={s.picker}>
      <form
        className={s.search}
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <BookmarkPlus size={14} aria-hidden />
        <input
          className={s.searchInput}
          aria-label="Template name"
          placeholder={steps.length ? 'Name this flow to save it' : 'Add steps to save this flow'}
          disabled={!steps.length}
          maxLength={MAX_NAME}
          autoComplete="off"
          spellCheck={false}
          value={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'tpl-error' : undefined}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
        />
        {n && (
          <button type="submit" className={s.tplSave} disabled={saving}>
            {taken ? 'Replace' : 'Save'}
          </button>
        )}
      </form>
      {error && (
        <p id="tpl-error" className={s.tplError} role="alert">
          {error}
        </p>
      )}
      {list?.broken ? (
        <p className={s.noMatch} role="alert">
          Your templates file can’t be read: {list.broken}
        </p>
      ) : !list ? (
        <p className={s.noMatch} role="status">
          Reading your templates…
        </p>
      ) : templates.length === 0 ? (
        <p className={s.noMatch}>No templates yet. A saved template works in every workspace.</p>
      ) : (
        <ul className={s.options} aria-label="Saved templates">
          {templates.map((t) => (
            <li key={t.name} className={s.tplRow}>
              <button
                type="button"
                className={s.tplUse}
                title={t.steps.map((x) => x.skill).join(', ')}
                onClick={() => (steps.length ? setAsking(t) : onUse(t, 'replace'))}
              >
                <span className={s.tplName}>{t.name}</span>
                <span className={s.optTag}>{count(t.steps.length)}</span>
              </button>
              <IconButton label={`Delete ${t.name}`} size="small" onClick={() => onDelete(t)}>
                <Trash2 size={14} aria-hidden />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
