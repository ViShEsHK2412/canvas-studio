// set_style (planning 18b step 3): change one CSS rule by selector instead of exact-text patching.
// postcss keeps every untouched byte of the file as written; only the rule's declarations change.
import postcss, { type AtRule, type ChildNode, type Container, type Rule } from 'postcss'
import { StoreError } from '../store/types.ts'

export interface StyleChange {
  selector: string
  set?: Record<string, string> | undefined
  remove?: string[] | undefined
  /** The @media query the rule lives in, e.g. "(max-width: 600px)"; none = top level. */
  media?: string | undefined
}

const PROPERTY = /^(--[\w-]+|-?[a-z][a-z-]*)$/
const squash = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\s*([>+~,()])\s*/g, '$1')
    .trim()
/** Media queries also ignore spaces around `:` (a selector can't: `a :hover` ≠ `a:hover`). */
const squashMedia = (s: string) =>
  squash(s)
    .replace(/\s*:\s*/g, ':')
    .toLowerCase()

/** The rule a change targets: the last one with that selector in that @media (the one that wins). */
function findRule(root: Container, selector: string, media: string | undefined): Rule | null {
  let found: Rule | null = null
  const want = squash(selector)
  const walk = (node: Container, inMedia: string | null) => {
    for (const child of node.nodes ?? []) {
      if (child.type === 'rule' && inMedia === (media === undefined ? null : squashMedia(media))) {
        if (squash(child.selector) === want) found = child
      } else if (child.type === 'atrule' && child.name === 'media' && inMedia === null)
        walk(child, squashMedia(child.params))
    }
  }
  walk(root, null)
  return found
}

export function applyStyle(
  css: string,
  change: StyleChange,
): { css: string; line: number; created: boolean } {
  const set = change.set ?? {}
  const remove = change.remove ?? []
  if (!change.selector.trim()) throw new StoreError('invalid', 'selector is empty')
  if (/[{};]/.test(change.selector) || (change.media && /[{};]/.test(change.media)))
    throw new StoreError('invalid', 'selector and media cannot contain { } or ;')
  if (!Object.keys(set).length && !remove.length)
    throw new StoreError('invalid', 'Pass set or remove')
  for (const [prop, value] of Object.entries(set)) {
    if (!PROPERTY.test(prop)) throw new StoreError('invalid', `Not a CSS property: ${prop}`)
    if (/[{};]/.test(value) || !value.trim())
      throw new StoreError('invalid', `Bad value for ${prop}: ${JSON.stringify(value)}`)
  }
  for (const prop of remove)
    if (!PROPERTY.test(prop)) throw new StoreError('invalid', `Not a CSS property: ${prop}`)

  let root: postcss.Root
  try {
    root = postcss.parse(css)
  } catch (e) {
    throw new StoreError('invalid', `styles.css does not parse: ${(e as Error).message}`)
  }

  let rule = findRule(root, change.selector, change.media)
  const created = !rule
  if (!rule) {
    // A new rule goes at the end of the file, inside its @media block (new or existing).
    let parent: Container = root
    if (change.media) {
      const block = root.nodes.findLast(
        (n): n is AtRule =>
          n.type === 'atrule' &&
          n.name === 'media' &&
          squashMedia(n.params) === squashMedia(change.media ?? ''),
      )
      if (block) parent = block
      else {
        const at = postcss.atRule({ name: 'media', params: change.media })
        if (root.nodes.length) at.raws.before = '\n\n'
        root.append(at)
        parent = at
      }
    }
    rule = postcss.rule({ selector: change.selector.trim() })
    if (parent === root && root.nodes.length) rule.raws.before = '\n\n'
    parent.append(rule)
  }

  for (const prop of remove) rule.walkDecls(prop, (d) => void d.remove())
  for (const [prop, raw] of Object.entries(set)) {
    const important = /\s*!important\s*$/i.test(raw)
    const value = raw.replace(/\s*!important\s*$/i, '').trim()
    const decls = (rule.nodes ?? []).filter(
      (n: ChildNode): n is postcss.Declaration => n.type === 'decl' && n.prop === prop,
    )
    const last = decls.at(-1)
    if (last) {
      last.value = value
      last.important = important
    } else rule.append(postcss.decl({ prop, value, important }))
  }
  // A rule left empty by remove goes too.
  if (!rule.nodes?.length) {
    const parent = rule.parent
    rule.remove()
    if (parent && parent.type === 'atrule' && !(parent as AtRule).nodes?.length) parent.remove()
  }

  const out = root.toString()
  // The rule's line in the new text (postcss positions are for the old text).
  const marker = findRule(postcss.parse(out), change.selector, change.media)
  return { css: out, line: marker?.source?.start?.line ?? 0, created }
}
