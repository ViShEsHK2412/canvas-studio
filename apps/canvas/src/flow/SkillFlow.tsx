// The Skill flow entry in the app chrome: a button with the step count, and the panel it opens, fed
// from GET /api/flow + /api/skills and saved with PUT /api/flow (planning 14). The server says
// `{type:'flow'}` over the socket when the file is saved or a build reports a step; the app calls
// `refresh()` then.

import { Button, type ToastItem } from '@canvas/ui'
import { Workflow } from 'lucide-react'
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, type FlowStep, type FlowTemplates } from '../state/api.ts'
import s from './flow.module.css'
import { type FlowData, SkillFlowPanel } from './SkillFlowPanel.tsx'

export interface SkillFlowHandle {
  refresh: () => void
}

export function SkillFlow({
  host,
  notify,
  ref,
}: {
  /** Where the panel goes (the app root); the button stays where it is rendered. */
  host: () => HTMLElement | null
  notify: (level: ToastItem['level'], message: string, action?: ToastItem['action']) => void
  ref?: Ref<SkillFlowHandle>
}) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<FlowData>({ state: 'loading' })
  const [templates, setTemplates] = useState<FlowTemplates | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  // A save in flight: an echo of our own write must not overwrite a newer local edit.
  const saving = useRef(0)

  const load = useCallback(() => {
    Promise.all([api.flow(), api.skills()])
      .then(([flow, { skills }]) => {
        if (saving.current) return
        setData({ state: 'ready', flow, skills })
      })
      .catch((e: Error) =>
        setData((d) => (d.state === 'ready' ? d : { state: 'error', message: e.message })),
      )
  }, [])
  useEffect(load, [load])
  const loadTemplates = () =>
    api
      .flowTemplates()
      .then(setTemplates)
      .catch((e: Error) => setTemplates({ templates: [], broken: e.message }))
  useImperativeHandle(ref, () => ({ refresh: load }), [load])

  const save = (steps: FlowStep[]) => {
    setData((d) => (d.state === 'ready' ? { ...d, flow: { ...d.flow, steps } } : d))
    saving.current++
    api
      .saveFlow(steps)
      .then((flow) =>
        setData((d) => (d.state === 'ready' && saving.current === 1 ? { ...d, flow } : d)),
      )
      .catch((e: Error) => {
        notify('error', `Couldn't save the skill flow: ${e.message}`)
        saving.current = 1
        load()
      })
      .finally(() => {
        saving.current--
      })
  }

  const asks = data.state === 'ready' ? data.flow.asks.length : 0
  const count = data.state === 'ready' ? data.flow.steps.length : null
  const run = data.state === 'ready' ? data.flow.run : null
  const unfinished = !open && !run?.live && !!run?.incomplete
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  const root = open ? host() : null

  return (
    <>
      <Button
        ref={button}
        // ds-allow restyle: 2px less padding on the icon side (DESIGN, measuring), the count in tertiary
        className={s.toggle}
        aria-expanded={open}
        onClick={() => {
          if (open) return close()
          setOpen(true)
          load()
          loadTemplates()
        }}
      >
        <Workflow size={14} aria-hidden />
        Skill flow
        {asks ? (
          <span className={`num ${s.waiting}`}>{asks} to answer</span>
        ) : unfinished ? (
          <span className={s.waiting}>Not finished</span>
        ) : (
          count !== null && <span className={`num ${s.count}`}>{count}</span>
        )}
      </Button>
      {root &&
        createPortal(
          <SkillFlowPanel
            data={data}
            onChange={save}
            loadRules={api.flowRules}
            onSkip={(ask, allow) =>
              api
                .answerSkip(ask, allow)
                .then((flow) => setData((d) => (d.state === 'ready' ? { ...d, flow } : d)))
                .catch((e: Error) => {
                  notify('error', `Couldn't answer the skip: ${e.message}`)
                  load()
                })
            }
            onHold={(rule) =>
              api
                .holdRule(rule)
                .then((flow) => setData((d) => (d.state === 'ready' ? { ...d, flow } : d)))
                .catch((e: Error) => {
                  notify('error', `Couldn't change the rule: ${e.message}`)
                  load()
                })
            }
            onRemoved={(message, before) =>
              notify('info', message, { label: 'Undo', run: () => save(before) })
            }
            templates={templates}
            onSaveTemplate={(name, steps) =>
              api.saveFlowTemplate(name, steps).then((r) => setTemplates(r))
            }
            onDeleteTemplate={(t) =>
              api
                .removeFlowTemplate(t.name)
                .then((r) => {
                  setTemplates(r)
                  notify('info', `Deleted “${t.name}”`, {
                    label: 'Undo',
                    run: () => api.saveFlowTemplate(t.name, t.steps).then(setTemplates),
                  })
                })
                .catch((e: Error) => notify('error', `Couldn't delete “${t.name}”: ${e.message}`))
            }
            onRetry={() => {
              setData({ state: 'loading' })
              load()
            }}
            onClose={close}
            onHideOthers={(on) => {
              if (data.state !== 'ready') return
              setData({ ...data, flow: { ...data.flow, hideOthers: on } })
              api
                .saveFlow(data.flow.steps, { hideOthers: on })
                .then((flow) => setData((d) => (d.state === 'ready' ? { ...d, flow } : d)))
                .catch((e: Error) => {
                  notify('error', `Couldn't change the setting: ${e.message}`)
                  load()
                })
            }}
          />,
          root,
        )}
    </>
  )
}
