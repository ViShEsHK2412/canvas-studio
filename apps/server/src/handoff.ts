// "Use this one" (planning 17 C7): the picked variant goes to the agent as a handoff file in
// .canvas/handoffs/, and once it is built the live screen is measured against the design.
// The page script reads the text-bearing elements of a page; the two lists are matched by text.

export interface Difference {
  /** What differs, e.g. "Row gap" or "Save button height". */
  name: string
  design: string
  built: string
  /** Where on the built page, e.g. ".rows" or "button.save". */
  where: string
}

export type HandoffCheck =
  | { at: string; built: string; differences: Difference[] }
  | { at: string; error: string }

export interface Handoff {
  /** The file the agent reads, relative to the workspace's .canvas folder. */
  file: string
  /** The app route it builds into, when known. */
  route?: string
  /** A follow-up: the differences it fixes. */
  fixes?: Difference[]
  check?: HandoffCheck
}

export interface HandoffInput {
  id: string
  object: { id: string; name: string; files: Record<string, string> }
  round: { name: string; prompt?: string; must?: string[]; branch?: string; worktree?: string }
  route?: string
  /** Comments on the object the agent has not finished. */
  open: string[]
  components: { name: string; path: string }[]
  tokens: { source: string; names: string[] } | undefined
  fixes?: Difference[]
}

const MAX_FILE = 60_000
const fence = (lang: string, text: string) => {
  const t = text.length > MAX_FILE ? `${text.slice(0, MAX_FILE)}\n/* … cut */` : text
  const ticks = t.includes('```') ? '````' : '```'
  return `${ticks}${lang}\n${t.trimEnd()}\n${ticks}`
}

export function handoffMarkdown(h: HandoffInput): string {
  const o = h.object
  const out: string[] = [
    `# Build ${o.name} (${o.id})`,
    '',
    `The user picked this design on the canvas. Build it into this repo with its own components and tokens, in this session. ${
      h.route
        ? `It belongs on the route ${h.route}.`
        : 'No route is known: put it where the round brief points, and name the route when you resolve.'
    }`,
    '',
    ...(h.round.worktree
      ? [
          `This round was designed from the worktree ${h.round.worktree}${
            h.round.branch ? ` (branch ${h.round.branch})` : ''
          }: build it there, not in the main checkout.`,
          '',
        ]
      : h.round.branch
        ? [`This round was designed on the branch ${h.round.branch}.`, '']
        : []),
    `When it is built, resolve ${h.id} through the canvas comments tool${
      h.route ? '' : ' with route set to where it can be seen'
    }. The canvas then opens the route next to the design and lists what differs.`,
  ]
  if (h.fixes?.length)
    out.push(
      '',
      '## Fix these differences',
      '',
      'It was built already. These are where the built page differs from the design:',
      '',
      ...h.fixes.map(
        (d) => `- ${d.name}: ${d.built} on the page, ${d.design} in the design (${d.where})`,
      ),
    )
  out.push('', '## Round', '', `${h.round.name}${h.round.prompt ? `: ${h.round.prompt}` : ''}`)
  if (h.round.must?.length) out.push('', 'It must have:', ...h.round.must.map((m) => `- ${m}`))
  if (h.open.length) out.push('', '## Open comments on it', '', ...h.open.map((t) => `- ${t}`))
  if (h.components.length)
    out.push(
      '',
      '## Repo components',
      '',
      'Use these before writing new ones:',
      '',
      ...h.components.map((c) => `- ${c.name}: ${c.path}`),
    )
  if (h.tokens?.names.length)
    out.push('', `## Tokens (${h.tokens.source})`, '', h.tokens.names.join(', '))
  out.push(
    '',
    '## The design',
    '',
    'Its source is a reference for layout, sizes and copy, not code to paste.',
  )
  for (const [path, text] of Object.entries(o.files))
    out.push('', `### ${path}`, '', fence(path.split('.').pop() ?? '', text))
  return `${out.join('\n')}\n`
}

/** One element on a page that carries text, as the check compares it. */
export interface Fact {
  text: string
  where: string
  /** Button, link, input or an element with a role: its height counts. */
  control: boolean
  fontSize: number
  fontWeight: number
  height: number
  /** A control's padding, top and bottom then left and right. */
  padY?: number
  padX?: number
  /** The flex or grid parent's gap, when it has one. */
  gap?: number
  gapWhere?: string
}

/** Runs in the page; returns Fact[]. */
export function factsScript() {
  return `(() => {
  const name = (el) => {
    const c = [...el.classList].find((x) => /^[a-z][\\w-]*$/i.test(x))
    return el.tagName.toLowerCase() + (c ? '.' + c : '')
  }
  const out = []
  const seen = new Set()
  for (const el of document.body.querySelectorAll('*')) {
    if (out.length >= 400) break
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ')
    const text = (own || (el instanceof HTMLInputElement ? el.placeholder || el.value : '')).replace(/\\s+/g, ' ').trim()
    if (!text || text.length > 80) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const s = getComputedStyle(el)
    if (s.visibility === 'hidden' || s.display === 'none') continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const box = el.closest('button, a, input, select, textarea, [role]') || el
    const control = box !== el || /^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)
    let gap, gapWhere
    for (let a = el.parentElement, i = 0; a && i < 3; a = a.parentElement, i++) {
      const ps = getComputedStyle(a)
      if (!/flex|grid/.test(ps.display) || a.children.length < 2) continue
      const g = parseFloat(ps.rowGap) || parseFloat(ps.columnGap)
      if (g) { gap = g; gapWhere = name(a) }
      break
    }
    out.push({
      text, where: name(control ? box : el), control,
      fontSize: parseFloat(s.fontSize), fontWeight: Number(s.fontWeight) || 400,
      height: Math.round(control ? box.getBoundingClientRect().height : r.height),
      ...(control ? (() => { const bs = getComputedStyle(box); return { padY: parseFloat(bs.paddingTop) || 0, padX: parseFloat(bs.paddingLeft) || 0 } })() : {}),
      ...(gap ? { gap, gapWhere } : {}),
    })
  }
  return out
})()`
}

const px = (n: number) => `${Math.round(n * 10) / 10}`
const label = (t: string) => (t.length > 24 ? `${t.slice(0, 23)}…` : t)

/** What differs between the design and the built page, matched by text. Same gap is said once. */
export function compareFacts(design: Fact[], built: Fact[], max = 12): Difference[] {
  const byText = new Map(built.map((f) => [f.text.toLowerCase(), f]))
  const out: Difference[] = []
  const gaps = new Set<string>()
  for (const d of design) {
    const b = byText.get(d.text.toLowerCase())
    if (!b) continue
    const what = label(d.text)
    if (Math.abs(d.fontSize - b.fontSize) >= 1)
      out.push({
        name: `${what} size`,
        design: px(d.fontSize),
        built: px(b.fontSize),
        where: b.where,
      })
    if (Math.abs(d.fontWeight - b.fontWeight) >= 100)
      out.push({
        name: `${what} weight`,
        design: String(d.fontWeight),
        built: String(b.fontWeight),
        where: b.where,
      })
    if (d.control && b.control && Math.abs(d.height - b.height) >= 2)
      out.push({
        name: `${what} height`,
        design: px(d.height),
        built: px(b.height),
        where: b.where,
      })
    if (
      d.control &&
      b.control &&
      d.padY !== undefined &&
      b.padY !== undefined &&
      d.padX !== undefined &&
      b.padX !== undefined &&
      (Math.abs(d.padY - b.padY) >= 2 || Math.abs(d.padX - b.padX) >= 2)
    )
      out.push({
        name: `${what} padding`,
        design: `${px(d.padY)} ${px(d.padX)}`,
        built: `${px(b.padY)} ${px(b.padX)}`,
        where: b.where,
      })
    if (d.gap && b.gap && Math.abs(d.gap - b.gap) >= 2 && b.gapWhere && !gaps.has(b.gapWhere)) {
      gaps.add(b.gapWhere)
      out.push({ name: 'Gap', design: px(d.gap), built: px(b.gap), where: b.gapWhere })
    }
  }
  const missing = design.filter((d) => !byText.has(d.text.toLowerCase()))
  for (const d of missing.slice(0, 3))
    out.push({ name: `“${label(d.text)}”`, design: 'shown', built: 'missing', where: d.where })
  return out.slice(0, max)
}

/** The prompt the user can paste into any agent when none picked the handoff up. */
export function handoffPrompt(file: string, id: string) {
  return `Read ${file} and build that design into this repo. When it is built, resolve ${id} through the canvas comments tool.`
}
