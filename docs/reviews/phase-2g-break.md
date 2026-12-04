# Phase 2g break test (text runs, panel features, canvas structure commands, motion)

Date: 2026-12-05. Uncommitted working tree on top of 19dcdbe (`git diff 19dcdbe --stat`: 45 files changed, plus 21 new files). The test used a throwaway project in the session scratchpad (`scratchpad/b2g/proj`). The server ran on port 4452 (`node_modules/node/bin/node.exe apps/server/src/main.ts`, `CANVAS_PORT=4452`, `CANVAS_PROJECT=<temp>`). Vite ran on port 5452 with its own `cacheDir`, proxying `/api`, `/ws` and `/assets` to 4452. Ports 4317/5173 and `./sandbox` were not touched (`./sandbox` was only grepped, read-only, for old-style runs, and has none). Both processes were stopped afterwards, and the test tab was left on `about:blank`. No source or test files were changed.

The project was seeded over the WebSocket API with:
- Frame A, containing:
  - text layers: plain, Arabic RTL, ZWJ emoji, a two-paragraph "Styled" text, and a fixed 200×120 box
  - a hug row auto layout with three cards
  - a locked frame with a child, and a hidden frame
  - a frame rotated 30° holding a group that is rotated 20° and flipped (flipX) with two children, one of them rotated 15°
  - rotated, flipped and gradient rects, and an ellipse with a hidden fill
- Frame B, with a 12,000-line text and a flipped frame with two rects.
- "Big": 500 rects with about 330 distinct solid and gradient fills, plus a 99,000-character text with 4,900 runs.
- Three "Heap" frames of 3,400 rects each, about 10,700 layers on the page in all.

Everything was driven from the test's own Chrome tab. The app's services were read from the React context. The app's own modules (`actions.ts`, `structure.ts`, `align.ts`, `spacing.ts`, `runs.ts`, `cameraActions.ts`) were imported through Vite, so the real code paths ran. Input was synthetic: PointerEvents on the canvas viewport (Alt-drag, Shift+Alt-drag, Escape mid-drag, handle resize), KeyboardEvents (Ctrl+B in the Lexical editable, Shift+A, Ctrl+K, arrow nudges), a DOM `Range` selection inside the text iframe, and a real Shift+F10 through DevTools for the keyboard context menu. Layout and geometry findings come from `measureNode` and from DOM matrices, not from screenshots.

`/break` is user-invoked only, so its job was done by hand. `review-animations` could not be loaded because it is marked user-invoke-only, so the motion section uses the `animate` skill's review table (Before | After | Why) and ends with a Block/Approve verdict, as in 2f. `debug-animation` was loaded and its symptom tables were used for the motion pass. Run `/review-animations` yourself for its exact format.

## Findings

### H1 (High). Frame files with text runs from before 2g are quarantined on load, so the whole frame disappears
- Repro: a frame file whose text has a run written under the 19dcdbe schema, where `style` was any `Record<string, string | number>`. Agents and the 2f break seed wrote `{"fontWeight": 700}`. Start the 2g server.
- Observed (verified): `fb.json is unreadable (nodes.1.text.runs.0.style: Unrecognized key: "fontWeight"); moved to .canvas/rejected/fb.<ts>.json`, then `page "Page 1": frames fb have no file; removed`. **Frame B and everything in it are gone from the canvas.** The user sees only a log line.
- Where: `packages/schema/src/node.ts:268-272`. `TextRun.style` is now the strict `RunStyle`, but `FORMAT_VERSION` is still 1 (`packages/schema/src/files.ts:5`) and there is no migration. `apps/server/src/persist.ts:98` parses every frame strictly and quarantines on any error. The journal replay (`JournalEntry.parse`, `persist.ts:157`) is affected the same way.
- Fix: bump `FORMAT_VERSION` to 2 and add a `migrations[1]` step. The step maps known keys (`fontWeight`→`weight`, `fontSize`→`size`, `fontFamily`→`family`, `fontStyle: 'italic'`→`italic: true`, `textDecoration`→`decoration`, `color`) and drops unknown keys. It also drops runs whose style ends up empty. Separately, consider loading a frame with a bad run by dropping that run with a warning, not by quarantining the whole frame.

### H2 (High). Align and distribute inside a flipped frame move layers the wrong way, and can move them outside the frame
- Repro: in a frame with `flipX`, put FA1 (x 10) and FA2 (x 80, y 100). Select both and press Alt+A (Align left). Then select FA1 alone and press Alt+D (Align right).
- Observed (verified): Align left moved FA1 **from world x 1470 to 1540, away from the left edge**. The expected result was 1400, where FA2 is. FA1's stored x went from 10 to −60. Align right on FA1 alone put it at world x 1600, **outside its 1220–1520 parent**, where the frame clips it, so it can't be seen. Distribute uses the same maths.
- Where: `apps/editor/src/ui/inspector/align.ts:156-172` (`measureAll`). The shared space is `toLocal(sharedBox, p)`, which handles rotation only. The comment "in the shared space they already are [the parent's axes]" is wrong once the parent is mirrored. `toOwn` also uses only `parentBox.angle`. The rest of 2g moved to `contentFrame` / `parentLinear` (gestures, nudge and reparent all pass the same test and were verified correct here), but align was left out.
- Fix: measure in `contentFrame(store, frames, parent.id)` (`toContent`), and turn world deltas into own deltas with `toLinear(parentLinear(store, node), d)`, as `nudge.ts` now does. Add a flipped-parent case to `align.test.ts`.

### M1 (Medium). Shift+A in a flipped frame puts the new auto-layout frame 140 px away and mirrors the layer order
- Repro: the same flipped frame. Select FA1 and FA2, which are side by side 30 px apart, and press Shift+A.
- Observed (verified): before, the layers spanned world x 1400–1510. The wrapper was created at content x **180** and landed at world 1260–1340. The layers' visual left-to-right order was reversed.
- Where: `apps/editor/src/ui/inspector/autoLayout.ts:143` uses `toLocal(parentBox, p)` (rotation only), and the row order is sorted by those unflipped coordinates.
- Fix: measure through `contentFrame` / `toContent` (as `wrapOps` in `structure.ts` already does), and sort by content coordinates.

### M2 (Medium). Shift+A drops the spacing between the wrapped layers
- Repro: select Frame A (y 0, 700 tall) and Big (y 1000) on the page and press Shift+A. The same happens with any layers that have space between them.
- Observed (verified): the wrapper is `{ mode: 'column', align: 'start' }` with no gap. **Big jumps up from y 1000 to 700**, and the fixed 2000×3000 wrapper keeps 300 px of empty space at the bottom. `smallestGap` is computed (`autoLayout.ts:154`) but used only to pick row or column.
- Fix: set `gap` to the measured spacing, as Figma and open-pencil do. Use the smallest gap rounded, clamped at ≥ 0, or the average gap. For top-level wrappers, size from the result (or Hug), so nothing moves.

### M3 (Medium). Styling a long multi-line text gives more than 10,000 runs, and the edit can't be saved
- Repro: a text with 12,000 short lines (72,889 characters, well under the 100,000 limit; a pasted log or CSV). Double-click it, select from the 2nd character to the end, and pick a colour (or press Ctrl+B with the first character left out, so it doesn't fold into the font).
- Observed (verified): `styleRange`/`fromLines` write **one run per line**, which is 12,000 runs. The commit is rejected with "That value isn't allowed: Too big: expected array to have <=10000 items Your typing is kept in the layer: press Escape to save it again." Escape fails the same way every time, so the only way out is to throw the session away.
- Where: `apps/editor/src/text/runs.ts:98` (`fromLines` does not merge a run across the `'\n'` between lines). The schema limit is `node.ts:296` (`runs … max(10_000)`).
- Fix: in `fromLines`, extend the previous run over the newline when the next line starts with the same style. Runs may cover `'\n'`, and `foldRuns`' `covered` check already allows it. As a backstop, when `runs.length > 10_000`, say so in plain words before sending.

### M4 (Medium). Spacing bands snap down to 120, so a padding or gap of 200 jumps to 120 on the first pixel of a drag
- Repro: an auto-layout frame with padding (or gap) 200. Hover the band and drag it 1 px outward without Ctrl.
- Observed (verified with `dragValue`): 200 + 1 → **120**, and 200 + 300 → 120. Without Ctrl, any value above 120 can't be reached by dragging. Odd values snap at once (10 → 12 on a 0.4 px move).
- Where: `apps/editor/src/canvas/spacing.ts:190` (`snapToScale` picks the nearest step of a scale that ends at 120). `dragValue` (`:201`) snaps the absolute value.
- Fix: above the last step, fall back to whole pixels (or keep extending the scale by 8s or 16s). Snap only once the value has moved past a step, measured from the starting value, so an off-scale value doesn't jump on press.

### M5 (Medium). At low zoom the bands cover the whole selected frame: a drag starts a padding drag, and a double-click sets a gap to 0
- Repro: select the hug row (424×112, padding and gap 16) and zoom out to 25% or 3%.
- Observed (verified with `spacingBands`/`bandAt`): the grab width is `GRAB_PX / zoom` = 24 world px at 25% and 200 at 3%, so the bands cover **54% of the frame at 25% and 100% at 3%** (29% at 100%, which is only the real padding and gaps). Pointerdown checks bands before nodes (`Canvas.tsx:1373`), so pressing the selected frame to move it starts a band drag. Double-click checks bands before "enter the child" (`Canvas.tsx:1573`), so **double-clicking to go into a child or edit its text sets that padding or gap to 0** ("Set column gap of Row"; it can be undone).
- Fix: hide the bands when the frame is small on screen (Figma hides spacing handles below about 24 screen px per band, or when the frame is under about 100 px). Cap `grab` so that `g(v) ≤ the real spacing + 2/zoom` and never covers a child. Or let bands win only over empty frame area, and let a hit on a child go first.

### M6 (Medium). Reset on Typography or Fill doesn't bring back per-range styles, and Reset on Position after a flip leaves the flip
- Repro (inferred from code): (a) a text with a bold range. Select the layer, change Weight in the panel, then press Reset on Typography. (b) A rect rotated 45°. Press Shift+H, then Reset on Position.
- What happens: (a) `wholeLayer` (`textStyle.ts`) also writes `text` to clear the changed key from every run. `SECTION_PROPS.Typography` is only `['font']` (`apps/editor/src/ui/inspector/reset.ts:21`), so the reset restores the font but **the bold range stays lost**. The same happens with Fill and run colours. (b) A flip of a rotated layer rewrites `rotation`, `x` and `y` and sets `flipX`. Position reset (`reset.ts:14`) restores the first three but not `flipX`, so the layer ends up mirrored *and* turned the old way, which is a state the user never had.
- Fix: add `text` to Typography and Fill (restore it only when its characters are unchanged), and add `flipX`/`flipY` to Position (or give Flip its own reset group).

### L1 (Low). Keyboard context menu (Shift+F10 / ContextMenu key) offers "Paste here" at the last right-clicked point
- Repro (verified): right-click empty canvas at one place, then Escape. Select R1, focus the canvas and press Shift+F10.
- Observed: the menu opens with focus inside it (good), but the third row is **"Paste here"**, carrying the stale world point and container from the earlier right-click. That point may be off screen or in a frame that has since been deleted. Without an earlier right-click, the row is a plain "Paste" (correct).
- Where: `apps/editor/src/ui/ContextMenu.tsx:22-25` keeps `canvasPoint` at module level. Only `contextPress` (`Canvas.tsx:1340`, pointer button 2) sets it, and nothing clears it.
- Fix: clear it on menu close (`onOpenChange(false)`), or set it from the `contextmenu` event itself when `button === -1`/keyboard. That would be the selection centre, or null, which gives "Paste".

### L2 (Low). Ungroup on a top-level frame says "Select a frame or group with layers inside"
- Repro: select Frame A (a top-level frame full of text and shapes) and press Ctrl+Shift+G.
- Observed: `ungroupOps` keeps it, because shapes can't sit on the page, and the toast tells the user to select what they already selected.
- Where: `apps/editor/src/state/actions.ts:263`.
- Fix: when `kept` holds frames because their children don't fit the parent, say "Shapes and text can't sit directly on the canvas, so Frame A was kept."

### L3 (Low). Selection colours ignore per-range text colours
- `collectColors` reads only `fills` and `strokes` (`colors.tsx:56`). A text with a red range (`runs[].style.color`) doesn't list red, and recolouring a colour skips those ranges.
- Fix: add run colours to the groups, and let `recolor` patch matching `style.color` through `styleRange`.

### L4 (Low). "More colors" on a big selection renders every colour at once
- Selecting "Big" (500 layers, about 334 solid colours) took 130 ms. **More colors took 676 ms** and mounted 668 inputs. Every document change while it is selected re-runs `collectColors` over the whole subtree (about 160 ms per change, including the server round trip).
- Fix: cap the list (Figma shows the top colours and a count), or virtualise it, and memoise `collectColors` on the doc version.

### L5 (Low). Ctrl+B / I / U don't apply to selected text layers outside typing
- Repro: select a text layer on the canvas (not editing) and press Ctrl+B. Nothing in the app handles it, so Chrome toggles its bookmarks bar.
- Figma bolds the selected text layers. Bind `Mod+KeyB/I/U` and `Mod+Shift+KeyX` as `surface` commands on text selections, with the same toggle rule (`toggledWeight`) applied through `textStyleProps`.

### L6 (Low). Ctrl+B with only a caret bolds the whole layer
- `style()` applies to all text when there is no range (`textEdit.ts`, `$patchSelection(…, !$hasRange())`). In Figma, a caret toggle applies to the next typed characters. This is a design choice, but the behaviour should be written down, because a user who presses Ctrl+B and then types will see the whole paragraph change.

### L7 (Low). Fonts from the local list aren't checked against the schema rule
- `pick` validates only typed names (`fontPicker.tsx`, `FAMILY.test(typed)`). A local family containing `.`, `&`, `+`, `(` or `@` (for example vendor fonts such as "Font Awesome 6 Free (Solid)", or `@`-prefixed vertical CJK families on some systems) is sent as is. The server then answers "That value isn't allowed: Invalid string…". This is inferred: no such family was installed on the test machine.
- Fix: filter `loadLocalFamilies()` through `FAMILY`, or quote and escape the name and widen the rule.

## Worst-case data (break-ui)

The worst-case data went in at the data boundary (the WebSocket seed, the document API, real DOM selections and real key and pointer events), not through component edits.

| # | Severity | Field | Worst-case value | What happens | Fix |
|---|---|---|---|---|---|
| 1 | Broken | `text.runs[].style` | `{ "fontWeight": 700 }` from 19dcdbe | Whole frame quarantined on load (H1) | `files.ts` migration, `node.ts:268` |
| 2 | Broken | align target | layers in a `flipX` frame | Moved the wrong way, off the frame (H2) | `align.ts:156-172` |
| 3 | Broken | `text.runs` count | 12,000 lines with one range | 12,000 runs, can't be saved (M3) | `runs.ts:98` `fromLines` |
| 4 | Ugly | padding / gap | 200, or 3% zoom | Jumps to 120 / bands swallow the frame (M4, M5) | `spacing.ts:69,190,201` |
| 5 | Ugly | Shift+A | flipped parent, top-level frames 300 apart | Off by 140 px, mirrored, gap lost (M1, M2) | `autoLayout.ts:143,178` |
| 6 | Fragile | selection colours | 334 colours in 500 layers | 676 ms "More colors" (L4) | `colors.tsx` |
| 7 | Fragile | menu point | right-click, then Shift+F10 | Stale "Paste here" (L1) | `ContextMenu.tsx:22` |

What held up (verified):
- **Per-range styling round trip:** Ctrl+B on "Bold" of a two-paragraph text rendered `<p><span style="font-weight: 700">Bold</span><span> then plain</span></p><p>…</p>` both while editing and on the canvas. It saved as `runs: [{ start: 0, length: 4, style: { weight: 700 } }]`. Duplicate (Ctrl+D) kept the runs, and undo and redo restored `[]` and then the run exactly.
- **Ctrl+A, Ctrl+B on 99,000 characters with 4,900 runs:** begin took 910 ms (9,800 spans), select-all took 37 ms, Ctrl+B took 464 ms and the commit 1.9 s. Weight folded into `font.weight: 700` and the italic and colour runs were kept (2,450).
- **Font preview, then Escape:** ArrowDown in the font picker previews `family: sans-serif` on the canvas. Escape restores the font, keeps focus in the field and leaves no history step.
- **Flip:** Shift+H on a rect rotated 45° keeps its centre exactly (826, 480.6) and stores rotation −45 with `flipX`.
- **Ungroup a flipped and rotated group inside a 30° frame:** each child's world centre, angle and mirror (DOM matrix) are identical before and after. `flipX`/`flipY` and rotation are rewritten correctly.
- **Resize and nudge inside a flipped frame:** the visual east handle +40 grew the right edge (750–870). Shift+→ moved it +10 on screen.
- **Alt-drag:** Escape mid-drag removes the copy, clears the preview and gives the selection back to the original, with no history step. Alt+Shift keeps the axis, and the copy is one "Duplicate …" step that carries rotation and flip. Alt-drag of a flow card out of the row drops the copy into the parent frame.
- **Z-order at the ends:** front on the top layer and back on the bottom layer give no ops and "Already at the …". A mixed selection across two parents plus a layer locked through its parent moves the free ones only ("Bring forward 2 layers").
- **Command palette with about 10,700 layers:** 12–43 ms per keystroke, layer results capped at 50, and Escape closes.
- **Context menu by keyboard:** Shift+F10 opens it with focus on the first item. A child of a locked frame shows Cut and Delete dimmed, and Flip, Group and Arrange dimmed.
- **Undo labels:** all ≤ 120 with 200-character emoji names: Flip, Bring forward, Frame, Ungroup, Duplicate, Send to back, Hide/Show, Align, Distribute, Paste properties, Group, and "Wrap in auto layout".
- **Offline:** z-order, flip, group, align, Shift+A, hide, and palette-run commands each give "You're offline. Changes can't be made until the server is back." and change nothing.
- **Hidden fills and gradients** are left out of Selection colours (Figma does the same).

## Motion review (2g)

Scope: the new or changed CSS (`apps/editor/src/ui/contextMenu.module.css`, `commandPalette.module.css`, `inspector/fontPicker.module.css`, `inspector/inspector.module.css`, `packages/ui/src/components/select.module.css`, `color.module.css`, `panel.module.css`) and the 2g paths that could animate: spacing-band hover and drag, flip, z-order, align and distribute, group and ungroup, Alt-drag copy, the Hand toggle, the palette, font preview on the canvas, and text runs in Lexical. The review was code-only, plus the live runs above. There was no recording, because the window was hidden. The `debug-animation` symptom tables (slow, jumps, fires when it shouldn't) were checked against each path.

Inventory:
- Context menu, font list and select popups: an `opacity` fade of `--dur-fade` (100 ms) through `[data-starting-style]`. They close instantly (`[data-ending-style] { transition: none }`).
- Field and swatch backgrounds: `--dur-hover` `background-color` fades. List rows highlight instantly, with no transition on `[data-highlighted]`.
- Command palette: no animation, documented in `CommandPalette.tsx`.
- Instant: flip, z-order, align, group and ungroup, the Alt-drag copy, the spacing bands (drawn in the overlay each frame), font preview on the canvas, and the run spans.
- The 2d reflow slide (`Canvas.tsx:882`) is unchanged.
- Reduced motion zeroes both tokens.

| Before | After | Why |
|---|---|---|
| Context menu `.popup` fades in 100 ms even when opened with Shift+F10 / ContextMenu key | keep (optionally `transition: none` when opened by keyboard) | Opened tens of times a day by pointer, so a 100 ms opacity-only fade that closes instantly is within the frequency rule. It doesn't scale, so `transform-origin` doesn't apply. A keyboard open is rarer, but instant would be more consistent with "never animate keyboard-initiated actions" |
| Command palette: no open or close animation | keep | Ctrl+K is used 100+ times a day. Raycast's rule: no animation |
| Font list rows: highlight instant, the canvas preview follows the highlighted row | keep | Arrow-key navigation is high frequency. A fading highlight would trail one step behind the canvas preview |
| `.field` / select trigger `transition: background-color var(--dur-hover) var(--ease)` | keep | Hover and focus colour at 100 ms `ease` fits small colour changes, and these are not keyboard-repeated targets |
| Spacing band hover and drag (overlay redraw) | keep instant | It tracks the pointer exactly. Any easing would lag the value readout |
| Flip / align / z-order / group results land instantly | keep | Keyboard-initiated structure changes are high frequency, and DESIGN §7 makes state changes instant. An animated flip would also hide the centre-keeping maths |

**Verdict: Approve.** Nothing blocks. Nothing animates layout properties, nothing uses `ease-in` or `scale(0)`, nothing loops, and every 2g canvas action is instant, as DESIGN §7 requires. The 2f nit about `.row[data-in-selected]` fading over `--dur-hover` in `layers.module.css` is unchanged in this diff, so it still applies.

## Notes
- The 12,000-line session in M3 can only be left with `cancel()`, which discards everything typed. Once `fromLines` merges runs across lines, re-test the "press Escape to save it again" path with a rejection the user can fix.
- Alt-drag commits through `connection.run` directly (`Canvas.tsx` `finishGesture` / `finishStructure`), not `applyOps`. So the 2f L2 guard (`ops.length > MAX_OPS_PER_TX` → `tooManyLayers()`) doesn't cover an Alt-drag of a frame with more than 5,000 layers. That frame would get the raw "Too big: expected array…" text. This was inferred and not reproduced.
- `editorFor(...).commit(…, deep = true)` (selection colours) also recolours layers locked inside the selection. Figma does the same, as far as is known. Decide and document it.
- `wrapOps` (Ctrl+G / Ctrl+Alt+G) and `ungroupOps` use `contentFrame` and were correct under flips and rotations. Align (H2) and Shift+A (M1) are the only 2g geometry paths still on the old rotation-only `toLocal`.
