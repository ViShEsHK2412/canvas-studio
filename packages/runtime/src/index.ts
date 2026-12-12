// The protocol between the canvas app and the runtime stub injected into every object
// (planning/02 §4, planning/08 §3). The stub itself is plain JS in ./stub.js.

/** Messages the stub sends to the app over the object's MessagePort. */
export type FromObject =
  | { type: 'ready'; href: string }
  | {
      type: 'error'
      message: string
      file?: string
      line?: number
      column?: number
      stack?: string
      kind: 'error' | 'rejection' | 'resource'
    }
  | { type: 'console'; level: 'log' | 'info' | 'warn' | 'error'; text: string }
  | { type: 'wheel'; dx: number; dy: number; x: number; y: number; ctrl: boolean; mode: number }
  | { type: 'escape' }
  | { type: 'zoom'; zoom: 'in' | 'out' | 'reset' }
  | { type: 'paused' }
  | { type: 'resumed' }
  | { type: 'css-applied'; file: string }
  // Inspector (planning/11 §3.2): only while the canvas is picking in this object.
  | { type: 'hover'; name: null }
  | { type: 'hover'; name: string; crumbs: string[]; box: Box; deep: boolean }
  | {
      type: 'picked'
      name: string
      crumbs: string[]
      /** Finds the element again after a reload. */
      path: string
      box: Box
      tag: string
      /** Every matching rule, in cascade order (least to most important). */
      rules: MatchedRule[]
      /** The element's style="" attribute, if any. */
      inline: string | null
      /** Layout facts the hints use to tag properties that can't do anything here. */
      facts: ElementFacts
      /**
       * Selectors for a new rule: `add` (DevTools' "New style rule": id, else tag.classes) and
       * `only` (matches this element alone, specific enough to beat the rules on it now; `onlyIn[state]` is the same for a
       * state rule, e.g. `#email:hover` when the shared rule edited was `input:hover`).
       */
      selectors: { add: string; only: string; onlyIn: Record<string, string> }
    }
  | { type: 'boxes'; picked: Box }
  | { type: 'lost' }
  | { type: 'using'; on: boolean }
  | { type: 'pick-toggle' }

/** Messages the app sends to the stub. */
export type ToObject =
  | { type: 'css'; file: string; text: string }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'reload' }
  | { type: 'inspect'; on: boolean; path?: string }
  | { type: 'pick-at'; x: number; y: number }
  | { type: 'rematch' }
  | { type: 'unpick' }

/** A box in the object page's own CSS pixels (its viewport). */
/** The picked element's layout, as computed (see inspect.js factsOf). */
export interface ElementFacts {
  display: string
  position: string
  float: string
  overflowX: string
  overflowY: string
  parentDisplay: string
  /** column-count or column-width is set: a multi-column container. */
  columns: boolean
  svg: boolean
  /** It is, or contains, an <svg> (SVG paint properties inherit into it). */
  hasSvg: boolean
  replaced: boolean
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** One rule that matches the picked element, as the inspector found it in the page. */
export interface MatchedRule {
  /** Stylesheet file ("styles.css"), or "index.html" for an inline <style>. */
  file: string
  /** Index among that sheet's style rules, depth-first (the order PostCSS walks them). */
  index: number
  /** The rule's selector as the browser serialises it. */
  selector: string
  /** At-rule conditions around it, outermost first: "@media (min-width: 600px)". */
  at: string[]
  /** The part of a selector list that matched, and its specificity [ids, classes, types]. */
  matched: string
  specificity: [number, number, number]
  /** A state the rule needs to apply ("hover", "focus"…), or null. */
  state: string | null
  /** How many other elements the rule styles. */
  others: number
  layer: string | null
  order: number
  /** Properties set !important. */
  important: string[]
}

/** First message, sent with window.postMessage(…, objectOrigin, [port]). */
export const CONNECT = 'canvas:connect'

/** The `<script>` the server puts first in every served HTML document. */
export function stubTag(stubSource: string, appOrigin: string): string {
  const config = JSON.stringify({ appOrigin }).replace(/</g, '\\u003c')
  return `<script>window.__canvasConfig=${config};\n${stubSource}\n</script>`
}

/** Insert the stub as early as possible: after `<head…>`, else after `<html…>`, else at the start. */
export function injectStub(html: string, tag: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html)
  if (head)
    return (
      html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length)
    )
  const root = /<html(\s[^>]*)?>/i.exec(html)
  if (root)
    return (
      html.slice(0, root.index + root[0].length) + tag + html.slice(root.index + root[0].length)
    )
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype) return doctype[0] + tag + html.slice(doctype[0].length)
  return tag + html
}
