// CodeMirror 6 for the files panel (research 09 #7, plan 11 step 1). Loaded with import() the
// first time the panel opens, so the canvas never pays for it. Plain CodeMirror packages, mounted
// imperatively (no React wrapper): the panel owns one view per open file and swaps them on tab change.
//
// - Languages by extension: CSS, HTML (with its <style>/<script>), JS.
// - Windows line endings kept: a file that uses \r\n is edited with lineSeparator "\r\n" and
//   read back with state.sliceDoc() (doc.toString() always joins with \n; research 07 §6.2).
// - Emmet in HTML and CSS: Tab expands an abbreviation, else indents (Emmet's own CM6 plugin).
// - Search (Ctrl+F), history, brackets, completion, a lint gutter. Diagnostics are the parse errors
//   found here plus whatever the host reports (runtime errors from the object), merged in one linter.
// - Colours come only from the design system's code roles (DESIGN.md); nothing is hard-coded.

import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import {
  bracketMatching,
  ensureSyntaxTree,
  foldGutter,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language'
import { type Diagnostic, linter, lintGutter, lintKeymap, setDiagnostics } from '@codemirror/lint'
import { MergeView } from '@codemirror/merge'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorSelection, EditorState, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import {
  abbreviationTracker,
  EmmetKnownSyntax,
  expandAbbreviation,
} from '@emmetio/codemirror6-plugin'
import { tags as t } from '@lezer/highlight'

export type Lang = 'css' | 'html' | 'js'
export const langOf = (file: string): Lang =>
  file.endsWith('.css') ? 'css' : /\.m?js$/.test(file) ? 'js' : 'html'

/** A problem to show at a line: from the host (a runtime error) or from parsing. */
export interface Problem {
  line: number
  message: string
  severity: 'error' | 'warning'
}

const theme = EditorView.theme(
  {
    '&': {
      height: '100%',
      color: 'var(--content-primary)',
      backgroundColor: 'var(--surface)',
      font: 'var(--text-code)',
    },
    // Ligatures off (VS Code's default): Cascadia draws => as one arrow, which misreads in code.
    '.cm-scroller': { font: 'var(--text-code)', overflow: 'auto', fontVariantLigatures: 'none' },
    '.cm-content': { caretColor: 'var(--content-primary)', padding: 'var(--space-8) 0' },
    '.cm-cursor': { borderLeftColor: 'var(--content-primary)' },
    '&.cm-focused': { outline: 'none' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--text-selection)',
    },
    '.cm-activeLine': { backgroundColor: 'var(--accent-tint)' },
    '.cm-gutters': {
      backgroundColor: 'var(--surface)',
      color: 'var(--content-tertiary)',
      border: 'none',
    },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--accent)' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 var(--space-8) 0 var(--space-12)' },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--fill-control)',
      border: 'none',
      color: 'var(--content-secondary)',
    },
    '.cm-matchingBracket': { backgroundColor: 'var(--fill-active)', outline: 'none' },
    '.cm-searchMatch': { backgroundColor: 'var(--accent-faint)' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--accent-tint)' },
    '.cm-selectionMatch': { backgroundColor: 'var(--fill-hover)' },
    '.cm-panels': {
      backgroundColor: 'var(--surface-raised)',
      color: 'var(--content-primary)',
      font: 'var(--text-label)',
    },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
    '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
    '.cm-textfield': {
      backgroundColor: 'var(--fill-control)',
      color: 'var(--content-primary)',
      border: 'none',
      borderRadius: 'var(--radius-none)',
      font: 'var(--text-code)',
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: 'var(--fill-control)',
      color: 'var(--content-primary)',
      border: 'none',
      borderRadius: 'var(--radius-none)',
      font: 'var(--text-label)',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--surface-raised)',
      color: 'var(--content-primary)',
      border: 'none',
      borderRadius: 'var(--radius-none)',
      boxShadow: 'var(--shadow-popover)',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'var(--accent-solid)',
      color: 'var(--content-on-accent)',
    },
    '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
    '.cm-diagnostic-warning': { borderLeftColor: 'var(--warning)' },
    '.cm-lintRange-error': {
      backgroundImage: 'none',
      textDecoration: 'underline wavy var(--danger)',
    },
    '.cm-lintRange-warning': {
      backgroundImage: 'none',
      textDecoration: 'underline wavy var(--warning)',
    },
  },
  { dark: true },
)

const highlight = HighlightStyle.define([
  { tag: [t.propertyName, t.attributeName, t.tagName], color: 'var(--code-property)' },
  {
    tag: [t.string, t.number, t.atom, t.bool, t.color, t.unit, t.attributeValue, t.regexp],
    color: 'var(--code-value)',
  },
  {
    tag: [t.variableName, t.className, t.labelName, t.special(t.variableName)],
    color: 'var(--code-token)',
  },
  {
    tag: [t.punctuation, t.bracket, t.separator, t.operator, t.angleBracket],
    color: 'var(--code-punctuation)',
  },
  { tag: [t.keyword, t.modifier, t.definitionKeyword], color: 'var(--code-token)' },
  { tag: t.comment, color: 'var(--content-tertiary)', fontStyle: 'italic' },
  { tag: t.invalid, color: 'var(--danger)' },
])

function language(lang: Lang): Extension[] {
  if (lang === 'css') return [css(), abbreviationTracker({ syntax: EmmetKnownSyntax.css })]
  if (lang === 'js') return [javascript()]
  return [html(), abbreviationTracker({ syntax: EmmetKnownSyntax.html })]
}

/** The first line that doesn't parse, for JS (the CSS check lives in cssMap.syntaxError). */
function lezerError(state: EditorState): Problem | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 300)
  if (!tree) return null
  let at = -1
  tree.iterate({
    enter: (n) => {
      if (at < 0 && n.type.isError) at = n.from
      return at < 0
    },
  })
  if (at < 0) return null
  return {
    line: state.doc.lineAt(at).number,
    message: "This line doesn't parse.",
    severity: 'error',
  }
}

// Lezer's JS grammar is forgiving (it accepts `function ()` with no name), so the browser's own
// parser checks too: compiling, never running, the script. AsyncFunction so top-level await parses.
// Module syntax (import/export) can't be compiled this way; modules get the lezer check only.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
  body: string,
) => unknown

/** The first JS parse error, or null. line 0: the browser found one but gave no line. */
function jsParseError(state: EditorState): Problem | null {
  const own = lezerError(state)
  if (own) return own
  const text = state.sliceDoc()
  if (/^\s*(import|export)\b/m.test(text)) return null
  try {
    new AsyncFunction(text)
    return null
  } catch (e) {
    return { line: 0, message: (e as Error).message, severity: 'error' }
  }
}

export interface Editor {
  view: EditorView
  text(): string
  /** Replace the text (an outside change), keeping the caret where it was if it still fits. */
  setText(text: string): void
  /** Problems from outside (runtime errors, a CSS parse error); shown with the parse errors. */
  setProblems(problems: readonly Problem[]): void
  /** The JS parse error, if any (the host refuses to save a script that doesn't parse). */
  parseError(): Problem | null
  reveal(line: number): void
  focus(): void
  destroy(): void
}

export function createEditor(
  parent: HTMLElement,
  options: {
    file: string
    text: string
    onChange: (text: string) => void
    readOnly?: boolean
  },
): Editor {
  const lang = langOf(options.file)
  let external: readonly Problem[] = []
  const crlf = options.text.includes('\r\n')
  const toDiagnostics = (state: EditorState, list: readonly Problem[]): Diagnostic[] =>
    list
      .map((p) => (p.line === 0 ? { ...p, line: state.doc.lines } : p))
      .filter((p) => p.line >= 1 && p.line <= state.doc.lines)
      .map((p) => {
        const l = state.doc.line(p.line)
        return { from: l.from, to: l.to, severity: p.severity, message: p.message }
      })

  const state = EditorState.create({
    doc: options.text,
    extensions: [
      crlf ? EditorState.lineSeparator.of('\r\n') : [],
      lineNumbers(),
      foldGutter(),
      lintGutter(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      syntaxHighlighting(highlight),
      theme,
      language(lang),
      linter(
        (view) => {
          const own = lang === 'js' ? jsParseError(view.state) : null
          return toDiagnostics(view.state, own ? [own, ...external] : external)
        },
        { delay: 300 },
      ),
      keymap.of([
        ...(lang === 'js' ? [] : [{ key: 'Tab', run: expandAbbreviation }]),
        indentWithTab,
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...completionKeymap,
        ...lintKeymap,
      ]),
      EditorState.readOnly.of(!!options.readOnly),
      EditorView.contentAttributes.of({ 'aria-label': `${options.file} editor` }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) options.onChange(u.state.sliceDoc())
      }),
    ],
  })
  const view = new EditorView({ state, parent })

  return {
    view,
    text: () => view.state.sliceDoc(),
    setText(text) {
      if (text === view.state.sliceDoc()) return
      const head = Math.min(view.state.selection.main.head, text.length)
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: EditorSelection.cursor(head),
      })
    },
    setProblems(problems) {
      external = problems
      // Set them now, and again after any lint run already in flight: that run read the old list
      // and its result lands a few microtasks later, which would put a cleared problem back.
      const apply = () => {
        if (!view.dom.isConnected) return
        const own = lang === 'js' ? jsParseError(view.state) : null
        view.dispatch(
          setDiagnostics(
            view.state,
            toDiagnostics(view.state, own ? [own, ...external] : external),
          ),
        )
      }
      apply()
      setTimeout(apply, 0)
    },
    parseError: () => (lang === 'js' ? jsParseError(view.state) : null),
    reveal(line) {
      const l = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)))
      view.dispatch({
        selection: EditorSelection.cursor(l.from),
        effects: EditorView.scrollIntoView(l.from, { y: 'center' }),
      })
      view.focus()
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  }
}

/**
 * Side by side: theirs (left, read-only) and mine (right, editable), changes marked. Compare in
 * the conflict banner opens this; "Keep mine" then saves the right side.
 */
export function createCompare(
  parent: HTMLElement,
  options: { file: string; mine: string; theirs: string; readOnly?: boolean },
) {
  const lang = language(langOf(options.file))
  const base = [lineNumbers(), syntaxHighlighting(highlight), theme, ...lang]
  const merge = new MergeView({
    parent,
    a: {
      doc: options.theirs,
      extensions: [...base, EditorState.readOnly.of(true), EditorView.editable.of(false)],
    },
    b: {
      doc: options.mine,
      extensions: options.readOnly
        ? [...base, EditorState.readOnly.of(true), EditorView.editable.of(false)]
        : [...base, history(), keymap.of([...defaultKeymap, ...historyKeymap])],
    },
    highlightChanges: true,
    gutter: true,
  })
  return { mine: () => merge.b.state.sliceDoc(), destroy: () => merge.destroy() }
}
