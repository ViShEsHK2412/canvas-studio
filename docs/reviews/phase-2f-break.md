# Phase 2f break test (insert tools, images, inline text, clipboard, spec-17 panels)

Date: 2026-12-04. Uncommitted working tree. Run against a throwaway project in the session scratchpad (`scratchpad/b2f/proj`): server on port 4433 (`node_modules/node/bin/node.exe apps/server/src/main.ts`, `CANVAS_PORT=4433`, `CANVAS_PROJECT=<temp>`) and Vite on port 5199 with its own `cacheDir` and `/api`, `/ws` and `/assets` proxied to 4433. Ports 4317/5173 and `./sandbox` were not touched, and the user's open tab was not used. Both test processes were stopped afterwards. No source or test files were changed.

The project was seeded over the WebSocket API with:
- Frame A, containing:
  - text layers: plain ("Hello world"), Arabic RTL, emoji with ZWJ and skin tone, and one with a bold run
  - a hug row auto layout with two cards
  - a locked frame with a child, a hidden frame, and a frame rotated 30° with a child
  - a 0×0 rect and an ellipse
- "Long text frame" with a 99,990-character text layer (the schema limit is 100,000).
- "Big": a frame with 5,100 children (seeded in two transactions to stay under the 5,000-op limit).

Everything was driven from a new background Chrome tab. The app's services were read from the React context, and the app's own modules (`clipboard.ts`, `insert.ts`, `edit.ts`, `actions.ts`) were imported through Vite, so the real code paths ran. Input was synthetic: PointerEvents, KeyboardEvents, `DataTransfer` objects, and Lexical `editor.update` for typing. Synthetic `beforeinput` events do not type in Lexical. Asset endpoints were also tested with curl. The window was hidden, so there are no screenshots. Layout findings come from DOM measurement, and the motion section comes from reading the CSS and code.

`/break` is user-invoked only, so its job was done by hand. `review-animations` could not be loaded: it is marked user-invoke-only. The motion section therefore uses the `animate` skill's review table (Before | After | Why) and ends with a Block/Approve verdict. Run `/review-animations` yourself for its exact format.

## Findings

### H1 (High). An image placed, pasted or picked while a frame is selected lands outside that frame and is clipped, so it is invisible
- Repro: select Frame A (1000×700). Pan the canvas so the viewport centre is at about world (3500, 3300). Paste a screenshot with Ctrl+V, or use Place image (Ctrl+Shift+K), or pick a file.
- Observed: the image is created as a child of Frame A at **x=3408, y=3267**. Frames clip by default (`css.ts:374`), so nothing shows. The step "Add shot" is in history and the invisible layer is selected. No toast and no pan.
- Expected: the image is visible where the user is looking. Either it goes on the page in its own frame (as with no selection), or it goes inside the selected frame at a clamped position. `pasteText` already clamps (`clipboard.ts`, `clamp(local.x, box.width)`), so images and text behave differently.
- Where: `apps/editor/src/canvas/insert.ts:268-284` uses the selected frame (or the selected layer's parent) as the target whatever the point. `:304-306` writes `target.local(entry.spot)` without checking the frame's box. `pasteImages` and `placeImages` pass `viewportCenter(services)`.
- Fix: use the selected frame only when the point is inside its measured box. Otherwise fall through to the "new top-level frame" path. Or clamp the spot into the box like `pasteText` does, and pan to it with `panToShow` using world coordinates.

### M1 (Medium). Copying more than 5,000 layers and pasting gives a text layer with the frame's name
- Repro: select "Big" (5,101 nodes including itself). Press Ctrl+C, then Ctrl+V.
- Observed: `parseClip` returns null at `data.nodes.length > MAX_OPS_PER_TX`, so the HTML route is also null. `routePaste` falls through to `text/plain`, which is the root names ("Big"). **A text layer "Big" is pasted inside the selected frame**, with undo step "Paste Big". There is no toast.
- Expected: a clear refusal such as "Copy fewer than 5,000 layers to paste them". Never a silent paste of something different.
- Where: `apps/editor/src/clipboard/format.ts:186` (`parseClip`), `:375` (`routePaste`). Copy has no limit: `serializeClip`, `clipboard.ts:105`.
- Fix: in `parseClip`, return a distinct "too big" result, or let `routePaste` notice our HTML marker or MIME and stop there. Toast the limit and return. Better still, check at copy time and say so then.

### M2 (Medium). Typing past 100,000 characters loses the whole editing session
- Repro: double-click the 99,990-character text layer and type 20 characters. Click outside or press Escape.
- Observed: the commit is rejected with "That value isn't allowed: Too big: expected string to have <=100000 characters". `store.clearPreview()` runs, and **everything typed in the session is gone**. The layer shows the old text.
- Where: `apps/editor/src/text/textEdit.ts:302-307`. `MAX_CHARS` only limits `insert()` (paste and Tab). Normal typing goes through Lexical with no limit. `end()` at `:589-610` throws the text away on failure.
- Fix: enforce the limit in Lexical. For example, use a `registerNodeTransform`/update listener that trims to `MAX_CHARS` and announces it, or block `CONTROLLED_TEXT_INSERTION_COMMAND` when full. As a backstop, trim in `end()` before sending, and on a rejected commit keep the session's text as a preview, not `clearPreview()`.

### M3 (Medium). Uploading the same image twice at the same moment fails with a 500
- Repro: POST the same bytes to `/api/assets` concurrently. Pressing Ctrl+V twice quickly on the same screenshot does this, as does a second client adding the same picture. 30 parallel uploads of an 8 MB PNG, three times over.
- Observed: 1 to 3 of every 30 got **500**. Server log: `ENOENT: rename '…<sha>.png.33976.tmp' -> '…<sha>.png'`. The client shows "The image could not be saved. Try again." and the image is dropped.
- Where: `apps/server/src/assets.ts:57-63`. The temp name is `${path}.${process.pid}.tmp`, so concurrent writers in one process share it. The first rename moves it away, and the second rename finds nothing.
- Fix: give each write a unique temp name (`${path}.${randomUUID()}.tmp`). If `rename` fails with ENOENT or EEXIST and the final file now exists, return the name, because the content is identical by hash. Optionally keep a `Map<name, Promise>` of writes in flight and reuse it.

### M4 (Medium). Ctrl+Z while an image is uploading undoes the step before it, and then the image arrives anyway
- Repro: drop an image (a large one, or on a slow disk). While the grey placeholder shows, press Ctrl+Z.
- Observed: the *previous* step is undone ("Undid Add b"), and the placeholder disappears. When the upload finishes, the image is added anyway ("Add drop2"), and the redo stack is lost.
- Expected: Ctrl+Z during the upload cancels the pending insert (Excalidraw removes the placeholder). At least, it does not reach past it into older history.
- Where: `apps/editor/src/canvas/insert.ts:358-360` keeps the placeholder as a pending preview while `:387` awaits the upload. `undoRedo` (`state/actions.ts:144`) knows nothing about the pending insert.
- Fix: register the pending insert (for example on `services`) so the undo command cancels it first: set an abort flag, `clearPreview()`, and skip the `document.apply`. Or block undo with a toast ("Adding images…") until the batch settles.

### M5 (Medium). An eye or lock sweep that overshoots the panel changes rows the user never saw
- Repro: in the Layers panel (521 px tall, about 18 rows), press the eye on a row near the top of the visible list. Drag down past the bottom of the panel by 600 px and release.
- Observed: 23 rows were visible from the start row to the bottom edge, but **45 layers were hidden** ("Hide 45 layers"). 22 off-screen rows were changed. The list did not scroll, so the user cannot see them.
- Where: `apps/editor/src/ui/layers/LayersPanel.tsx:599-603`. `indexAt` clamps to the whole row list (`list.length - 1`), not to the visible window, and the sweep does not auto-scroll.
- Fix: clamp the index to the rows on screen (`Math.floor((rect.bottom - rect.top + scrollTop) / ROW_HEIGHT)`). Or reuse the row drag's `autoScroll` so the rows scroll into view as they are swept.

### M6 (Medium). Rotate 90° on an auto-layout child overlaps its siblings
- Repro: select Card A (120×80) in the hug row and press Rotate 90°.
- Observed: the card rotates around its centre (box 80×120). The row keeps its width (424) and height (112), so the card covers part of Card B and sticks out of the row by 24 px top and bottom. Typing 90 in Rotation does the same.
- Expected (Figma): an auto-layout slot uses the rotated bounding box, so the row reflows.
- Where: `apps/editor/src/ui/inspector/sections.tsx:136-151` (only the rotation changes for `placed` nodes). The renderer applies `rotate` as a transform, which doesn't affect flex layout (`packages/codec/src/css.ts`).
- Fix: this is a rendering decision. Either size the flow slot from the rotated bounds (a wrapper box of the AABB size with the rotated content centred inside), or disable Rotate 90° and the Rotation field for in-flow children with a note, as X/Y are disabled.

### L1 (Low). A 0-byte image says it is "larger than 20 MB"
- Repro: drop or pick an empty `blank.png`.
- Observed: the server returns 413 for an empty body (`assets.ts:51`, `byteLength === 0` → `'size'`), and the client maps 413 to "This image is larger than 20 MB."
- Fix: send 400 or 415 for empty input with its own reason, or check `file.size === 0` in `insertImages` ("blank.png is empty, so it wasn't added").

### L2 (Low). Raw messages reach toasts
- Server down mid-upload: "1 of 2 images weren't added. **Failed to fetch**" (`insert.ts:232-235`, where `failureText` passes any `Error.message` through).
- Duplicate (Ctrl+D) of a 5,101-node frame: "That value isn't allowed: **Too big: expected array to have <=5000 items**" (`clipboard.ts:209`). The same text appears for a sweep or paste of more than 5,000 layers.
- Fix: map `TypeError` from `fetch` to "The server can't be reached. Try again." Check `ops.length > MAX_OPS_PER_TX` in `applyOps`, using the readable message `edit.ts` already has.

### L3 (Low). Image files with no MIME type are dropped silently
- Repro: drop or paste a file whose `type` is `''` (HEIC, or some files from network drives or other apps).
- Observed: `insertImages` filters with `f.type.startsWith('image/')` (`insert.ts:220`) and returns with no toast.
- Fix: when files were offered but none qualified, toast "Only PNG, JPEG, GIF, WebP and AVIF images can be added." Or let the server sniff the type, since it checks magic bytes anyway.

### L4 (Low). Pasting into a hidden frame gives no visible result
- Repro: select Hidden box in the Layers panel and press Ctrl+V (layers, text or an image).
- Observed: the paste goes inside the hidden frame. Nothing appears, and the selection moves to an invisible layer. `planPaste` walks up past *locked* containers (`format.ts:301`) but not hidden ones.
- Fix: walk up past hidden containers as well (`lockedDeep` covers both). Or paste and toast "Pasted into a hidden frame".

### L5 (Low). Typed rotation is not normalised and turns about the top-left, while Rotate 90° turns about the centre
- Repro: on the ellipse, type 270, then 360, then -180 into Rotation.
- Observed: stored as 270, 360 and -180. The comment at `sections.tsx:81` says rotation is stored in (-180, 180]. Two layers at 0° and 360° show "Mixed". The typed value pivots on the top-left (x/y unchanged), while the button keeps the centre still (verified: the centre stayed at (463.3, 459.6) on a child of a rotated parent).
- Fix: in the Rotation field's `write`, normalise with `normalizeDegrees`, and apply the same centre-keeping x/y as `rotateQuarter`. Share one helper between them.

### L6 (Low). Fifty images dropped together become a 47,600 px row, and the view doesn't fit them
- Repro: drop 50 photos (1200×800) at 50% zoom with nothing selected.
- Observed: 50 top-level frames in one row from x=-23,249 to 24,330. The camera does not move (the row's centre is already in view), so about one image is on screen. It took 474 ms, and there was one undo step "Add 50 layers" (fine).
- Fix: wrap into a grid of about √n columns (tldraw wraps large drops). Or zoom to fit the new layers when they don't fit, which goes against DESIGN §7's "pan only" for this case, so it is a decision to make.

### L7 (Low). A ratio-locked width change turns Hug height into Fixed on text
- Repro: select "Heading" (Hug × Hug), lock the aspect ratio, and type width 160.
- Observed: the height becomes `fixed 32.72`, so later edits to the text overflow or clip instead of growing.
- Fix: with the lock on, skip the other axis when it is Hug (text, or an auto-layout frame). Or disable the lock for Hug sizes, as Penpot does for auto-height text.

## Worst-case data (break-ui)

The worst-case data went in through the data boundary (the WebSocket seed, real `File`/`DataTransfer` objects, and HTTP bodies), not through component edits.

| # | Severity | Field | Worst-case value | What happens | Fix |
|---|---|---|---|---|---|
| 1 | Broken | image placement | frame selected, viewport elsewhere | Image is clipped and invisible (H1) | `insert.ts:268-306`, see H1 |
| 2 | Broken | clipboard size | 5,101 copied layers | A text layer with the frame name is pasted (M1) | `format.ts:186`, see M1 |
| 3 | Broken | `text.characters` | 99,990 + 20 typed | Session text lost on commit (M2) | `textEdit.ts:302`, see M2 |
| 4 | Broken | asset upload | same 8 MB PNG ×30 in parallel | 1 to 3 of every 30 return 500 (M3) | `assets.ts:60`, see M3 |
| 5 | Ugly | image file | 0 bytes | "larger than 20 MB" (L1) | `assets.ts:51` / `insert.ts:198` |
| 6 | Ugly | layers sweep | overshoot by 600 px | 22 unseen rows changed (M5) | `LayersPanel.tsx:599` |
| 7 | Fragile | image file | `type: ''` | Silently ignored (L3) | `insert.ts:220` |
| 8 | Fragile | file count | 50 photos | 47,600 px row, one visible (L6) | `insert.ts:156` `rowLayout` |

What held up:
- **Asset store:** a renamed `.exe` gets 415 (magic bytes). An SVG with `<script>` gets 415. 21 MB gets 413, both with Content-Length and chunked. A PNG header followed by `<script>` is stored but served as `image/png` with `nosniff`, so it is harmless. `GET /assets/..%2f..%2fpackage.json`, `%2e%2e`, `../x` and `a.png` all give 404 (the `AssetRef` regex). Uploads need the token.
- **Undo labels:** all within 120. Every new path goes through `gestureLabel`: Add, Paste, Cut, Duplicate, Delete, Edit text of, Change … of, Hide/Show/Lock/Unlock, Rename and Move. A 150-character file name gave "Add Hero banner — … do not detach …" at 120 characters, and emoji were not split.
- **Pasted text:** 150,000 newlines are cut to 100,000 with a toast, with no call-stack overflow (`Math.max(...lines)`). The frame height is capped at 100,000.
- **IME:** a composition left open, then commit, waits; the 1 s safety timer saves. A BEGIN on another layer mid-composition saves the first one ("Edit text of RTL") and the timer does not touch the new session.
- **Soft lock:** a remote text patch while typing gives one toast ("Emoji was changed elsewhere… Your text is kept."). The user's text wins, and one undo brings back "theirs".
- **Panel edit while typing:** typing " XYZ", then an opacity change from the panel, keeps the session open with the text intact. The result is two undo steps that undo and redo cleanly (text, then opacity).
- **Text tool at 3% zoom:** the frame stays live, typing starts, and Escape on an empty new layer adds nothing (no history step).
- **Target deleted mid-upload:** a clean "That item no longer exists" toast, and no preview left behind.
- **Paste routing:** paste into a locked frame goes to its parent. Paste onto a selected flow child goes into the flow after it. Ratio lock is disabled for 0×0. Width `0`/`-5` clamps to 1 and `1e9` to 1,000,000. Rotation `45*3` gives 135. Q toggles the lock and announces the right state. Escape ends both the tool and the lock.
- **Rotate 90°:** keeps the centre exactly, including under a 30° rotated parent and on 0×0 layers.

## Motion review (2c–2f)

Scope: `packages/ui/src/tokens.css` (durations, reduced motion, the "state changes are instant" layer), `dialog.module.css`, `popover.module.css`, `panel.module.css` (toast), `controls.module.css`, `tooltip.tsx`, `apps/editor/src/canvas/toolbar.module.css` (tools, shape menu), `apps/editor/src/canvas/Canvas.tsx` (`slideSiblings`, `clearLifted`), `apps/editor/src/ui/layers/layers.module.css`, and the 2f paths that could animate: image placeholder → picture, Lexical session, selection overlay, camera pan on insert. Code-only; the window was hidden.

Inventory: all hover fades are `background-color`/`color` at 100 ms `ease`, gated to `(hover: hover) and (pointer: fine)` where it matters. Popover, shape menu and toast use `opacity` 100 ms through `@starting-style` and close instantly. The dialog uses `opacity` 120 ms and closes instantly. The reflow slide is `translate` 100 ms `cubic-bezier(0.645, 0.045, 0.355, 1)` through WAAPI. It is cancelled on every exit path (`clearLifted` at Canvas.tsx:736, the 2d/2e #1 fix). It is skipped above `MAX_SLIDING` and under reduced motion. Tooltips, the insert camera pan, image placeholder → picture, the selection overlay, the eye/lock sweep and the tool lock dot are instant. Reduced motion sets `--dur-hover`/`--dur-fade` to 0, and the dialog has its own `transition: none`.

| Before | After | Why |
|---|---|---|
| `.row[data-in-selected]` tint fades over `--dur-hover` (layers.module.css:72; not in the tokens.css `transition: none` list), while `.row[data-selected]` snaps | add `[data-in-selected]` to the instant-state list in tokens.css (or `transition: none` on that rule) | Selection is instant (DESIGN §7). With arrow-key navigation (100+/day), the children's tint trails the selected row by 100 ms, so one selection runs on two clocks |
| `.dialog[open]` `transition: opacity 120ms var(--ease)` (dialog.module.css:29) | `var(--dur-fade)` (100 ms) and drop the separate reduced-motion block | Same timing family as popover, menu and toast. The token already handles reduced motion. Shift+? is keyboard-initiated, so keep it at the shortest step or none |
| `.toast` `transition: opacity var(--dur-fade) ease-out` (panel.module.css:141) | keep (optionally `var(--ease)` for consistency) | Interruptible transition, not keyframes, so a replaced toast never restarts. Built-in `ease-out` on a 100 ms opacity is fine |
| reflow slide `el.animate(translate…, 100ms, ease-in-out cubic)` | keep | On-screen movement takes ease-in-out with a custom curve. It is interruptible (measures before cancelling), compositor-only, and off under reduced motion and for big flows |
| `.menu:popover-open` (shape menu, glass `backdrop-filter`) `opacity 100ms` | keep | Opened by click, not by a shortcut. 100 ms fade, closes instantly. It doesn't scale, so no transform-origin issue |
| image placeholder → `<img>` (frameRenderer.ts:139-162), `panToShow` camera jump | keep | Instant is right for an insert the user caused, and DESIGN §7 bans camera animation |

**Verdict: Approve.** Nothing blocks. One nit worth fixing: the `data-in-selected` fade. One consistency nit: the dialog's 120 ms. Nothing animates layout properties, nothing uses `ease-in` or `scale(0)`, nothing loops, and every 2f addition (tools, Q lock, image placeholders, Lexical editing, clipboard, tooltips, sweep, auto-expand) is instant, as DESIGN §7 requires.

## Notes
- The tooltips' "hide on pointerdown" and the canvas' `setPointerCapture` mean a canvas drag can't show tooltips. The Layers-panel row drag uses window listeners without capture, so a tooltip could appear over a header IconButton mid-drag. This is inferred and not reproduced.
- With focus inside a text session (the frame's iframe), browser shortcuts such as Ctrl+D (bookmark) and Ctrl+S (save page) are not intercepted, because the editor's keydown listeners are on the parent window. Figma blocks these. Consider forwarding or `preventDefault` for Mod+D/S/P in the iframe while editing.
- A layer copied from another project keeps its `image.src`. If that asset isn't in this project, `/assets/<hash>` returns 404 and the `<img>` shows a broken image. Phase 3+ may want to carry the bytes (or `clipToHtml`'s absolute URL) along on paste.
