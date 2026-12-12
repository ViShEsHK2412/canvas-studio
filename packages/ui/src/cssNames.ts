// Names an object defines for itself, which no data set can know: its @keyframes, custom properties,
// container names, grid areas, counters, @font-face families, anchors, view-transition names and
// @counter-style names. The hints offer them where a property takes such a name. Pure.

export interface HintNames {
  keyframes: string[]
  customProps: string[]
  containers: string[]
  areas: string[]
  counters: string[]
  fontFaces: string[]
  anchors: string[]
  viewTransitions: string[]
  counterStyles: string[]
}

export const NO_NAMES: HintNames = {
  keyframes: [],
  customProps: [],
  containers: [],
  areas: [],
  counters: [],
  fontFaces: [],
  anchors: [],
  viewTransitions: [],
  counterStyles: [],
}

const RESERVED = new Set([
  'none',
  'auto',
  'normal',
  'inherit',
  'initial',
  'unset',
  'revert',
  'and',
  'or',
  'not',
])
const idents = (s: string) =>
  (s.match(/-?[a-zA-Z_][\w-]*/g) ?? []).filter((w) => !RESERVED.has(w) && !/^\d/.test(w))
const uniq = (a: string[]) => [...new Set(a)]

/** The names defined across an object's stylesheets (and <style> blocks, if passed as text). */
export function namesFrom(sheets: readonly string[]): HintNames {
  const css = sheets.join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
  const all = (re: RegExp) => [...css.matchAll(re)].map((m) => m[1] ?? '')
  const declValues = (prop: string) => all(new RegExp(`(?:^|[;{\\s])${prop}\\s*:\\s*([^;}]+)`, 'g'))
  return {
    keyframes: uniq(all(/@keyframes\s+([\w-]+)/g)),
    customProps: uniq(all(/(?:^|[;{\s])(--[\w-]+)\s*:/g)),
    containers: uniq([
      ...declValues('container-name').flatMap(idents),
      // `container: name / type`: the names come before the slash.
      ...declValues('container').flatMap((v) =>
        v.includes('/') ? idents(v.split('/')[0] ?? '') : [],
      ),
    ]),
    areas: uniq(
      declValues('grid-template-areas')
        .concat(declValues('grid-template'), declValues('grid'))
        .flatMap((v) => [...v.matchAll(/"([^"]*)"/g)].flatMap((m) => (m[1] ?? '').split(/\s+/)))
        .filter((a) => a && !/^\.+$/.test(a)),
    ),
    counters: uniq(
      ['counter-reset', 'counter-set', 'counter-increment']
        .flatMap(declValues)
        .flatMap(idents)
        .concat(all(/counters?\(\s*([\w-]+)/g)),
    ),
    fontFaces: uniq(
      all(/@font-face\s*{[^}]*font-family\s*:\s*([^;}]+)/g).map((f) =>
        f.trim().replace(/^["']|["']$/g, ''),
      ),
    ),
    anchors: uniq(declValues('anchor-name').flatMap((v) => v.match(/--[\w-]+/g) ?? [])),
    viewTransitions: uniq(declValues('view-transition-name').flatMap(idents)),
    counterStyles: uniq(all(/@counter-style\s+([\w-]+)/g)),
  }
}

/** The object's own names a property takes, most specific first. */
export function namesFor(prop: string, n: HintNames): string[] {
  switch (prop) {
    case 'animation-name':
      return n.keyframes
    case 'animation':
      return n.keyframes.map((k) => `${k} 1s ease`)
    case 'container-name':
      return n.containers
    case 'grid-area':
    case 'grid-row':
    case 'grid-row-start':
    case 'grid-row-end':
    case 'grid-column':
    case 'grid-column-start':
    case 'grid-column-end':
      return n.areas
    case 'counter-reset':
    case 'counter-set':
    case 'counter-increment':
      return n.counters
    case 'font-family':
      return n.fontFaces.map((f) => (/\s/.test(f) ? `"${f}"` : f))
    case 'position-anchor':
    case 'anchor-name':
      return n.anchors
    case 'view-transition-name':
      return n.viewTransitions
    case 'list-style-type':
      return n.counterStyles
    default:
      return []
  }
}
