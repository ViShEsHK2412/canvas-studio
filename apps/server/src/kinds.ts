// What kind of work a canvas call is (planning 20 C2), read from the call and the files it changes:
// never from what the agent says it is doing. The skill flow picks its steps from these kinds.
// Anything this can't read counts as every kind, so an odd change is checked more, not less.
import postcss, { type AtRule, type Container } from 'postcss'

export const TASK_KINDS = [
  'new-design',
  'variants',
  'edit-style',
  'edit-copy',
  'motion',
  'layout',
  'fix-comments',
] as const
export type TaskKind = (typeof TASK_KINDS)[number]
export const isKind = (k: unknown): k is TaskKind => TASK_KINDS.includes(k as TaskKind)

/** `unknown`: something changed that has no kind here, so every step counts. */
export type Kinds = ReadonlySet<TaskKind | 'unknown'>
type Files = Record<string, string>

const MOTION = /^(?:transition|animation|view-transition|offset|will-change|scroll-timeline)(?:-|$)/
const LAYOUT =
  /^(?:display|position|float|clear|order|inset|top|right|bottom|left|(?:min-|max-)?(?:width|height|inline-size|block-size)|flex|grid|align|justify|place|overflow|columns?|aspect-ratio|container|box-sizing|z-index|table-layout)(?:-|$)/
// Spacing, not layout: the plan counts it with colours and fonts.
const SPACING = /^column-gap$/

function propKind(prop: string): TaskKind {
  const p = prop.replace(/^-(?:webkit|moz|ms|o)-/, '')
  if (MOTION.test(p)) return 'motion'
  if (LAYOUT.test(p) && !SPACING.test(p)) return 'layout'
  return 'edit-style'
}

/** Every declaration with where it stands, as "place|prop" → values; null when the CSS is broken. */
function declarations(css: string): Map<string, string> | null {
  let root: postcss.Root
  try {
    root = postcss.parse(css)
  } catch {
    return null
  }
  const out = new Map<string, string>()
  const walk = (node: Container, at: string) => {
    for (const c of node.nodes ?? []) {
      if (c.type === 'decl') {
        // Inside @keyframes every property is motion, whatever it sets.
        const key = `${at}|${at.includes('keyframes ') ? 'animation' : c.prop}`
        out.set(key, `${out.get(key) ?? ''};${c.prop}:${c.value}${c.important ? '!' : ''}`)
      } else if (c.type === 'rule') walk(c, `${at}${c.selector}{`)
      else if (c.type === 'atrule' && (c as AtRule).nodes)
        walk(c as AtRule, `${at}@${(c as AtRule).name} ${(c as AtRule).params}{`)
    }
  }
  walk(root, '')
  return out
}

function cssKinds(before: string, after: string, add: (k: TaskKind | 'unknown') => void) {
  const a = declarations(before)
  const b = declarations(after)
  if (!a || !b) return add('unknown')
  for (const key of new Set([...a.keys(), ...b.keys()]))
    if (a.get(key) !== b.get(key)) add(propKind(key.slice(key.lastIndexOf('|') + 1)))
}

interface Markup {
  tags: string[]
  /** Tags without class, style and text-carrying attributes: the page's structure. */
  bones: string[]
  text: string
  scripts: string
  css: string
  inline: string
}
const TEXT_ATTR =
  /\s(?:alt|title|placeholder|aria-label|value|content)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi

function markup(html: string): Markup {
  let scripts = ''
  let css = ''
  let inline = ''
  let words = ''
  const rest = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_, at, body) => {
      scripts += `${at}\n${body}\n`
      return ''
    })
    .replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, body) => {
      css += `${body}\n`
      return ''
    })
  const tags: string[] = []
  const bones: string[] = []
  const text = rest.replace(/<\/?[a-z][^>]*>/gi, (tag) => {
    for (const m of tag.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi))
      inline += `i${bones.length}{${m[1] ?? m[2]}}\n`
    const bare = tag
      .replace(TEXT_ATTR, (_, d, s) => {
        words += ` ${d ?? s}`
        return ''
      })
      .replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\s+/g, ' ')
    tags.push(bare)
    bones.push(bare.replace(/\sclass\s*=\s*(?:"[^"]*"|'[^']*')/gi, ''))
    return ' '
  })
  return { tags, bones, text: `${text} ${words}`.replace(/\s+/g, ' ').trim(), scripts, css, inline }
}

function htmlKinds(before: string, after: string, add: (k: TaskKind | 'unknown') => void) {
  const a = markup(before)
  const b = markup(after)
  if (a.scripts !== b.scripts) add('unknown')
  if (a.css !== b.css) cssKinds(a.css, b.css, add)
  if (a.bones.join('\n') !== b.bones.join('\n')) add('layout')
  else {
    if (a.inline !== b.inline) cssKinds(a.inline, b.inline, add)
    // A swapped class can restyle or move things; which one isn't in the markup.
    if (a.tags.join('\n') !== b.tags.join('\n')) {
      add('edit-style')
      add('layout')
    }
  }
  if (a.text !== b.text) add('edit-copy')
}

/** The kinds of work between two versions of an object's files. Nothing changed = no kind. */
export function kindsOfChange(before: Files, after: Files): Kinds {
  const out = new Set<TaskKind | 'unknown'>()
  const add = (k: TaskKind | 'unknown') => out.add(k)
  for (const file of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[file] ?? ''
    const b = after[file] ?? ''
    if (a === b) continue
    if (file.endsWith('.css')) cssKinds(a, b, add)
    else if (/\.html?$/.test(file)) htmlKinds(a, b, add)
    else if (file.endsWith('.svg')) add('edit-style')
    else add('unknown')
  }
  return out
}

/** The files after an update's edits. An edit that doesn't fit is the store's to refuse. */
function applied(files: Files, u: { edits?: unknown; files?: unknown }): Files {
  const out = { ...files }
  for (const [path, text] of Object.entries((u.files ?? {}) as Record<string, unknown>)) {
    if (typeof text === 'string') out[path] = text
    else delete out[path]
  }
  for (const e of Array.isArray(u.edits) ? u.edits : []) {
    const { file, old_text, new_text } = e ?? {}
    if (typeof out[file] === 'string' && typeof old_text === 'string')
      out[file] = out[file].replace(old_text, () => String(new_text))
  }
  return out
}

/**
 * The kinds of a canvas tool call, or null for one that designs nothing: reading, deleting,
 * arranging, renaming and undoing.
 */
export function kindsOfCall(
  tool: string,
  // biome-ignore lint/suspicious/noExplicitAny: a call's raw arguments, checked as they are read
  args: any,
  filesOf: (id: string) => Files | null,
): Kinds | null {
  if (tool === 'create_objects') {
    const objects: { from?: unknown }[] = Array.isArray(args?.objects) ? args.objects : []
    const out = new Set<TaskKind | 'unknown'>()
    if (objects.some((o) => !o?.from)) out.add('new-design')
    if (objects.length > 1 || objects.some((o) => o?.from)) out.add('variants')
    return out
  }
  if (tool === 'set_style') {
    const props = [
      ...Object.keys(args?.set ?? {}),
      ...(Array.isArray(args?.remove) ? args.remove : []),
    ]
    return new Set(props.length ? props.map((p) => propKind(String(p))) : ['unknown' as const])
  }
  if (tool !== 'update_objects') return null
  const out = new Set<TaskKind | 'unknown'>()
  for (const u of Array.isArray(args?.updates) ? args.updates : []) {
    if (!u?.edits && !u?.files) continue
    const before = filesOf(String(u.id))
    if (before) for (const k of kindsOfChange(before, applied(before, u))) out.add(k)
  }
  return out.size ? out : null
}

const HINTS: [TaskKind, RegExp][] = [
  [
    'variants',
    /\b(?:variants?|variations?|options|versions|alternatives|directions|prototypes?)\b/i,
  ],
  ['motion', /\b(?:animat\w+|motion|transitions?|easing|micro-?interactions?)\b/i],
  ['edit-style', /\b(?:colou?rs?|fonts?|typography|shadows?|radius|theme|dark mode|palette)\b/i],
  ['layout', /\b(?:layout|align\w*|spacing|responsive|grid|padding|overlap\w*)\b/i],
  ['edit-copy', /\b(?:copy|wording|reword|rename the|text says|microcopy)\b/i],
  [
    'new-design',
    /\b(?:design|build|create|make|draw|mock ?up)\b[^.?!\n]{0,60}\b(?:page|screen|card|form|dashboard|component|ui|modal|button|menu|nav\w*|hero|landing|table|panel|canvas|widget)\b/i,
  ],
]
/** A first guess from the user's words, only to show the checklist early. Never decides a gate. */
export const guessKinds = (prompt: string): TaskKind[] =>
  HINTS.filter(([, re]) => re.test(prompt)).map(([k]) => k)
