# Phase 1 — adversarial break report (canvas)

Date: 2026-12-04. Target: Phase 1 of PLAN.md (camera, frames, LOD, codec, previews, duplicate).
Method: I ran my own server (`--project <scratchpad>/break1/proj --port 4410`) and a second Vite (`CANVAS_PORT=4410 vite --port 5181`), so `./sandbox` and :4317/:5173 were never touched. A Node WebSocket client sent `document.apply` and other commands. In my own Chrome tab I dispatched PointerEvent, KeyboardEvent and trusted key presses on `[aria-roledescription=canvas]`, then inspected the world element and each iframe's DOM. `npx vitest run`: 11 files, 100 tests passed.
Note: the `break` skill is user-invoke-only, so this was a break-style attack by hand. `break-ui`'s toggle/fixture step was skipped because it needs source edits.

**Source changed while I tested** (interaction.ts, frameRenderer.ts, overlay.ts, css.ts, canvas.module.css, Canvas.tsx, 09:27–09:40). Five things I first reproduced were already fixed when I re-tested on the current code, so they are **not** listed below:
- a small selected frame could not be moved (every press hit a corner handle);
- parked frames were invisible on screen (`visibility: hidden`, no placeholder);
- Space was swallowed on a focused panel button (Space did not click "New frame"; Enter did);
- a hidden frame showed dimmed as a placeholder but vanished when live;
- one bad inside-stroke colour wiped the drop shadow.

Everything below was re-checked on the code as of 09:41.

Severity: **Critical** = silent loss of saved work · **High** = wrong data or a broken core gesture on a plausible path · **Medium** = misleading UI or history · **Low** = hostile-only or cosmetic.

---

## M1 — Medium: Ctrl+Z during a drag is silently absorbed, and the next undo skips a step

`apps/editor/src/ui/shortcuts.ts:55,74` (undo is not blocked while a gesture is active) + `apps/editor/src/state/docStore.ts:76` (the in-progress preview is put back on top of the undo patch).
Repro (live, :5181):
1. Drag "Normal frame" from x=0 to x=171 and release (history: "Move Normal frame").
2. Start a second drag. Halfway, press Ctrl+Z, keep dragging, and release at x=342.

Observed: during the drag the undo runs on the server (the Undo label drops back to the previous entry), but the frame does not move, because the preview is put back on top. On release, x=342 is committed. One more Ctrl+Z sends the frame to **x=0, not 171**. The first move is gone and cannot be redone.
Expected (Figma): undo/redo, and also Delete and Ctrl+D, are ignored, or they cancel the gesture first, while a move or resize is in progress.
Fix: in `useShortcuts`, skip history and destructive actions while `drag.current.kind` is moving or resizing. Expose a "gesture active" flag from Canvas, or call `cancelRef` before undo.

## M2 — Medium: after release, the frame snaps back to its old position for a moment whenever another patch arrives first

`apps/editor/src/state/docStore.ts:56-77`. `commitPending` marks the preview `pending`. **Any** next patch reverts it and drops it, including another client's or agent's unrelated patch that lands before our own `node.update` patch. The doc comment on lines 18-21 promises "patch replaces it, no flicker".
Repro: a second client sends `node.update` to another frame every 15 ms (`spam.mjs`). Drag "Normal frame" by 40 px three times and record `style.left` after each pointerup.
Observed: `0px,68px` and `136px,204px`. The frame jumps back to its pre-drag x, then forward again when our patch arrives. This happens on every release while an agent is active.
Fix: keep a pending preview until the patch for **our** command's rev or txId arrives (or the command fails). Reapply it on top of unrelated patches the same way an active preview is.

## M3 — Medium: frames far from the origin are drawn in the wrong place (Chrome layout-unit clamp)

`apps/editor/src/canvas/Canvas.tsx:66-67` (world `zoom: k` + `translate`), frame `left/top` from `node.x/y`; `packages/schema/src/node.ts:90-91` (`x`/`y` are only `finite`).
Chrome clamps layout lengths to about ±2^25 px. The world's integer `zoom: k` (up to 8) multiplies `left`, so a frame breaks once `|x|·k` passes about 33.5M.
Repro:
1. `node.update far {x: 5000000}`. Select it and press Shift+2, then Ctrl+= until zoom is 8.
2. Observed: the computed translate is clamped (`m.e = -3355440` while the style asks for `-5.00009e6`). The frame draws about **690 px** from where the overlay draws its selection and handles, and from where hit-testing finds it.
3. At zoom ≤1 the same happens from x ≥ ~26.8M (`left: 4e+07px` placed the frame at 26.84M).

Also: with one such frame, the initial fit or Shift+1 clamps to 2% and the rest of the page is a few pixels in the middle of an empty canvas.
Fix: bound `x/y` in the schema (for example ±1e6, as Figma does at about ±4M), or render the world relative to a camera-local origin (subtract a coarse offset before CSS).

## L1 — Low: the "no url()" CSS filter is bypassable. Only the frame CSP stops resource loads

`packages/schema/src/node.ts:172`. `image-set("https://…" 1x)`, `-webkit-image-set(...)` and the CSS escape `\75 rl(...)` all pass. Through the editor, `image-set` reached the computed `background-image`, and Chrome logged the request `http://127.0.0.1:4499/leak3-live-mount.png` → **blocked (csp)**. A listener on :4499 received nothing.
Related: `LiveFrame` mounts the renderer into the iframe's initial `about:blank` document before the srcdoc (and its CSP) loads (`Canvas.tsx`, the `readyState === 'complete'` branch; in Chrome a just-inserted srcdoc iframe reports `about:blank`/`complete`). When I forced style in that window, the request went out **without** a CSP block, although it was aborted before reaching the server. It is defended today only by timing.
Fix: reject `image-set`, `\` escapes and `src(`, or allow-list values. Mount only when `doc.URL === 'about:srcdoc'`.

## L2 — Low: one unrenderable colour wipes every outside stroke and shadow on the node

`packages/schema/src/node.ts:46` accepts any 3–24-letter word (`notacolor`, `inherit`) as a colour. `packages/codec/src/css.ts:232-234` joins outside strokes and shadows into one `box-shadow`.
Repro: `badstroke` with strokes `[{color:'notacolor', align:'outside'}, {color:'#ff0000', align:'outside'}]` plus a drop shadow → computed `box-shadow: none`. The valid red stroke and the shadow disappear with no error. `colorWithOpacity('inherit', 0.5)` likewise gives an invalid `color-mix(...)`.
Fix: validate named colours against the CSS keyword list (or `CSS.supports` in the editor), or emit each layer so that one bad layer cannot void the rest.

## L3 — Low: the placeholder shows a different colour from the live frame

`apps/editor/src/canvas/Canvas.tsx:550-556` uses the **first** visible fill. The codec paints the **last** one on top (`css.ts` `fillsCss`).
Repro: frame with fills `[red, blue]`: live root background is blue; the placeholder at fit-all is `rgb(255,0,0)`. Zooming across the 240 px LOD threshold flips the frame red↔blue. Radius, strokes and `css` background are also missing from the placeholder.
Fix: use `fills.findLast(visible)`, or reuse `cssFor`'s background/radius for the placeholder.

## L4 — Low: reparenting keeps `x/y` unchanged, so the node jumps

`node.move` of top-level frame `badstroke` (x=900) into frame `imgset` keeps `left: 900px` inside the 300 px parent, so it is clipped out of sight. Figma keeps the absolute position when reparenting. This is agent-only in Phase 1 and becomes visible with Phase 2 layer drag.

## L5 — Low: duplicating a frame with a 196–200 character name gives the same name

`packages/commands/src/core.ts:129`: `` `${n.name} copy`.slice(0, 200) `` drops " copy", so the duplicate has an identical name. Duplicates also always land at `x + width + 40`, over any frame already there.

---

## What held up
- **Preview vs remote patches mid-drag:** deleting the dragged frame from another client mid-drag gave no error. The drag ended quietly and Undo restored the frame. Remote patches to other frames during a drag kept the preview. Escape restored the exact start position (`left: 0px`).
- **Page deleted remotely while dragging on it:** the editor fell back to Page 1 with no errors, and no stray move was committed.
- **Moving nodes between frames:** moving a node frame A → frame B → recolour in B → delete its child → back to A → out to the page as a top-level frame → nest a top-level frame into another. Every iframe DOM matched the document, with no stale or duplicated elements.
- **5,000-node frame** (`document.apply` caps at 5,000 ops, so 4,999 children): applied in 227 ms and mounted fully. Dragging the frame cost about 3–4 ms of rAF work per move.
- **LOD caps with 60 frames:** live never exceeded 16 and parked never exceeded 8. Iframe count tracked live + parked (8 at fit-all).
- **CSP:** every resource the frame CSS tried to load in the real flow was blocked. No scripts run in frames.
- **Rapid Ctrl+D:** `exclusive()` serialises the duplicates, so they do not double-fire.
- **Keyboard zoom:** power-of-two steps; 2%/6400% clamps.
- Hostile names, control and bidi characters are still rejected by `Name`.

Scripts: `C:\Users\VISHES~1\AppData\Local\Temp\claude\bfedc9ff5339195c\884476c7-f4a4-4b27-a0ee-7cb0ca37cb49\scratchpad\break1\` (`seed.mjs`, `cmd.mjs`, `big.mjs`, `spam.mjs`, `probe.mts`, `listen.mjs`). All servers I started (4410, 5181, 4499) were stopped.
