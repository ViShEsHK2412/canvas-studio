# Phase 2a–2c break test (selection, transform, snapping)

Date: 2026-12-04. Uncommitted working tree. Run against a throwaway project (server on port 4410, Vite on 5181, `CANVAS_PORT=4410`), seeded over the WebSocket API with: Frame A (r1/r2/r3 rects; frame `g` rotated 30° with child `gc` and counter-rotated child `gr` at -30°; locked frame `lk` with child `lc`; hidden rect; text `tx`; a hug row auto-layout frame with two flow children and one absolute child; rect `ln` with a 200-character name), frame `fb` with 2,000 children (briefly 5,100), and a far frame `fc`. Driven with synthetic PointerEvents and KeyboardEvents in Chrome. State was read from the DocStore, `useUi` and the server. Ports 4317/5173 and `./sandbox` were not touched. Both test processes were stopped afterwards.

Note: `Canvas.tsx`, `selection.ts`, `interaction.ts`, `overlay.ts` and `shortcuts.ts` changed on disk during the run (10:27–10:29), and Vite reloaded the page several times. Line numbers below are from the files as they stood after 10:29. Each live result was re-checked after the reloads.

## Findings

### H1 (High). Every gesture on a node with a long name fails: the commit label goes over the server's 120-character limit
- Repro: give a node a name of 116 characters or more (names may be up to 200). Select it, then press an arrow key, drag it, resize it or rotate it.
- Observed: the preview moves, then snaps back, with the toast "That value isn't allowed: Too big: expected string to have <=120 characters". The node cannot be moved, nudged, resized or rotated by hand at all. Confirmed live with a 200-character name (nudge and drag both fail).
- Expected: the edit commits.
- Where: `apps/editor/src/canvas/Canvas.tsx:651` (`${verb} ${names[0]}`) and `apps/editor/src/canvas/nudge.ts:84` (`Move ${name}`). The server rule is `packages/commands/src/core.ts:23` (`label max(120)`).
- Fix: build every label through one helper that truncates the name (for example to 80 characters plus "…"). Also check `deleteNodes`, duplicate and any other path that puts a name into a label.

### H2 (High). A second pointer during a gesture overwrites the drag state and leaves a preview that is never committed or cleared
- Repro: start dragging a node (pointer 1). While it is held, a second pointer (touch, pen, or a second finger, here pointerId 2) presses and releases on the canvas. Then release pointer 1.
- Observed: `onPointerDown` replaces `drag.current` without finishing the active gesture. Pointer 1's `pointerup` is then ignored because the pointerId does not match. The node stays at its dragged position locally (r3 at 490,90) while the server still has 450,50. `store.gestureActive` stays true, so Ctrl+Z, Delete and the arrow keys are swallowed silently (shortcuts.ts blocks them during a gesture). Escape does nothing because the drag state is already idle. Only the next drag clears it.
- Expected: ignore extra pointers while a gesture is active, or cancel the active gesture first.
- Where: `apps/editor/src/canvas/Canvas.tsx:672-689` (`onPointerDown`).
- Fix: at the top of `onPointerDown`, `if (drag.current.kind !== 'idle' && e.pointerId !== drag.current.pointerId) return` (or call `finishGesture(false)` first). Middle-button panning should get the same guard.

### M1 (Medium). Zooming or panning during a drag makes the object jump away from the cursor; marquee and rotation are affected the same way
- Repro: drag r1 50 px to the right, then Ctrl+wheel to zoom ×2 at the cursor (simulated with `camera.jump` around the pointer, the same thing `zoomAt` does) and move by 0.5 px.
- Observed: r1 went from x=130 (under the cursor) to x=105. The object jumps 25 world px away from the pointer. The marquee start and the rotation start angle are also recomputed against the new camera.
- Expected: the press point stays fixed in world space.
- Where: `Canvas.tsx:560` and `Canvas.tsx:581` (`const a = world(d.start)`). `d.start` is stored in screen space. Wheel input is not blocked during gestures (`Canvas.tsx:376`).
- Fix: when the gesture starts, store `startWorld = world(d.start)` and use it in `updateGesture`. Alternatively, ignore wheel input while `drag.kind` is not idle or panning. Snap targets are culled using the view from the start of the gesture, so recompute them on camera change, or cull more loosely.

### M2 (Medium). Children of locked nodes can be selected, moved and deleted
- Repro: Ctrl+click `lc` inside the locked frame `lk`, then drag it or press Delete.
- Observed: `lc` is selected, moves to (50,40) ("Move lc" is committed), and Delete removes it. Plain click and double-click correctly fall back to the frame.
- Expected (Figma): a locked layer locks its whole subtree.
- Where: `apps/editor/src/canvas/selection.ts:26` (`selectable` checks only the node itself). Also `movable`/`rotatable` in `gestures.ts:347`, `marqueeHits`, Ctrl+A, and the delete filter in `shortcuts.ts` all check `node.locked` on the node only.
- Fix: add an `effectivelyLocked(get, id)` helper that walks the ancestors, and use it in `selectable`, `movable`, `rotatable`, `marqueeHits`, Ctrl+A and delete. Hidden ancestors already block hit-testing, but `sibling`/`firstChild` should use the same helper.

### M3 (Medium). Multi-selection resize ignores the parent rotation
- Repro: in the seed, `gr` (own rotation -30°) sits inside `g` (rotated +30°), so its total angle is 0 and multi-resize is allowed. Select r1 and gr, then drag the union's e handle +100 px.
- Observed: gr's bounds moved from (269.9, 294.3) to (333.1, 257.8). y should not change for an e drag, and the expected x is 343.2.
- Where: `apps/editor/src/canvas/gestures.ts:254-257` adds the world delta `nx - n.world.x` straight to the parent-space `n.x`. `moveOps` rotates by `-n.parentAngle`, but this path does not.
- Fix: `const p = rotate({ x: nx - n.world.x, y: ny - n.world.y }, -n.parentAngle)`, then add `p` to `n.x`/`n.y`. Also scale width and height in the node's own axes, or exclude nodes with `parentAngle !== 0` from multi-resize.

### M4 (Medium). Frames that are "parked" and "placeholder" behave differently when hit
- Repro: at 2% zoom, Frame A (recently live, now parked) and frame `fc` (never live, placeholder) both draw as flat rectangles.
- Observed: clicking Frame A selects `r1`, a 2-px child that is invisible under the placeholder. Ctrl+click and click on `fc` select the frame `fc`. Parked iframes are only `visibility: hidden` (`canvas.module.css:47-48`), so `elementFromPoint` still hits their content (`measure.ts:133`). The same zoom level therefore behaves differently depending on which frames were live before.
- Expected: one consistent rule.
- Fix: in `candidateAt`, only call `deepestAt` when the frame's tier is `live`, using the LOD state. Otherwise return the frame. Alternatively, pick by screen size: below about 8 px on screen, select the frame.

### M5 (Medium). An arrow key pressed during the "pressed" state of a drag interferes with the drag
- Repro: press on r1 and, before moving 3 px, press Shift+ArrowDown. Then drag.
- Observed: the nudge starts a preview. The drag then replaces it, and 300 ms later the nudge timer flushes. `commitPending()` marks the drag's preview as pending, the nudge's `settlePending()` clears it, and r1 snaps back to x=50 mid-drag until the next pointermove (trace: 70 → 50). The result is two undo steps.
- Where: `shortcuts.ts:118` (allowed because `gestureActive` is false until the first move), `nudge.ts:81-87`.
- Fix: ignore nudges while `drag.current.kind !== 'idle'` (expose a `canvasBusy` flag on services), or call `nudge.flush()` in `startGesture`. More generally, `commitPending`/`settlePending`/`clearPreview` should be scoped to a preview token, so one committer cannot settle or clear another's preview. The same applies to the `.catch → store.clearPreview()` at `nudge.ts:88` and `Canvas.tsx:656`, which can wipe a newer gesture's preview.

### L1 (Low). The undo toast names the wrong step after a fast nudge
- Repro: select r1, press ArrowRight, then Ctrl+Z within 300 ms.
- Observed: "Move r1" is committed and then undone (r1 is back at 50), but the toast says "Undid Move lc", the previous label. On a document with no history the same sequence shows "Nothing to undo." and sends no undo, even though the nudge was committed.
- Where: `apps/editor/src/state/actions.ts:82` reads `store.history` before the flushed nudge's patch arrives.
- Fix: after `nudge.flush()` sends a commit, chain the undo onto that promise, or derive the toast from the undo command's result.

### L2 (Low). Snapping stops working once a resize flips
- Repro: drag r2's e handle left past its w edge to x=152 (r1's right edge is at 150).
- Observed: result x=152, w=98, with no snap. Without a flip, dragging to 447 snaps to r3's 450 correctly.
- Where: `gestures.ts:188-219`. `lines` is chosen from the handle (e → end line), but after the flip the dragged edge is the start line, so the fixed edge is tested instead. A non-zero snap would also shift the wrong edge.
- Fix: choose `lines` after computing `r` (use the flipped side when `r.flipX`/`r.flipY`). Do the same for the multi-resize path.

### L3 (Low). Rotating an already-rotated node with fractional size drifts its centre
- Repro: set r3 to 100.6 × 50.4 and rotate it 90° with Shift (centre kept exactly), then rotate it another 90°.
- Observed: the centre moves from 500.30 to 500.70. A rotated node is measured with `offsetWidth`/`offsetHeight`, which are integers (`measure.ts:119`), so the "keep centre" maths uses 101 × 50.
- Fix: for fixed sizes use the stored `width.value`/`height.value`. Otherwise use `parseFloat(getComputedStyle(el).width)`, or invert the quad from `getBoxQuads`/`getBoundingClientRect` with the known angle.

### L4 (Low). Committing more than 5,000 ops fails
- Repro: a frame with 5,100 children, Ctrl+A, ArrowRight (or drag).
- Observed: "That value isn't allowed: Too big: expected array to have <=5000 items". The preview snaps back.
- Where: `MAX_OPS_PER_TX` (`packages/schema/src/op.ts:41`) is not checked by `nudge.ts`/`finishGesture`.
- Fix: check before committing and show a clear message, or split into chunked transactions under one history group if the server supports it.

### L5 (Low). Single-line text has no e/w edge handle at 100% zoom (behaviour changed during the run)
- After the 10:29 change, `handleVisibility` returns `corners` below 40 screen px (`interaction.ts:44`). A 16 px text line is 24 px tall, so at 100% there is no e/w handle. The only handle is a corner, which sets both width and height to Fixed and loses auto height. At 200%, the e drag works as specified (width Fixed 48, height Hug, wraps to 48 px).
- Fix: for text, keep e/w bands down to the 8 px threshold, or allow edge bands on the long axis only.

### L6 (Low). Selection keeps ids deleted by another client
- Repro: select r2. Another client deletes r2.
- Observed: `selection` still holds `r2`. Each further arrow key raises "That item no longer exists…" (nudge filters with `movable`, which returns false, but the deleted mid-nudge run had already been sent once).
- Fix: prune `useUi.selection` on store changes (drop ids that `store.get` no longer finds).

### L7 (Low, a11y). Tab is captured inside the canvas while something is selected
- With focus in the canvas and a selection, Tab and Shift+Tab cycle siblings and always call `preventDefault`. Keyboard users leave only by pressing Escape repeatedly up to the page level, then Tab. This matches Figma, but it is undocumented in the canvas `aria-label`.
- Fix: mention "Escape to leave" in the aria-label, or let Tab leave when the selection is at the top level.

### Notes (not bugs, or by design)
- Moving a child of a rotated parent rounds to whole px in parent space, so the world delta is off by up to about 0.3 px (50 → 49.74). This is acceptable under the pixel-grid policy.
- Flip on resize relocates the box but does not mirror its content (Figma mirrors). Worth a decision.
- Running a second Vite against the same `node_modules/.vite` triggered "Re-optimizing dependencies because vite config has changed". Separate test instances should use `--force` or a separate `cacheDir`, so they do not disturb the user's dev server.

## What held up
- Figma click rules: direct child on click, Ctrl+click deep inside a rotated group (`gc`), the locked child falling back to the frame on plain click and double-click, placeholder frames selecting the frame.
- Hit-testing and measuring at 6400% (CSS zoom 16 + scale 4): `measureNode` equals the document values, and clicking 0.2 px inside the edge hits.
- Moving and resizing a rotated node inside a rotated parent: an e drag of +40 gives width +40 exactly, with the centre shifting along the node's own axis. The first rotation with Shift keeps the centre exactly.
- Live modifiers during a resize: Shift switches to aspect, Shift+Alt to aspect from the centre, and releasing restores. Escape, window blur and `lostpointercapture` all restore the document exactly and leave `gestureActive` false.
- Resizing to 0 clamps to 1. Flipping works without NaN. Text e/w at 200% gives Fixed width and Hug height, with wrapping.
- A remote delete mid-drag or mid-nudge produces one readable toast and no stuck preview.
- Page switch mid-nudge commits the run. Blur mid-nudge still commits on the timer.
- Delete of a parent and its child together. Undo restores all of them.
- Scale with 2,000 children: hover hit-test about 1 ms; marquee pointermove 9–20 ms while selecting 1,920; drag of 1,920 nodes 4–20 ms per move; nudge 3 ms; commit fine.
- Panel inputs: arrows, Delete, Ctrl+A and Space typed in a text field do not trigger canvas shortcuts.
- Snapping: resize snaps to a sibling edge (447 → 450). Ctrl disables snapping.
