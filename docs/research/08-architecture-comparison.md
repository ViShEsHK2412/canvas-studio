# 08 · Architecture comparison

This document compares the four architectures of spec §6 against **exactly** the spec's comparison criteria, and recommends one. The evidence is in [03](03-canvas-engine-comparison.md) (canvas engines), [04](04-gpu-rendering-research.md) (GPU rendering), [05](05-html-runtime-research.md) (object runtime), [06](06-agent-integration-research.md) (agent integration) and [07](07-windows-compatibility.md) (Windows and measurements). It is summarised here, not repeated.

Labels: **[measured]** = run on this machine (Windows 11, Chrome 158). **[probe]** = small in-browser test on this machine. **[source]** = read in a cloned repo. **[doc]** = official documentation. **unverified** = not checked. **Scores are judgement**, based on the labelled evidence. They are not benchmarks.

---

## TL;DR

**Architecture D wins:**
- a browser app with a DOM camera;
- one cross-origin iframe per object;
- snapshot LOD;
- a local Node server;
- shown in a Chrome `--app` window.

It scores **82 of 90**. B scores 64, A 60 and C 44 (§3).

- **A (GPUCanvas)** fails the core constraint. GPUCanvas draws main-document elements, so objects either share the editor's realm (no isolation) or are cross-origin iframes it paints **blank** [probe].
- **B (custom WebGPU renderer)** has the same problem one level down: page code cannot texture an isolated object. Its renderer could only draw snapshot images, which the browser already draws on the GPU.
- **C (GPUI + wgpu + WebView2)** rebuilds what a browser tab already does: capture, input forwarding and per-object WebViews. It does so on a Windows path that even its best example (Bezel) has never run.
- **D** uses only shipped browser behaviour that we measured on this machine:
  - all objects share **one** renderer process, separate from the editor;
  - offscreen objects drop to **rAF 0/s, timers about 1/s**;
  - same-origin alternatives are never throttled.

One part of D is still open: how the **paused** state freezes an object's JS in plain Chrome. **Pending spike, see 05.**

---

## 1. The four architectures

| | A — React + GPUCanvas + WebGPU | B — React + custom WebGPU renderer | C — GPUI + wgpu + browser runtime | D — Browser app + DOM camera + isolated iframes + snapshot LOD + local Node server |
|---|---|---|---|---|
| App shell | Browser | Browser | Native Rust window (GPUI) | Chrome `--app` window (Electron only if needed) |
| Canvas | GPUCanvas: HTML-in-Canvas pages → WebGPU atlas → instanced quads | Our WebGPU scene; DOM iframes for live objects layered over or under it | GPUI scene (D3D11 on Windows); wgpu for custom drawing | One CSS-transformed world layer (`packages/geometry` camera), composited by Chrome |
| Where object JS runs | Host document (GPUCanvas nodes are main-document elements) | Iframes | One WebView2 (or CEF) per live object | Cross-origin iframe per object at `http://<id>.obj.localhost:PORT/`, served by the Node server |
| How live pixels reach the screen | `drawElementImageToTexture` (same-origin only) | Browser composites iframes; our renderer draws everything else | WebView2 visual hosting → Windows Graphics Capture → shared D3D texture → GPUI atlas (needs a GPUI fork, as Bezel does) | Browser composites the OOPIFs natively |
| Far zoom | GPU thumbnails of *live, mounted* DOM | Snapshot textures in our atlas | Thumbnails (Cydonia: `WebView::snapshot`) | `<img>` snapshots; iframes removed |
| Object states | All mounted, all executing | Ours to build | Ours to build | **live** (16–30, mount 1 per 150 ms, 5 s grace, LRU) / **paused** (PNG + frozen JS, pending spike) / **unloaded** (PNG only) |
| Editor | CodeMirror 6 | CodeMirror 6 | Native editor or a WebView hosting CodeMirror | CodeMirror 6 |
| Agent | MCP server in Node | MCP server in Node | MCP server in Rust (Cydonia's is Axum, Streamable HTTP) | MCP over Streamable HTTP from the Node server |

Architecture D is spec §6's "other existing solutions" slot. It is assembled from existing parts:
- Design Studio's live budget;
- Onlook v2's pause-and-snapshot idea and artifact model;
- tldraw's `moveBefore` parking lot;
- Cydonia's "agent writes files, the tool returns the path" MCP shape;
- our own camera.

Forking a whole product (Onlook v2, Cydonia, Paper) is covered in §4.

---

## 2. The evidence that decides it

| # | Finding | Label | Where |
|---|---|---|---|
| E1 | HTML-in-Canvas draws a same-origin iframe live, but a `sandbox="allow-scripts"` (opaque-origin) iframe **blank**. The explainer excludes all cross-origin embedded content. | [probe] + [doc] | [04 §3.3](04-gpu-rendering-research.md) |
| E2 | GPUCanvas nodes are main-document elements. Its change detection is a host `MutationObserver` (`src/gpu/backend.ts:460`) that cannot see into iframes. Hit testing is linear (`src/core/base.ts:80`). Nodes are never unloaded. v0.7.0, one author, "API can still change". | [source] @ `ebca0cd` | [04 §2](04-gpu-rendering-research.md) |
| E3 | Objects at `o<k>.objs.localhost` from a `localhost` page: 20 OOPIFs, renderer count flat at 8, largest renderer 24 → 75 MB. One shared process. | [measured] 2026-12-12 | [07 §4.2](07-windows-compatibility.md) |
| E4 | One site per object (`o<k>.localhost`): 8 → 17 → 32 renderers, 645 MB of renderers at n=20 | [measured] | [07 §4.2](07-windows-compatibility.md) |
| E5 | Cross-origin frames offscreen, `display:none`, `content-visibility:hidden` or 0×0: rAF 0/s, timers about 1/s. Same-origin: never throttled. `visibility:hidden`: not throttled. | [measured] headless | [07 §4.3](07-windows-compatibility.md) |
| E6 | Upstream GPUI has no WebView embedding on Windows. Bezel's Windows WebView2 capture path "ha[s] not run". Cydonia itself shows one live WebView (the hovered artboard) plus thumbnails. | [source] | Report B §2–3; [02](02-existing-project-analysis.md) |
| E7 | Microsoft: "Each WebView2 control creates its own set of processes … resource usage generally grows". Visual hosting means the app routes all input itself. | [doc] | [07 §2](07-windows-compatibility.md) |
| E8 | No canvas engine does live-near / snapshot-far with a budget | [source] | [03 §3](03-canvas-engine-comparison.md) |
| E9 | wgpu adds native texture import (`create_texture_from_hal`), but cannot render HTML | [source] @ `866211c` | [04 §4](04-gpu-rendering-research.md) |
| E10 | `*.localhost` resolves to loopback inside Chrome only, not through the Windows resolver or Node | [measured] | [07 §3](07-windows-compatibility.md) |
| E11 | Per-iframe CDP freeze and capture in plain Chrome | **pending spike, see 05** | [05](05-html-runtime-research.md) |

---

## 3. Scoring against the spec's criteria

**Scale:** each criterion is scored 0–3.
- 0: fails.
- 1: possible only with major work or unverified pieces.
- 2: works, with a known gap.
- 3: works, with evidence.

**Weights:** Critical ×3, High ×2, Medium ×1. "Unnecessary complexity" is a **negative factor**: it is scored 0 (none) to 3 (a lot) and **subtracted** ×2. The maximum total is 90.

| Requirement | Importance | A — GPUCanvas | B — custom WebGPU | C — GPUI + wgpu | D — browser + isolated iframes + snapshot LOD |
|---|---|---|---|---|---|
| Actual HTML/CSS/JS elements | Critical | **2.** Real DOM, but in the host document. Iframes inside nodes: same-origin draws, cross-origin draws blank (E1, E2). | **3.** Live objects are real iframes. | **3.** WebView2 is Chromium. | **3.** Real files served from a real origin; relative imports, DevTools sources. |
| Interactive elements | Critical | **2.** One live node at a time, re-picked after a 120 ms settle; nothing live while the camera moves; input into drawn iframes **unverified** [source, probe] | **2.** Real iframes, but two layers (GPU scene and DOM) must stay in sync for stacking and clipping | **1.** Every pointer, key, focus and IME event forwarded through inverse transforms. Bezel: IME caret and popups "remain unverified" (E6). | **3.** Native browser routing into the active iframe; others `pointer-events:none` [source: tldraw, Excalidraw pattern]. Wheel relay from inside an object is an assumption ([05](05-html-runtime-research.md)). |
| Direct code editing | Critical | **3.** CodeMirror 6 in React | **3.** Same | **1.** No HTML editor in GPUI. Needs a native editor or another WebView. | **3.** CodeMirror 6; CSS hot-swap over a MessageChannel; HTML/JS reload |
| Infinite canvas | Critical | **3.** Built in | **2.** Ours to write | **2.** Bezel canvas exists, on a single-maintainer GPUI fork | **3.** Existing tested camera (`camera.ts`, `wheel.ts`) |
| Pan and zoom | Critical | **2.** Author reports 108–117 fps at 5–10k nodes on a Mac; **not on Windows, not by us** | **2.** Unknown until built | **2.** GPUI is fast; capture path unmeasured | **2.** Compositor transform plus the `will-change` toggle. **Pan fps with 16–30 live objects not yet measured.** |
| Agent integration | Critical | **3.** Node MCP server; GPUCanvas's agent view is in-page only | **3.** Node MCP server | **2.** Rust MCP (Cydonia has one) | **3.** Node server owns the files and MCP over Streamable HTTP; tool shapes from Onlook and Cydonia ([06](06-agent-integration-research.md)) |
| Windows support | Critical | **2.** Needs Chrome 157+ HTML-in-Canvas and WebGPU; WebGPU on this machine **unverified**; three API renames in 2026 | **2.** WebGPU on this hybrid-GPU laptop **unverified** | **1.** No Windows WebView embedding upstream; Bezel's Windows path never run (E6) | **3.** Every behaviour relied on measured in Chrome 158 here (E3, E5, E10) |
| Easy integration | High | **1.** Fights our isolation model; would need forking | **1.** A renderer, atlas and geometry sync to write | **0.** GPUI fork, D3D/WinRT interop, capture, fences | **3.** Plain DOM and an HTTP server; parts already exist in the repo |
| Performance | High | **2.** Fast compositing, but every node stays mounted and executing; "10,000 always-drawable nodes … 22 fps even when idle" (author) | **2.** Unknown; snapshot atlas only helps at thousands of objects | **1.** One WebView2 per live object plus a capture stream each (E7) | **2.** One shared process (E3); Chrome throttles offscreen objects (E5); about 2.5 MB per extra object in that process for the test object. Headed GPU cost and pan fps **unmeasured**. |
| Object isolation | High | **0.** Same realm as the editor (E2) | **3.** Cross-origin iframes (but then the renderer cannot draw them, E1) | **3.** Separate WebView2s | **3.** Cross-origin per object; sibling objects are cross-origin too |
| Local persistence | High | **3.** Node server and files | **3.** Same | **3.** Rust and files | **3.** Real folders `objects/<id>/`, file watcher, revision check |
| Maintenance | Medium | **1.** Four-week-old single-author dependency; HTML-in-Canvas churn | **1.** Our own renderer plus API churn | **0.** Pre-1.0 GPUI fork, Windows interop | **2.** Only stable browser features; our own code stays small |
| Unnecessary complexity | Negative | **2** | **3** | **3** | **1** |
| **Weighted total** (max 90) | | **60** | **64** | **44** | **82** |

How the totals are made:

| | Critical sum ×3 | High sum ×2 | Medium ×1 | Complexity ×(−2) | Total |
|---|---|---|---|---|---|
| A | 17 × 3 = 51 | 6 × 2 = 12 | 1 | −4 | **60** |
| B | 17 × 3 = 51 | 9 × 2 = 18 | 1 | −6 | **64** |
| C | 12 × 3 = 36 | 7 × 2 = 14 | 0 | −6 | **44** |
| D | 20 × 3 = 60 | 11 × 2 = 22 | 2 | −2 | **82** |

The ranking does not depend on the weights. D scores at least as high as every other architecture on every criterion, and lowest on complexity.

---

## 4. Why not the others

### A — React + GPUCanvas + WebGPU

- GPUCanvas assumes content lives in the host document. That gives **no JS isolation** (R4), and changes inside iframes are invisible to its `MutationObserver`.
- Putting objects in cross-origin iframes to isolate them makes them **blank** in HTML-in-Canvas (E1).
- It never unloads a node, so "100 objects" means 100 mounted, executing documents.
- It is a four-week-old, single-author 0.x library on an API that was renamed three times in 2026.
- **What we keep:** the ideas listed in [04 §2.4](04-gpu-rendering-research.md).

### B — React + custom WebGPU renderer

- **Is writing a custom renderer justified? No, not for v1.** Live isolated objects can only be shown by the browser compositor (E1, [04 §1.2](04-gpu-rendering-research.md)). The renderer would therefore only draw snapshot images and overlays, which the browser already composites on the GPU.
- It adds a second layer that must stay in sync with the DOM layer (stacking, clipping, hit testing).
- **Contingency:** if the spec's 500 and 1,000 object tests show `<img>` snapshots are the bottleneck at far zoom, add *one* WebGPU, WebGL2 or Canvas 2D layer that draws a snapshot atlas (GPUCanvas atlas plus stackedlol mips). That stays inside D.

### C — GPUI + wgpu + browser runtime

- A native canvas has to host Chromium anyway (WebView2 or CEF). It then has to either:
  - accept airspace: child HWNDs float above the scene, with no transform or clipping (wry/Tauri); or
  - capture each WebView to a shared texture and forward all input itself (Bezel).
- A browser tab does both natively for iframes (report B §0).
- Cost per live object: a WebView2 (E7) plus a capture session. Windows status: unverified even in the most advanced implementation (E6).
- Rule 4 ("Avoid unnecessary Rust") applies: no measurable advantage was found for live HTML.
- **Revisit only if** both are measured: the browser *chrome* (not the objects) is the bottleneck, and upstream GPUI gains a Windows texture-import path.

### Forking an existing product instead

| Product | Why not as the foundation | What we take |
|---|---|---|
| **Onlook v2** (Apache-2.0, Electron 43 + React Flow + CodeMirror + MCP) | About 2,400 files in `apps/studio/src`; Bun toolchain (we are npm-only); built around a user's repo plus dev server, not many tiny objects; telemetry; Electron by default [source] | Artifact model, CSP/protocol hardening, frame pause pipeline (CDP `Debugger.pause` + `Animation.setPlaybackRate 0`), preview cache, MCP tool shapes and localhost hardening ([02](02-existing-project-analysis.md)) |
| **Cydonia / Bezel** (MIT, Rust/GPUI fork) | Architecture C; Windows path not run | JSON Canvas model, "agent writes files" MCP shape, snapshot-plus-one-live strategy |
| **Paper / paper-mirror** | paper-mirror is a single-frame viewer, not a canvas [source]; Paper is closed | Comment-pin UX for the next milestone |
| **Design Studio** (MIT) | Excalidraw-based, same-origin views, pnpm | `liveViews.ts` budget |

---

## 5. Risks in D and what is still unmeasured

| Risk | Status | Mitigation |
|---|---|---|
| The **paused** state needs per-iframe JS freeze and capture in plain Chrome | **Pending spike, see 05** | Decided by the spike. Contingencies are listed in 05 and are not assumed here. |
| Pan smoothness with 16–30 live cross-origin objects on screen | Not measured (headed run crashed, [07 §4.1](07-windows-compatibility.md)) | Measure headed on this machine; lower the live budget if needed. The budget is a constant. |
| GPU-process memory with 30 live animated objects | Not measured | Same headed run |
| Mount latency for a new live object | Not measured. Some rows showed objects not reporting within 6 s ([07 §4.2](07-windows-compatibility.md)). | The mount gate (one per 150 ms) already spreads cost; measure time to first paint |
| `Node.moveBefore` preserving an out-of-process iframe | unverified ([03 §4.1](03-canvas-engine-comparison.md)) | Test first when the lifecycle is built; fall back to never reparenting live iframes |
| Wheel and pinch over a live object | Assumption: a stub relays ctrl+wheel by postMessage ([05](05-html-runtime-research.md)) | Only one object is interactive at a time; Esc returns focus to the canvas |
| `*.localhost` from Node goes to the network | Measured ([07 §3](07-windows-compatibility.md)) | Server-side code always uses `127.0.0.1` plus a `Host` header; bind to loopback only |
| CRLF silently converted by CodeMirror on save | [doc], untested ([07 §6.2](07-windows-compatibility.md)) | Preserve each file's separator |

---

## 6. Verdict

| Architecture | Score (max 90) | Verdict | One-line reason |
|---|---|---|---|
| A — React + GPUCanvas + WebGPU | 60 | **Reject** | No isolation, or blank isolated objects; never unloads; young single-author dependency |
| B — React + custom WebGPU renderer | 64 | **Reject for v1** (contingency for a far-zoom snapshot atlas) | Cannot draw isolated objects; would only redraw snapshots the browser already composites |
| C — GPUI + wgpu + browser runtime | 44 | **Reject** | Rebuilds browser composition and input routing natively; Windows path unverified; Rule 4 |
| **D — Browser app + DOM camera + cross-origin iframe per object + snapshot LOD (live / paused / unloaded) + local Node server, in a Chrome `--app` window** | **82** | **Recommend** | Real, isolated, interactive objects on shipped browser behaviour, measured on this machine; smallest amount of new code. One open item: the paused-state mechanism (pending spike, see 05). |
