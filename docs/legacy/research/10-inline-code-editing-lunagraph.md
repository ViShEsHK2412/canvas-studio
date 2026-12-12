# 10 — Inline code editing beside the canvas (+ Lunagraph)

> Research date: 2026-12-01. Question: can we edit a design's HTML/CSS (or JSX + Tailwind) in a code panel next to the canvas, opened only when needed, with live two-way sync? What do other tools do, and what should we build?
> Local clones used (as data): `onlook` (v2 "studio", Apache-2.0, commit of 2026-12-01), `open-pencil` (MIT, 2026-12-01), `doop` (AGPL, idea only), `grapesjs` (BSD-3), plus new shallow clones `lunagraph-docs`, `lunagraph-agent-setup`, `lunagraph-lunagraph-skills`.

---

## TL;DR

- **Lunagraph** is a closed-source desktop design canvas (macOS/Windows), launched April 2026. Its canvas is made of real HTML, CSS and React (shadcn + Tailwind v4), with a Claude Code chat built in and an MCP server on `127.0.0.1:21209/mcp`. It has **no dedicated code panel**. Its code editing is a **class field in the styles panel** (raw Tailwind or CSS per element), an **Edit component → Save / Discard / Save with instructions** session, and a **Live edit → tracked changes → Save to code** round trip on live previews. Only its docs, skills and agent-setup repos are public (MIT). There is no product source to read.
- **open-pencil already ships what you describe**, MIT-licensed, with e2e tests: a Code tab showing the selection as Design JSX, HTML + `<style>`, or Tailwind. Edits preview live on a debounce, the whole session is **one undo step**, invalid code **keeps the last valid preview** and shows a diagnostic, Ctrl+Z undoes the draft before the canvas, and React/Vue views are read-only. It uses CodeMirror 6 and patches canvas changes *into the user's text* instead of regenerating it. This is the closest reference, and we can read its code directly.
- **Onlook v2** has a file-level CodeMirror 6 panel. Selecting an element opens the file and line it maps to, with a graded confidence (`exact` / `likely` / `best-guess`). Saves are compare-and-swap on a SHA-256 snapshot, and a stale save becomes a "clash" banner. That pattern fits our `baseRev`.
- **Recommendation:** use **CodeMirror 6, not Monaco**. Ship a **read-only code view in Phase 3** (nearly free, because it reuses `get_design` html/jsx). Ship a **per-node "CSS / classes" field in the Design panel** with Phase 3's codec. Ship the **editable subtree code panel** (HTML+CSS, then Tailwind/JSX) as a small follow-on after Phase 4, about 2–3 weeks in total. The panel is just another client of the command registry: gesture transaction, soft lock and `baseRev`.

---

## 1. Lunagraph

| | |
|---|---|
| URL | https://lunagraph.com · docs https://lunagraph.com/docs (Mintlify) |
| Launch | Product Hunt, 2026-04-09 ("design canvas that writes code, powered by Claude Code") |
| License | **Proprietary.** Free tier plus paid plans billed per editor seat; viewers free (help-center/account-billing/plans). Public repos under github.com/lunagraph: `docs` (MIT, Mintlify starter), `agent-setup` (MIT), `lunagraph-skills` (MIT). No app source. |
| Stack (observable) | Desktop app for macOS and Windows plus a Chrome extension for page snapshots; website on Next.js. Canvas elements are real HTML/React, shadcn components preinstalled, Tailwind tokens; "connect entire codebase" requires **React + Tailwind v4**. The chat panel runs the user's local **Claude Code**. MCP over Streamable HTTP at `http://127.0.0.1:21209/mcp`, served by the desktop app. Its skills call tools such as `canvas_read`, `canvas_add`, `take_screenshot`, `project_list`/`project_pick`, `mark_list` ("DNA" marks). |

**What it does that is relevant to code and canvas editing:**

1. **Class field per element.** Paste shadcn example code onto the canvas and it becomes editable elements. Then "tweak Tailwind variables in the styles panel, or drop into the **class field** to write CSS or Tailwind directly" (`guides/getting-started.mdx`). The maker's PH reply gives the example of typing `hover:bg-blue-500` there. This is **per-element, editable and live**, but limited to styling. Structure is not edited as code.
2. **Edit-component session.** Right-click a component → *Edit component* → edit visually or with chat → **Save** writes the change to the shared `.tsx`, **Discard** drops the whole session, and **Save with instructions** hands the visual diff plus a sentence ("show it only on hover") to the AI for logic that a visual edit can't express (`guides/edit-component.mdx`). This is an explicit session that you commit or discard. It is not live auto-save.
3. **Round-trip on live previews.** "Insert live preview" renders your localhost dev server on the canvas. Choosing **Edit** gives an editable copy, the changes are "**tracked on the right**", and **Save to code** writes them to the right files. The writing is done by the agent (`guides/concepts.mdx`).
4. **Philosophy.** "Design is code, but not your codebase … design is the future truth, codebase the current truth." Incoming code changes are reviewed before they land in the design.
5. **Custom controls.** Component props show up as panel controls, and the AI is asked to "expose X as a prop" when a control is missing.

**Takeaways for us:** (a) a per-node class/CSS field is cheap and covers most day-to-day need; (b) explicit Save/Discard sessions with a visible list of tracked changes; (c) "Save with instructions" (visual diff + prompt → agent) maps onto our MCP agent loop.

Lunagraph is **not** what we'd build the panel from: there is no code to read, and its source of truth is React files, not a node tree.

---

## 2. How others do it

| Tool | Granularity | Editable? | Sync | Conflicts / invalid code |
|---|---|---|---|---|
| **open-pencil** (MIT) | Selection (one or more roots); "Write JSX" when nothing is selected | **Yes**: Design JSX and HTML+CSS (`<style>` + class per layer, or Tailwind classes). React/Vue views **read-only** ("Generated, read only") | Live preview on debounce; **one undo transaction per session** ("Edit JSX", "Edit HTML/CSS"); switching format commits; Reset restores generated source and original canvas, and cancels a pending debounce. Canvas → code **patches the user's text** (`layers/patch.ts`: attributes, text, child add/remove). Expressions it can't patch are marked **stale** (`layers/stale.ts`). Cursor in element → layers highlighted (`onActive`) | Invalid code → error alert, **last valid preview kept** (`tests/e2e/code/panel.spec.ts`). JSX runs in a sandboxed worker. HTML mode snapshots and replaces the graph (`dom-preview.ts`) |
| **Onlook v2** (Apache, local clone) | **Whole source file** (tabs); element → file:line | Yes (real files) | Element maps to source via React owner stack, then component stack, name search, element search. Graded `exact` / `likely` / `best-guess` (`main/code/mapper/grade.ts`). The matching line is tinted. Following the selection happens only while the panel is visible | Saves are **compare-and-swap** on a SHA-256 snapshot (`write.ts`, `expected`). Stale → `blocked` → banner. Clean tab + disk change → silent reload; dirty tab + disk change → banner (`clashVerdict.ts`). Agent writes re-read open tabs. CodeMirror 6, minimal prefix/suffix buffer diff to keep the cursor (`bufferChange.ts`) |
| **Onlook v1** (web) | File; element found via injected `data-oid` attributes | Yes | Canvas edits rewrite Tailwind classes in TSX; code edits hot-reload | Code is the source of truth (help center "Code editor"). *v1 details from earlier knowledge; v2 dropped `data-oid` in favour of stack-based mapping.* |
| **doop** (AGPL, idea only) | **Selected element's outerHTML** (HTML tab in the element rail) | Yes, plain `<textarea>` | Save is **debounced 700 ms** (`HTML_SAVE_DELAY_MS`) via `replaceLayerHtml`. Flushed when the tab unmounts. Remote HTML replaces the draft **unless the user is typing** (focus flag) | No parse validation beyond `replaceElement`. Selector-path identity, so a sibling insert can retarget it. Locked layers refuse |
| **GrapesJS** | Whole page export (HTML + CSS) | Viewer is **read-only** CodeMirror 5 (`code_manager/model/CodeMirrorEditor.ts`, `readOnly: true`). The preset's Import modal replaces *all* components. Per-component editing only through community plugins with an Apply button | One-way, or import-replace | Replace-all loses ids/state |
| **Pinegrow** (commercial) | Element code editor (one element or a run of siblings) and page code editor | Yes | Element edits apply **immediately**. Page selection highlights in code; right-click code → select on page. External editor saves reload changed elements, falling back to a full reload | HTML error/warning display toggle. Docs note sync slows on complex pages |
| **Chrome DevTools** | Element ("Edit as HTML") | Yes | **Commit on blur / Ctrl+Enter**, not live | Parser auto-repairs |
| **Webflow** | Custom Code Embed element (opaque HTML/CSS/JS); code components imported via DevLink | Embed: yes, but opaque to the canvas | Canvas is never shown as code; DevLink `export` → React | n/a |
| **Framer** | Code components and overrides (own files) | Yes, in Framer's code editor | Property Controls expose props as panel controls; overrides active only in preview/publish | Canvas layers are never shown as editable code |
| **Plasmic** | Code components registered from your repo | Code is edited in your IDE; Studio exports | One-way codegen | n/a |
| **Builder.io Fusion** | Whole project files | Yes ("Code mode", file tree, autocomplete, errors) | "Changes made in Code mode automatically sync with Design and Interact modes"; visual edits update code → Send PR | Not documented |
| **Webstudio** | HTML Embed component only | Yes (expandable editor) | Embed is opaque; no Tailwind inside embeds | n/a |
| **Pencil.dev** | `.pen` file; Code section in properties panel | Export/view; agent applies changes to the repo | Agent-mediated | n/a |
| **Paper** | No code view found; HTML paste → layers, export React | No | Paste-in, export-out | n/a |
| **Figma Dev Mode** | Selection | **Read-only** snippets (CSS/iOS/Android); Code Connect swaps in real component snippets | One-way | n/a |
| **Figma code layers** (Sites/Design beta) | One code layer (React) | Yes, in the "code composer" | "Extract designs" converts code state → layers; one click pushes canvas edits back into the code layer | Not documented |
| **Subframe** | Selected element (Code mode → Inspect) | Read-only, deterministic React/Tailwind | CLI sync of theme and components | n/a |
| **Polymet** | Generated project | Directories say "visual editor + code editor"; unverified | — | — |

**Patterns:**
1. The tools that are most comfortable to use edit **the selection, not the file**: open-pencil, doop, Pinegrow's element editor, DevTools.
2. Tools whose source of truth is *not* text either make code **read-only** (Figma Dev Mode, Subframe, open-pencil's React/Vue views) or use **parse → replace** behind a debounce or explicit commit.
3. The careful ones are open-pencil and Onlook v2. They share several habits: the editor-local undo stack comes first; the last valid state is kept on parse errors; one canvas undo step per editing session; snapshot/hash-based clash detection instead of silent overwrite; and selection following only while the panel is visible.

---

## 3. Design for Canvas Studio

### 3.1 Three surfaces, in increasing cost

1. **Read-only "Code" tab** (right panel, next to Design/Lint/Export). Shows the selected node's subtree via the codec in `html` (with `<style>`) or `jsx+tailwind`, with a Copy button. This is the same serializer as `get_design`. Agents and humans see identical text.
2. **Per-node "CSS" field in the Design panel** (Lunagraph's class field). A small CodeMirror instance at the bottom of the Design tab. In CSS mode it shows the node's declarations (`padding: 16px; …`); in Tailwind mode, its classes. It has autocomplete. Every change is parsed into props: modeled properties update the panel fields, and anything else goes to the `css` escape hatch. This covers "I just want to type `backdrop-filter: …`" without any structure diffing. It is the highest value per hour of work.
3. **Editable subtree panel** (toggle `Ctrl+\``, docked bottom or right, closed by default, lazy-loaded). Edits markup and styles of the selection (or the whole frame), with live preview.

### 3.2 What the text looks like

- **HTML + CSS view (default).** Markup with semantic tags (`tag`), text runs as spans, and a `data-id` on every element, plus one CSS rule per node keyed by a readable class (`.hero-title-3fk { … }`, slug of the name plus a short id; open-pencil does the same). Modeled props come first in a fixed order, then escape-hatch `css` entries after a blank line. That makes "what the panel doesn't model" visible.
- **Per-node vs stylesheet.** Within one subtree view, show a **split editor**: markup on top, and below it **either** "this node's rule" (cursor-following, default) **or** "all rules in the subtree" (toggle). This is a stylesheet *view*, not a stylesheet *model*. Combinators, `:hover`, media queries and shared classes don't exist in the tree. Typing them should produce a diagnostic ("selectors other than this node's class are not stored; use states (later phase) or tokens"), not silent loss. Pseudo-states arrive with the motion/interaction phase (research 09).
- **Tailwind mode.** `class="…"` on each element, no `<style>` block. Generated with the Phase 6 export path: arbitrary values → `canonicalizeCandidates` → `getClassOrder`; `tokenBindings` → token classes; escape-hatch CSS → arbitrary properties `[mask-image:…]`. Parsed back with the Tailwind 4.3 compiler that Phase 3's codec already uses. Remember the mode per project (open-pencil does).
- **JSX view.** The same as Tailwind mode with `className`. Read-only until Phase 6 makes React export exact. Phase 5 instances render as `<cs-instance component="Button" variant="primary">` (or `<Button …/>` in JSX) and are **not expanded**. Editing an instance's insides in code is out of scope; edit its props instead.
- **`data-id` noise.** Keep ids in the text, because they are what makes the diff stable. Render them as tiny folded chips with CodeMirror `Decoration.replace` plus `atomicRanges`, so the cursor skips them, and use a change filter so typing can't corrupt half an id. Copy keeps them (paste-as-nodes then matches). "Copy clean" strips them.
- **Big subtrees.** Reuse `get_design`'s token-budget collapse. Deep children beyond a limit become `<cs-collapsed data-id="…" count="240"/>` placeholders that mean "keep as is". Expanding one is a click.

### 3.3 Edit → ops pipeline

```
keystroke ─► CM6 transaction (local undo stack)
   └─ debounce ~200 ms ─► worker: codec.parse(text, mode)  (parse5/css-tree/Tailwind; lezer for strictness)
        ├─ invalid ─► diagnostics (@codemirror/lint), keep last valid preview, no ops
        └─ valid   ─► fragment tree ─► diff vs session base (by data-id) ─► ops
                         ─► gesture preview  (begin on first valid edit; preview* never enters history)
commit on: blur · Ctrl+Enter/Ctrl+S · selection change · mode switch · panel close  ─► ONE undo step "Edit code"
Reset/Escape: cancel gesture, restore generated text
```

- **Diff rules (in `codec`, shared with `write_html`):** a known id → `update` (only fields whose value changed) or `move` (`beforeId`). A missing id → `delete`. No id → `create`. A **duplicated id** keeps the first and gives later copies new ids, so copy-pasting a block in the editor duplicates it. If an id moves to a different parent, emit `move`, not delete + create, so instance overrides and token bindings survive.
- **Parse in the editor realm.** Live preview should not need a server round trip per keystroke, so **the codec must be isomorphic** (parse5, css-tree, @babel/parser and the Tailwind compiler all run in browsers). Build it that way in Phase 3. The server re-validates the ops on commit. Previews travel on the existing preview channel.
- **One undo step per session** (open-pencil coalesces previews into the first record). Ctrl+Z while the editor is focused undoes the **draft** first. Canvas undo applies only after commit or when focus is outside the editor. An idle auto-commit is *not* recommended: it splits undo unpredictably.

### 3.4 Invalid intermediate code

- **parse5 never fails.** It auto-repairs `<div><span>`, which can silently swallow siblings. So check strictness with the editor's **lezer HTML tree** (unclosed or mismatched tags, `⚠` nodes). If it isn't well-formed, don't preview. This is doop's "balanced tags" idea.
- **Destructive-edit guard.** If a preview would delete more than ~5 nodes or more than 30% of the subtree, pause the live preview and show "this edit removes 12 layers, Ctrl+Enter to apply". Half-typed closing tags are the usual cause.
- **CSS:** apply declarations one by one. An invalid or half-typed declaration (`color: #ff`) gets an underline and keeps its previous value; it doesn't block the rest.
- **Tailwind:** unknown classes get a warning underline and are kept in an "unknown classes" list, but nothing is applied for them. Agents' unknown classes use the same rule.
- **Sanitizer rejections** (`<script>`, `on*`, `javascript:`) are errors with a quick-fix "remove".

### 3.5 Formatting and comments (tree is the truth)

Making this not annoying:
1. **Deterministic printer, and a fixpoint test.** `print(parse(print(tree))) === print(tree)` for every parity case. If that doesn't hold, the text jumps after every commit. This is the most important test.
2. **Don't reprint the user's text during a session.** Their whitespace, ordering and comments stay on screen until the panel's subject changes or something external arrives. Reprint only on "Format" or when reopening.
3. **Canvas → code while the panel is open.** If the draft is clean, regenerate and apply a **minimal prefix/suffix diff** (Onlook's `bufferChange`) so the cursor and scroll stay put. If it's dirty and the human edits the same subtree on canvas, **commit the draft first**, then regenerate. Later: open-pencil-style *patch into user text* (`layerPatch`) so canvas nudges update just the one attribute.
4. **Comments** are dropped on commit. Show them faded, with a hover note "comments aren't saved; use layer names or notes". Optionally map a leading `<!-- … -->` to a node `description` field later.
5. **Normalization notices.** `1rem` → `16px`, `#FFF` → `#ffffff`, shorthand → longhands. Show these as an info diagnostic on the first occurrence, not a silent rewrite.

### 3.6 Selection sync

- Canvas selection → panel shows that subtree. **Follow only while visible** (Onlook ONL-2605). Inside a broader frame view, scroll to the node and tint its range (a line-decoration `StateField`, like Onlook's `sourceRange`).
- Cursor inside an element (lezer tree → nearest `data-id`) → **hover highlight** on canvas, not selection change. Selection changes would retarget the panel and fight the cursor. Alt+click or "Select in canvas" makes it a real selection.
- Use an annotation (`fromCanvas`) on canvas-originated transactions so they don't loop back as edits (open-pencil `fromLayers`).

### 3.7 Editor choice: CodeMirror 6

| | CodeMirror 6 | Monaco 0.58 |
|---|---|---|
| Size | ~150–300 kB gz for html+css+js+lint+autocomplete, modular | Multi-MB; Replit measured ~5 MB parsed+gz with language services; needs workers and lazy loading |
| Fit | Decorations, atomic ranges, change filters and the lezer syntax tree are exactly what id-chips, tinting and element mapping need. Both open-pencil and Onlook v2 use it. Sourcegraph and Replit both migrated Monaco → CM6 | VS Code-grade TS IntelliSense (we don't need TS) |
| HTML/CSS | `@codemirror/lang-html` 6.4, `lang-css` 6.3 (property/value completion) | built in |
| Emmet | `@emmetio/codemirror6-plugin` 0.4.2 | `emmet-monaco-es` |
| Tailwind IntelliSense | Own completion source from the Tailwind 4.3 design system's class list + `candidatesToCss` for hover docs and color swatches (worker). `@tailwindcss/language-service` 0.16 exists but brings LSP baggage | Same, via an LSP bridge |
| Lint markers | `@codemirror/lint` fed by codec diagnostics | markers API |
| Formatting | Prettier 3.10 standalone (html/postcss/babel plugins) **lazy, in a worker**. Mostly unnecessary, since our printer *is* the formatter; use Prettier only for the JSX view if our printer lags | same |
| Diff/merge | `@codemirror/merge` 6.13 for the conflict banner's "compare" | diff editor built in |

Theme it from `tokens.css` (monochrome). Color previews via `@replit/codemirror-css-color-picker` (Onlook uses it) are a nice touch, and they bridge to our OKLCH picker.

### 3.8 Agents and the panel

- The panel is **a client of the command registry**: commit calls the same `write_html`-style command an agent uses (`{ nodeId, html|jsx, mode, baseRev }`). One code path, one test suite (principle 5).
- **Session start** records `baseRev` and takes a **soft lock** on the subtree's node ids, the same mechanism as dragging or typing. An agent write touching locked nodes is refused with a steering error: "user is editing node X in the code panel; retry after `get_design`". Agent writes elsewhere proceed. If the draft is clean, the panel refreshes from them like an Onlook clean tab.
- **Commit with stale base.** If any node or field touched by the diff changed since `baseRev` (possible if the lock was bypassed, the file was edited externally, or a git checkout happened), refuse. Then show a **clash banner** (Onlook's verdicts): *Reload* (drop draft), *Overwrite* (re-diff against current), *Compare* (merge view). Never silently last-writer-wins.
- **Turn the panel into context.** `get_canvas` already reports selection. Add `codePanel: { nodeId, dirty }` so the agent knows the human is mid-edit. Later, "Send draft to agent" is Lunagraph's "Save with instructions": draft plus a sentence → the agent applies it.

### 3.9 Schema gaps this exposes

- **Attributes:** `href`, `alt`, `aria-*`, `role`, `type`, `target`. Typing them in code must persist, and export needs them too. Add `attrs?: Record<string,string>` (sanitized allow-list) to `Node`.
- **Selectors/states:** typed pseudo-classes and media queries have nowhere to go until the interactions phase. Diagnose; don't drop silently.
- **Text:** inline `<b>`/`<a>` inside text must map to runs (link runs need `href`).

---

## 4. Scope, phase, effort, pitfalls

| Piece | Phase | Effort |
|---|---|---|
| Isomorphic codec + fixpoint round-trip tests (constraint, not extra work) | 3 | — (design rule) |
| Read-only Code tab (html/jsx, copy, follows selection) | 3 (end) | **S**, 2–3 days |
| Per-node CSS / Tailwind field in Design panel (autocomplete, escape hatch, diagnostics) | 3–4 | **S**, 3–4 days |
| Editable subtree panel: HTML+CSS, gesture preview, one-step undo, lezer strictness, destructive guard, id chips, selection sync, soft lock + `baseRev` + clash banner | after 4 (call it **4.5**) | **M**, 1.5–2 weeks |
| Tailwind/JSX editable mode (needs Phase 6 canonicalization) | 6 | **S**, 3–5 days |
| Patch-into-user-text (open-pencil `layerPatch` style), merge view | backlog | M |

Total for the full feature is about **3–3.5 weeks**, spread out. The read-only tab and the CSS field cover most daily use for about 1 week.

**Pitfalls**
1. **Non-fixpoint printing.** Text jumps after every commit. Gate it in CI.
2. **parse5 auto-repair** turns half-typed markup into mass deletes. Use lezer strictness plus the delete guard.
3. **Lost ids** when the user retypes an element. It becomes delete + create and breaks token bindings and overrides. Mitigate with atomic id chips, and match by type+name+position as fallback (open-pencil's matching, already planned in Phase 3).
4. **Feedback loops** between canvas updates and editor changes. Annotate the origin and compare against the session base, not the live doc.
5. **Undo confusion.** Two stacks (editor draft vs canvas). Rule: focus decides, and commit collapses the draft into one canvas step.
6. **Performance.** Parsing plus Tailwind compilation per keystroke on big frames. Use a debounce, a worker, scope to the selection, and collapsed placeholders. Don't regenerate text for hidden panels (Onlook ONL-2605).
7. **Escape-hatch growth.** Code typing is the easiest way to pour unmodeled CSS into `css`. Lint "N declarations unmodeled" and show them separately so they stay visible.
8. **Stylesheet illusion.** Users will write `.card:hover` or shared classes. Diagnose clearly until states exist.
9. **Security.** Code typed by hand goes through the same sanitizer as agent HTML. Frames are same-origin.
10. **Lazy load** CodeMirror, Emmet, Tailwind completion and Prettier. None of it should be in the startup bundle; the panel is "only when needed".

---

## Sources

- Lunagraph: https://lunagraph.com · https://lunagraph.com/docs/tutorial.md · https://lunagraph.com/docs/guides/edit-component.md · https://lunagraph.com/docs/guides/custom-controls.md · https://lunagraph.com/docs/guides/connect-mcp.md · https://lunagraph.com/docs/guides/bring-in-your-codebase.md · https://www.producthunt.com/products/lunagraph · https://www.hunted.space/dashboard/lunagraph · https://github.com/lunagraph/docs (`guides/getting-started.mdx`, `guides/concepts.mdx`, `help-center/account-billing/plans.mdx`) · https://github.com/lunagraph/agent-setup · https://github.com/lunagraph/lunagraph-skills
- open-pencil (local): `tests/e2e/code/panel.spec.ts`, `src/components/CodePanel.vue`, `src/components/code-editor/layers/{patch,links,stale}.ts`, `src/app/code/{live-preview,dom-preview}.ts`
- Onlook v2 (local): `apps/studio/src/renderer/src/code/{bufferChange,sourceRange,clashVerdict,mappingCertainty,selectionMapping,store}.ts`, `apps/studio/src/main/code/{write,read}.ts`, `main/code/mapper/grade.ts`; Onlook help "Code editor" https://help.onlook.com/en/articles/6-code-editor; https://github.com/onlook-dev/onlook
- doop (local, idea only): `src/components/ElementPanel.tsx` (`HtmlTab`, `HTML_SAVE_DELAY_MS`), `src/lib/layerEdits.ts`
- GrapesJS (local): `packages/core/src/code_manager/model/CodeMirrorEditor.ts`
- Pinegrow: https://pinegrow.com/docs/master-pinegrow/code-editing/ · https://docs.pinegrow.com/release_notes/release-1-12-june-5-2014/
- Figma: https://www.figma.com/blog/building-figmas-code-layers/ · https://help.figma.com/hc/en-us/articles/31242824165143 · https://developers.figma.com/docs/code-connect · https://help.figma.com/hc/en-us/articles/15023124644247
- Subframe: https://docs.subframe.com/learn/code-mode/overview.md · https://help.subframe.com/en/articles/9407221-exporting-code-from-page-designs
- Builder.io: https://www.builder.io/c/docs/projects-editing-modes · https://www.builder.io/c/docs/fusion-mode-overview
- Webflow: https://developers.webflow.com/code-components/introduction.md · https://developers.webflow.com/devlink · https://university.webflow.com/topic/embed
- Framer: https://www.framer.com/developers/property-controls · https://www.framer.com/developers/overrides-introduction
- Webstudio: https://docs.webstudio.is/university/core-components/html-embed · https://webstudio.is/faq/custom-code
- Pencil: https://docs.pencil.dev/design-and-code/design-to-code · Paper: https://paper.design/docs/paste/html
- Polymet (secondhand): https://www.ycombinator.com/companies/polymet
- Editors: https://sourcegraph.com/blog/migrating-monaco-codemirror · https://replit.com/blog/codemirror · https://www.pkgpulse.com/guides/monaco-editor-vs-codemirror-6-vs-sandpack-in-browser-2026 · npm registry versions checked 2026-12-01 (`@codemirror/lang-html` 6.4.12, `lang-css` 6.3.1, `lint` 6.9.8, `merge` 6.13.0, `@emmetio/codemirror6-plugin` 0.4.2, `monaco-editor` 0.58.0, `@tailwindcss/language-service` 0.16.0, `prettier` 3.10.1)
- Not verified: Plasmic Studio code view (no source found; described from general knowledge as code components registered from the repo, no in-Studio editing). Onlook v1 `data-oid` mechanism is from prior knowledge.
