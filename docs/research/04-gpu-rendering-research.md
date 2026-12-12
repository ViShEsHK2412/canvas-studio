# 04 · GPU rendering research

This document covers how live HTML could reach the GPU in our canvas, and whether we need our own GPU renderer. It looks at GPUCanvas, Chrome's HTML-in-Canvas API, browser WebGPU versus native wgpu, and Specular's shared-texture approach. It answers spec §4.3 and the §7 question **"Is WebGPU sufficient, or is direct WGPU necessary?"**

Labels: **[measured]** = run on this machine (Windows 11, Chrome 158.0.8127.108). **[probe]** = a small in-browser test on this machine (2026-12-11, chrome-devtools automation). **[source]** = read in a cloned repo at the commit named. **[doc]** = official documentation or spec text. **unverified** = not checked.

---

## TL;DR

- **Our canvas does not use a custom GPU renderer, and should not.** It is GPU-composited by **Chrome's own compositor**:
  - one world layer moved with a CSS `transform` (promoted with `will-change` while moving);
  - each live object is a cross-origin iframe with its own compositor surface;
  - paused and unloaded objects are `<img>` snapshots, which the browser decodes and uploads once.
- **Why not a renderer of our own:**
  - Isolated objects cannot be GPU-drawn by page code. HTML-in-Canvas paints a cross-origin or opaque-origin iframe as **blank** [probe].
  - The same-origin policy keeps cross-origin pixels away from WebGL and WebGPU.
  - So the only pixels a custom renderer could get of an isolated object are captured images. Those are exactly the snapshots we already show as `<img>`.
- **GPUCanvas** (MIT, v0.7.0, `ebca0cd`) is the best existing HTML-on-WebGPU compositor, but it does not fit:
  - it draws **elements of the main document**;
  - it detects changes with a `MutationObserver` (`src/gpu/backend.ts:460`) that cannot see into iframes;
  - it hit-tests with a linear scan (`src/core/base.ts:80`);
  - it never unloads a node.
  - **Study, do not adopt.**
- **HTML-in-Canvas has shipped** in Chrome 157 stable (blog dated 2026-10-26).
  - The API was renamed in 2026 to `<canvas content="drawable">`, `drawElementImage` and `drawElementImageToTexture`.
  - [probe] A same-origin `srcdoc` iframe draws live. A `sandbox="allow-scripts"` iframe draws **blank**.
  - It also had a memory leak (WICG #189); the fix is confirmed in Canary only.
  - Not usable for our isolated objects.
- **WebGPU is sufficient, and direct wgpu is unnecessary.** Neither is needed for v1. If a GPU layer is ever needed (for example thousands of thumbnails at far zoom), browser WebGPU, WebGL2 or Canvas 2D can draw the snapshot images. wgpu only adds native-resource interop, which matters only for a native shell (Architecture C, rejected in [08](08-architecture-comparison.md)).

---

## 1. What "GPU-rendered" means in our canvas (the honest version)

The spec (§4.3, §6) asks for GPU rendering. Here is what actually happens in Chrome, and why we do not add more.

### 1.1 The pipeline we use

| Layer | Content | How it reaches the GPU |
|---|---|---|
| **World layer** | One absolutely positioned `<div>`. `transform: translate(x, y) scale(zoom)` from `packages/geometry/src/camera.ts`. | Chrome promotes it to a compositing layer while `will-change: transform` is set (only while the camera moves). Pan and zoom then change a transform matrix in the compositor; no layout and no repaint. When the camera settles, the legacy canvas sets an integer CSS `zoom: k` (`rasterScale`) so text re-rasterises sharply ([03 §4.2](03-canvas-engine-comparison.md)). |
| **Live objects** (16–30) | Cross-origin `<iframe src="http://<id>.obj.localhost:PORT/">` | Each one is an out-of-process iframe (OOPIF): it rasterises in the objects' renderer process, and the GPU process composites its surface into the page (Chromium's "viz" display compositor). Its pixels never pass through our JS. That OOPIF targets exist is [measured]; see [07 §4.2](07-windows-compatibility.md). The viz description is [doc], general Chromium architecture. |
| **Paused / unloaded objects** | `<img>` of a cached PNG | Decoded once and uploaded as a GPU texture by the browser; the compositor draws it as a tile. |
| **Overlays** | Selection ring, handles, labels | DOM or one Canvas 2D overlay above the world layer (the legacy canvas used `drawOverlay` on a `<canvas>`). |

This is the same split Cydonia uses natively: static thumbnails for every artboard, one live WebView for the hovered one ([02](02-existing-project-analysis.md), report B §3.3). We get it from the browser for free.

### 1.2 Why isolated objects cannot be drawn by our own GPU code

1. **Isolation is a product decision.** Every object is cross-origin to the editor, so its JS cannot touch the editor or its siblings (R4, [05](05-html-runtime-research.md)).
2. **A page cannot read cross-origin pixels.** This is the same-origin policy that taints a canvas when you draw a cross-origin image. No WebGL or WebGPU API takes an iframe as a source. [doc]
3. **HTML-in-Canvas, the one API that turns DOM into a texture, excludes cross-origin content by design.**
   - The explainer: read-back-allowed rendering excludes "Cross-origin data in embedded content (e.g., `<iframe>`, `<img>`) … same-origin iframes would still paint, but cross-origin content in them would not." [doc, WICG explainer @ `dc97a59`]
   - We confirmed it: a `sandbox="allow-scripts"` iframe (opaque origin) painted only its wrapper's white background. [probe]
4. **The only ways to get pixels of an isolated object are captures from outside the page:**
   - CDP `Page.captureScreenshot`;
   - Electron `capturePage` or offscreen rendering;
   - WebView2 `CapturePreview`;
   - an in-object helper that draws itself and posts the image back.

   Each produces an **image**. Our paused and unloaded states already show that image as an `<img>`, and the compositor already draws it on the GPU.

So a custom WebGPU renderer would draw the same images the browser already draws. The only case where that could pay off is a very large number of images at far zoom, where one instanced draw might beat thousands of `<img>` layers. That is **unmeasured**. At our 100–200 object target it is not expected to matter, but this is an assumption, to be checked by the spec's 500 and 1,000 object tests (planning 10).

---

## 2. GPUCanvas — https://github.com/berkantay/gpucanvas

| Field | Value |
|---|---|
| Licence | MIT (`LICENSE`, © 2026 Berkant Ay) [source] |
| Language / framework | TypeScript; vanilla DOM core; optional React binding (`gpucanvas/react`, `react >=18` optional peer); no runtime dependencies |
| Version / commit | **0.7.0**, `ebca0cdc1d8ce67acdc0677d93b672948b463fc7`, 2026-11-30 [source] |
| Size | 6,769 lines in `src/` (backend 582, editor 586, effects 444, live 353, plan 298, raster 283, renderer 281) [source, report A] |
| Release activity | 77 commits, 2026-11-12 → 2026-11-30; npm 0.1.0 → 0.7.0, 15 versions in 18 days [source] |
| Maintenance | One main author (74 of 77 commits). README: "Status: early (0.7). The API can still change." AGENTS.md: "There is no test suite yet"; unit tests cover only `core/*` maths. Star count **unverified** (API rate limit). |
| Windows | Nothing platform-specific, but it needs Chrome/Edge 157+ with WebGPU and HTML-in-Canvas. **All published numbers are from an M-series Mac.** |
| Dependencies | Browser only |
| Integration complexity | High for our model (see limitations) |

### 2.1 How it works [source]

1. `createGpuCanvas()` creates `<canvas content="drawable">` with a WebGPU context (`src/gpu/backend.ts:87-96`).
2. Nodes are **host-document `HTMLElement`s** passed to `addNode(element, rect)` (`types.ts:77`). They are packed onto 2048 px "pages" (`gpu/pages.ts`, `gpu/page.ts`), which are `drawable` children of the canvas.
3. Each frame (`backend.ts:383-432`):
   - the planner (`gpu/plan.ts`) picks the visible nodes that need pixels;
   - 1–8 pages per frame are made `drawable`, adapting to frame time;
   - `onpaint` calls `device.queue.drawElementImageToTexture` into a texture-array atlas (`gpu/raster.ts`, `gpu/atlas.ts`);
   - pages are parked again with `content-visibility: hidden`;
   - every visible node is drawn as an instanced quad (`gpu/renderer.ts`, `composite-shader.ts`).
4. LOD:
   - a 1/16 thumbnail of every node in a never-evicted atlas layer;
   - power-of-two raster scales up to 2× (`MAX_RASTER_SCALE = 2`);
   - above that, 512 px tiles of the visible part;
   - small nodes refresh at most every 250 ms.
5. Interactivity (`gpu/live.ts`):
   - only the node under the pointer, plus the focused node, plus nodes finishing a CSS transition, are registered with `canvas.updateElementGeometry(page, {canvasTransform})` and so hit-testable;
   - every other node has `pointer-events: none` (`backend.ts:118`);
   - nothing is live while the camera moves, and the live node is re-picked after a 120 ms settle.

### 2.2 Limitations that matter to us [source]

| Limitation | Where | Effect for us |
|---|---|---|
| Nodes are **main-document elements** | `addNode(element, rect)`; no iframe or shadow-DOM handling anywhere in `src/` (the only `iframe` mention is the focusable-tag list in `core/tab-order.ts:13`) | Running user code there means **no isolation**: CSS, globals, handlers and crashes are shared. That contradicts R4. |
| Change detection is a host `MutationObserver` | `src/gpu/backend.ts:460-486`, plus capture-phase `load` events (`:489`), `document.fonts` (`:497`) and `onpaint` `changedElements` honoured **only for held nodes** (`:440-451`) | Mutations inside an iframe document are invisible to the parent, so an animating iframe shows a stale snapshot unless it is the live node. |
| Hit testing is a linear scan | `nodeAt` in `src/core/base.ts:80-82` loops over every node; `getNodesIn` at `:112` likewise | Fine at hundreds of nodes; no spatial index. |
| **Nothing is ever unloaded** | Pages are parked with `content-visibility: hidden` ("keeps layout but skips paint") | All nodes stay mounted and executing. The README's "5,000 live React screens" are 5,000 mounted subtrees in one document. |
| Recording cost grows with drawables | README "Chrome 157 findings": "10,000 always-drawable nodes run at 22 fps even when idle" | Author's figure, **not reproduced**. |
| Cross-origin iframes | HTML-in-Canvas paints them blank [probe, §3.3] | Our objects would render as empty rectangles. |

### 2.3 Published numbers (author's, not reproduced)

Run on an M-series Mac, Chrome 157, 1600×900, DPR 1:
- 5,000 screens at 117 fps average (p95 9.2 ms), against 23 fps for plain DOM;
- 10,000 screens at 108 fps, against 9 fps;
- about 0.25 ms per `drawElementImageToTexture` call plus its pixels, and 250–550 calls per second in total;
- a crop "still rasterizes the whole source element".

**None of this was measured on Windows or by us.**

### 2.4 What to take (MIT, with attribution)

- Page batching to amortise the per-call cost of `drawElementImageToTexture`.
- Atlas and shelf packing (`atlas.ts`, `shelves.ts`) and power-of-two mips with tiles, if we ever draw snapshots on a GPU layer.
- An adaptive per-frame promotion budget. The same idea applies to our mount gate.
- Registering only the hovered node for hit testing. This matches our "one active object" model.
- `saveDomState` plus `moveBefore` for moving nodes without losing focus.
- The `createAgentView().describe()` JSON shape for an `inspect_object` tool ([06](06-agent-integration-research.md)).

**Verdict: study.** Do not adopt it as the engine or renderer.

---

## 3. HTML-in-Canvas — https://github.com/WICG/html-in-canvas

### 3.1 Shipping status

| Source | Status |
|---|---|
| Chrome blog "HTML-in-Canvas in Chrome 157" (2026-10-26) [doc] | "Chrome 157 marks the official stable release of the HTML-in-Canvas API." |
| chromestatus 5172548013916160 [doc] | Dev trial M138; origin trial M148–150; shipped M157 on desktop, Android and WebView. Firefox: "No signal". WebKit: "begun early implementation work". |
| Edge 157 release notes (2026-11-05) [doc] | Lists "HTML-in-canvas". WebView2 Runtime 157.0.4341.42 followed on 2026-11-06. WebView2 support is **unverified** (not named explicitly). |
| [probe] Chrome 158, this machine | Present: `content`, `requestPaint`, `drawElementImage`, `captureElementImage`, `updateElementGeometry`, `getElementImageDefaultSize`, `texElementSubImage2D`. `navigator.gpu` was **absent** in the automation instance, so `drawElementImageToTexture` was **not tested** here. |

**API churn in 2026** [doc, and gpucanvas `html-in-canvas.d.ts`]:
- Chrome 150 regrouped the WebGL and WebGPU arguments.
- Chrome 155 renamed `layoutsubtree` → `content="drawable"` (with a per-element `drawable` attribute), `copyElementImageToTexture` → **`drawElementImageToTexture`**, and `texElementImage2D` → `texElementSubImage2D`.
- Chrome 156 → 157 changed hit-testing semantics.

### 3.2 API (explainer IDL)

- `<canvas content="drawable">`: children are laid out. Each child to draw needs `drawable`.
- `canvas.onpaint` fires with `changedElements` when a child would draw differently. `requestPaint()` forces it.
- 2D: `ctx.drawElementImage(el, dx, dy[, dw, dh])`.
- WebGL: `texElementSubImage2D(...)`.
- WebGPU: `device.queue.drawElementImageToTexture({source…}, {texture…})`.
- `captureElementImage(el)` gives a transferable `ElementImage` for an `OffscreenCanvas` worker. [doc only]
- `updateElementGeometry(el, {canvasTransform, …})` makes a drawn element hit-testable at its drawn position. In 2D this is automatic; in WebGL and WebGPU you call it yourself.

### 3.3 What we tested [probe, Chrome 158, 2026-12-11]

| Test | Result |
|---|---|
| A plain `drawable` div | Drawn correctly |
| A `drawable` div containing a **same-origin `srcdoc` iframe** whose script toggles its background every 300 ms | **Drawn live.** The sampled pixel alternated red/green; `paint` fired with `changedElements: ["sameorigin"]`; `getImageData` worked (no taint). |
| A `drawable` div containing a **`sandbox="allow-scripts"` srcdoc iframe** (opaque origin, so cross-origin) | **Blank.** Only the wrapper's white background was painted; no iframe content. |
| A same-origin iframe drawn at half scale | `getElementTransform` returned `matrix(0.5,0,0,0.5,0,0)`, and `elementFromPoint` at the drawn position returned the iframe. Whether real mouse and keyboard input lands at the right *inner* coordinates is **unverified**. |

The probe tab was a background automation tab, throttled to about one rAF per second. That limited the paint rate, not the correctness of the results.

We did not test our actual layout (`http://<id>.obj.localhost:PORT/`), but it is cross-origin by construction, and the explainer excludes cross-origin content. Treat it as blank.

### 3.4 Known problems

- **WICG #189** (closed 2026-11-20): renderer memory grew by "frame size × capture rate until the tab is killed" when a drawable contained an animated `<canvas>`. It affected `drawElementImage` "on Chrome 157 stable … and inside a same-origin iframe". The fix is in Canary (crbug 587969368). **Which stable milestone has the fix is unconfirmed.** Agent-made objects often contain animated canvases. [doc]
- **WICG #131** (open): a `frame-ancestor-pixel-access` CSP opt-in that would let a cross-origin frame allow itself to be drawn. Figma supported it for "Code Layers". **Not implemented.** [doc] If it ships, it would change §1.2, so watch it.
- Read-back rendering also drops subpixel text AA, spelling markers, visited-link styles, autofill previews and IME popups. [doc]

### 3.5 Verdict

**Reject for objects; watch #131.** It cannot draw isolated objects. It could draw same-origin editor UI, but we have no reason to. If #131 ships, it might replace CDP capture for the paused state; re-evaluate then.

---

## 4. WebGPU (browser) versus wgpu (native)

| | Browser WebGPU | wgpu (https://github.com/gfx-rs/wgpu) |
|---|---|---|
| What it is | A W3C API. Chrome implements it with **Dawn**, not wgpu. [doc] | A Rust implementation of WebGPU semantics; the core of WebGPU in Firefox, Servo and Deno (README). [source @ `866211c`, v31.0.1, 2026-12-04] |
| Licence | — | MIT OR Apache-2.0 |
| Windows backends | Dawn on D3D12 (Chrome default; **unverified** on this machine's hybrid Intel UHD + RTX 4060 GPUs) | DX12 and Vulkan first class; GL best effort (README table) |
| Live DOM as a texture | Only through HTML-in-Canvas, and **same-origin only** (§3) | None. wgpu has no DOM. HTML must come from a separate engine (WebView2 or CEF) as a shared D3D texture. |
| Native texture import | None | `create_texture_from_hal` (`wgpu/src/api/device.rs:393`) and DX12 `texture_from_raw` (`wgpu-hal/src/dx12/device.rs:480`) can wrap an `ID3D12Resource` opened from a shared handle. [source] This is the hook a native "HTML texture in my scene" design needs. |
| Memory | Browser-managed, with sandbox limits | wgpu-core tracking, gpu-allocator, explicit `destroy` |
| What it would add for us | Nothing needed in v1. Possibly a far-zoom snapshot layer, if measured to be needed. | Only native interop, which only matters in Architecture C (GPUI shell). It does **not** produce HTML pixels. |

### Answer to the spec question: "Is WebGPU sufficient, or is direct WGPU necessary?"

**Browser WebGPU is sufficient, and direct wgpu is not necessary. For v1, neither is needed.**

1. The critical content is live HTML, and its pixels come from Chromium's own compositor in every architecture. In the native path that is WebView2 or CEF, which *is* Chromium (report B §0). wgpu cannot render HTML. It can only import a texture someone else rendered.
2. Our isolated objects cannot be turned into textures by page code at all (§1.2). So the only thing a page-level GPU renderer could draw is snapshot images, and the browser already draws those on the GPU.
3. If the 500 and 1,000 object tests show that thousands of `<img>` snapshots at far zoom are the bottleneck, the fix is a single **WebGPU, WebGL2 or Canvas 2D** layer that draws the snapshot atlas: GPUCanvas's atlas plus stackedlol's mips. That stays inside the browser. This is a contingency, not a plan.
4. wgpu becomes relevant only if the app goes native, and [08](08-architecture-comparison.md) rejects that: no measurable advantage for live HTML, Windows paths unverified even in Bezel, and Rule 4 ("Avoid unnecessary Rust").

---

## 5. Specular's shared-texture approach — https://github.com/lklyne/specular

| Field | Value |
|---|---|
| Licence | **PolyForm Shield 1.0.0**: source-available, forbids use in a competing product. **Study only.** |
| Commit | `bc5253f` (2026-09-28) [source] |
| Stack | Electron 43, Electron Forge with DMG and ZIP makers (Mac-first). Windows **unverified**. |
| Files | `src/main/runtime/page-host.ts`, `page-frame-rate.ts`, `page-texture-scale.ts`, `page-idle-policy.ts`, `src/preload/canvas-bg.ts`, `CanvasItemSurface.tsx:95` |

How it works [source]:
1. Each page is a **hidden `BrowserWindow`** with `webPreferences.offscreen: { useSharedTexture: true }` and `backgroundThrottling: false`.
2. Each `paint` event's GPU texture goes to the canvas renderer. There, Electron's `sharedTexture.setSharedTextureReceiver` yields a **`VideoFrame`**, which is drawn with `drawImage`.
3. **Frame-rate LOD** by on-screen scale: ≥0.44 → 60 fps, ≥0.25 → 30 fps, else 15 fps, with 10% hysteresis. Texture resolution is graded the same way.
4. A source comment says "halving raster resolution moved GPU CPU by ~1%; frame count moves it linearly". That is the author's claim, **not verified**.
5. Input is synthesised into the page over CDP. Pages are CPU-throttled when the app loses focus.

What it shows:
- This is the real "live HTML as a GPU texture, composited by our own canvas" path, and it works for **cross-origin** content because the capture happens outside the page.
- **Cost:** one renderer (a full hidden window) per page, a frame stream per page, and CDP input forwarding.
- It needs Electron, so it does not fit a plain Chrome tab.

**Where it could matter later:** if we move to Electron and need *one* heavy object to stay smooth while zoomed and transformed. It is not a model for 100–200 objects. **Verdict: study.**

---

## 6. Other ways to get pixels of an object

From report A §3 and report E §3. These feed the **paused** and **unloaded** states.

| Technique | Live JS? | Works for cross-origin objects | Where it runs | Verdict |
|---|---|---|---|---|
| CDP `Page.captureScreenshot` (with `clip`) from a separate headless Chromium (Playwright or raw CDP) | Snapshot | Yes: it loads the object URL directly | Server-side | **Reuse** for unloaded objects that were never live, and for stale snapshots |
| CDP capture plus freeze of a single cross-origin iframe in the user's Chrome (Onlook-style `Animation.setPlaybackRate 0` + `Debugger.pause` on the OOPIF target) | Frozen in place | Yes, in principle: OOPIFs appear as separate CDP targets [measured] | Our Node server, attached to the editor's Chrome | **Pending spike, see 05.** Not assumed to work. |
| Electron `webContents.capturePage` / offscreen `paint` | Snapshot / stream | Yes | Electron only | Only if we move to Electron |
| WebView2 `CapturePreview` | Snapshot | Yes | Native host only | Reject (no native host) |
| In-object helper: the injected stub draws the object with snapdom or html-to-image and posts it back (make-real pattern) | Snapshot | Yes, because it runs *inside* the object | Object's renderer | Fallback only; approximate fidelity; WebGL without `preserveDrawingBuffer` comes out blank (**unverified**, standard canvas behaviour) |
| snapdom / html-to-image run from the editor | Snapshot | **No**: "Cross-origin iframes use placeholders" (snapdom README) [doc] | Editor main thread | Reject |
| HTML-in-Canvas | Live | **No** (blank) [probe] | Editor | Reject for objects |

---

## 7. Verdict

| Item | Verdict | Reason |
|---|---|---|
| Browser compositor (CSS transform world layer + OOPIFs + `<img>` snapshots) | **Use** | Already GPU-composited; the only way to show isolated objects live; zero renderer code |
| GPUCanvas 0.7.0 | **Study** | Main-document nodes, `MutationObserver` cannot see iframes, linear hit test, never unloads, one author |
| HTML-in-Canvas (Chrome 157+) | **Reject for objects; watch WICG #131** | Cross-origin iframes draw blank [probe]; memory leak #189; three API renames in 2026 |
| Custom WebGPU renderer | **Reject for v1**; contingency for a far-zoom snapshot atlas if measured | It could only draw snapshot images the browser already draws |
| wgpu | **Reject** | No HTML; only useful for native texture interop (Architecture C) |
| Specular shared texture (Electron OSR) | **Study** | Works cross-origin but costs one hidden window per page; Electron only; PolyForm Shield |
| CDP screenshot service | **Reuse** | Exact pixels for unloaded objects |
| Per-iframe CDP freeze and capture in plain Chrome | **Pending spike, see 05** | Decides how the paused state is built |
