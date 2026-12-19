// THROWAWAY states workbench for the skill-flow panel (state-machine skill). Renders the real
// <SkillFlowPanel /> with fixtures per state. Delete the whole apps/canvas/flow-states/ folder when done.
import '@fontsource-variable/inter'
import '@canvas/ui/tokens.css'
import '../src/styles.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { type FlowData, SkillFlowPanel } from '../src/flow/SkillFlowPanel.tsx'
import type { FlowRun, FlowStep, FlowTemplate, FlowTemplates, SkillInfo } from '../src/state/api.ts'

const params = new URLSearchParams(location.search)
const state = params.get('__state') ?? 'last-build'
const worst = params.get('__worst') === '1'
const NOW = Date.parse('2026-12-14T12:00:00Z')
const AT = '2026-12-14T11:56:00Z'

// --- fixtures: the user's real skills and flow
const SKILLS: SkillInfo[] = [
  ['animate', 'Finds where content teleports between states and adds the smallest motion.', true],
  ['better-writing', 'Writes and reviews interface copy, from labels and errors to empty states.'],
  ['break-ui', 'Try to break a piece of UI by feeding it worst-case data.'],
  ['emil-color', 'Working with color in CSS through OKLCH.'],
  [
    'emil-product-thinking',
    'Twenty principles for deciding whether a product idea deserves to exist.',
    true,
  ],
  ['emil-surfaces', 'Shadows, borders, gradients, depth, and dark-mode surface treatment.'],
  [
    'emil-touch-and-accessibility',
    'Rules for making interfaces work on touch devices and for keyboard users.',
  ],
  ['emil-typography', 'Deep, prescriptive guidance for text on the web.'],
  ['emil-ui-polish', 'The invisible details that make interfaces feel finished.'],
  ['emil-ui-review', 'Review interface code the way a design engineer would.'],
  ['motion', 'Applies house motion for what animates, easing, durations, springs.'],
  ['restraint', 'Ships the smallest thing that does the job and deletes what nobody asked for.'],
  ['state-machine', 'Renders one component in every state it can be in.'],
  ['verify', 'Checks a change in the running app before calling it done.'],
].map(([name, description, userOnly]) => ({
  name: name as string,
  description: description as string,
  userOnly: !!userOnly,
}))

const W = worst
const REAL: FlowStep[] = [
  {
    id: 's1',
    skill: W ? 'emil-touch-and-accessibility' : 'emil-typography',
    phase: 'build',
    when: W
      ? 'the build creates or changes text styles, including fonts, sizes, line height, tracking, font features, wrapping and truncation rules for every breakpoint'
      : 'the build creates or changes text styles (fonts, sizes, line height, tracking)',
  },
  {
    id: 's2',
    skill: 'emil-color',
    phase: 'build',
    when: W ? 'colors' : 'the build sets or changes colors',
  },
  {
    id: 's3',
    skill: 'emil-surfaces',
    phase: 'build',
    when: W
      ? 'https://github.com/emilkowalski/skills/blob/main/surfaces/SKILL.md#nested-radii-and-borders'
      : 'the build adds shadows, borders, radii or layered surfaces',
  },
  {
    id: 's4',
    skill: 'break-ui',
    phase: 'after',
    when: 'the object shows text or data a real user could make long, short or empty',
    note: W
      ? 'report what breaks, then fix it, then flip the toggle through every state again including the demo data so nothing regresses'
      : 'report what breaks, then fix it',
    next: ['s6', 's7'],
  },
  {
    id: 's6',
    skill: W ? 'emil-touch-and-accessibility' : 'better-writing',
    phase: 'after',
    when: 'break-ui found copy that overflows or reads badly',
  },
  { id: 's7', skill: 'animate', phase: 'after', when: 'a fix changes layout between states' },
  {
    id: 's5',
    skill: 'emil-ui-review',
    phase: 'after',
    note: 'review the result and fix the blocking findings',
  },
]
const RUN: FlowRun = {
  at: AT,
  live: false,
  matched: Array.from({ length: 12 }, (_, i) => `s${i + 1}`),
  reports: {
    s1: { status: 'ran', reason: 'Type scale fine; balanced 2 headings' },
    s2: { status: 'skipped', reason: 'No colors changed in this build' },
    s3: { status: 'ran', reason: 'Swapped a solid border for the ring shadow' },
    s4: { status: 'ran', reason: '3 breaks with long plan names; all 3 fixed' },
    s6: { status: 'ran', reason: 'Shortened 2 labels that overflowed' },
    s7: { status: 'user_only', reason: 'Claude reminded you to run /animate' },
    s5: { status: 'ran', reason: '2 blocking findings fixed, 1 nit left' },
  },
}
const pick = (...ids: string[]) =>
  Object.fromEntries(ids.map((i) => [i, RUN.reports[i] as FlowRun['reports'][string]]))
const LONG: FlowStep[] = [
  ...REAL.slice(0, 3),
  {
    id: 's8',
    skill: 'emil-ui-polish',
    phase: 'build',
    when: 'the build adds hover, focus or pressed states',
  },
  { id: 's9', skill: 'motion', phase: 'build', when: 'anything moves' },
  { ...(REAL[3] as FlowStep), next: ['s6', 's7', 's10'] },
  { ...(REAL[4] as FlowStep), next: ['s11'] },
  { id: 's11', skill: 'restraint', phase: 'after', when: 'the copy fix added words' },
  REAL[5] as FlowStep,
  {
    id: 's10',
    skill: 'emil-touch-and-accessibility',
    phase: 'after',
    when: 'a control got smaller than 40px',
  },
  REAL[6] as FlowStep,
  { id: 's12', skill: 'verify', phase: 'after', note: 'in the app on a spare port' },
]

const ready = (
  steps: FlowStep[],
  run: FlowRun | null,
  problems: string[] = [],
  skills = SKILLS,
): FlowData => ({
  state: 'ready',
  flow: {
    steps,
    run,
    problems,
    asks: [],
    runsOn: {},
    softened: [],
    score: { turns: run ? 24 : 0, clean: 21 },
  },
  skills,
})
const FIXTURES: Record<string, () => FlowData> = {
  loading: () => ({ state: 'loading' }),
  'load-failed': () => ({ state: 'error', message: 'Failed to fetch' }),
  'no-flow': () => ready([], null),
  'never-built': () => ready(REAL, null),
  'last-build': () => ready(REAL, RUN),
  long: () =>
    ready(LONG, {
      ...RUN,
      reports: {
        ...RUN.reports,
        s8: { status: 'ran', reason: 'ok' },
        s9: { status: 'skipped', reason: 'Nothing moves' },
      },
    }),
  'one-step': () => ready([{ id: 's1', skill: 'break-ui', phase: 'after' }], null),
  'building-now': () =>
    ready(REAL, {
      at: new Date(NOW - 30_000).toISOString(),
      live: true,
      matched: RUN.matched,
      reports: pick('s1', 's2', 's3'),
    }),
  'skip-asked': () => {
    const d = ready(REAL, {
      at: new Date(NOW - 30_000).toISOString(),
      live: true,
      matched: ['s1', 's2', 's4', 's5'],
      reports: pick('s1'),
    })
    if (d.state !== 'ready') return d
    d.flow.runsOn = { s2: ['new-design', 'variants', 'edit-style'], s3: ['motion'] }
    d.flow.asks = [
      {
        turn: 'a:1',
        step: 's2',
        reason: W
          ? 'The request only renames “Wiśniewska-Kowalczyk GmbH” to “Northwind Industries Holdings” in the header, the footer and the billing dialog, so no colour, surface or border changes anywhere'
          : 'Only the heading text changes',
      },
      { turn: 'a:1', step: 's4', reason: 'One word changed' },
    ]
    return d
  },
  'not-finished': () => {
    const d = ready(REAL, {
      ...RUN,
      reports: pick('s1', 's2', 's3'),
      incomplete: [
        's4 break-ui',
        's5 emil-ui-review',
        W
          ? 'f1 object-1284 .checkout-summary > .line-item[data-kind="subscription"] .price: 3.1:1, needs 4.5:1. Darken it.'
          : 'f1 object-12 .price: 3.1:1, needs 4.5:1. Darken it.',
      ],
      tampered: ['the flow hooks were turned off during the turn'],
    })
    if (d.state === 'ready')
      d.flow.score = { turns: W ? 1284 : 24, clean: 21, edited: ['2026-12-12.jsonl:4'] }
    return d
  },
  'rules-softened': () => {
    const d = ready(REAL, RUN)
    if (d.state === 'ready')
      d.flow.softened = [
        {
          rule: 'contrast',
          reasons: W
            ? [
                'The disabled price has to look disabled, and the enabled one right beside it carries the same number in full contrast',
                'Decorative',
                'https://github.com/ViShEsHK2412/canvas-studio/blob/main/DESIGN.md#content-disabled-is-exempt',
              ]
            : ['A disabled price', 'A watermark behind the chart'],
        },
        { rule: 'no-raw-colors', reasons: ['The swatches are the data'] },
      ]
    return d
  },
  'parent-skipped': () =>
    ready(REAL, {
      ...RUN,
      reports: {
        ...pick('s1', 's2', 's3', 's5'),
        s4: { status: 'skipped', reason: 'Nothing in this build shows user data' },
      },
    }),
  'added-after-build': () => ready([...REAL, { id: 's8', skill: 'verify', phase: 'after' }], RUN),
  'unknown-skill': () =>
    ready(
      REAL.map((x) => (x.id === 's3' ? { ...x, skill: 'emil-surface' } : x)),
      RUN,
      ['Step s3: no skill called "emil-surface" in your skills folders.'],
    ),
  'user-only-step': () =>
    ready(REAL, RUN, [
      'Step s7: animate can only be run by you (/animate); Claude will remind you.',
    ]),
  'file-unreadable': () =>
    ({
      state: 'ready',
      flow: {
        steps: [],
        run: null,
        asks: [],
        runsOn: {},
        softened: [],
        score: { turns: 0, clean: 0 },
        problems: [".canvas/flow.json can't be read: Unexpected token } in JSON at position 412"],
        broken: 'Unexpected token } in JSON at position 412',
      },
      skills: SKILLS,
    }) as FlowData,
  'step-selected': () => ready(REAL, RUN),
  'picker-open': () => ready(REAL, RUN),
  'picker-no-skills': () => ready(REAL, RUN, [], []),
  templates: () => ready(REAL, RUN),
  'templates-none': () => ready(REAL, RUN),
  'templates-ask': () => ready(REAL, RUN),
  'templates-empty-flow': () => ready([], null),
}
const tpl = (name: string, skills: [string, FlowStep['phase']][]): FlowTemplate => ({
  name,
  savedAt: AT,
  steps: skills.map(([skill, phase], i) => ({ id: `s${i + 1}`, skill, phase })),
})
const TEMPLATES: FlowTemplate[] = [
  tpl(
    W
      ? 'Aleksandra’s full design-engineering pass for marketing and pricing pages'
      : 'Interface build',
    [
      ['emil-color', 'build'],
      ['emil-typography', 'build'],
      ['emil-surfaces', 'build'],
      ['better-layout', 'build'],
      ['break-ui', 'after'],
      ['emil-ui-review', 'after'],
    ],
  ),
  tpl('Quick review', [['emil-ui-review', 'after']]),
  tpl('Motion pass', [
    ['web-animation-design', 'build'],
    ['emil-animations', 'build'],
    ['debug-animation', 'after'],
  ]),
]

const GROUPS: Record<string, string[]> = {
  Data: ['loading', 'load-failed', 'no-flow', 'one-step', 'never-built', 'last-build', 'long'],
  'Last build': [
    'building-now',
    'skip-asked',
    'not-finished',
    'rules-softened',
    'parent-skipped',
    'added-after-build',
  ],
  Problems: ['unknown-skill', 'user-only-step', 'file-unreadable'],
  Editing: ['step-selected', 'picker-open', 'picker-no-skills'],
  Templates: ['templates', 'templates-none', 'templates-ask', 'templates-empty-flow'],
}
const ORDER = Object.values(GROUPS).flat()

function Workbench() {
  const [data, setData] = useState<FlowData>(() =>
    (FIXTURES[state] ?? (FIXTURES['last-build'] as () => FlowData))(),
  )
  const [toast, setToast] = useState<string | null>(null)
  const [templates, setTemplates] = useState<FlowTemplates>(() =>
    state === 'templates-none' ? { templates: [] } : { templates: TEMPLATES },
  )
  useEffect(() => {
    const t = setTimeout(() => {
      if (state === 'step-selected')
        document.querySelector<HTMLElement>('[data-step="s4"]')?.click()
      if (state.startsWith('templates'))
        document.querySelector<HTMLElement>('header [aria-label="Templates"]')?.click()
      if (state === 'templates-ask')
        setTimeout(() => document.querySelector<HTMLElement>('[title^="emil-color"]')?.click(), 100)
      if (state === 'picker-open' || state === 'picker-no-skills')
        document.querySelector<HTMLElement>('[aria-label="Add a step after building"]')?.click()
    }, 300)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="fs-frame">
      <SkillFlowPanel
        data={data}
        now={NOW}
        onChange={(steps) =>
          setData((d) => (d.state === 'ready' ? { ...d, flow: { ...d.flow, steps } } : d))
        }
        loadRules={async (step) => {
          const week = { ran: W ? 1284 : 9, skipped: 2, fixed: 4, waived: 1, made: 12, kept: 7 }
          if (step === 's1') return { file: '', rules: [], week }
          if (step === 's2') throw new Error('Failed to fetch')
          return {
            file: '',
            week,
            rules: Array.from({ length: 22 }, (_, i) => ({
              id: `r${i}`,
              kind: 'never' as const,
              line: 30 + i * 3,
              text:
                i % 4
                  ? 'A badge on every row → No badge'
                  : 'transition: all → List exact properties',
              ...(i % 4 ? {} : { check: 'lint:transition-all' }),
            })),
          }
        }}
        onSkip={(ask, allow) => {
          setToast(`${allow ? 'Allowed' : 'Refused'} the skip of ${ask.step}`)
          setData((d) =>
            d.state === 'ready'
              ? { ...d, flow: { ...d.flow, asks: d.flow.asks.filter((a) => a !== ask) } }
              : d,
          )
        }}
        onHold={(rule) =>
          setData((d) =>
            d.state === 'ready'
              ? {
                  ...d,
                  flow: { ...d.flow, softened: d.flow.softened?.filter((x) => x.rule !== rule) },
                }
              : d,
          )
        }
        onRemoved={(m) => setToast(m)}
        templates={templates}
        onSaveTemplate={async (name, steps) => {
          if (name.toLowerCase() === 'fail') throw new Error('Keep the name under 60 characters')
          setTemplates((l) => ({
            templates: [
              ...l.templates.filter((x) => x.name.toLowerCase() !== name.toLowerCase()),
              { name, steps, savedAt: '' },
            ].sort((a, b) => a.name.localeCompare(b.name)),
          }))
        }}
        onDeleteTemplate={(t) => {
          setTemplates((l) => ({ templates: l.templates.filter((x) => x !== t) }))
          setToast(`Deleted “${t.name}”`)
        }}
        onRetry={() => setData({ state: 'loading' })}
        onClose={() => setToast('Closed')}
      />
      {toast && <p className="fs-toast">{toast} (host toast)</p>}
    </div>
  )
}

// --- switcher: deliberately outside the design system
const css = document.createElement('style')
css.textContent = `
body{margin:0;background:#2b2b2b;font-family:system-ui,sans-serif}
.fs-page{display:flex;gap:16px;padding:16px;align-items:flex-start}
.fs-nav{position:sticky;top:16px;width:200px;flex:none;max-height:calc(100vh - 32px);overflow:auto;padding:6px;background:#1c1c1c;color:#ddd;font:13px/1.4 system-ui,sans-serif}
.fs-nav b{display:flex;gap:6px;align-items:center;margin:10px 6px 4px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#999}
.fs-nav a{display:block;padding:4px 8px;color:#ddd;text-decoration:none}
.fs-nav a[aria-current]{background:#fff;color:#000}
.fs-nav .fs-worst{margin-top:12px;border-top:1px solid #444;padding-top:8px}
.fs-frame{position:relative;width:1000px;height:860px;flex:none;background:var(--surface-canvas);overflow:hidden;--panel-w:0px}
.fs-frame > section{top:16px}
.fs-toast{position:absolute;left:16px;bottom:16px;margin:0;padding:6px 10px;background:#ffd;color:#000;font:12px system-ui}
`
document.head.append(css)
const href = (s: string, w = worst) => `?__state=${s}${w ? '&__worst=1' : ''}`
function Page() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return
      const i = ORDER.indexOf(state)
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight')
        location.search = href(ORDER[(i + 1) % ORDER.length] as string)
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft')
        location.search = href(ORDER[(i - 1 + ORDER.length) % ORDER.length] as string)
      if (e.key === 'h' || e.key === 'H')
        document.querySelector('.fs-nav')?.toggleAttribute('hidden')
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="fs-page">
      <nav className="fs-nav" aria-label="States">
        {Object.entries(GROUPS).map(([g, list]) => (
          // biome-ignore lint/a11y/useSemanticElements: throwaway switcher
          <div key={g} role="group" aria-label={g}>
            <b>↳ {g}</b>
            {list.map((x) => (
              <a key={x} href={href(x)} aria-current={x === state || undefined}>
                {x}
              </a>
            ))}
          </div>
        ))}
        <a className="fs-worst" href={href(state, !worst)}>
          {worst ? '☑' : '☐'} worst-case data
        </a>
      </nav>
      <Workbench />
    </div>
  )
}
createRoot(document.getElementById('root') as HTMLElement).render(<Page />)
