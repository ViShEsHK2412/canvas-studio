# Phase 2d–2e break test (auto-layout drag and drop, Layers panel, Properties panel)

Date: 2026-12-04. Uncommitted working tree. Run against a throwaway project in the session scratchpad: server on port 4433 and Vite on port 5199, with a separate `cacheDir` so the user's `node_modules/.vite` was not touched. Ports 4410, 5181 and 5191 were already taken by other processes, so they were not used. The project was seeded over the WebSocket API with:
- Frame A, containing:
  - a hug row auto layout (three cards and one absolute badge)
  - a column with Fill children
  - a plain frame with `right` and `leftRight`/`bottom` constrained children
  - a locked row and a hidden row
  - an empty auto layout, a wrap layout, a 3-column grid, and a row rotated 20°
  - rects named with a 177-character name, Arabic (RTL) text, emoji (ZWJ and skin tone), and a single letter
  - a rect with uneven corner radii
  - a 30-level chain of nested frames
- Frame B (column auto layout).
- Later additions: a frame with 10,000 children, and a frame placed at (50000, 50000) that was never rendered.

Everything was driven with synthetic PointerEvents and KeyboardEvents in a new Chrome tab. State was read from the DocStore, `useUi`, `measureNode` and the DOM. The window was hidden, so screenshots timed out: layout findings come from DOM measurement, and the RTL finding is inferred from the CSS. Ports 4317/5173 and `./sandbox` were not touched. Both test processes were stopped afterwards. No test files were added.

## Findings

### H1 (High). A nested layer cannot leave its top-level frame. Dropping it on empty canvas reorders it back into its parent, or leaves it outside the frame where it cannot be seen
- Repro A (flow child): select Card B in the Row auto layout. Drag it off Frame A onto empty canvas (world 1100,300) and release.
- Observed A: during the drag the card follows the pointer, but the iframe clips it, so it is invisible. On release it is committed as "Move Card B" into the **last slot of Row** (`[cc, cabs, ca, cb]`). No toast is shown.
- Repro B (free child): drag `rad`, a direct child of Frame A at (480,150), to world (1100,300).
- Observed B: the commit is "Move Uneven radius" with `x=1076`. The layer is still a child of Frame A, which is 1000 px wide, so it is clipped and invisible on the canvas. It can only be recovered with undo or the Layers panel.
- Expected (FEEL.md §6: "Drop outside any auto layout: the node becomes absolute and keeps its page position"; Figma behaves the same): over empty canvas, a frame moves to the page. A rect, which cannot be a page child, should either be refused with feedback or stay in its slot with Esc semantics, and should never be silently reordered.
- Where: `apps/editor/src/canvas/Canvas.tsx:647` only looks for a target when `frameAt(p)` hits a live frame body. Otherwise `under = null`, and `:661` `const targetId = s.target ?? s.parentId` falls back to the source parent, which in an auto layout means live reflow (`flowTarget && s.flow`). Non-flow children take the `plain()` path, which never reparents.
- Fix: treat "no frame under the pointer" as its own target, the page. For frames, drop to the page with `reparentOps(..., pageId)`. For types the page cannot hold, show a "not allowed" outline and on release do what Esc does (restore the slot), never a reorder. In `updateStructure`, keep `under === null` distinct from "the source parent" (for example `s.target = PAGE`).

### M1 (Medium). A relative entry on a field that is mixed within one layer sends `null` and is rejected
- Repro: select `rad` (radius `[4,8,12,16]`). The Corner radius field shows "Mixed". Type `+4` or `Mixed*2` and press Enter. The same happens with the paired padding fields when top ≠ bottom or left ≠ right.
- Observed: toast "That value isn't allowed: Invalid input: expected number, received null". Nothing changes.
- Where: `apps/editor/src/ui/inspector/fields.tsx:56` `apply(read(n) ?? 0)`, where `read` returns `NaN` for "this layer disagrees with itself" (sections.tsx corner radius and `padPair`). In `packages/ui/src/components/fields.tsx`, `apply`, `"NaN+4"` fails to evaluate, then `clampRound(NaN)` gives `NaN`, and `JSON.stringify` turns that into `null`.
- Fix: give `Num` a per-component path. For example, let `write` receive the `apply` function and map it over each corner or side (`radius.map(apply)`). Alternatively, skip nodes whose `read` is `NaN` and guard `clampRound`/`apply` against non-finite values (return `current`).

### M2 (Medium). A rejected Properties-panel edit leaves the rejected value in the field
- Repro: select the 10,000 children of `fbig` and type `20` into Width. The 10,000 ops are over `MAX_OPS_PER_TX` = 5000. The same happens with any server rejection or with the offline toast.
- Observed: toast "Too big: expected array to have <=5000 items". The document still has 16, but the field keeps showing **20** (checked 1.6 s later).
- Where: `apps/editor/src/ui/inspector/fields.tsx:40-41`. `commit` returns `ed.commit(...).catch(ignore)`, so the promise NumberField receives never rejects, and its "if it rejects, show the document value again" branch never runs. The same `.catch(ignore)` pattern is in sections, paints and text.
- Fix: return the raw `ed.commit(...)` promise to `NumberField.onCommit`/`onCommitEach`. `editorFor.commit` already toasts, so swallow the error only after NumberField has seen it, or have NumberField catch it. Also check the op count in `editorFor.commit` before sending, with a readable message (same as L4 in the 2a–2c report).

### M3 (Medium). Remove auto layout scatters the children
- Repro: select Grid (3 columns, Fill children at 804/882/726, …) and press "Remove auto layout".
- Observed: every child jumps to x=720 and stacks vertically (y 180/220/260/300). Each child is 240 px wide, because Fill is kept and now means 100%. The frame grows from 98 to 160 tall.
- Expected (Figma): children stay exactly where they were, now as absolute layers.
- Where: `apps/editor/src/ui/inspector/sections.tsx:382` (`unset: ['layout']` only).
- Fix: build the op list from the children's measured boxes. Use the same conversion as `reparentOps`, non-flow branch: set x/y from the measured position, set Fill to Fixed at the measured size, set Hug on the frame to Fixed at its measured size, and drop `position: 'absolute'` flags that no longer mean anything.

### M4 (Medium). Holding an arrow key to reorder moves one slot but adds several undo steps
- Repro: select W4 in the wrap layout and press ArrowLeft three times before the first patch arrives (auto-repeat does this).
- Observed: the order changes by one slot. The revision goes up by 3, and undo needs three presses: two of the "Reorder W4" steps do nothing.
- Where: `apps/editor/src/ui/shortcuts.ts:125` computes `reorderOps` from the store, which has no preview and has not received the patch yet. Each press sends the same move.
- Fix: preview the move locally (`store.setPreview(ops)` + `commitPending`, like the drag), so the next press reads the new order. Or serialise reorders: keep the last ops and skip when identical, or queue the press until the previous one settles. Holding the key should then move one slot per repeat.

### M5 (Medium). Delete does nothing for a hidden layer
- Repro: select a hidden layer (here W3 after hiding it, or Hidden row) in the Layers panel or with `setSelection`, then press Delete on the canvas or in the Layers tree.
- Observed: nothing happens and no toast is shown. The layer stays.
- Where: `lockedDeep` (`apps/editor/src/canvas/selection.ts:31`) returns true for `hidden` too, and both delete paths filter with it (`apps/editor/src/ui/shortcuts.ts:157`, `apps/editor/src/ui/layers/LayersPanel.tsx:298`). The keyboard-reorder check `shortcuts.ts:127` has the same problem.
- Fix: split the helper into `lockedDeep` (locked only) and `hiddenDeep`. Use the locked-only one for delete, reorder and the Layers panel. Keep "hidden blocks hit-testing and nudges" where that is intended.

### M6 (Medium). Reordering an absolute child in the Layers panel puts it into the auto-layout flow
- Repro: drag the row "Absolute badge" (`position: absolute` in Row) up or down within Row in the Layers panel.
- Observed: `reparentOps(S, ['cabs'], 'row', null)` returns `move` and `unset: ['position']`. The badge joins the flow and the row grows. The same thing happens when an absolute child is dropped into any auto layout from the panel.
- Where: `apps/editor/src/canvas/reparent.ts:59-60` (`if (flow) { if (node.position === 'absolute') unset.push('position') }`). The Layers panel calls it without options (`LayersPanel.tsx:411`).
- Fix: when the parent does not change, only send the `move` op (a z-order change). For a different auto-layout parent, keep absolute children absolute, or follow Figma and keep them absolute only when dropped into the same parent.

### M7 (Medium). Layers-panel drops lose position when the layer's frame has never been rendered
- Repro: a frame at (50000, 50000) that has never been on screen, with a Fill child `farkid`. Drag `farkid` in the Layers panel into Plain box (no auto layout).
- Observed: `reparentOps` gives only `{op:'move'}`. There is no x/y and no Fill→Fixed conversion, because `measureNode` returns null without a renderer. The layer lands at 0,0 at 100% of the new parent's width. If the *target* frame has never rendered, `parentBox` is null and world coordinates are written as local x/y.
- Where: `apps/editor/src/canvas/reparent.ts:64` (`if (measured)`), and `:53` for the parent box.
- Fix: fall back to geometry from the document when measuring fails. The stored x/y and Fixed sizes plus the parent chain are enough for non-flow cases, and Fill/Hug can be estimated from the parent's fixed size. Alternatively, render the source and target frames once (force them live) before computing.

### L1 (Low). Typing an unchanged value, or "Mixed" alone, adds an empty undo step and clears redo
- Repro: on a mixed Width (2 frames), type `Mixed` (or `Mixed+0`) and press Enter.
- Observed: a "Change width of 2 layers" step is added with no change, and the redo stack is lost. The same applies to clicking the alignment anchor that is already active, and to any `ed.commit` whose values equal the current ones.
- Where: `apps/editor/src/ui/inspector/edit.ts:116`. `opsFor` does not compare the new value with the current one.
- Fix: in `opsFor`, drop `set` keys that are structurally equal to the node's current value, and drop `unset` keys that are already absent. If no ops remain, return without sending.

### L2 (Low). Keyboard reorder can swap with a hidden sibling, so nothing visible changes
- Repro: hide W3, select W2 and press ArrowRight.
- Observed: the order goes from `[…w2, w3…]` to `[…w3, w2…]` and the step "Reorder W2" is added, but W2 does not move on screen.
- Where: `apps/editor/src/canvas/dropTarget.ts:299`. `flow` filters out absolute siblings but keeps hidden ones. The drag path (`slotIn`) already skips hidden siblings.
- Fix: also skip `hidden` siblings in `reorderOps` (`get(id)?.hidden`).

### L3 (Low). The Properties panel deletes locked layers; the canvas and the Layers panel refuse to
- Repro: select `lk1`, the child of the locked row (with `setSelection` or the Layers panel), then click "Delete rectangle" in the Layer section.
- Observed: "Deleted Locked child." Delete on the canvas and in the Layers panel ignores locked layers.
- Where: `apps/editor/src/ui/inspector/sections.tsx:745` calls `deleteNodes` unfiltered.
- Fix: filter with the same (locked-only, see M5) helper, and disable the button when nothing deletable is selected. Or move the filter into `deleteNodes` so all three paths agree.

### L4 (Low). Dragging a selection that spans two parents does nothing, with no feedback
- Repro: select Item X (column) and W1 (wrap), both flow children, then drag one of them.
- Observed: neither moves and nothing is committed. `structureFor` returns null when the parents differ (`Canvas.tsx:604`), and `moveOps` cannot move flow children.
- Fix: decide what should happen (Figma lifts them all out as absolute layers), or show the not-allowed cursor and a status hint.

### L5 (Low). The drop target is silently dropped when it is deleted mid-drag
- Repro: drag Item X over "Empty auto" (the target is accepted), have another client delete "Empty auto", then release.
- Observed: the layer goes back to its slot. No toast is shown and no step is added (`Canvas.tsx:964`, `reparentOps` returns `[]` when the parent is gone). The outline and bar keep pointing at the deleted node until the next pointer move.
- Fix: in `updateStructure`, if `get(s.target)` is gone, reset `s.target` to null and recompute. On release, toast "The target was deleted" when ops are empty for that reason.

### L6 (Low). The + buttons stay enabled at the list limit and show the raw schema message
- Repro: press "Add effect" 17 times.
- Observed: the 17th press shows "That value isn't allowed: Too big: expected array to have <=16 items". The same applies to strokes (16) and fills (32). Gradient stops correctly disable at 16.
- Where: `apps/editor/src/ui/inspector/paints.tsx:160/358/534`.
- Fix: disable + at `fills ≥ 32`, `strokes ≥ 16`, `effects ≥ 16`, with a tooltip such as "Up to 16 effects".

### L7 (Low). Undo labels can end in half an emoji
- Repro: a name with an emoji at the cut point (`'Ä'×94 + '🚀🚀 end'`), then change any property.
- Observed: the label ends in `Ä\ud83d…`, a lone surrogate. It is stored in history and the journal, and displays as "�".
- Where: `apps/editor/src/canvas/gestures.ts:384` (`name.slice(0, room - 1)`).
- Fix: cut on code points or graphemes, for example `Array.from(new Intl.Segmenter().segment(name), s => s.segment)`, then join until the room is used.

### L8 (Low). Typing a color with alpha inside a color function applies the alpha twice
- Repro: type `rgb(255 0 0 / 50%)` into a fill's hex field while opacity is 50%.
- Observed: the stored color is `rgb(255 0 0 / 50%)` and `opacity: 0.5` is kept, so the fill renders at 25%. The swatch and opacity field show 50%. Hex input splits alpha out (`#FF000080` gives `#ff0000` + 0.5); functions do not. `transparent` displays as `000000`.
- Where: `packages/ui/src/color.ts:194` keeps function strings as typed.
- Fix: for any parsed color with `alpha < 1`, write the opaque color and move the alpha into `opacity`, the same as for hex.

### L9 (Low). Font families outside the regex are reverted silently
- Repro: type `游ゴシック` or `Ubuntu Mono (Nerd Font)` into Font and blur.
- Observed (from the code): the field reverts with no message, because the schema regex `[\w\s,'"-]` is ASCII only.
- Where: `apps/editor/src/ui/inspector/text.tsx:123`.
- Fix: toast "Font names can use letters, digits, spaces, commas, quotes and hyphens". Consider allowing Unicode letters (`\p{L}\p{N}`) in the schema, since CSS quotes the family anyway.

### L10 (Low). Segmented controls are not disabled offline
- Direction, the text Align/Case/Line/Resizing groups and similar controls have no `disabled` (`Segmented` has no such prop), so offline clicks give the offline toast instead of looking disabled. Switches, selects and number fields are disabled.
- Fix: add `disabled` to `Segmented` and pass `p.disabled`.

### L11 (Low). Adding a gradient stop resets every stop position
- "Add a stop" redistributes all stops evenly (`paints.tsx:329`), so custom positions are lost. There is also no control to edit a stop's position.
- Fix: insert the new stop at the midpoint of the largest gap and keep the others. Add a position field (0–100%).

## Worst-case data: Layers panel (break-ui)

The worst-case data went in through the data boundary (the seed over the WebSocket API), not through component edits. The panel's tree viewport is **208 px** wide at this window size.

| # | Severity | Field | Worst-case value | What happens | Fix |
|---|---|---|---|---|---|
| 1 | Broken | indent (`row.depth`) | 30 nested frames (realistic for design systems and imports; the schema has no depth limit) | At 12 px per level, the name column is 74 px at level 4, 26 px at level 8, 2 px at level 10, and **0 px from level 11**, so the name disappears. Deeper rows are wider than the tree: `scrollWidth` 454 vs 208, and the eye and lock buttons sit at x=440–462, off-panel, behind a horizontal scrollbar. | Cap the indent: `min(depth, 8) * 12`, then compress (for example 4 px per level), or add a depth number. Give `.name` a minimum width (`min-width: 48px`) and set `overflow-x: hidden` on the viewport. `LayersPanel.tsx:625`. |
| 2 | Ugly | name, RTL | `زر الاشتراك الرئيسي (نسخة ٢)` | The row is LTR with no `dir`, so the Arabic runs right to left inside an LTR box. The ellipsis cuts the *logical start* and the brackets can display mirrored (inferred from the CSS; screenshots were unavailable). | `dir="auto"` on the name span and the rename input (`LayersPanel.tsx:662`, `RenameInput`). |
| 3 | Ugly | row width | any name, depth ≥ 1 | The hide and lock buttons are `visibility: hidden`, but they still reserve 44 px on every row. A top-level name gets about 146 px and a depth-1 name 98 px. A 177-character name, or the emoji name (107 px), is cut early. | Make `.tools` `position: absolute; right: 4px`, shown on hover, focus or when active, and give the space back to `.name`. Or collapse it with `width: 0` when nothing is active. |
| 4 | Fragile | name | 200 characters (the schema limit) | Truncated with an ellipsis, with the full value in `title` and `aria-label` (fine). `aria-label` reads all 200 characters on every row focus. | Keep it. Consider `aria-label` = name and `aria-description` = type. |

Held up: virtualization with 10,019 rows (flatten 2.3 ms, 37 rows in the DOM, content height 281,736 px); selecting one row in 10k in 76 ms; selecting all 10k in 61 ms; ancestors open and scroll into view for a level-31 selection; one-letter name; emoji with ZWJ and skin tone (no broken glyphs; `title` set); the rename input has `maxLength={200}` and refuses a blank name.

## Worst-case data: Properties panel (break-ui)

| # | Severity | Field | Worst-case value | What happens | Fix |
|---|---|---|---|---|---|
| 1 | Broken | corner radius / padding pair | per-corner mixed + `+4` | Rejected with a `null` error (M1). | See M1. |
| 2 | Broken | any number after a reject | 10k selection, or offline | The field keeps the rejected value (M2). | See M2. |
| 3 | Fragile | selection size | 10,000 layers | Every edit fails at the 5,000-op limit with a raw schema message. | Check before sending; say "Select up to 5,000 layers to edit them together", or chunk under one history group. |
| 4 | Fragile | X on a mixed flow/free selection | flow child + free child | X is enabled (it is only disabled when *all* are flow) and writes `x` to flow children, where it has no effect. | Disable when *any* layer is in a flow, or write only to the free layers. |

Held up: X `-999999.99`, Y `999999.99`, W `99999.99` and rotation `-359.99` all fit their inputs without clipping (measured text width vs field width); `Mixed+10` keeps each layer's offset (430/500 → 440/510), and constrained children follow; `*0` clamps to 1; `Mixed+1e6` clamps to 100,000; `1e400` gives "is not a number"; `mixed - -5` evaluates; `#12345` and `rgb(nonsense)` are refused with `aria-invalid` and revert on blur; named, P3 and 8-digit hex colors parse; "N layers selected" never reads "1 layers"; and all new labels go through `gestureLabel` (≤120).

## Notes (not bugs, or by design)
- Target switching needs one more frame and 2 px of movement (FEEL §6). A fast flick that releases immediately over a new container drops into the previous target. This is as specified, but worth a decision, for example accepting the candidate on pointerup.
- The insertion slot for "after the last flow child" is `beforeId: null`, which appends *after* absolute siblings (Row: `[cb, cc, cabs, ca]`). The z-order changes relative to the absolute badge. This is harmless, but differs from "next to the last flow child".
- In `NumberField` (packages/ui), `setPointerCapture` is not wrapped in try, unlike the canvas. A synthetic or unknown `pointerId` throws before the scrub starts. Real pointers are fine.
- Port hygiene: other agents held 4410, 4420, 5181 and 5191 during this run. A scratch Vite config with its own `cacheDir` avoids "Re-optimizing dependencies" in the user's dev server. Bash's `node` is v22 (no `.ts`); use `node_modules/node/bin/node.exe`.

## What held up
- Reorder inside a row, a column, a **wrap** (W5 to the first slot), a **grid** (G4 first, Fill kept) and a **rotated** row (R1 to last). The live reflow trace was correct, and the translate was cleared on drop.
- Dragging out of a rotated parent into Frame A: the drop position equals what was shown (585.88, 602.8), and rotation is kept at 20°.
- Fill→Fixed on leaving a column (176 px). Cross-frame drop into Frame B's column. Drop into an **empty** auto layout. A **locked** container is rejected, and the drop goes to the frame under it as absolute. Hidden containers are not hit.
- Escape and window blur mid-reflow restore the order exactly, clear `translate`/`z-index`, and leave `gestureActive` false. Escape does not also change the selection. Going offline mid-drop gives one offline toast and no stuck preview; the connection then reopens.
- Constraints on handle resize: right-pinned x goes from 230 to 330, and leftRight width from 100 to 200, for +100. A scrub in the panel previews and commits the children every frame (405/335/205 … 430/360/230) as one "Change width of Plain box" step.
- Undo after reorder, drop, width, radius and layout changes restores the previous state.
