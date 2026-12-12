# 01 · Canvas core (Phase 1) and performance at scale (Phase 7)

Research notes for the canvas: camera and input, how frames render, the frame runtime, the overlay, scheduling, level of detail, and benchmarks. Written 2026-12-01. The installed stable Chrome on the dev machine is **158.0.8127.38**, and every "Chrome N" below is a floor, not a target.

Sources marked **[measured]** come from a micro-benchmark I ran in headless Chrome 158 on this Windows machine, driven over CDP: `scratchpad/bench/iframes.html` and `scratchpad/benchrun/run.mjs`. Treat those numbers as order-of-magnitude. Headless has no real GPU, and a headed run on the target machine is the real test.

---

## 0. TL;DR (decisions)

| Topic | Decision |
|---|---|
| Camera state | Plain `{x, y, z}` object outside React. One rAF loop does input accumulation → camera → DOM writes → overlay draw → LOD work. |
| Wheel | One non-passive `wheel` listener on the stage. `ctrlKey \|\| metaKey` means zoom: pinch arrives as a synthetic ctrl+wheel in Chromium on both Windows and macOS. Zoom factor is `exp(-clamp(dy, ±24) × 0.01)` around the cursor. A plain wheel pans; Shift swaps the axis. Add a setting `inputMode: auto \| trackpad \| mouse` like tldraw and Excalidraw. Add no inertia of our own. |
| Pointer | `pointerdown` + `setPointerCapture` on the stage, with `touch-action: none`. Frames sit under a **shield** (`pointer-events: none` on iframes) except while editing text. Middle-drag must `preventDefault` the `mousedown` too, or Chrome on Windows starts autoscroll. |
| Zoom sharpness | Keep the doop two-level zoom. **Validated in Chrome 158**: CSS `zoom: k` on an ancestor makes the iframe document render at `devicePixelRatio = k` while its layout viewport stays in design px. Settle delay is 150–200 ms; k = `ceil(z)` for z ≥ 1. Below z = 1 use k = 1 and rely on LOD (see §2.4 for the memory caveat). |
| Frame iframes | Same-origin, **no scripts inside frames**. A tiny `srcdoc` bootstrap holds only the doctype and base CSS. The **frame runtime runs in the parent realm** and drives `iframe.contentDocument` directly, so there is no postMessage, no structured clone and no per-iframe script compile. |
| DOM build/patch | Mount with one `body.innerHTML` (or `setHTMLUnsafe`), then build a `Map<id, Element>`. Patch ops with direct property writes. **No morphing library** for structured ops. Keep a morph only for the streaming-HTML preview path. |
| Overlay | Screen-space **canvas2D** at DPR for bulk outlines, guides and marquee. tldraw got up to 25× by moving SVG → canvas in Feb 2026. Use a small DOM/SVG layer only for interactive affordances that need cursors and text, such as handles and chips. |
| LOD | Pick by **on-screen size** with hysteresis, not zoom alone. The tiers are live → parked → frozen → placeholder → unloaded. Snapshots come from the **server render service** (Playwright, already planned in Phase 4), encoded as WebP and decoded with `createImageBitmap`. Below ~0.2 zoom, draw the whole board on **one canvas** instead of hundreds of `<img>`/iframes. |
| Culling | At ≤ ~2k frames a linear scan of frame rects is fine (300 rects takes microseconds). Use `rbush` per frame for node-level snapping and marquee inside large frames, not for frames. |
| Perf measurement | rAF frame-time histogram, the LoAF observer (`long-animation-frame`, Chrome 123+), `performance.memory`, plus CDP `Performance.getMetrics` and OS process memory from the Playwright harness. Turn on `measureUserAgentSpecificMemory` only in a COOP/COEP "perf mode". |

---

## 1. Camera and input

### 1.1 Coordinate systems

Define four spaces and one tiny affine library. Use `{a,b,c,d,e,f}` like a `DOMMatrix`, but as plain numbers: allocating `DOMMatrix` on hot paths is avoidable garbage. Reserve `DOMMatrix` for parsing CSS transforms.

| Space | Origin / unit | Conversion |
|---|---|---|
| **screen** | `clientX/Y`, CSS px of the editor document | from events |
| **stage** | top-left of the canvas element | `screen − stageRect.topLeft` (cache `stageRect` and refresh it on ResizeObserver, never per event) |
| **world** (canvas) | document coordinates of `canvas.json` | `world = (stage − pan) / z`; `stage = world × z + pan` |
| **frame** | frame's top-left, design px | `frame = world − frame.xy` |
| **node** | node's own box, design px | `node = inverse(nodeMatrix) · frame`, where nodeMatrix = offset chain + the model's rotation/flip (not gBCR, which returns the rotated AABB) |

The frame runtime reports everything in **frame space**. The parent multiplies by `M_world→screen · T(frame.xy)` at draw time. This keeps reported rects independent of zoom tricks. [measured] In Chrome 158 a node inside an iframe under an ancestor with `zoom: 3` still reports `getBoundingClientRect().width = 100` (its design width), with `innerWidth` unchanged and `devicePixelRatio = 3`. From the parent, `iframe.getBoundingClientRect()` is zoomed (1200) while `offsetWidth` is not (400), so **never mix parent gBCR with model math**. Use the model.

### 1.2 Wheel normalization (Chromium only)

Facts:
- Chromium turns a trackpad pinch into `wheel` events with `ctrlKey = true` on Windows (Precision touchpad) and macOS. Safari's `gesture*` events are irrelevant because we target Chromium. Excalidraw's handler says so directly ("event.ctrlKey is necessary to handle pinch zooming").
- `deltaMode` is almost always 0 (pixels) in Chrome. It switches to page mode on Windows when the OS is set to "scroll one screen at a time". Normalize anyway with lines ×16 and pages × viewport height, as doop does.
- You cannot reliably tell a mouse from a trackpad (W3C pointer-events issue #596, 2026). Mouse notches arrive as large, integer, repeated deltas with `deltaX = 0`. Trackpads produce small fractional deltas with both axes and OS momentum. **tldraw and Excalidraw both ship a user setting** (tldraw `inputMode: trackpad|mouse`; Excalidraw `inputDevice`) rather than trusting heuristics.

Prior art:
- **tldraw** `normalizeWheel`: clamps the zoom delta to ±10 per event, divides by 100, and drops a trailing wheel event that arrives 120–160 ms after the previous one. For touch pinch it uses a state machine: "not sure" → zooming if the finger distance changes > 24 px, → panning if the midpoint moves > 16 px; panning → zooming needs > 64 px. Zoom range comes from `zoomSteps` [0.1 … 8].
- **Excalidraw** `App.wheel.ts`: clamps `|delta|` to `ZOOM_STEP*100`, applies `newZoom = zoom − delta/100`, then adds `log10(max(1, zoom)) * −sign * min(1, |delta|/20)` so zooming speeds up above 100% and small trackpad deltas are damped.
- **doop** `Stage.tsx`: accumulates deltas and flushes once per rAF, uses `factor = exp(−Σdy × 0.01)` (the browser's own pinch↔wheel mapping, so the zoom tracks finger spread 1:1), clamps each event to ±40, and uses zoom range 0.08–16.

**Recommendation**

```ts
// one listener on the stage, { passive: false }
onWheel(e) {
  e.preventDefault()                        // also blocks browser page-zoom on ctrl+wheel
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stageH : 1
  let dx = e.deltaX * k, dy = e.deltaY * k
  const zoom = e.ctrlKey || e.metaKey || (settings.inputMode === 'mouse' && !e.shiftKey)
  if (zoom) { acc.dz += clamp(dy, -24, 24); acc.pivot = toStage(e) }   // 1 notch ≈ ×1.27
  else { if (e.shiftKey && !dx) { dx = dy; dy = 0 } acc.dx += dx; acc.dy += dy }
  scheduleFrame()
}
// in the rAF tick:
const z1 = clamp(z * Math.exp(-acc.dz * 0.01), Z_MIN, Z_MAX)
pan = pivot - (pivot - pan) * (z1 / z)       // zoom-to-cursor: world point under pivot stays fixed
pan -= {acc.dx, acc.dy}; z = z1
```

- Use the range **0.02–64** (Figma goes 0.01–256, which is overkill; doop uses 0.08–16). At z > 16 the pixel grid becomes useful, as in doop.
- Keyboard: `Ctrl/Cmd + =/-` steps through `[…, 0.125, 0.25, 0.5, 1, 2, 4, 8, …]` around the viewport centre (or the cursor if it is over the stage). `Shift+0` = 100%, `Shift+1` = fit all, `Shift+2` = fit selection. Always `preventDefault` these on `keydown`, or Chrome zooms the whole editor page. If the user does browser-zoom anyway, `devicePixelRatio` changes: listen with `matchMedia('(resolution: Xdppx)')` and re-size the overlay canvases.
- Add **no inertia of our own** for wheel and trackpad. The OS already delivers momentum as wheel events on both macOS and Windows Precision touchpads, and adding more feels floaty. Hand-tool drags (space or middle button) stop dead, as Figma's do. tldraw's optional `slideCamera(friction 0.1)` exists but is not worth it.
- **Wheel over a frame:** with the shield up, iframes never see the wheel. While a frame is in text-edit mode (pointer events enabled on that one iframe), attach a capture-phase `wheel` listener **from the parent onto `iframe.contentWindow`** (possible because it is same-origin). Forward ctrl/meta wheels as zoom, and plain wheels as pan unless an inner scroller can still scroll that way. This is doop's `wheelRelay.ts`, done without a runtime script.

### 1.3 Pointer events

- `pointerdown` on the stage → `stage.setPointerCapture(e.pointerId)`. Handle `pointermove`/`pointerup`/`pointercancel`/`lostpointercapture`, and always end the gesture on `lostpointercapture` and on window `blur`. Put `touch-action: none` on the stage.
- **Middle button (button 1):** call `preventDefault()` in both `pointerdown` and `mousedown`. Chrome on Windows starts middle-click autoscroll otherwise, and also swallows `auxclick`.
- **Space-drag:** `keydown Space` (ignore `repeat` and editable targets) → temporary Hand tool with a `grab`/`grabbing` cursor. Restore on `keyup` or window `blur`. `preventDefault` stops the page scroll and stops focused buttons from activating.
- Use `getCoalescedEvents()` only for the pen and freehand tools (Phase 8). Camera drags need just the last position per frame.
- **One gesture equals one history step**, so the gesture controller owns a transaction that opens on down and commits on up. On `pointercancel`, roll the transaction back.

### 1.4 Camera loop

The camera store lives outside React, with subscribers for the zoom % label and minimap. Each rAF tick runs these steps in this order:

1. Apply the accumulated input.
2. Write `world.style.transform` (one string).
3. Redraw the overlay from model plus camera (§4).
4. Run the LOD scheduler within its leftover budget.
5. Arm the "settle" timer.

**No reads of layout in this loop.** React renders panels only, never the camera.

---

## 2. Rendering frames

### 2.1 Which iframe source?

| Option | Origin | Cost | Notes |
|---|---|---|---|
| **`srcdoc`** | inherits parent (same-origin) | async navigation; **[measured]** 300 iframes: 0.18–0.25 s to append, **1.0–2.0 s until all `load`** | URL is `about:srcdoc`; relative URLs resolve against the parent's base URL; inherits the parent's CSP policy container. Size limit is irrelevant if srcdoc holds only a bootstrap. |
| **`about:blank` + `document.open/write/close`** | same-origin, **synchronous** | **[measured]** 300 iframes: 0.93–1.05 s total, but ready immediately, with no `load` wait | Must write a `<!doctype html>` or the initial about:blank stays in quirks mode. `document.write` is legacy but works and is synchronous. |
| `blob:` URL | same-origin as creator | async, like srcdoc, plus URL lifecycle | No advantage here. |
| Served URL (`/frame/:id`) | same-origin | network round-trip + HTTP cache | Only useful if frames ever need their own URL (e.g. open in a new tab). The render service can use it. |

Per frame that is about **3–7 ms** of main-thread work whichever way you create it. [measured] Each **empty** iframe adds roughly **0.18 MB of JS heap** (≈ 55 MB for 300), before any DOM. Renderer-side memory (style engine, layout, raster) comes on top. **This is why "300 live iframes" is not a goal.** You live-render about 12–24 and park, freeze or unload the rest.

**Process model:** same-origin iframes always share the parent's renderer process and **main thread**. Chromium's process-model doc: "any two documents with the same principal in the same browsing context group must live in the same process". Since **Chrome 127**, desktop Chrome moves sandboxed iframes *without* `allow-same-origin` into a separate process. That is why doop's sandboxed frames are out-of-process and need the zoom-as-density trick. Consequences for us:
- Every frame's style, layout and paint runs on the editor's main thread, so a 10k-node frame's first layout (~100 ms, §3) is an editor long task. Schedule it.
- Chrome **does not throttle offscreen same-origin iframes**. Its render throttling targets cross-origin frames (blink-dev PSA, M112). We must cull ourselves with `display: none` / `content-visibility: hidden` on the wrapper, or by removing the iframe.

**Recommendation:** use `srcdoc` with a fixed bootstrap: doctype, reset, `tokens.css` link, `@font-face` link, `<body>`. It is simple and standards-mode, and its async load (~1 task) is hidden by the LOD scheduler. Keep `about:blank + write` as a measured fallback if thaw latency matters. Both share the decisions below.

### 2.2 No scripts inside frames, and a parent-realm runtime

The document is a node tree, not user HTML, so frames never need their own JS. The codec strips `<script>` and `on*` attributes from agent HTML. Then:

- **Run the frame runtime in the editor realm** and give it `(iframe.contentWindow, iframe.contentDocument)`. Same-origin access lets the parent create elements, set styles, call `elementFromPoint` and `getBoundingClientRect`, and add listeners, all synchronously.
  - Pros: zero postMessage or structured-clone cost. One copy of the runtime code instead of 300 compiled copies. Synchronous hit-tests and rect reads. Easy debugging.
  - Cons: cross-realm gotchas. `instanceof HTMLElement` fails across realms, so check `nodeType`/`tagName`. Construct stylesheets with `new frameWindow.CSSStyleSheet()`. Listeners must be attached to the frame's window.
- Optionally harden with **CSP**: srcdoc documents inherit the editor's policy, so `script-src 'self'` on the editor page also blocks any inline script that slips into a frame.
- Keep the runtime behind a narrow interface (`mount(tree)`, `apply(ops)`, `hitTest(pt)`, `measure(ids)`, `observeSize(cb)`). If isolation is ever needed (e.g. "real code components" from the backlog), the same interface can run over a `MessageChannel` inside an out-of-process sandboxed frame. Surma's numbers: postMessage payloads ≤ 10 KiB are safe within a 16 ms frame and ≤ 100 KiB within 100 ms, so send op patches, never whole trees.

### 2.3 Styles and fonts across iframes

- **`adoptedStyleSheets` cannot be shared across documents.** A constructed sheet can only be adopted by its constructor document, otherwise you get `NotAllowedError: Sharing constructed stylesheets in multiple documents is not allowed`. A 2024 CSSWG issue asks to lift this, still unresolved. Per frame, either `<link rel=stylesheet href="/tokens.css">` (parsed per document, cached by the HTTP and memory cache) or `new frameWin.CSSStyleSheet()` + `replaceSync(sharedCssText)`. The text is shared; the parsed sheet is per document. Parsing a few KB of base CSS costs well under 1 ms.
- **Fonts:** point `@font-face` at **same-origin served URLs** (`/assets/fonts/Inter.var.woff2`), never `data:` URIs. Blink's resource memory cache and font cache live per renderer process, and all our frames share one process, so the font bytes are fetched once and reused. That reuse is by design rather than documented: check it with the DevTools network panel in the benchmark. Before freezing or capturing, await `frameDoc.fonts.ready`. Local system fonts (from the paper-mirror font lookup) cost nothing extra.
- Per-node styles: use **inline `style`** for node props; it is the fastest path for unique per-node values. Strokes need a pseudo-element, which inline style can't express. Put those in **one constructed sheet per frame**, with `#<id>::after {…}` rules (id selectors hash to the fastest rule bucket), and keep a `Map<id, CSSStyleRule>` so an update is one `rule.style.cssText =` write. Avoid 10k `[data-id="…"]` attribute-selector rules. Keep `data-id` on elements for the codec and export, but select by `id`. Use a frame-unique prefix, since ids already are unique per frame.

### 2.4 Two-level zoom (from doop), validated

How it works: the world element gets `will-change: transform`. While the camera moves, only `transform` changes, so the compositor scales an existing raster (cheap, slightly soft). About 150–250 ms after the last change, the world gets CSS `zoom: k` and `transform: translate(x/k, y/k) scale(z/k)`. The translate is divided because zoom also scales the translate.

Validation:
- **Chrome 128 (Aug 2024) shipped standardized CSS `zoom`**. The release notes say it "changes zoom to apply to iframe content documents". [measured] In Chrome 158, an iframe under `zoom: 3` reports `devicePixelRatio 3`, `innerWidth` unchanged, and inner rects unchanged. The frame document re-rasterizes at 3× **without re-layout**: viewport, `vw`, media queries and runtime rects stay in design px. This is exactly the property the trick needs. doop's comment notes WebKit differs: it lays the document out at the zoomed width, hence its counter-zoom code. We can skip that branch (Chromium only, and Electron later is Chromium too).
- Why not just toggle `will-change`? Since Chrome 53, a composited layer re-rasters at the ideal scale on every transform-scale change *unless* it has `will-change: transform`. Chrome's documented trick is to remove `will-change` and re-add it in rAF to force a crisp re-raster. That would also work, but (a) every zoom tick without `will-change` re-rasters all frames, and (b) the toggle can drop compositing for a frame. The CSS-zoom settle gives a deterministic raster scale (k, an integer), and with `will-change` the layer then keeps that raster during the next gesture. **Keep the plan's approach.**
- Use an **integer k = ceil(z − 1e-3)** clamped to [1, 16]. An integer k keeps every design-px box on whole device pixels. doop also found that a non-integer float32 `1/k` leaves an effective zoom of 0.99999994 and re-lays out the frame on every settle.
- **Below z = 1 (k = 1):** `will-change` layers are not rasterized below their natural scale (Chromium comment, csswg #4363 thread), so a zoomed-out world keeps 1× rasters of every live frame. That is fine for ≤ 24 live frames (a 1440×900 frame ≈ 5 MB of tiles), but it is **the reason frames must freeze or park when zoomed out**. Otherwise GPU tile memory explodes, and Chrome shows checkerboarding (blank tiles) once over its tile budget.
- Use a settle delay of **150 ms** (onlook's `ZOOM_SETTLE_MS`), or up to 250 ms (doop). Never apply it during an active pointer gesture or while `acc.dz ≠ 0`. Text looks soft for at most that long, which is the same compromise Figma's tile renderer makes.
- When k changes, set `data-rezoom` on the world to disable CSS transitions for one frame. doop does this; otherwise transitioning children animate from their old-zoom lengths.

### 2.5 `content-visibility`

For **parked** frames, put `content-visibility: hidden` (or `display: none`) on the frame wrapper. That skips style, layout and paint for the iframe subtree but keeps the document and its DOM alive, so a thaw is about 1 style+layout pass rather than a rebuild. `content-visibility: auto` on every wrapper is a cheap safety net (Baseline since Sept 2024). The wrapper has an explicit size, so `contain-intrinsic-size` is trivial. Don't rely on it as the culling mechanism, because it reacts a frame late.

---

## 3. Frame runtime: build and patch

[measured] One iframe, a **10,000-node** flex/card tree with inline styles, headless Chrome 158:

| Step | Time |
|---|---|
| `body.innerHTML = html` | **19–27 ms** |
| `DOMParser` + `adoptNode` + append | 49 ms (slower, so don't use it) |
| build `Map<id, Element>` via `querySelectorAll('[id]')` | 9–13 ms |
| first full style+layout (forced) | **~100–125 ms total incl. build** |
| patch 200 random nodes' style, then 1 layout | **11–19 ms** |
| read 200 rects after clean layout | 0.4–2 ms |
| **interleaved write→read ×200 (layout thrash)** | **60–80 ms** (4–5× worse) |

Conclusions:
1. **Mount:** serialize the tree to an HTML string once (the codec already has node→HTML) and set `innerHTML`. Then walk once to fill the id map. This beats per-node `createElement` + `setAttribute` in JS for big trees, and it uses the same code path as export.
2. **Patch:** apply ops directly. `update` → set changed style props / text / attrs. `create` → build a subtree string and use `insertAdjacentHTML` on the parent, or `before()` the sibling. `move` and `reorder` → `insertBefore`. `delete` → `remove()` + map cleanup. **No morphdom or idiomorph** here: they diff the whole tree, and idiomorph is about 10% slower than morphdom on large morphs by its own account. Their value is matching nodes without ids, which we never need. The one exception is the agent `append_html` streaming preview, which can render partial HTML through a morph on a throwaway preview subtree and then commit real ops on `done` (as doop does).
3. **Batch per animation frame:** ops from the WebSocket go into a queue. One rAF applies all writes across all frames, then does all reads (rects for the overlay), never interleaved. Thrash costs 4–5×. Throttle agent streaming morphs adaptively to `max(150 ms, 2 × last apply cost)`.
4. **Rect reporting:** don't observe every node.
   - Measure on demand: hover target, selection, dragged node plus its siblings for snapping (one batched read at drag start), all from the parent with `elementFromPoint`/`getBoundingClientRect` on the frame doc.
   - Cache rects per frame revision and invalidate on any op touching that frame.
   - Use **one `ResizeObserver` on the frame root**, which reports hug width and height so the parent resizes the iframe, plus one on the node being text-edited.
   - **No `MutationObserver`**: the runtime makes every mutation itself. The exception is Lexical editing, whose output we read on commit.
   - For rotated nodes, compute the box from `offsetLeft/Top/Width/Height` along the `offsetParent` chain plus the model's transform. gBCR gives the rotated AABB, which is wrong for handles.
5. **Hit-testing:** run `frameDoc.elementFromPoint(fx, fy)` in frame coordinates, then walk up to the nearest `[data-id]`. Locked and hidden handling stays in the model. This needs no listeners in the frame, which works with the shield.

---

## 4. Overlay

Options:
- **SVG in screen space:** easy, styleable, `mix-blend-mode` per element. Each element is a DOM node, so hundreds of outlines (multi-select, "show all frame outlines", hover over many) become a style+layout cost every camera frame.
- **canvas2D in screen space:** one draw call list per frame, trivially fast for thousands of rects. **tldraw 4.4 (Feb 19 2026) moved selection and hover indicators from SVG to 2D canvas: "up to 25x faster"**. You must handle DPR yourself, and text and cursors are manual.
- **World-space DOM with counter-scaled strokes** (`calc(1px / var(--zoom))`, as doop does): no per-frame JS, but outlines get rasterized with the world and go soft during gestures.

**Recommendation:** two screen-space layers above the world, both redrawn in the same rAF as the world transform:

1. **`overlay-main` canvas2D**: selection dual-strokes (1px `#fff` inner + 1px `#000` outer), hover outlines, marquee, agent dashed outlines, frame titles. Sharp at any zoom.
2. **`overlay-guides` canvas2D with CSS `mix-blend-mode: difference`** on the canvas element: snap guides, spacing measurements and red-line style lines, auto-inverting against whatever is beneath (plan §3.2). `globalCompositeOperation='difference'` only blends within the canvas, so the blend must sit on the element. Keep labels (inverse chips) on layer 1 so they are not inverted.
3. A thin **DOM layer** for things that need real cursors, focus or text input: resize/rotate handles (8×8; also hit-testable mathematically), inline chips, the text caret host. These are few, so their per-frame `transform` writes are cheap.

How to avoid jitter:
- Compute the overlay **from model rects (frame space) × camera matrix**, never from `getBoundingClientRect` of the moving world. Then overlay and world update from the same numbers in the same frame, and they cannot drift.
- Snap 1px lines to device pixels: `x = (Math.round(x * dpr) + 0.5) / dpr`, with line width `1 / dpr` × CSS px. Size each canvas with `ResizeObserver` `devicePixelContentBoxSize`, or `round(cssW * dpr)`, to stay exact at fractional DPR (125%/150% Windows scaling is common).
- During a gesture, skip expensive overlay pieces such as measurement labels and only draw selection.

---

## 5. Scheduling

**One rAF loop**, priority-ordered with a budget:

```
tick(now):
  input → camera → world transform write           // < 1 ms
  apply queued op patches (writes only)             // budgeted
  measure what the overlay needs (reads only)
  draw overlays
  LOD work while (performance.now() - now) < 8 ms   // thaw/park/swap; zero during gestures
```

- **Never interleave DOM writes and reads.** The measured thrash penalty is 4–5×.
- **Background work** goes through `scheduler.postTask(fn, { priority: 'background' })` (Chrome 94+): snapshot requests, decoding, persistence, lint fetches. Long loops (codec parse of big agent HTML, mount of a 10k tree split by top-level children) yield with **`scheduler.yield()` (Chrome 129+)**, which resumes ahead of other queued tasks. Use `requestIdleCallback(fn, { timeout })` only for truly optional work like cache trimming.
- **Measure:**
  - `PerformanceObserver({ type: 'long-animation-frame', buffered: true })` (Chrome 123+) gives frames > 50 ms with script attribution (`scripts[].sourceURL/invoker`, `forcedStyleAndLayoutDuration`). The field `forcedStyleAndLayoutDuration` is the direct thrash detector.
  - `performance.mark/measure` around mount, patch, thaw and settle (visible in the DevTools Performance panel). tldraw exposes similar `interaction-end {fps, p95FrameTime}` events.
  - A dev HUD: fps, p95 frame ms, live/parked/frozen counts, snapshot cache MB, `performance.memory.usedJSHeapSize` (non-standard, Chrome only, needs no isolation).

---

## 6. Level of detail at scale

### 6.1 Tiers and thresholds

Decide per frame from **on-screen size and visibility**, with hysteresis. onlook uses visible-with-32px inset and "readable" at ≥160×100 screen px, entering at ≥192×120.

| Tier | When | What is in the DOM |
|---|---|---|
| **live** | intersects viewport (+10% margin), screen width ≥ **~240 px** (enter) / ≥ 200 px (leave), and within the **live cap = 16** (nearest-to-centre first; selected or edited frames always count) | iframe, visible |
| **parked** | was live recently but now offscreen or over cap; LRU of **~24** | iframe kept, wrapper `content-visibility: hidden` / `display:none` |
| **frozen** | visible but small (or over cap) and a current snapshot exists | `<img>`/bitmap of the right mip level |
| **placeholder** | screen width < ~48 px, or no snapshot yet | rect + title, drawn on the **far-layer canvas** |
| **unloaded** | offscreen, not in the parked LRU | nothing (model only) |

Rules (keep the plan's, with these refinements):
- **Never change tiers during a gesture.** On settle, thaw nearest-first, **1 heavy (> 2k nodes) or 2–3 light frames per frame**, all inside the 8 ms LOD budget. A 10k-node mount is ~100 ms, so it is a long task by itself. Mount it under a frozen snapshot, then swap.
- Heavy frames (> ~5k nodes) **freeze on camera move only if a snapshot of the current revision exists**. Otherwise keep them live but `will-change`-locked (already the case).
- **Far layer:** when z < ~0.2, or > ~60 frames are visible, hide the world DOM and draw every visible frame onto **one canvas2D**, using `drawImage(ImageBitmap)` at the 0.125× mip, or a rect + title as placeholder. This is what makes "zoom out to the whole board" O(visible frames) draw calls instead of hundreds of composited layers.

### 6.2 Getting snapshots in plain Chromium

| Option | Speed | Fidelity | Thread cost |
|---|---|---|---|
| **snapdom** (v3 dev, 2026-11-16 benchmark, Chromium/Playwright) | complex card 11.7 ms; 500-row table 128 ms; deep tree 276 ms; 1200×800 node 11.7 ms | SVG `foreignObject`; good. Issues with cross-origin images without CORS, and some filters/backdrop effects | **editor main thread** (same process) |
| modern-screenshot 4.7.0 | card 30.6 ms; table 561 ms; deep tree 1,467 ms | similar foreignObject approach | main thread |
| html-to-image 1.11.13 | card 51 ms; table 1,264 ms; deep tree 2,667 ms | similar | main thread |
| **Server render service** (Playwright Chromium, already Phase 4) | typically tens to low hundreds of ms per capture incl. encode; parallel pages | **identical engine, exact** | **other process**; editor only decodes |
| HTML-in-Canvas (`drawElementImage`, `<canvas content="drawable">`) | native | native | origin trial through **Chrome 160**, API changed in 150 and 155; iframe support undocumented. **Watch it, don't build on it.** |

**Recommendation:** use the **server render service as the primary snapshot source**. It has exact fidelity, costs the editor no main-thread time, works for frames that were never mounted in the editor (instant open), and is the same pipeline agents use (`get_screenshot`).
- Flow: after any revision change, debounce **1.5 s idle per frame** → `postTask(background)` request → server renders `frame HTML` at 0.5× and 0.125× (WebP q≈80) → binary WebSocket message → `createImageBitmap(blob)` (decodes off the main thread) → cache.
- Persist the small mip to `.canvas/cache/thumbs/<frameId>@<rev>.webp` (gitignored) so reopening a 300-frame project paints thumbnails immediately.
- Use **snapdom only as a fallback** for an immediate freeze of a frame being edited right now, where the server snapshot would be stale. Run it in `postTask(background)` and accept that it is a main-thread cost.

### 6.3 Cache sizing and mips

- Mips: **0.5×** (frozen at mid zoom) and **0.125×** (far layer). A 1440×900 frame is 1.3 MB at 0.5× and 81 KB at 0.125× (RGBA). Tall frames (1440×5000) are 7.2 MB and 0.45 MB.
- Budget by **bytes**, not count, as onlook does: count limit 48 plus a 64 MB byte limit, evicting LRU. Recommended: **0.125× tier keeps all frames** (300 frames ≈ 25–130 MB, so allow ~128 MB). **0.5× tier is LRU at 96 MB**. Call `ImageBitmap.close()` on evict.
- `OffscreenCanvas` in a worker is worth it only if we composite or resample bitmaps ourselves. Since `createImageBitmap` already decodes off-thread and the far layer is a single `drawImage` per frame, start without a worker.

### 6.4 Culling

- **Frames:** a linear scan of 300–2,000 rects per settled camera change takes microseconds. Use `rbush` only above about 5k frames. rbush's own numbers: 1000 searches of 0.01% area in 30 ms over **1M** items.
- **Nodes inside a big frame** (snapping candidates, marquee, deep select): bulk-`load()` an rbush per frame from measured rects on demand (default `maxEntries` 9), and rebuild per revision. Bulk load is 2–3× faster than repeated inserts.

### 6.5 Memory measurement

- `performance.measureUserAgentSpecificMemory()` covers the page plus iframes and workers, but **requires `crossOriginIsolated`** (COOP `same-origin` + COEP `require-corp` or `credentialless`). srcdoc frames inherit the parent's policies. Enabling COEP breaks any cross-origin image an agent pastes by URL unless it sends CORP. So enable isolation **only in a perf mode** (`CANVAS_PERF=1` adds the headers). Results can take a while, because the API waits for a GC, so poll at most every ~10–20 s.
- Day to day, use `performance.memory` (JS heap only) + CDP `Performance.getMetrics` (`JSHeapUsedSize`, `Nodes`, `Documents`, `Frames`, `LayoutCount`, `RecalcStyleCount`) + OS private bytes of the renderer and **GPU** processes (tile memory lives in the GPU process) from the harness.

---

## 7. Benchmark methodology

**Harness:** Playwright with **headed** Chrome stable (`channel: 'chrome'`, real GPU, fixed 1600×1000 window, DPR 1 and 2 runs), driven by a scripted camera so runs are repeatable. Put it in `apps/editor/bench/`, run it on demand, and write JSON results plus a markdown summary to `bench/results/<date>.json`.

**Fixtures** (generated deterministically from a seed):
- `board-300`: 300 frames in a 20×15 grid. Mixed sizes (1440×900 desktop ×200, 390×844 mobile ×80, 1440×4000 long page ×20), 200–1,500 nodes each (≈ 150k nodes total). Real fonts (Inter + 1 serif), 30% of frames with images, shadows and blur.
- `heavy-10k`: one 1440×6000 frame with 10,000 nodes (tables, cards, auto-layout nesting depth 12).

**Scenarios and metrics**

| # | Scenario | Metric | Target |
|---|---|---|---|
| S1 | Open `board-300` (cold, thumbs on disk) | time to first paint of all placeholders/thumbs; time to first live frame interactive | ≤ 1.0 s; ≤ 1.5 s |
| S2 | Pan sweep at 2,000 px/s for 5 s at z = 0.5 and z = 1 | rAF frame-time p50/p95/p99, % frames > 16.7 ms, LoAF count | p95 ≤ 16.7 ms (60 Hz); on 120 Hz displays p95 ≤ 10 ms; dropped < 2%; 0 LoAF > 100 ms |
| S3 | Continuous pinch zoom 0.05 → 4 → 0.05 (synthetic ctrl+wheel, 3 cycles) | same as S2, plus settle hitch (ms from last input to crisp) | p95 ≤ 16.7 ms during gesture; settle hitch ≤ 150 ms total main thread, crisp ≤ 400 ms after stop |
| S4 | Fit-all (Shift+1) from z = 2 | time to stable far-layer paint | ≤ 100 ms, no blank frames |
| S5 | Fly across board and stop over 16 new frames | thaw time to all live; max single long task | ≤ 1.5 s; ≤ 120 ms (heavy) / ≤ 50 ms (light) |
| S6 | `heavy-10k`: mount; select+drag a node 3 s; agent-style 200-op batch | mount ms, drag p95, batch apply ms | mount ≤ 200 ms (under snapshot); drag p95 ≤ 16.7 ms; batch ≤ 30 ms |
| S7 | 10 min soak: random pan/zoom/edit | renderer + GPU private bytes, JS heap, iframe count, ImageBitmap bytes | flat after warm-up (no leak); renderer ≤ 1.5 GB, GPU ≤ 1 GB, JS heap ≤ 400 MB |

**Recording:** an in-page rAF delta recorder (ring buffer), the LoAF observer, `performance.mark` per phase, plus a CDP trace (`Tracing.start` with `devtools.timeline`, `disabled-by-default-devtools.timeline.frame`) for one run per scenario to inspect raster/GPU time. Report the median of 5 runs. Fail the run if p95 regresses > 15% vs the stored baseline.

**Are 60 fps pans realistic?** Yes, because a settled pan is a compositor-only `transform` change on one `will-change` layer, and main-thread work per frame is one style write plus overlay draws (< 2 ms). The risks are (a) raster/GPU memory pressure when many live frames are visible at low zoom, solved by the far layer and the live cap, and (b) main-thread thaws and mounts colliding with input, solved by doing no LOD work during gestures and budgeting 8 ms per frame. The settle re-raster is a deliberate, single, post-gesture hitch.

**Reference numbers found:**
- tldraw: culling via `display:none` (e.g. "10,000 shapes might render only 50"). Debounced zoom kicks in above 500 shapes. `maxShapesPerPage` 4,000. Indicators SVG→canvas up to 25× (v4.4, Feb 2026). R-tree for brush/erase. LOD: drops shadows and dash patterns when small, text outline off below zoom 0.35.
- Figma: custom WebGL, now WebGPU (Oct 2025), C++→Wasm tile renderer. They avoided DOM/SVG/canvas2D for the document itself. Moving to WebGPU gave gains on some devices and was neutral on others; they report no regressions.
- Penpot: moving off SVG-DOM to a Rust/Skia-Wasm tile renderer (beta) because deep SVG DOM throttled pan/zoom on large files. That is a warning sign for "everything live in the DOM", and the reason our LOD must be aggressive.
- Snapshot libraries: the snapdom table in §6.2.
- Ours: §2.1 and §3 [measured].

---

## 8. Suggested changes to PLAN.md

1. **Phase 1, Frames:** "same-origin `srcdoc` iframes with frame-runtime *injected*" → "same-origin `srcdoc` iframes with **no scripts inside**; the frame-runtime runs in the editor realm and drives each `contentDocument` directly (no postMessage); scripts are stripped by the codec." Mention the cross-realm caveat (`new frameWin.CSSStyleSheet()`, no `instanceof`).
2. **Phase 1, Camera:** add an `inputMode: auto|trackpad|mouse` setting; zoom range 0.02–64; settle 150 ms; `k = ceil(z)` for z ≥ 1, k = 1 below. Note the requirement of Chrome ≥ 128, verified on 158. Middle-click autoscroll suppression. No custom inertia.
3. **Phase 2, Overlay:** "screen-space SVG" → "screen-space **canvas2D** (two layers: normal + `mix-blend-mode: difference` for guides) + a small DOM layer for handles and chips".
4. **Phase 2, rects:** "frame-runtime hit-tests and reports rects (batched per animation frame)" → "on-demand measurement from the parent (hover, selection, snap candidates), cached per frame revision; one ResizeObserver per frame root for hug size; no MutationObserver".
5. **Phase 7, LOD:** add a **parked** tier (iframe kept, `content-visibility: hidden`) between live and frozen. Base the live criterion on on-screen width ≥ ~240 px with hysteresis and a cap of ~16, not "zoom ≥ 0.25". Add a **far-layer single canvas** below z ≈ 0.2.
6. **Phase 7, snapshots:** say explicitly that the **server render service** produces snapshots (mips 0.5× and 0.125×, WebP, `createImageBitmap`), with snapdom as a fallback only. Persist small thumbnails in `.canvas/cache/thumbs/` (gitignored) and add `cache/` to the on-disk format. Budget by bytes: 0.125× for all frames ≈ 128 MB, 0.5× LRU 96 MB.
7. **Phase 7, "60fps+" done-when:** make it measurable as p95 frame time ≤ 16.7 ms on pan/zoom, ≤ 150 ms settle hitch, and the memory ceilings in §7. Add a perf mode with COOP/COEP for `measureUserAgentSpecificMemory`.
8. **Order:** pull the **LOD skeleton** (live cap + parked + placeholder) into Phase 1. Without it, even 30–40 frames will hurt: about 0.2 MB JS heap and several ms per empty iframe, all on the editor's main thread. Phase 7 then adds snapshots, the far layer and the benchmark.
9. **Phase 1 test:** add the micro-benchmark (`bench/iframes.html`) to the repo as the first perf fixture, run headed.

---

## Sources

- Chrome 128 standardized CSS zoom (applies to iframe documents): https://developer.chrome.com/release-notes/128 · https://developer.chrome.com/blog/chrome-128-beta · https://groups.google.com/a/chromium.org/g/blink-dev/c/W8j6RKDeRoM
- Re-rastering composited layers on scale change / `will-change`: https://developer.chrome.com/blog/re-rastering-composite · https://googlechrome.github.io/samples/css-will-change-transform-rasterization · https://lists.w3.org/Archives/Public/public-css-archive/2019Oct/0029.html · https://github.com/w3c/csswg-drafts/issues/7848
- Chromium process model (same-principal frames share a process; sandboxed iframes isolated since 127 on desktop): https://chromium.googlesource.com/chromium/src/+/main/docs/process_model_and_site_isolation.md
- Iframe render throttling (cross-origin only): https://groups.google.com/a/chromium.org/g/blink-dev/c/op-z7fMMmWY · https://docs.google.com/document/d/1Dd4qi1b_iX-OCZpelvXxizjq6dDJ76XNtk37SZEoTYQ/pub
- adoptedStyleSheets cross-document restriction: https://developer.mozilla.org/en-US/docs/Web/API/Document/adoptedStyleSheets · https://lists.w3.org/Archives/Public/public-css-archive/2024Feb/1106.html
- tldraw camera options, gestures, normalizeWheel, performance, v4.4: https://tldraw.dev/sdk-features/camera · https://cdn.jsdelivr.net/npm/@tldraw/editor@4.5.9/src/lib/hooks/useGestureEvents.ts · https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/utils/normalizeWheel.ts · https://tldraw.dev/sdk-features/performance · https://tldraw.dev/blog/tldraw-sdk-4.4
- Excalidraw wheel handling: https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/components/App.wheel.ts
- Wheel/trackpad indistinguishable: https://lists.w3.org/Archives/Public/public-pointer-events/2026JanMar/0031.html · https://developer.mozilla.org/en-US/docs/Web/API/WheelEvent/deltaY
- scheduler.yield (Chrome 129): https://developer.chrome.com/blog/use-scheduler-yield · LoAF: https://developer.chrome.com/docs/web-platform/long-animation-frames
- measureUserAgentSpecificMemory: https://web.dev/articles/monitor-total-page-memory-usage · https://developer.mozilla.org/docs/Web/API/Performance/measureUserAgentSpecificMemory
- postMessage cost: https://surma.dev/things/is-postmessage-slow/
- idiomorph vs morphdom: https://github.com/bigskysoftware/idiomorph
- snapdom benchmarks: https://raw.githubusercontent.com/zumerlab/snapdom/HEAD/BENCHMARKS.md · https://dev.to/tinchox5/snapdom-performance-benchmarks-for-clientside-screenshots-47kf
- HTML-in-Canvas origin trial: https://developer.chrome.com/blog/html-in-canvas-origin-trial · https://developer.chrome.com/blog/html-in-canvas-ot-changes
- rbush: https://github.com/mourner/rbush
- Figma WebGPU: https://www.figma.com/blog/figma-rendering-powered-by-webgpu/ · Penpot renderer: https://penpot.app/blog/penpots-new-rendering-system/ · https://community.penpot.app/t/its-time-for-penpot-to-almost-move-away-from-the-dom/6437
- Reference code read locally: doop `src/components/Stage.tsx` (wheel accumulation, settle 250 ms, worldTransform), `src/lib/layoutZoom.ts` (integer k, float32 inverse), `src/frame-runtime/{wheelRelay,morph,channel}.ts`, `src/components/FrameView.tsx` (sandboxed srcdoc, zoom-as-density); onlook `canvas/frame/{idle,settledZoom}.ts` (visibility hysteresis, 150 ms settle), `canvas/artifact/snapshots.ts` (LRU 48 / 64 MB by bytes).
