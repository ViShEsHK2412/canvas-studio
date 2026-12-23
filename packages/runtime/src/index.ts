// The protocol between the canvas app and the runtime stub injected into every object
// (planning/02 §4, planning/08 §3). The stub itself is plain JS in ./stub.js.

/** Messages the stub sends to the app over the object's MessagePort. */
export type FromObject =
  | { type: 'ready'; href: string }
  /** Answer to `ping`: the page's main thread is free (the canvas's hang guard). */
  | { type: 'pong' }
  /** Answer to `measure`: frames a second the renderer manages now. None while paused or slowed. */
  | { type: 'rate'; fps: number }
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
  /** Esc, after the page had it. `used`: the page did something with it (closed its own menu).
   * `held`: kept down, which leaves the full-screen view whatever the page does. */
  | { type: 'escape'; used?: boolean; held?: boolean }
  /** F (or Figma's Ctrl+Alt+Enter) that the page didn't use: into the full-screen view, or out. */
  | { type: 'full-screen' }
  /** A key for the full-screen view that the page didn't use. Only after `presenting`. */
  | { type: 'present-key'; key: PresentKey }
  /** C that the page didn't use: commenting on or off. Only after `presenting`. */
  | { type: 'comment-key' }
  /** R that the page didn't use: start this screen over. Only after `presenting`. */
  | { type: 'restart-key' }
  /** A `data-go` link was used: the name or id of a design, or "back". Only after `presenting`. */
  | { type: 'go'; to: string }
  /** Where this page's links go, sent when `presenting` finds them changed. */
  | { type: 'links'; to: string[] }
  /** A click on nothing, or `show-links`, on a page that has links: those on screen. */
  | { type: 'links-seen'; links: { to: string; boxes: Box[] }[] }
  /** The page scrolled or changed size since `links-seen`. */
  | { type: 'links-moved' }
  /** Boxes of the elements asked for with `follow`, by path: null when there is none to see at this
   * width, `out` when it is scrolled out of sight. */
  | { type: 'followed'; boxes: Record<string, (Box & { out?: boolean }) | null>; href: string }
  /** A click for a comment landed on the empty page. */
  | { type: 'pick-empty' }
  /** Answer to `where`. */
  | { type: 'place'; place: Place }
  /** `go-to` is done and drawn. */
  | { type: 'placed' }
  | { type: 'zoom'; zoom: 'in' | 'out' | 'reset' }
  | { type: 'paused' }
  | { type: 'resumed' }
  | { type: 'css-applied'; file: string }
  /** A CSS swap for a file this page doesn't link; the canvas reloads the page instead. */
  | { type: 'css-unlinked'; file: string }
  // Inspector (planning/11 §3.2): only while the canvas is picking in this object.
  | { type: 'hover'; name: null }
  | {
      type: 'hover'
      name: string
      crumbs: string[]
      box: Box
      deep: boolean
      /** Alt is held: the canvas measures from the picked element to this one. */
      alt?: boolean
    }
  | {
      type: 'picked'
      name: string
      crumbs: string[]
      /** Finds the element again after a reload. */
      path: string
      /** The page's path and query, for live screens whose app has routes. */
      href: string
      /** Where React made it, in a React dev build: the component and the frame of its JSX. */
      react: ReactSource | null
      box: Box
      /** Where it was clicked, for a comment; none from the keyboard. */
      at?: { x: number; y: number }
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
  /** Fresh boxes; `marked` are the other elements the Measure tool clicked, measured between (align-ui). */
  | { type: 'boxes'; picked: Box; marked?: Box[] }
  | { type: 'lost' }
  | { type: 'using'; on: boolean }
  | { type: 'pick-toggle' }
  /** An overlay key pressed while picking keeps focus in the object: x-ray, spacing lint, rulers. */
  | { type: 'key'; key: 'x' | 's' | 'R' }
  /**
   * V / H with the Measure tool: a guide at the pointer (`at`, page px), caught by the edges of the
   * element under it (`box`); with Shift, clear that axis.
   */
  | {
      type: 'guide-key'
      axis: 'x' | 'y'
      clear: boolean
      /** Ctrl: place it exactly here, without snapping (align-ui). */
      free?: boolean
      at: { x: number; y: number }
      box: Box | null
    }
  /** Where the pointer is (page px, Shift held), so the canvas can find guides drawn over the page. */
  | { type: 'pointer'; x: number; y: number; shift?: boolean }
  /** Delete (the guide pointed at, or the selected ones) or, with Shift, every unpinned guide. */
  | { type: 'guide-delete'; all: boolean }
  /** The element at a point the canvas asked about (`probe`), for snapping a dragged guide to it. */
  | { type: 'probe'; box: Box | null }
  /** X-ray boxes and spacing-lint results, in the page's CSS px; null when that layer is off. */
  | { type: 'layers'; xray: Box[] | null; lint: LintResult | null }

export type PresentKey = 'next' | 'previous' | 'last' | 'width' | 'bar'

/** Where a page is scrolled to, in terms another variant of it can follow. */
export interface Place {
  /** px from the top. */
  top: number
  /** Share of the whole scroll, 0 to 1. */
  share: number
  /** Main sections on the page, the one at the top of the screen (-1 before the first), and how far
   * through it. */
  count: number
  section: number
  within: number
}

/** Messages the app sends to the stub. */
export type ToObject =
  | { type: 'css'; file: string; text: string }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'ping' }
  | { type: 'measure' }
  /** Run animation at most this often; 0 is full speed. A reload forgets it. */
  | { type: 'pace'; hz: number }
  | { type: 'reload' }
  /** This page fills the screen: send the full-screen view's keys. A reload forgets it. */
  | { type: 'presenting'; on: boolean }
  /** Where is it scrolled to? Answered with `place`. */
  | { type: 'where' }
  /** `exact`: the same page at the same width, so its own scroll position and not its sections. */
  | { type: 'go-to'; place: Place; exact?: boolean }
  /** Answered with `links-seen` when the page has links. */
  | { type: 'show-links' }
  /** `measure`: the Measure tool, where a click adds an element to the measured set (no CSS panel).
   * `comment`: commenting in the full-screen view, where the page gets no click until it is off, and
   * Enter picks the focused element. */
  | { type: 'inspect'; on: boolean; path?: string; measure?: boolean; comment?: boolean }
  /** Say where these elements are, now and whenever they move. Replaces the last list. */
  | { type: 'follow'; paths: string[] }
  /** Scroll this element to the middle. */
  | { type: 'reveal'; path: string }
  | { type: 'pick-at'; x: number; y: number }
  /** What is at this point (page px)? Answered with a `probe` message. */
  | { type: 'probe'; x: number; y: number }
  | { type: 'rematch' }
  | { type: 'unpick' }
  | { type: 'layers'; xray: boolean; lint: boolean }

/** A box in the object page's own CSS pixels (its viewport). */
/** A frame on the live page (React 19 `_debugStack`), or a repo file (React 18 `_debugSource`). */
export interface ReactSource {
  component?: string
  frame?: { url?: string; file?: string; line: number; column: number }
  /** Its text, to search for when there is no frame. */
  text?: string
}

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

/** One padding or gap the spacing lint measured (inspect.js `lint`). */
export interface LintBand extends Box {
  value: number
  axis: 'x' | 'y'
  kind: 'gap' | 'padding'
  /** Which padding, for a padding band. */
  side: 'top' | 'right' | 'bottom' | 'left' | null
  ok: boolean
  /** Nearest on-scale value, and the token holding it, when not ok. */
  suggestion?: number
  token?: string
  /** The element (its padding) or container (its children's gap), when not ok. */
  selector?: string
}

export interface LintResult {
  /** The page's spacing tokens (name → px) when it defines 3 or more; else multiples of 4. */
  scale: { source: 'tokens' | 'base'; values: number[]; tokens: Record<string, number> }
  bands: LintBand[]
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
  /**
   * The element's own CSS scale (transform, `scale`, `zoom` up its ancestors), so a distance is
   * reported in the units its stylesheet uses (align-ui `scaleOf`). Absent means 1.
   */
  scale?: { x: number; y: number }
  /** `tag#id.class`, for naming what a guide snapped to (align-ui). */
  label?: string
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

/** Object pages are spread over this many renderer processes, so a page that hogs or hangs its own
 * holds up only the pages it shares it with (research 10, plan 21 step 3). */
export const POOLS = 4

/** Which process an object runs in, 1 to POOLS. Fixed by its id: a page's own storage belongs to its
 * address. Objects made one after another land in different ones. */
export function poolOf(id: string): number {
  const n = /\d+$/.exec(id)?.[0].slice(-9)
  const key = n ? Number(n) : [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0)
  return (key % POOLS) + 1
}

/** An object's host name. Chromium gives each `h<n>.localhost` site one process. */
export const objectHost = (id: string) => `${id}.h${poolOf(id)}.localhost`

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
