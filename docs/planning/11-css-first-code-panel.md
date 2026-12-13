# 11 · Phase 4 plan: CSS block with element picking

Status: **done 2026-12-13**, all of §5; see [the Phase 4 review](../reviews/phase-4.md). (Decided with the user 2026-12-12; the main view was decided on the canvas: a CSS block beside the object, joined to the picked element by a dotted leader, showing that element's rules as file lines, typed into directly; see §3.6.) This replaces the task list of Phase 4 in [09](09-implementation-roadmap.md); its goal, "not" list and the B tests still hold.

## 1. What the user gets

Most edits are CSS, so Phase 4 is built around the CSS of one element.

1. Select an object and turn on the picker (button or `Ctrl+Shift+C`). Hover inside the object: a blue outline and a tag such as `h1.title  320 × 48` follow the cursor. Hold `Ctrl` to reach the smallest element. Click to pick. While the block is open, a double-click inside the selected object also picks.
2. A **CSS block** (`CssRuleBlock`) opens beside the object, joined to the element by a dotted `Funnel`. Its blue header shows the file and line of the element's own rule.
3. The block holds **only the rules that match that element**, in cascade order, as stylesheet lines with line numbers; beaten lines are struck through, and the element's own rule is typed into directly (`font-size: 48px;`). Code is always the default. One switch in the header (the `RulerNeedle` icon from `@canvas/ui`) makes the numbers in the element's own rule draggable; dragging one turns its line into an **in-line ruler** (§2, "Scrub numbers"). There are no pickers or other tools: every value stays CSS.
4. Type. About 100 ms later the change is in the object with no reload, and it is written into the real rule in `styles.css` that wins for this element. The file saves itself shortly after and never overwrites an edit from Claude or another editor.
5. A value from a rule that styles other elements too says so ("also styles 4 others"). You choose: change the shared rule, or **Only this one**, which writes a new, more specific rule for this element.
6. Selecting the element also tints its margin, padding and gaps on the canvas (read-only, scootch's band colours), so you can see the spacing you are editing.
7. The whole files (`styles.css`, `index.html`, `script.js`) stay available in a second-tier files panel. HTML and JS edits save and then reload the object; a broken edit keeps the last working version on screen.
8. Claude knows what was picked. "Make this bigger" means that element, and `get_workspace` gives its selector and the lines of its rules.

## 2. Decisions taken

| Question | Decision | Why |
|---|---|---|
| How to find matching rules | **Inside the object**, with a small inspector script; the app maps each rule back to its lines in the file | Simple, our own code, works in any browser, builds on the live CSS swap that already works. The Chrome-protocol route (DevTools' `CSS.getMatchedStylesForNode`) needs the app window, one browser process per object and much more code. It stays a later option for forcing `:hover`. |
| How picking starts | Picker button + `Ctrl+Shift+C` (DevTools), plus double-click inside the selected object while the panel is open | Familiar from DevTools; plain clicks inside an entered object still use the page (buttons, forms). |
| How the CSS is shown | A **block beside the object**, joined by a leader, with only the element's matching rules as file lines; its own rule is editable code | The user edits mostly CSS and wants only the CSS for that element, not tools and not the whole file. |
| Its look | scootch's design system (MIT, read from its source), made dark and square: our tokens in `DESIGN.md` | The user picked it. MIT means its code may be ported with the notice kept. |
| Tools (sliders, pickers, drag handles) | **Only number scrubbing**, behind a header switch; code is always the default. No pickers | The user first asked for "no tools", then asked for a small switch that turns the code into sliders, default always code (rounds 9–13 on the canvas). |
| Scrub numbers | **57 Tidy** (in-line ruler, 48 style): while a number is dragged, its line becomes a raised box with the property's name on the left, ticks along the bottom on round values, the value in a blue pill joined to the needle; values outside the range shaded. 6px per step, Shift ×10, arrows step, Enter goes back to the code at that line | Picked from 30 Scrub → 36 Ruler → 48 In-line ruler → 57. Rejected: separate slider rows (29, 31–33) move the code away; ladder, digit, dial, nudge and pointer lock (34, 35, 37, 41, 40) are harder to learn; showing the old value ("was 10px", 38) felt noisy; rulers under or beside the line (47, 49–51) were hard to see or covered other lines; tail, under, caliper, grow (52–55) changed 48's look; lifted, range, start and detents (58–61) can be added later on top of Tidy. |
| Where an edit goes | Into the rule in `styles.css` that wins for that property, live | Unlike scootch (inline styles plus a note for an agent), the file is the truth. |
| A shared rule (`.title` on 5 headings) | Shows "also styles 4 other elements"; **Only this one** adds a more specific rule for this element | Leaves `index.html` untouched. |

## 3. How it works

### 3.1 Pieces

| Piece | Where | Job |
|---|---|---|
| Runtime stub (exists) | `packages/runtime/src/stub.js` | Stays ~2 KB. New: on `inspect` it loads the inspector script from its own origin. |
| Inspector (new, ~6–8 KB) | `packages/runtime/src/inspect.js`, served at `/__canvas/inspect.js` on every object origin | Hit-testing and naming, sending element boxes, rule matching and cascade order (ported from scootch `src/inspect.js`, MIT: layers, `!important`, nesting, shorthand sources), "also styles N", inherited styles, selector generation, re-finding the element after a reload. Draws nothing itself. Loaded only while the block is open. |
| Pick overlay (new) | `apps/canvas/src/code/pickOverlay.ts` | Draws the hover box, the tag, the picked outline, the margin/padding/gap bands and the "styled by this rule" outlines in the canvas's own layer, converted with the camera, so they stay crisp at any zoom and are never clipped by the object's edges. |
| CSS block (new) | `apps/canvas/src/code/CssBlock.tsx`, using `CssRuleBlock` and `Funnel` from `@canvas/ui` | Places the block beside the object and the funnel from the element; feeds the matching rules in; writes the own rule's text back to `styles.css`. |
| Files panel (new, second tier) | `apps/canvas/src/code/FilesPanel.tsx` | The whole `styles.css`, `index.html`, `script.js` in tabs, banner, diagnostics. CodeMirror is loaded the first time the files panel opens. |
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

Picking behaviour is modelled on agentation (benjitaylor/agentation, **PolyForm Shield**: behaviour only, our own code). The look of the boxes and tag is scootch's (MIT). Code we may port: scootch (MIT), react-grab (MIT) and VisBug (Apache-2.0).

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
| Hover box | 1 px outline in `accent` at 50% (scootch `.sc-boxes-hover`), square; dashed for a deep pick |
| Tag | Square `accent-solid` tag sitting on the box's top edge (scootch `.sc-tag`), `text-tag` mono 11 px: name, then `320 × 48` with tabular figures; ellipsis past 280 px, full text in the block |
| Picked element | Solid 1 px `accent` outline that stays while the block is open |
| Spacing | Margin, padding and gap of the picked element as tinted bands (`box-margin`, `box-padding`, `box-gap`), read-only |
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
- Sort the way the browser does: `!important` first (earlier layer wins among those), then layer order, then specificity, then source order. Ported from scootch's `matchedRules`, `specificity` and `declaredValue` (MIT), which handle `:is()`, `:where()`, `:not()`, `:has()`, nesting (`&`) and `@layer`.
- For each property, find the declaration that wins, including through shorthands (`padding-left` from `padding: 8px 16px`, scootch's `sources`). An edit to a longhand that comes from a shorthand rewrites that part of the shorthand.
- Inherited: for each ancestor, list rules that set inherited properties (font, colour, line-height and so on), nearest ancestor first. These are shown collapsed.
- Inline `style=""` and `<style>` tags in `index.html` come back as "in index.html, line N".
- Overridden declarations (a property a higher rule replaces) are marked so the panel can strike them through.

### 3.5 Mapping a rule to its lines (in the app)

The browser silently drops rules it can't parse, so index paths alone can drift from the file. The map walks the PostCSS tree in the same order and checks each candidate against the selector text and the at-rule conditions, using the index only to break ties. A match that can't be found is shown as "generated, not in styles.css", for example styles injected by a CDN script.

### 3.6 The CSS block (decided 2026-12-12 on the canvas)

Decided from 28 live variants in canvas rounds 3–9 (workspace objects 007–034). It is
`CssRuleBlock` + `Funnel` in `@canvas/ui` (`packages/ui/src/components/code.tsx`), shown in the
kitchen sink, section 7.

- **Where:** a block beside the picked element's object, 48px out, top-aligned with the object, so
  it never covers the object. It sits on the side with room, never under the element.
- **Join:** `Funnel` (decided 2026-12-12, canvas object 79 "Funnel, dotted", replacing the pinned
  `Leader`): two 1.5px dotted accent lines from the element's two near corners to the block's two
  near corners, an `accent-tint` fill between them, and a dotted edge round the block. It opens
  toward the block's side (right, left, or below on narrow screens).
- **Long lines wrap** (object 77/79): a wrapped line keeps its number on its first row, the rest of
  its rows stay blank, and the caret band covers every row of the caret's line.
- **State rules:** the element's `:hover` / `:active` / `:focus` rules show read-only after its own
  rule (`CssRule.state`) and never strike it. On the canvas they apply only while the card is in use.
- **Using the card:** a click picks. Press **Alt** once to use the card as it ships (hover, press,
  scroll, several clicks), Alt again or Esc to go back to picking (a toggle, no on-screen switch;
  the user rejected both hold-Alt and a Pick | Use switch). Outlines and the funnel hide while in use.
- **Pickers:** a click on a colour opens the system `ColorPicker` (Hex · RGB · HSL · OKLCH), on a
  font family the `FontPicker` (In this file · Installed · Generic), 8px beside the block, level
  with its top (left when the right has no room). Live preview, Enter or a click keeps, Esc puts it
  back. Ctrl+Space on a font family opens the font picker. No shadow tool (dropped by the user).
- **Hints:** typing a property or its value opens `CssHintList` (`useCssHints`), Ctrl+Space or
  Alt+Down opens it on demand; the highlighted value previews live, Enter/Tab keeps, Esc restores.
- **Header:** `accent-solid` strip, 26px (`size-block-head`), only `file:line` at the end. No
  selector: the accent Tag above the element already names it.
- **Body:** every rule matching the element, in cascade order, as file lines with line numbers, a
  file label when the file changes. Earlier rules are read-only, beaten lines struck through. The
  element's own rule (the last) is typed into directly as text.
- **No border, no left accent line:** the block is `surface` + `shadow-popover` (its white ring is
  the edge). No tint on the rule at rest.
- **While typing:** one full-width band (`accent-tint`) behind the caret's row only, from the line
  numbers to the block's edge, centred on the glyphs by the font's metrics; only that row's number
  turns `accent`. Never two blues stacked.
- **Long values** don't wrap in the editable rule (one text line = one numbered row); they scroll.

Rejected, and why:
- Scootch-style popup with the CSS grouped by area (variants 1, 7): splits a rule the user writes as
  one block; the user wanted code, not sections.
- Callout under the element (2, 10 as first built): covers what is being edited.
- Docked rail with the whole file (3, 8, 14): far from the element; kept only as the idea of file
  lines and line numbers.
- Box-model bands (4) and a one-line bar (5): spacing-only, or too little room for a rule.
- Bottom sheet (9): far from the element.
- Joins: straight, elbow, curve, bracket, beam (15–20): pins read cleanest and mark both ends.
- Blue border on the block, and the left accent line on the rule (21, 22): two blues next to the
  selection's blue; the user removed both.
- Rule tinted at rest plus a focus tint (24, 25): stacked into a darker double band. Gutter numbers
  all turning blue (27): too loud; only the caret's number does.

## 4. Panel layout

- **CSS block** (§3.6): the main view, built from `@canvas/ui` (design system in `DESIGN.md`, generated from scootch's tokens: dark, zero radius, `accent` `#0D99FF`).
- **Files panel** (second tier): right side, divider to resize, default 440 px, minimum 320 px, maximum 60% of the window. Header: object name, close. Tabs: `styles.css` · `index.html` · `script.js` · assets (read-only list).
- Motion: the block and picker outline fade in over `dur-fast` (160 ms, `ease-out`); nothing else moves. None with reduced motion.
- The kitchen sink at `/kitchen-sink/` shows every token and component and a sample of the block (section 7).

## 5. Steps

Each step ends with tests passing, typecheck and lint clean.

0. **Design system** (done before Phase 4 starts): `DESIGN.md`, generated theme, `@canvas/ui` restyled, kitchen sink.
1. **Files panel shell.** Open and close, resize, tabs, lazily loaded CodeMirror (CSS, HTML and JS highlighting, Emmet, search, lint gutter, Windows line endings kept), follows the selection, asks before dropping unsaved text. → A9.
2. **Saving and conflicts.** Saves with the starting revision, the banner with Use theirs / Keep mine / Compare, outside edits while clean or dirty. → the three B tests.
3. **Live loop.** CSS live apply with last good kept; HTML/JS save, then reload with last good kept; runtime errors as diagnostics. → A10–A13.
4. **Picker and inspector.** Loaded on demand. Hit-testing (normal and deep), friendly names, the path, box messages; the app's overlay (hover box, label, picked outline) at every zoom; Freeze; `pick-at`; then matching, ordering, inherited and inline styles, re-finding after reload. Unit tests on fixture pages.
5. **CSS block.** CSS map, matching rules in cascade order, `CssRuleBlock` fed and written back, `Funnel` placement, hover outlines, overridden lines struck through.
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
| E1 | Picking an element opens the block with its matching rules in cascade order, beaten lines struck, within 300 ms |
| E2 | Editing a matching rule updates the object within ~100 ms with no reload |
| E3 | A shared rule shows how many other elements it styles; **Only this one** changes only the picked element |
| E4 | **Add rule** on an unstyled element creates a rule that applies to it |
| E5 | With an element picked, "make this bigger" from Claude changes only that element's rule; other objects' files are unchanged |
| E6 | The picked element is found again after an HTML reload, or "no longer found" is shown |
| E7 | A half-typed rule never blanks the object; the last good CSS stays |

## 7. Dependencies (npm, all MIT)

`@codemirror/state`, `view`, `commands`, `language`, `search`, `lint`, `lang-css`, `lang-html`, `lang-javascript`, `merge`; `@emmetio/codemirror6-plugin`; `postcss`. Cascade and specificity code is ported from scootch (MIT, notice kept in `THIRD_PARTY_NOTICES.md`), so `@bramus/specificity` is not needed. Versions and licences are checked again when they are installed.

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

No property controls beyond number scrubbing (no colour pickers or drag handles on the canvas); no forced `:hover` through the Chrome protocol; no Tailwind class editing; no format-on-save; no version history (Phase 7).
