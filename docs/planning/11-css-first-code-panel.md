# 11 · Phase 4 plan: CSS-first code panel with element picking

Status: **planned, not started** (decided with the user 2026-12-12). This replaces the task list of Phase 4 in [09](09-implementation-roadmap.md); its goal, "not" list and the B tests still hold.

## 1. What the user gets

Most edits are CSS, so the panel is built around CSS.

1. Select an object and open the code panel. It sits on the right, beside the canvas.
2. Pick an element: click the picker button (or press `Ctrl+Shift+C`), hover inside the object to see a blue outline and a label such as `h1 "Pro plan"  320 × 48`, then click. Hold `Ctrl` while hovering to reach the smallest element under the cursor. While the panel is open, a double-click inside the selected object also picks the element under the cursor. Picking and its look follow agentation (§3.3), redrawn in our colours.
3. The panel shows the real `styles.css` with **only the rules that style that element** unfolded, in the order the browser applies them. Everything else is folded away. A breadcrumb shows where the element sits (`section.hero › h1.title`).
4. Type. About 100 ms later the new CSS is in the object with no reload, so animations and JS state keep running. The file saves itself shortly after, and it never overwrites an edit from Claude or another editor.
5. `index.html` and `script.js` are second-tier tabs. Their edits save and then reload the object, and a broken edit keeps the last working version on screen.
6. Claude knows what was picked. "Make this bigger" means that element, and `get_workspace` gives its selector and the lines of its rules.

## 2. Decisions taken

| Question | Decision | Why |
|---|---|---|
| How to find matching rules | **Inside the object**, with a small inspector script; the app maps each rule back to its lines in the file | Simple, our own code, works in any browser, builds on the live CSS swap that already works. The Chrome-protocol route (DevTools' `CSS.getMatchedStylesForNode`) needs the app window, one browser process per object and much more code. It stays a later option for forcing `:hover`. |
| How picking starts | Picker button + `Ctrl+Shift+C` (DevTools), plus double-click inside the selected object while the panel is open | Familiar from DevTools; plain clicks inside an entered object still use the page (buttons, forms). |
| How the rules are shown | The **real file**, non-matching rules folded | It stays code. One document means save, conflicts and undo work unchanged. |
| A shared rule (`.title` on 5 headings) | Shows "also styles 4 other elements"; **Only this one** adds a more specific rule for this element | Leaves `index.html` untouched. |

## 3. How it works

### 3.1 Pieces

| Piece | Where | Job |
|---|---|---|
| Runtime stub (exists) | `packages/runtime/src/stub.js` | Stays ~2 KB. New: on `inspect` it loads the inspector script from its own origin. |
| Inspector (new, ~6–8 KB) | `packages/runtime/src/inspect.js`, served at `/__canvas/inspect.js` on every object origin | Hit-testing and naming, sending element boxes, rule matching, priority order, "also styles N", inherited styles, selector generation, re-finding the element after a reload. Draws nothing itself. Loaded only while the panel is open. |
| Pick overlay (new) | `apps/canvas/src/code/pickOverlay.ts` | Draws the hover box, the label, the picked outline and the "styled by this rule" outlines in the canvas's own layer, converted with the camera, so they stay crisp at any zoom and are never clipped by the object's edges. |
| Code panel (new) | `apps/canvas/src/code/CodePanel.tsx` and friends | Tabs, CodeMirror, focused CSS view, banner, diagnostics. CodeMirror is loaded the first time the panel opens. |
| CSS map (new) | `apps/canvas/src/code/cssMap.ts` | Parses `styles.css` with PostCSS, which records each rule's position, and maps the inspector's matches to line ranges. |
| Live loop (new) | `apps/canvas/src/code/live.ts` | Debounced live apply, saving with the revision it started from, keeping the last good version. |
| Server (small changes) | `apps/server` | Serve `inspect.js`; session gains the picked element; `get_workspace` returns it. |

### 3.2 Messages between the app and the object (added to `packages/runtime/src/index.ts`)

| Message | Direction | Meaning |
|---|---|---|
| `inspect` `{on}` | app → object | Load the inspector / turn the picker on or off |
| `pick-at` `{x, y}` | app → object | Pick the element at a point (used by double-click from the canvas) |
| `hover` `{path, name, box, deep}` | object → app | Element under the cursor while picking: path, friendly name, box in the object's pixels, and whether it was a deep pick. At most once per animation frame; `null` when the cursor leaves |
| `boxes` `{picked, styled[]}` | object → app | Fresh boxes for the picked element and the outlined elements after scroll, resize, layout change or animation (throttled to one per frame, only while something is shown) |
| `freeze` `{on}` | app → object | Pause or resume the object's animations and timers so moving elements can be picked (uses the stub's existing pause) |
| `picked` `{path, crumbs, matches, inherited, inline}` | object → app | The picked element and everything that styles it |
| `rematch` | app → object | Run the match again (after a CSS change or reload) |
| `highlight` `{selector}` | app → object | Dashed outline on every element a rule styles (when hovering a rule in the panel) |
| `lost` | object → app | The picked element no longer exists after a reload |

Each entry in `matches` holds the stylesheet file, the rule's index path through `@media`, `@layer`, `@supports` and `@container`, its full selector, the selector part that matched with its specificity, the at-rule conditions and whether they apply now, the `:hover`/`:focus` state it needs, and how many other elements it styles.

### 3.3 Picking and how it looks

Modelled on agentation (benjitaylor/agentation, read from its source). It is **PolyForm Shield**, source-available but not open source, so we copy the behaviour and the look and write our own code. Code we may port: react-grab (MIT) and VisBug (Apache-2.0).

**Which element (inside the object).**
- On every mouse move, at most once per frame: `elementFromPoint`, going into open shadow roots.
- **Normal pick:** the element under the cursor.
- **Deep pick (hold `Ctrl`):** take the whole stack at that point (`elementsFromPoint`), drop invisible elements (`checkVisibility` with opacity and `visibility`), skip `html` and `body`. Prefer the first element that is not a plain wrapper (`div`, `span`, `section`, `article`, `main`, `aside`, `header`, `footer`, `nav`) or that holds its own text; otherwise take the smallest visible box. Pressing or releasing `Ctrl` re-checks the same point without moving the mouse.
- **Name:** reads like a person would say it: `h1 "Pro plan"`, `button "Upgrade"` (or its `aria-label`), `link "Pricing"`, `input "Email"`, `icon in "Save" button`, `image "hero.png"`; otherwise the tag plus its first meaningful class. Text is cut at about 30 characters.
- **Path:** up to 4 levels from ids or meaningful class names (`.hero › .card › h1`). It becomes the breadcrumb after a pick.
- Cursor while picking: crosshair, text cursor over text.

**What it looks like (drawn by the app, not the object).**

| Thing | Look |
|---|---|
| Hover box | 1.5 px outline in the selection blue `#0D99FF` at 50%, `#0D99FF` at 4% inside, 2 px radius; dashed for a deep pick |
| Label | Dark pill (`rgba(0,0,0,.85)`, 11 px, weight 500, 6 px radius) 8 px above the cursor, kept inside the window: name in white, size `320 × 48` in grey with tabular figures; ellipsis past 280 px, full text in the panel |
| Picked element | Solid 1.5 px `#0D99FF` outline that stays while the panel is open |
| Styled by a rule | Hovering a rule (or its "also styles N") puts dashed `#0D99FF` outlines on every element it styles |
| Other objects | Hovering another object while picking shows "Click to pick in ‹name›" instead of waking it |

- Line widths and the label keep their screen size at every zoom: the app scales each box by the camera and draws it in screen space.
- Motion: outlines and label fade in over 100 ms (ease-out, from 98% scale), follow the cursor with no sliding, and fade out over 100 ms when the cursor leaves. No motion with reduced motion.
- Boxes refresh when the object scrolls, resizes, changes layout or animates (`boxes`). Nothing is sent while nothing is shown.

**Keys and controls.**
- `Ctrl+Shift+C` or the picker button toggles picking. `Esc` stops picking, then clears the pick.
- Click picks. Double-click inside the selected object picks even when the picker is off, while the panel is open.
- A **Freeze** button in the panel pauses the object's animations and timers so moving elements can be picked; it turns itself off when the panel closes.
- Picking works in the selected object, which is kept running while the panel is open. Clicking another object while picking selects it and moves the picker there.

**Speed.** Hit-testing is one browser call per frame in one object. Rule matching (§3.4) runs only on click, never while hovering.

### 3.4 Matching and ordering (inside the object)

- Walk the object's own same-origin stylesheets (the `<style data-canvas-file>` written by the live CSS swap, or the `<link>`), including rules nested in grouping rules and CSS nesting.
- Test each selector against the element with `element.matches`. Rules with `:hover`, `:focus`, `:active` or `:focus-visible` are tested with the state removed, and kept as "applies on hover" and so on.
- Sort the way the browser does: `!important` first, then layer order, then specificity, then source order. Specificity comes from `@bramus/specificity` (MIT), which handles `:is()`, `:where()`, `:not()` and `:has()`.
- Inherited: for each ancestor, list rules that set inherited properties (font, colour, line-height and so on), nearest ancestor first. These are shown collapsed.
- Inline `style=""` and `<style>` tags in `index.html` come back as "in index.html, line N".
- Overridden declarations (a property a higher rule replaces) are marked so the panel can strike them through.

### 3.5 Mapping a rule to its lines (in the app)

The browser silently drops rules it can't parse, so index paths alone can drift from the file. The map walks the PostCSS tree in the same order and checks each candidate against the selector text and the at-rule conditions, using the index only to break ties. A match that can't be found is shown as "generated, not in styles.css", for example styles injected by a CDN script.

### 3.6 The focused CSS view

- One CodeMirror document holding the whole `styles.css`. Ranges outside the matching rules are folded, with "N rules hidden" markers you can click open.
- Above the editor: the breadcrumb (each crumb picks that ancestor), and a chip "Rules for `h1.title` · Show all".
- On each matching rule (shown inline): "also styles 4 others" (hovering it outlines them in the object), "on hover" or "only at ≥ 768px" where that applies, and **Only this one**.
- If no rule matches: **Add rule**, which inserts `<generated selector> { }` at the end of the file and puts the cursor inside.
- Collapsed sections below the rules: "Inherited from `body`" (and other ancestors) and "In index.html".

### 3.7 Generating a selector (Add rule, Only this one)

- Start from the element's tag and classes; walk up until `document.querySelectorAll(selector)` finds only this element. Prefer an ancestor id, then class chains, then `:nth-of-type` as a last resort.
- For **Only this one**, the new rule must win: its specificity must be at least that of the rule it overrides. It is placed right after that rule, so equal specificity also wins on order. The inspector checks this before the text is inserted.

### 3.8 Live loop

| File | On typing | Save | If it's broken |
|---|---|---|---|
| CSS | After ~100 ms, the text is checked with PostCSS and sent to the object with the existing `css` message (≤ 50 ms), then `rematch` | ~500 ms after you stop typing, with the revision it started from | A parse error (such as an unclosed brace) holds the last good CSS in the object and shows a diagnostic at that line |
| HTML / JS | Nothing live | ~400 ms after you stop, with the revision it started from, then the object reloads | It still saves, because the text is yours, but the object does **not** reload; it keeps the last good version and the error shows at file:line |

Runtime errors already reach the app and the server; they now show as diagnostics in the matching tab too. After a reload the inspector re-finds the picked element by its path; if it's gone, the panel says "Element no longer found" and keeps the file open.

### 3.9 Never losing an edit (deal-breaker B)

- Every save carries the revision it started from. On `409 conflict` the banner offers **Use theirs**, **Keep mine** (save again on top of the new revision, deliberately) or **Compare** (side-by-side diff with `@codemirror/merge`).
- Claude, VS Code or git changes an open file: if the panel has no unsaved text it reloads quietly and keeps the cursor and folds where possible. If there is unsaved text, the banner shows instead.
- Switching objects or closing the panel with unsaved text asks first. Nothing is thrown away silently.

### 3.10 Claude and the picked element

- `POST /api/session` gains `element: { object, selector, crumbs, text, rules: [{ file, startLine, endLine, selector }] } | null`.
- `get_workspace` returns it. One line is added to the MCP instructions: if an element is picked, "this" means that element. Edit its rules in `styles.css` with `update_object`, and add a rule rather than editing a shared one unless asked.
- No new tools.

## 4. Panel layout

- Right side, with a divider you drag to resize. Default 440 px, minimum 320 px, maximum 60% of the window. The canvas's fit-to-screen area shrinks to match.
- Header: object name, picker button, close. Then the breadcrumb and chip when an element is picked. Then tabs: `styles.css` · `index.html` · `script.js` · assets (read-only list).
- Dark, minimal, DESIGN tokens; the picker outline uses the selection blue `#0D99FF`. The only motion is the 100 ms fade of the picker outline and label (§3.3).
- The panel chrome is ported from the reference repos (code view in Penpot / open-pencil, DevTools' Styles pane structure), not invented. I'll check them before building.

## 5. Steps

Each step ends with tests passing, typecheck and lint clean.

1. **Panel shell.** Open and close, resize, tabs, lazily loaded CodeMirror (CSS, HTML and JS highlighting, Emmet, search, lint gutter, Windows line endings kept), follows the selection, asks before dropping unsaved text. → A9.
2. **Saving and conflicts.** Saves with the starting revision, the banner with Use theirs / Keep mine / Compare, outside edits while clean or dirty. → the three B tests.
3. **Live loop.** CSS live apply with last good kept; HTML/JS save, then reload with last good kept; runtime errors as diagnostics. → A10–A13.
4. **Picker and inspector.** Loaded on demand. Hit-testing (normal and deep), friendly names, the path, box messages; the app's overlay (hover box, label, picked outline) at every zoom; Freeze; `pick-at`; then matching, ordering, inherited and inline styles, re-finding after reload. Unit tests on fixture pages.
5. **Focused CSS view.** CSS map, folding, breadcrumb, chip, inline rule notes, hover outlines, overridden declarations struck through.
6. **Add rule and Only this one.** The selector generator plus checking that the new rule wins.
7. **Claude.** Picked element in the session and `get_workspace`, the instruction line, an MCP test.
8. **States and review.** Add the panel's states to the workbench, run the review loop (emil-ui-review, state-machine, break-ui) and fix what it finds; write `docs/reviews/phase-4.md`; full end-to-end loop by hand. **Stop and show the user.**

## 6. Done when

| # | Check |
|---|---|
| A9 | Opening the panel on an object shows its three files |
| A10–A12 | Typing in each tab works and saves to disk |
| A13 | CSS appears live with no reload (a JS counter keeps its value); HTML/JS appear after a reload |
| B1–B3 | The three deal-breaker B tests in [10](10-testing-strategy.md) §3 pass |
| E0 | Hovering in picker mode outlines the element under the cursor with its label, crisp at 25%, 100% and 400% zoom, never clipped by the object's edges; `Ctrl` reaches the smallest element; Freeze lets a moving element be picked |
| E1 | Picking an element shows its matching rules, in browser order, within 300 ms |
| E2 | Editing a matching rule updates the object within ~100 ms with no reload |
| E3 | A shared rule shows how many other elements it styles; **Only this one** changes only the picked element |
| E4 | **Add rule** on an unstyled element creates a rule that applies to it |
| E5 | With an element picked, "make this bigger" from Claude changes only that element's rule; other objects' files are unchanged |
| E6 | The picked element is found again after an HTML reload, or "no longer found" is shown |
| E7 | A half-typed rule never blanks the object; the last good CSS stays |

## 7. Dependencies (npm, all MIT)

`@codemirror/state`, `view`, `commands`, `language`, `search`, `lint`, `lang-css`, `lang-html`, `lang-javascript`, `merge`; `@emmetio/codemirror6-plugin`; `postcss`; `@bramus/specificity`. Versions and licences are checked again when they are installed.

## 8. Risks

| Risk | Handling |
|---|---|
| The browser's rule list drifts from the file (dropped invalid rules) | Match by selector and conditions, not index alone (§3.5); "not in styles.css" fallback |
| JS-built elements disappear and come back | Re-find by path after each rematch; "no longer found" state |
| Tailwind CDN or JS-injected styles | Listed as generated, read-only |
| Shadow DOM or iframes inside an object | Open shadow roots are picked into (read-only rules for now); iframes inside an object are out of scope for v1, and the picker stops at their edge |
| Hover messages flood the channel | One message per animation frame at most, and none while the cursor is still |
| Huge stylesheets | Matching runs only on pick and after edits; measured in step 4 |
| `:hover` rules can't be forced from inside the page | Shown as "applies on hover"; forcing via the Chrome protocol is parked |

## 9. Not in Phase 4

No property controls (colour pickers, sliders); no forced `:hover` through the Chrome protocol; no Tailwind class editing; no format-on-save; no version history (Phase 5).
