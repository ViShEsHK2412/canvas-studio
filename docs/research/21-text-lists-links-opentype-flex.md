# 21 — Text lists, links in text, OpenType features, auto layout extras

> **Scope.** Four features, specified closely enough to build: (1) bulleted and numbered lists, (2) links in text, (3) OpenType features, (4) auto layout space-around / space-evenly and reverse direction.
> **Sources.** **open-pencil** ([github.com/open-pencil/open-pencil](https://github.com/open-pencil/open-pencil), MIT, branch `master`, read 2026-12-05 through raw.githubusercontent.com and the tree API). **Penpot** ([github.com/penpot/penpot](https://github.com/penpot/penpot), MPL-2.0, branch `develop`). **Figma**: Plugin API typings (`TextNode`, `setRangeListOptions`, `setRangeIndentation`, `setRangeHyperlink`, `getRangeOpenTypeFeatures`, `primaryAxisAlignItems`, `itemReverseZIndex`) and Figma's help center. Figma's `.fig` line fields come from open-pencil's `.fig` codec, which reads and writes them.
> **Our files read.** `packages/schema/src/node.ts` (Font, RunStyle, TextRun, TextContent, Layout), `packages/schema/src/files.ts` (FORMAT_VERSION 2, migrations), `packages/codec/src/css.ts` (fontCss, runCss, TEXT_RULES, layoutCss), `apps/editor/src/canvas/frameRenderer.ts` (`applyText`), `apps/editor/src/text/{lexical,runs,textEdit}.ts`, `apps/editor/src/ui/inspector/{text,sections,align}.tsx/.ts`, `apps/editor/src/canvas/{dropTarget,spacing}.ts`, `apps/editor/src/ui/shortcuts.ts`.
> **Licences.** We may port open-pencil code with its MIT notice in the file header. Penpot is MPL-2.0: this doc takes only its value sets and constants from it, and copies no code. If Penpot code is adapted later, that file keeps the MPL notice. tldraw is used for ideas only, and none is used here.
> **Confidence markers.** **[src]** means read in source this session. **[api]** means the Figma Plugin API surface. **[verify]** means Figma UI behaviour from memory or help-center wording that was not checked live; check it in Figma before building.

---

## 0. Summary of schema changes (all in one FORMAT_VERSION 3 bump)

| # | Where | Change |
|---|---|---|
| S1 | `TextContent` | `paragraphs?: ParagraphStyle[]`: one entry per paragraph, by index, with trailing plain entries trimmed. `ParagraphStyle = { list?: 'bullet' \| 'number', level?: 1..5 }` |
| S2 | `Font` | `listSpacing?: 0..1000` (px between two list items), `hangingList?: boolean` (markers hang outside the box) |
| S3 | `RunStyle` | `link?: LinkUrl` (http, https or mailto only, at most 2048 characters) |
| S4 | `Font` and `RunStyle` | `features?: Partial<Record<FeatureTag, boolean>>` (OpenType on/off per tag) |
| S5 | `Layout` | `justify` gains `'space-around' \| 'space-evenly'`; new `reverse?: boolean` (row-reverse / column-reverse) |
| S6 | `files.ts` | `FORMAT_VERSION = 3`; `migrations[2] = (d) => d` (identity) |

The build order is in §6.

---

## 1. Text lists

### 1.1 How the references store lists

| Reference | Model | Source |
|---|---|---|
| Figma (`.fig`) | `textData.lines[]`: **one entry per paragraph** with `lineType: 'PLAIN' \| 'ORDERED_LIST' \| 'UNORDERED_LIST' \| 'CHECKLIST'`, `indentationLevel`, `isFirstLineOfList`, `listStartOffset`, `sourceDirectionality`, `styleId` (that paragraph's own spacing override) and `isLineChecked` | open-pencil `packages/fig/src/node-change/text/lines.ts` (`LINE_TYPES`, `importParagraphStyles`, `exportTextLines`) **[src]** |
| Figma (Plugin API) | `setRangeListOptions(start, end, {type: 'ORDERED' \| 'UNORDERED' \| 'NONE'})`, `setRangeIndentation(start, end, n)`, node `listSpacing`, `hangingList`, `hangingPunctuation`, `paragraphIndent`, `paragraphSpacing` | **[api]** |
| open-pencil | `SceneNode.textParagraphs: TextParagraphStyle[]`, "one entry per paragraph of `text`, in order. Missing entries are plain paragraphs, so text without lists keeps this empty". `TextParagraphStyle = { listType: 'NONE'\|'ORDERED'\|'UNORDERED'\|'CHECKLIST', indentation: number, checked?, listSpacing?, paragraphSpacing?, paragraphIndent? }`. Node fields: `listSpacing`, `paragraphSpacing`, `paragraphIndent`, `hangingList` | `packages/scene-graph/src/types.ts` L473–494, L886–894 **[src]** |
| open-pencil | `MAX_LIST_INDENTATION = 5`. A list item's indentation is clamped to 1..5. A paragraph that leaves a list goes back to 0. Trailing plain paragraphs are trimmed (`trimParagraphStyles`) | `packages/scene-graph/src/text/paragraphs.ts` **[src]** |
| Penpot | A **paragraph attribute** `:list-style-type`, either `"none"` or `"disc"`. It is bullets only and sits behind the `text-editor-wasm-v1-lists` flag. Older paragraphs that lack it read as `"none"` | `common/src/app/common/types/text.cljc` (`text-list-attrs`, `default-list-attrs`, `list-paragraph?`), `frontend/.../menus/text.cljs` `list-options*` **[src]** |
| Penpot | Bullets **hang outside the text box**. Disc radius 0.16 em (at least 1.5 px), gap 0.33 em, centre 0.32 em above the baseline | `render-wasm/src/shapes/text.rs` L321–328 **[src]** |

All three keep list state **per paragraph**, outside the character runs. We do the same.

### 1.2 Behaviour rules

| Rule | Value | Source |
|---|---|---|
| Kinds | Bulleted and numbered. (Checklists are FigJam only, so we leave them out) | Figma design panel; open-pencil `listOptions` also offers CHECKLIST for FigJam **[src]** |
| Toggle bulleted | **Ctrl/Cmd+Shift+8** | open-pencil `packages/vue/src/canvas/text-edit/keyboard.ts` `metaShiftKeyActions.Digit8` ("Figma's list shortcuts") **[src]** |
| Toggle numbered | **Ctrl/Cmd+Shift+7** | same, `Digit7` **[src]** |
| Toggle semantics | If every paragraph in range already has that type, they become plain; otherwise they all take that type | open-pencil `paragraphs.ts` (vue) `toggleListType` **[src]** |
| Range a list command applies to | While editing: the paragraphs the selection touches (a caret touches its own paragraph; a range that ends right after `\n` does not reach the next one). With the layer selected but not edited: the whole text | open-pencil `listRange`, `paragraphStylesInRange` **[src]** |
| Becoming a list item | `level` becomes `max(1, level)`. Leaving the list sets `level` back to 0 | open-pencil `withListType` **[src]** |
| Tab / Shift+Tab | In a list item: level +1 / −1, clamped to 1..5, applied to the list items in range only. Outside a list, Tab keeps its default (we insert `\t`) | open-pencil keyboard.ts ("Tab nests a list item and Shift+Tab unnests it; outside a list Tab keeps its default"), `changeIndentation` **[src]** |
| Enter in a non-empty item | The new paragraph takes the item's style (same type and level) | open-pencil `paragraphStylesAfterEdit` ("paragraphs an inserted newline starts take its style") **[src]** |
| Enter on an **empty** item | Level > 1: outdent one level. Level 1: the paragraph becomes plain and no new paragraph is inserted | **[verify]** Figma ends a list on a double Enter; outdenting first is the Google Docs convention. open-pencil does not do this |
| Backspace at offset 0 of an item (caret only) | Removes the marker: the paragraph becomes plain at level 0 and keeps its text. The next Backspace joins it to the paragraph above | **[verify]** Figma; common editor convention |
| Joining paragraphs (deleting a `\n`) | The joined paragraph keeps the **first** paragraph's style | open-pencil `paragraphStylesAfterEdit` **[src]** |
| Paste of several lines into an item | Every new paragraph takes the item's style | open-pencil (same function) **[src]** |
| Numbering | Each level counts its own items. A deeper item leaves the count above it running, a shallower item restarts the counts below it, and a plain paragraph or an item of the other type restarts the count | open-pencil `textListItems` **[src]** |
| Number format by level | Cycles decimal → lower-alpha → lower-roman (levels 1, 2, 3, then 4 = decimal). The marker is the number plus `.` | open-pencil `listNumberFormat`, `listMarker` **[src]** |
| Bullet | `•` at every level | open-pencil `LIST_BULLET` **[src]** |
| Indent per level | 1.5 em | open-pencil `packages/dom-css/src/export/text.ts` `LIST_INDENT_EMS = 1.5` **[src]** |
| List spacing | Space between **two list items**. Paragraph spacing applies everywhere else | open-pencil `spaceAfter` (dom-css export), `types.ts` comment on `listSpacing` **[src]** |
| Hanging list | The markers of the first level sit outside the box, so level 1 has no indent | open-pencil `blockContent` ("A hanging list's markers stand outside the text, so its first level has no indent"); Penpot always hangs **[src]** |
| Wide numbers | Figma widens ordered indents by the extra digits of the largest top-level number | open-pencil `topLevelNumberDigits` **[src]**. We defer it: CSS `::marker` right-aligns numbers in the padding by itself |
| Hanging punctuation | **Not offered.** CSS `hanging-punctuation` works only in Safari, and our renderer is Chrome | Figma Plugin API `hangingPunctuation` **[api]**; MDN compat |
| Markers' style | open-pencil styles every marker in a group with the group's first character. With CSS, `::marker` takes the **paragraph's** (the node's) font. We accept that difference | open-pencil `TextListItem.groupStart` **[src]** |

### 1.3 Schema (S1, S2)

```ts
// packages/schema/src/node.ts
/** Figma nests list items at most this deep (open-pencil MAX_LIST_INDENTATION). */
export const MAX_LIST_LEVEL = 5

/**
 * One paragraph's list state (Figma `textData.lines[i]`, open-pencil `TextParagraphStyle`,
 * Penpot paragraph `:list-style-type`). `{}` is a plain paragraph.
 */
export const ParagraphStyle = z
  .strictObject({
    list: z.enum(['bullet', 'number']).optional(),
    /** Nesting, 1..5. Only list items have one; when it is left out, a list item is level 1. */
    level: z.number().int().min(1).max(MAX_LIST_LEVEL).optional(),
  })
  .refine((p) => p.level === undefined || p.list !== undefined, 'only list items have a level')
export type ParagraphStyle = z.infer<typeof ParagraphStyle>

export const TextContent = z
  .strictObject({
    characters: z.string().max(100_000),
    runs: z.array(TextRun).max(MAX_TEXT_RUNS).default([]),
    /**
     * Per paragraph (characters split at '\n'), by index. Missing entries are plain, and a
     * trailing run of `{}` is trimmed, so text without lists has no `paragraphs` at all.
     */
    paragraphs: z.array(ParagraphStyle).max(100_001).optional(),
  })
  .superRefine((t, ctx) => {
    if (!t.paragraphs) return
    let count = 1
    for (let i = t.characters.indexOf('\n'); i !== -1; i = t.characters.indexOf('\n', i + 1)) count++
    if (t.paragraphs.length > count)
      ctx.addIssue({ code: 'custom', message: 'more paragraph styles than paragraphs', path: ['paragraphs'] })
  })

// Font gains:
  /** px between two list items (Figma / open-pencil `listSpacing`). Paragraph spacing applies elsewhere. */
  listSpacing: finite.min(0).max(1000).optional(),
  /** List markers hang outside the text box (Figma / open-pencil `hangingList`). */
  hangingList: z.boolean().optional(),
```

**Why this shape (an array by paragraph index, outside the runs):**

1. **Not on `runs`.** Runs are character ranges, and `fromLines` (runs.ts) deliberately **merges runs across `\n`** (break 2g M3). Per-paragraph state on a run would merge away or split runs. Figma, open-pencil and Penpot all keep list state per paragraph, apart from the runs.
2. **An array, not a record keyed by index (`{"3": {...}}`).** Both shift the same way on edit, but an array is what open-pencil (`textParagraphs`) and Figma (`lines[]`) use. That makes the ports line for line (`paragraphStyleAt`, `trimParagraphStyles`, `paragraphStylesInRange`). It also needs no sorting or string keys, and validates with one length check.
3. **Not character offsets.** Offsets drift on every edit. A paragraph index comes from the count of `\n`. In the editor we never do offset arithmetic, because each Lexical paragraph node carries its own style (§1.6) and reading gives the array back.
4. **Optional, trimmed, `{}` for plain.** Text without lists stays byte-for-byte the same as today (no diffs in the files, journal or MCP snapshots). That follows open-pencil's "text without lists keeps this empty".
5. **No per-paragraph spacing overrides** (open-pencil has `listSpacing?/paragraphSpacing?/paragraphIndent?` per paragraph). They can be added later as optional keys without another bump of the shape.

Ops replace `text` whole, so an agent that sets `characters` alone drops `paragraphs` (it is optional). The MCP `describe` text has to say this.

### 1.4 Codec: CSS and HTML

The canvas DOM must stay the DOM Lexical edits (css.ts `TEXT_RULES` comment: "one `<p>` per paragraph … so entering edit mode moves nothing"). So **lists render as flat `<p>` elements with `display: list-item`**, not `ul`/`ol`. The canvas and Lexical then share one DOM. Semantic `ul`/`ol` is for the P6 HTML export only (§1.5).

New pure function in `packages/codec/src/text.ts`, a port of open-pencil `textListItems` (MIT notice, two kinds, no checklist):

```ts
export interface ListMark { list: 'bullet' | 'number'; level: number; ordinal: number }
/** One entry per paragraph: null for plain. Numbering as open-pencil textListItems. */
export function listMarks(text: TextContent | undefined): (ListMark | null)[]
/** Attributes and inline CSS for paragraph i's <p> (frameRenderer and Lexical both call this). */
export function paragraphAttrs(mark: ListMark | null): { attrs: Record<string, string>; css: Css }
//  bullet → attrs { 'data-list': 'bullet', 'data-level': '2' }
//  number → attrs { 'data-list': 'number', 'data-level': '1' }, css { 'counter-set': 'list-item 3' }
```

`counter-set` forces the exact ordinal open-pencil computes. The UA's automatic `list-item` increment runs first and `counter-set` then overrides it (CSS Lists 3; Chrome 85+). The numbering rules therefore live in one tested TS function, not in CSS counter scoping.

Additions to `TEXT_RULES`, written out in full:

```css
[data-text] > p[data-list] { display: list-item; list-style-position: outside; }
[data-text] > p[data-list="bullet"] { list-style-type: disc; }
[data-text] > p[data-list="number"][data-level="1"],
[data-text] > p[data-list="number"][data-level="4"] { list-style-type: decimal; }
[data-text] > p[data-list="number"][data-level="2"],
[data-text] > p[data-list="number"][data-level="5"] { list-style-type: lower-alpha; }
[data-text] > p[data-list="number"][data-level="3"] { list-style-type: lower-roman; }
/* 1.5em per level (open-pencil LIST_INDENT_EMS); hanging lists drop level 1's indent. */
[data-text] > p[data-level="1"] { padding-inline-start: var(--cs-list-hang, 1.5em); }
[data-text] > p[data-level="2"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 1.5em); }
[data-text] > p[data-level="3"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 3em); }
[data-text] > p[data-level="4"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 4.5em); }
[data-text] > p[data-level="5"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 6em); }
/* List spacing between two items; outranks the p + p paragraph-spacing rule. */
[data-text] > p[data-list] + p[data-list] { margin-top: var(--cs-list-spacing, 0px); }
/* Gradient text has color: transparent; the marker keeps a visible colour. */
[data-text] > p::marker { color: var(--cs-marker-color, currentColor); }
```

`fontCss` additions:

| Font | CSS |
|---|---|
| `listSpacing: n` (n > 0) | `--cs-list-spacing: npx` |
| `hangingList: true` | `--cs-list-hang: 0px` |
| gradient fills (already `color: transparent`) | `--cs-marker-color: <first stop of the top gradient>` |

`em` in the padding resolves at the `<p>`, which is the node's font size, so a run at a larger size does not widen the indent (open-pencil uses the group's first character instead; we accept the difference). With hug width, the padding is inside the box, so the measured width includes the markers. With `hangingList`, the level-1 markers overflow the box on the left, as in Penpot and Figma. Text boxes don't clip, but `maxLines` sets `overflow: hidden` and clips hanging markers. Document that as a known limit, or skip `overflow` when `hangingList` is set.

`frameRenderer.applyText`: for each `<p>`, apply `paragraphAttrs(listMarks(node.text)[i])`. The cache key already covers `node.text`. `node.font.listSpacing` and `node.font.hangingList` go through `cssFor`.

### 1.5 HTML export (P6)

Port open-pencil `packages/dom-css/src/export/text.ts` `blockContent`/`openList`/`closeListsFor` (MIT). It nests `<ul>`/`<ol>` by level, with `padding-inline-start: 1.5em` per level (0 at level 1 when hanging), `list-style-type` per level as in §1.4, `margin-bottom` = list spacing on each `li`, and a markerless `li` for a skipped level. The export must look the same as the flat-`<p>` canvas. Add a Playwright pixel test (canvas frame vs exported page) for a 3-level mixed list.

### 1.6 Editing (Lexical, plain-text plugin)

| Piece | Spec |
|---|---|
| State | `paragraphStyleState = createState('canvasParagraph', { parse, isEqual })` on **ParagraphNode** (Lexical node state works on any node, like `runStyleState` on TextNode) |
| Load / save | `$writeLines(lines, paragraphs)` sets each paragraph's state. `$readLines()` also returns `paragraphs` (each root child's state, `{}` for none). `fromLines(lines, paragraphs)` trims trailing `{}` and leaves the key out when empty. `toLines` is unchanged, and `paragraphs` passes through |
| DOM | `editor.registerUpdateListener` → after each update, compute `listMarks` over all paragraphs (numbering depends on its neighbours) and apply `paragraphAttrs` to `editor.getElementByKey(key)` (attributes, plus `style.setProperty('counter-set', …)` or `removeProperty`). Lexical's `ParagraphNode.updateDOM` only touches `padding-inline-start` through `__indent`, which we never set |
| Enter | Extend the existing `paragraph()` handler (textEdit.ts, `INSERT_PARAGRAPH_COMMAND`/`INSERT_LINE_BREAK_COMMAND`). If the caret is collapsed in an **empty** list paragraph: level > 1 → level −1, else → `{}`, and return without inserting. Otherwise read the anchor paragraph's state, call `insertParagraph()`, and set the same state on the new paragraph (do not rely on Lexical copying node state) |
| Paste | `insert()` calls `at.insertParagraph()` directly. Route it through the same helper, `$insertParagraphKeepingList()`, so pasted lines continue the list |
| Backspace | `KEY_BACKSPACE_COMMAND` at HIGH priority: a collapsed caret at offset 0 of a list paragraph → set the state to `{}`, `preventDefault`, return true |
| Tab | The existing `KEY_TAB_COMMAND`: if any paragraph in the selection is a list item → change the level ±1 (Shift = −1) on the list items, clamped to 1..5. Otherwise insert `'\t'` as today |
| Ctrl+Shift+8 / 7 | Add `'Shift+Digit8': 'bullet'` and `'Shift+Digit7': 'number'` to the textEdit key handler, as a list action (not a run format). When the layer is selected but not edited, add two `shortcuts.ts` entries (`Mod+Shift+Digit8`, `Mod+Shift+Digit7`, scope: text layers selected) that apply to all paragraphs of every selected text layer. Neither combination is bound today (checked `shortcuts.ts`) |
| Undo | No change: the whole `text` value is one op |
| Clipboard | Plain text only, so lists are not carried by copy/paste. That is acceptable for now |

### 1.7 Panel

All of this goes in the Typography "…" popover, **Basics** tab (§3.5 adds the tabs). It ports open-pencil `TypographySection.vue` "Lists and paragraphs".

| Row | Control | Source |
|---|---|---|
| List | `Segmented` label "List": None (`Minus`), Bulleted (`List`), Numbered (`ListOrdered`). Shows Mixed with no option selected. Beside it, an `IconButton` "Hanging list" (`ListIndentDecrease`, `aria-pressed`) | open-pencil `listOptions` + `hanging-lists` IconButton **[src]**; Penpot `list-options*` radio (none/disc) **[src]** |
| Spacing | `[Paragraph spacing (Pilcrow)] [List spacing (BetweenVerticalStart)]`. List spacing is `unavailable="no list in this text"` when no paragraph is a list item | open-pencil `paragraphFields` (list spacing disabled when listType NONE) **[src]** |
| Max lines | Moves to its own row. Its handle icon changes from `ListOrdered` (now the numbered-list icon) to `Rows3` | ours |

Leave out paragraph indent (open-pencil has it) unless asked. It would be `Font.paragraphIndent` → `text-indent` on non-list `<p>`.

---

## 2. Links in text

### 2.1 Behaviour rules

| Rule | Value | Source |
|---|---|---|
| Storage | Per character range: Figma `hyperlink: {type: 'URL'\|'NODE', value}` on the style override; open-pencil `CharacterStyleOverride.hyperlink?: HyperlinkTarget \| null` | Figma `setRangeHyperlink` **[api]**; open-pencil `types.ts` L505–564 **[src]** |
| Our subset | URL only (no `NODE` links: we have no prototype navigation, PLAN non-goal) | — |
| Accepted URL | Figma (measured by open-pencil): `^(?:https?:\/\/[^\s/?#]+\S*\|mailto:\S+\|tel:\S+)$`. **We allow http, https and mailto only** (task rule) | open-pencil `packages/core/src/text/links.ts` `LINK_URL` ("Measured in live Figma (2026-10-11)") **[src]** |
| Typed without a scheme | A bare host `example.com/x` gets `https://`; a bare email `a@b.co` gets `mailto:`; empty removes the link; anything else is invalid (field shows the error state, nothing changes) | open-pencil `linkFromInput`, `BARE_HOST`, `BARE_EMAIL` **[src]** |
| Add link | **Ctrl/Cmd+K** while editing text with a range | open-pencil keyboard.ts `KeyK: addLink` **[src]**; Figma **[verify]** |
| Ctrl+K conflict | Outside text editing, Ctrl+K stays our command palette (`CommandPalette.tsx`), which also has Ctrl+/. Inside a text session Lexical has the key first, so it is the link command | ours |
| Paste a URL over a selected range | Makes the range a link instead of replacing it. This applies only when the pasted text is a single line that `linkFromInput` accepts | **[verify]** Figma |
| Whole layer | With the layer selected (not editing), the panel's link field applies to all of its text | open-pencil `LinkField.vue` ("or of the whole text when none are selected") **[src]** |
| Look | A link draws **in the text's own colour and decoration**: no browser link style. When a link is created, add `decoration: 'underline'` to the range where none is set. Removing a link removes underline only where it equals the link's range | open-pencil dom-css `linkElement` ("as in Figma, not in a browser's link style") **[src]**; auto-underline on create **[verify]** |
| Typing at a link's end | The new characters do **not** take `link` (or the underline the link added) | common editor convention **[verify]** |
| Open a link | Never by clicking on the canvas (frames are iframes, so no navigation). Only from the link popover's "Open link" button: `window.open(url, '_blank', 'noopener,noreferrer')` | ours |
| Penpot | Has no text links (no link attribute in `text-node-attrs`/`paragraph-attrs`) | `types/text.cljc` **[src]** |

### 2.2 Schema (S3)

```ts
// packages/schema/src/node.ts
/** Links Figma accepts (open-pencil core/text/links.ts LINK_URL), without tel:. */
const LINK_URL = /^(?:https?:\/\/[^\s/?#]+\S*|mailto:\S+)$/
const FOLLOWABLE = new Set(['http:', 'https:', 'mailto:'])
export const LinkUrl = z
  .string()
  .max(2048)
  .regex(LINK_URL, 'links are http(s):// or mailto: addresses')
  .refine((v) => !UNSAFE_TEXT.test(v), 'links cannot contain control or text-direction characters')
  .refine((v) => {
    try { return FOLLOWABLE.has(new URL(v).protocol) } catch { return false }
  }, 'not a valid link')

// RunStyle gains:
  /** Where the range links to (Figma `hyperlink` of type URL). Export renders an <a>. */
  link: LinkUrl.optional(),
```

`sameStyle` (runs.ts) and `runStyleState.isEqual` already compare every key, so neighbouring runs with different links never merge.

### 2.3 Codec and export

| Context | Output |
|---|---|
| `runCss(style)` | No change for `link`: the look comes from `decoration`/`color` only |
| Canvas (`frameRenderer.applyText`) | Stays a `<span>`. Add `data-link=""` for overlays and tests. **No `<a>` on the canvas**, so clicks in the frame iframe never navigate |
| Lexical | Stays a TextNode with the run state. No LinkNode (we use the plain-text plugin) |
| HTML/React export (P6) | `<a href="{url}" style="color: inherit; text-decoration-line: none; …runCss">` (open-pencil `linkElement` order: its defaults first, then the run's CSS). Add `target="_blank" rel="noopener noreferrer"` for http(s) links and no `target` for `mailto:`. Escape the attribute value. **Validate again at export** with `new URL()` and the protocol allow-list (open-pencil `linkHref` does the same), because journal replay and hand-edited files skip the panel. Merge neighbouring pieces only when both `href` and CSS match (open-pencil `inlineContent`) |

### 2.4 Editing UI

**Link popover** (new, `apps/editor/src/ui/inspector/linkPopover.tsx`, uses our `Popover`):

| Part | Spec | Source |
|---|---|---|
| Anchor | The selection's client rect (`window.getSelection().getRangeAt(0).getBoundingClientRect()` inside the frame iframe, mapped to the editor viewport), placed below it with an 8 px gap. It flips above when there is no room | open-pencil `LinkField` is a panel field; Figma shows a popover at the text **[verify]** |
| Width | 264 px (the same as the text "…" popover) | ours (text.tsx) |
| Row | `[Input type="url", 1fr, placeholder "Paste or type a link"] [IconButton "Open link" (ExternalLink), only when a link is set] [IconButton "Remove link" (Unlink), only when a link is set]` | open-pencil `LinkField.vue` (input + `icon-lucide-unlink`) **[src]** |
| Keys | Enter commits; Escape reverts and closes, then focus and the selection go back to Lexical; blur commits | open-pencil `@enter="commit" @blur="commit" @keydown.escape="revert"` **[src]** |
| Invalid | `aria-invalid`, field error state, and the hint "Use a web address (https://…) or an email address". Nothing is committed | open-pencil `invalid` state **[src]** |
| Caret inside a link, Ctrl+K | Expand the selection to the whole link run and open the popover with its URL | ours |
| Commit | `$patchSelection(() => ({ link, decoration? }))` → the normal run-style path (textStyle.ts), one undo step named "link" |  |

**Panel.** Add a "Link" row (the same input and Unlink button) to the Typography "…" popover, Basics tab, under the spacing rows. It is shown when one text layer is selected, or while editing with a range (open-pencil shows `LinkField` for a single node).

---

## 3. OpenType features

### 3.1 What Figma exposes

Figma's Type settings → **Details** tab groups features by section, and **shows only features the current font has**. open-pencil mirrors this exactly ("grouped as Figma's type details group them"), from `packages/vue/src/controls/typography/features.ts` **[src]**:

| Section | Features (tag) | Control |
|---|---|---|
| Panel switches (main Typography) | Standard ligatures `liga`, Contextual alternates `calt`, Kerning `kern` | switches. open-pencil `commonFeatures` **[src]** |
| Case select | Small caps `smcp`, Forced small caps `smcp`+`c2sc` | Case options. open-pencil `textCaseOptions` → `font-variant-caps` **[src]** |
| Letter case | Case-sensitive forms `case`, Capital spacing `cpsp` | switches |
| Numbers | **Style** select: Default · Proportional lining (`pnum`+`lnum`) · Tabular lining (`tnum`+`lnum`) · Proportional old-style (`pnum`+`onum`) · Tabular old-style (`tnum`+`onum`). **Position** select: Normal · Superscript `sups` · Subscript `subs`. Switches: Fractions `frac`, Slashed zero `zero` | `NUMBER_STYLE_FEATURES`, `numberStyleChanges`, `numberPositionChanges` **[src]** |
| Letterforms | Discretionary ligatures `dlig`, Ordinals `ordn`, Stylistic alternates `salt`, Swash `swsh`, Titling alternates `titl`, Historical ligatures `hlig` | switches |
| Stylistic sets | `ss01`–`ss20`, labelled with the font's own names when it has them | switches, only those present |
| Character variants | `cv01`–`cv99` | switches, only those present |
| Hidden | Features a font applies by itself (`ccmp`, `locl`, `mark`, `rlig`, `init`/`medi`/`fina`, `numr`/`dnom`, …) are never offered | `AUTOMATIC` set **[src]** |
| Default-on | `liga`, `clig`, `calt`, `kern`, `rlig`, `ccmp`, `locl`, `mark`, `mkmk`: "on" means not stored, and off is stored as `false` | `DEFAULT_ON` **[src]** |
| Stored as | `FontFeature[] = {tag, enabled}` per node and per range. Setting the default removes the entry (`withFeatures(..., null)`) | `types.ts` L500, `withFeatures` **[src]** |
| Figma API | `getRangeOpenTypeFeatures` / `openTypeFeatures` (read-only in plugins) | **[api]** |
| Penpot | **No OpenType features UI** (`typography.cljs` and `text.cljs` have only family, variant, size, spacing, case, decoration, direction and lists) | **[src]** |

### 3.2 Keeping it minimal

Figma and open-pencil list only the features a font has. They read GSUB/GPOS (open-pencil `FontFeatureInfo` from harfbuzz). We render with the browser, from local fonts. Two steps:

* **Phase A (fixed set, no detection).** Offer only the high-value, widely supported set: numbers style and position, `frac`, `zero`, `case`, `liga`, `calt`, `dlig`, `ordn`, `salt` and `kern`. Under the Details tab caption, add the one-line note "Fonts without a feature ignore it."
* **Phase B (detection).** `queryLocalFonts()` → `FontData.blob()` → read the font's `GSUB`/`GPOS` `FeatureList` tags (a ~80-line parser of the table directory plus `FeatureList`, no dependency; for `.ttc` take the face that matches the PostScript name). Cache by PostScript name. Then filter the panel exactly as open-pencil `fontFeatureSections` does, and add the Stylistic sets (`ss01`–`ss20`, named from the `name` table `featureParams` when present) and `cpsp`/`swsh`/`titl`/`hlig`. Character variants stay out (rare, noisy).

### 3.3 Schema (S4)

```ts
// packages/schema/src/node.ts
const SS = Array.from({ length: 20 }, (_, i) => `ss${String(i + 1).padStart(2, '0')}`) as [string, ...string[]]
export const FeatureTag = z.enum([
  'liga', 'calt', 'kern', 'dlig', 'hlig',
  'case', 'cpsp',
  'pnum', 'tnum', 'lnum', 'onum', 'frac', 'zero', 'sups', 'subs',
  'ordn', 'salt', 'swsh', 'titl',
  ...SS,
])
/**
 * OpenType switches (Figma Type details, open-pencil `fontFeatures`). Only stored when they differ
 * from the font's default: `liga`/`calt`/`kern` stored as false, the rest as true.
 */
export const FontFeatures = z.partialRecord(FeatureTag, z.boolean())   // zod 4.6: partialRecord, not record (record with an enum key is exhaustive)

// Font gains:     features: FontFeatures.optional(),
// RunStyle gains: features: FontFeatures.optional(),
```

Writers must keep the stored map minimal: drop a key when it is set to its default. Number style writes exactly the pair (`numberStyleChanges`: the chosen two `true`, the other two removed), and Position writes `sups`/`subs` the same way. Port the open-pencil `features.ts` helpers (`withFeatures`, `numberStyleOf`, `numberPositionOf`, `numberStyleChanges`, `numberPositionChanges`) with their MIT notice, using lower-case tags.

### 3.4 CSS mapping

A single property is the source of truth: **`font-feature-settings`**, with tags sorted alphabetically so the output is stable. The one exception is `kern`, which maps to `font-kerning`.

| Stored | CSS emitted | Readable equivalent (for docs/export comments only) |
|---|---|---|
| `kern: false` | `font-kerning: none` | — |
| `liga: false` | `"liga" 0` | `font-variant-ligatures: no-common-ligatures` |
| `calt: false` | `"calt" 0` | `font-variant-ligatures: no-contextual` |
| `dlig` / `hlig` | `"dlig" 1` / `"hlig" 1` | `discretionary-ligatures` / `historical-ligatures` |
| `tnum` / `pnum` / `lnum` / `onum` | `"tnum" 1` … | `font-variant-numeric: tabular-nums / proportional-nums / lining-nums / oldstyle-nums` |
| `frac` | `"frac" 1` | `font-variant-numeric: diagonal-fractions` |
| `zero` | `"zero" 1` | `font-variant-numeric: slashed-zero` |
| `ordn` | `"ordn" 1` | `font-variant-numeric: ordinal` |
| `sups` / `subs` | `"sups" 1` / `"subs" 1` | `font-variant-position: super / sub`. Not used, because Safari *synthesizes* a fallback there and Figma doesn't |
| `case`, `cpsp`, `salt`, `swsh`, `titl`, `ssNN` | `"case" 1` … | (`font-variant-alternates` needs `@font-feature-values`, so we don't use it) |

**Inheritance problem.** `font-feature-settings` is one value. A `<span>` that sets it **replaces** the paragraph's whole list instead of adding to it. So:

* `fontCss(node)` emits the node's list.
* `runCss(style, base?: Font)` gains an optional `base`. When `style.features` is set it emits the **merged** list `{...base.features, ...style.features}`. When the run has no features it emits nothing and inherits.
* Callers pass the base: `frameRenderer.applyText` has `node.font`; Lexical `cssOf(style)` becomes `cssOf(style, base)` with `registerRunStyles(editor, () => session.node.font)`. The caret-style map stays keyed by CSS text, so this still works.

Chrome note: Chrome turns off optional ligatures when `letter-spacing ≠ 0`. Whether an explicit `"liga" 1` brings them back has to be checked once in a test. If it doesn't, don't fight it.

### 3.5 Panel anatomy (Typography "…" popover)

Figma UI3's Type settings popover has tabs (**Basics** / **Details**, plus Variable for variable fonts) **[verify tab names]**. open-pencil instead puts the common switches in the panel and the rest in a "More features ›" popover. We stay minimal: **the main Typography section does not change**. The existing "…" popover gets a two-option `Segmented` tab bar at the top, 264 px wide.

**Basics** (today's content plus §1.7 and §2.4):
1. Case (Segmented)
2. Decoration (Segmented)
3. List (Segmented) + Hanging list (IconButton)
4. `[Paragraph spacing] [List spacing]`
5. `[Maximum lines]`
6. Link (input + Open + Unlink), for a single layer or a range
7. Italic, Trim to cap height (Checkboxes)

**Details** (Phase A). `FieldGroup` captions, controls laid out as open-pencil `FontFeaturesPopover.vue`:
1. *Numbers*: `Select` "Style" (5 options above, Mixed placeholder), `Select` "Position" (Normal / Superscript / Subscript), Checkbox "Fractions", Checkbox "Slashed zero"
2. *Letter case*: Checkbox "Case-sensitive forms"
3. *Ligatures and letterforms*: Checkbox "Standard ligatures" (checked by default), "Contextual alternates" (checked by default), "Discretionary ligatures", "Ordinals", "Stylistic alternates"
4. *Spacing*: Checkbox "Kerning" (checked by default)
5. (Phase B adds *Stylistic sets* as checkboxes, only those the font has, named with the font's own names, plus `cpsp`, `swsh`, `titl` and `hlig` in their sections.)

We use Checkbox, not open-pencil's switch, because our popover already uses Checkbox for Italic and Trim. A setting is Mixed across layers or runs through `shared()` → `mixed`. While editing with a range, writes go to `RunStyle.features` (textStyle.ts path); otherwise they go to `Font.features`.

---

## 4. Auto layout: space-around / space-evenly, reverse

### 4.1 Behaviour rules

| Rule | Value | Source |
|---|---|---|
| Figma main-axis distribution | `primaryAxisAlignItems: 'MIN' \| 'CENTER' \| 'MAX' \| 'SPACE_BETWEEN'`. In the UI, gap "Auto" = space-between. **There is no space-around or space-evenly** | **[api]** (confirmed) |
| Figma wrap cross distribution | `counterAxisAlignContent: 'AUTO' \| 'SPACE_BETWEEN'` | **[api]** |
| Figma reverse | **No reverse direction.** It has only `itemReverseZIndex` ("Canvas stacking: first on top"), which changes paint order, not flow | **[api]**; our inventory 18 B42 |
| Penpot direction | `:layout-flex-dir` is `:row :row-reverse :column :column-reverse`, shown as a 4-option radio group: "Row", "Row reverse", "Column", "Column reverse" | `layout_container.cljs` L42–48, L54, `direction-row-flex` L167–191 **[src]** |
| Penpot justify | `:start :center :end :space-between :space-around :space-evenly`, a 6-option radio row "Justify content …" | L59, `justify-content-row` L257–287 **[src]** |
| Penpot align-content (wrap) | The same values plus `:stretch`, shown only when wrapping | L60, L1369–1373 **[src]** |
| Scootch | Spread: Packed / Between / Around. Reverse is a toggle. A reversed direction **flips the 3×3 grid** so the dot shows where the children really are | inventory 18 B29 and "Alignment" notes (Scootch `DisplaySection`, `AnchorGrid.tsx`) |
| Our stored justify semantics | CSS flex semantics: `start` = **main-start**, which is the right edge in `row-reverse`. The UI mirrors (see §4.4) | ours (Penpot stores CSS values too) |
| Gap with spread | For between, around and evenly, `gap` is still the minimum gap (CSS `gap` and `justify-content` combine). The field shows the mode name instead of a number, as "Auto" does today | ours; open-pencil `FlexGapField` |
| Grid | Ignores `reverse` and `justify` (layoutCss returns early for grid). Switching to grid clears `reverse` | ours |

### 4.2 Schema (S5)

```ts
export const Justify = z.enum(['start', 'center', 'end', 'space-between', 'space-around', 'space-evenly'])
export const SPREADS = ['space-between', 'space-around', 'space-evenly'] as const
export const isSpread = (j: Layout['justify']) => j === 'space-between' || j === 'space-around' || j === 'space-evenly'

export const Layout = z.strictObject({
  // …unchanged…
  /** Main-axis distribution (CSS justify-content; start = main-start, so right in a reversed row). */
  justify: Justify.optional(),
  /** Lay children out last-to-first along the main axis (Penpot row-reverse / column-reverse). Row and column only. */
  reverse: z.boolean().optional(),
})
```

We use a boolean, not new `mode` values. `mode` drives `mainAxis()`, sizing (`sizing()` main-axis fill), spacing bands, `align.ts` and the gap fields. Adding `row-reverse` to `mode` would touch every `mode === 'row'` check. With a boolean, all of them stay correct, and only flow order and visual mirroring need care.

### 4.3 Codec

```ts
const JUSTIFY = { start: 'flex-start', center: 'center', end: 'flex-end',
  'space-between': 'space-between', 'space-around': 'space-around', 'space-evenly': 'space-evenly' }
// layoutCss (flex branch):
css['flex-direction'] = layout.reverse ? `${layout.mode}-reverse` : layout.mode
```

Nothing else changes. Gap, row-gap, align and align-content are independent of reverse. Wrap stays `wrap`; we don't offer `wrap-reverse`.

### 4.4 Panel (Auto layout section, `sections.tsx`)

| Control | Change | Source |
|---|---|---|
| Direction `Segmented` (in `Wide`, Wrap in the lane) | 5 options: Horizontal `ArrowRight` (row), Reverse horizontal `ArrowLeft` (row + reverse), Vertical `ArrowDown` (column), Reverse vertical `ArrowUp` (column + reverse), Grid `LayoutGrid`. Value = `mode` + `reverse`. `withFlow` sets `reverse` (undefined for grid and for the forward options) | Penpot `direction-row-flex` 4-option radio + our grid **[src]** |
| Wrap IconButton | Same as today. Wrap is still horizontal-only, so it covers row and row-reverse | ours |
| Gap mode `FieldMenu` | Options: Fixed · Auto (space between) · Space around · Space evenly. When the menu value is `mixed`, `MIXED` comes first. Picking one sets `justify`; picking Fixed sets `justify: 'start'` if the current justify is a spread | Penpot `justify-content-row` values **[src]**; open-pencil `FlexGapField` menu **[src]** |
| Gap `Num` | `read`: `isSpread(justify) ? null : gap`. The placeholder is "Auto", "Around" or "Evenly" by mode. Typing a number makes it fixed (justify `start`), as today for space-between | ours (generalised) |
| AnchorGrid | With a spread, the main axis is drawn filled and only the cross axis is a choice. **With `reverse`, mirror the main axis for display and for clicks**: `shown = reverse ? flip(toAnchor(justify)) : toAnchor(justify)` with `flip(start) = end`, `flip(end) = start`, `flip(center) = center`, and the inverse flip on `onChange` | Scootch AnchorGrid ("A reversed direction flips the grid") |

Every literal `'space-between'` check becomes `isSpread()`: `sections.tsx` (`autoGap`, gap `read`/`write`, `FieldMenu` `onChange`, AnchorGrid `onChange`), `align.ts` `layoutAlignment` (L222), and the `spacing.ts` comment. `layoutAlignment` must also mirror: on the main axis of a reversed layout, edge `left`/`top` → `'end'` and `right`/`bottom` → `'start'`.

### 4.5 Drag reorder and keyboard reorder with reverse

`insertionSlot` assumes document order runs along +main. It finds wrap lines as "a child that starts before the previous one on the main axis begins a new line". In `row-reverse` **every** child starts before the previous one, so each becomes its own line and the index is wrong. Fix it by **mirroring the main axis** inside the function:

```ts
export function insertionSlot(children, p, axis, gap, content, reversed = false) {
  const s = reversed ? -1 : 1
  const span = (a: number, b: number) => (reversed ? { a: -b, b: -a } : { a, b })
  const main = (r: Rect) => axis === 'row' ? span(r.x, r.x + r.width) : span(r.y, r.y + r.height)
  const pm = s * (axis === 'row' ? p.x : p.y)
  const point = (m: number, c: number): Vec => (axis === 'row' ? { x: s * m, y: c } : { x: c, y: s * m })
  // cross(), lines, midpoint rule, bar placement: unchanged; contentMain = main(content) is mirrored too.
}
```

In mirrored space, document order increases along +main again, so line detection, the midpoint rule, the `gap / 2` end bars and the `Math.max(contentMain.a, …)` clamps all stay valid. `point()` maps the bar back. `slotIn` passes `container.layout?.reverse === true && container.layout.mode !== 'grid'`. The returned `index` is in **document order**, so `beforeId = children[index]` stays correct. Wrap lines are not reversed, so `cross` is unchanged.

| Function | Change |
|---|---|
| `mainAxis()` | None |
| `edgeRedirect()` | None: the edge band is symmetric |
| `reorderOps()` | `step = (reverse ? -1 : 1) * (row ? sign(dx) : sign(dy))`, so ArrowRight moves the layer visually right, which is earlier in document order |
| `spacing.ts gapBands` | None: it already handles neighbours in either order (`c.x >= a.x + a.width` / `a.x >= c.x + c.width`) |
| Layers panel | Unchanged (document order; Penpot behaves the same) |
| Tests | `insertionSlot` with `reversed: true` for row, column and wrapped row-reverse; `reorderOps` arrow direction; `layoutAlignment` mirror |

---

## 5. Migration

* `packages/schema/src/files.ts`: `FORMAT_VERSION = 3`, `migrations[2] = (data) => data`.
* **Why bump when every addition is optional?** Every v2 file is already valid v3. The bump is for **older apps**. Without it, an older app opening a v3 file hits `strictObject` errors on unknown keys (`paragraphs`, `link`, `features`, `reverse`) or enum errors (`space-around`), which read as corrupt-file messages. With it, `migrate()` gives the clear "file uses formatVersion 3 … update the app".
* One bump covers S1–S5. Ship all four schema changes in the same release, or bump again per release.
* Journal replay has no version: the changes are additive, so old journals replay unchanged. A v3 journal replayed by an old app fails on validation, which is the same as today for any newer field.
* Docs to update: PLAN §2 model table, the MCP `describe`/tool schemas (note that setting `text.characters` without `paragraphs` drops list state, and the URL rule for `link`), and inventory 18 rows B29, B90, B96, B101, B104.

---

## 6. Build order

| Step | Work | Why this order |
|---|---|---|
| 1 | **Schema + migration**: S1–S6 with Zod tests (paragraph count refine; level without list rejected; `javascript:`, `data:`, `ftp:`, whitespace and bidi characters rejected in `link`; `partialRecord` accepts `{tnum: true}` and rejects `{foo: true}`) | Everything depends on it; it is tiny |
| 2 | **Auto layout extras**: codec JUSTIFY + `flex-direction` reverse, the `isSpread()` sweep, the 5-option direction Segmented, the gap menu, AnchorGrid/`layoutAlignment` mirror, `insertionSlot`/`reorderOps` reverse + tests | Self-contained, no text-model work, closes B29 |
| 3 | **OpenType Phase A**: codec `featureSettings()` + `runCss(style, base)`, Lexical `cssOf` base, Details tab with the fixed set | Small. Brings the popover tabs that steps 4–5 need |
| 4 | **Links**: `LinkUrl`, run style patch, Ctrl+K in textEdit, link popover, paste-URL-over-range, export `<a>` (with P6, or a codec `textHtml()` helper now) | Uses only the existing run machinery |
| 5 | **Lists**: codec `listMarks`/`paragraphAttrs` + `TEXT_RULES`; runs.ts `fromLines(lines, paragraphs)`; Lexical paragraph state, update listener, Enter/Backspace/Tab/paste; Ctrl+Shift+8/7 (editing and selected); Basics tab rows; pixel test canvas vs Lexical (enter/leave editing moves nothing) | Largest. It needs the paragraph-level model and editor key handling |
| 6 | **OpenType Phase B**: GSUB/GPOS FeatureList reader from `queryLocalFonts` blobs, then filter + stylistic sets | Optional polish |
| 7 | **Export (P6)**: nested `ul`/`ol` port (open-pencil `blockContent`) + `<a rel="noopener noreferrer">` + export-vs-canvas pixel test | Lands with the export phase |

### Open questions to settle in Figma before step 5 / step 4

1. Enter on an empty **nested** item: outdent, or end the list? (We propose outdent.)
2. Backspace at the start of an item: does Figma remove the marker first, or join the paragraphs?
3. Does creating a link add an underline decoration, and does removing the link take it away?
4. Does pasting a URL over a selected range create a link?
5. Are the Type settings tabs named "Basics" / "Details" in UI3?
