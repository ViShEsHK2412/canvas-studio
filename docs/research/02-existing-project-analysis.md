# 02 · Existing project analysis

Every project named in spec §3, plus the relevant ones found while researching, with the per-project fields that spec §7 requires. Detail that belongs to one topic lives in that topic's document, and this one links to it:

- canvas engines → [03](03-canvas-engine-comparison.md)
- GPU and HTML-in-Canvas → [04](04-gpu-rendering-research.md)
- object runtime → [05](05-html-runtime-research.md)
- agent integration → [06](06-agent-integration-research.md)

Labels: **[source]** = read in a shallow clone at the commit named (2026-12-11/12). **[doc]** = the project's own docs or README. **[probe]** / **[measured]** = run on this machine. **[3p]** = third-party write-up. **unverified** = not checked. Star counts come from the GitHub API, which rate-limited us partway; missing counts are unverified.

Each project gets one table. The rows map to the §7 fields:
- **Identity**: URL, licence, language, framework.
- **Activity**: release activity and maintenance status.
- **Architecture**.
- **Files / APIs**: important source files and relevant APIs.
- **Reusable**: reusable components.
- **Deps**: dependencies.
- **Windows**.
- **Limits**: limitations.
- **Integration**: integration complexity.
- **Verdict**: reuse, study or reject.

---

## TL;DR

- **No project is a foundation we can adopt.** The closest match is Onlook v2 (Apache-2.0, Electron). It is too large and too tied to "your repo plus a dev server". Cydonia/Bezel is the closest native example, but its Windows path has never run. GPUCanvas cannot draw or see into isolated iframes. Paper, Pencil, Lunagraph and Twombly are closed.
- **Three things we lift as code** (licence permitting):
  - Design Studio `liveViews.ts` (MIT);
  - Onlook's preview cache, object-protocol path rules and manifest salvage (Apache-2.0);
  - Twombly's Stop-hook `hook.mjs` (MIT plugin repo), later, for pins.
- **Everything else is ideas only:**
  - Canvi's history model and stackedlol's thumbnail mips (no licence);
  - Specular (PolyForm Shield);
  - make-real (AGPL);
  - Paper, Pencil, Lunagraph and Twombly's tool vocabulary (closed).
- **The 2026 crop of small "agent writes HTML → local canvas" clones** (Quilt, easel, draugh, irsim, straye, chort and others) confirms the loop is right. None combines folder-per-object, a code editor beside the object, live budgeted iframes, MCP and a permissive licence. Quilt (Apache-2.0) and nemodleo/easel (MIT) are worth a code read before implementation.

---

## 1. Primary canvas and rendering projects (spec §3.1)

### 1.1 GPUCanvas

| Field | Value |
|---|---|
| Identity | https://github.com/berkantay/gpucanvas · MIT · TypeScript · vanilla DOM core, optional React binding |
| Activity | v0.7.0, `ebca0cd` (2026-11-30). 77 commits and 15 npm versions in 18 days. One main author. "API can still change." [source] |
| Architecture | Main-document elements packed onto pages inside `<canvas content="drawable">`, rasterised with HTML-in-Canvas into a WebGPU atlas, drawn as instanced quads. LOD mips and tiles; one live (hit-testable) node at a time. |
| Files / APIs | `src/gpu/backend.ts` (`MutationObserver` at :460), `src/core/base.ts` (linear `nodeAt` at :80), `src/gpu/{live,plan,pages,atlas,raster}.ts`, `src/features/agent.ts`. `createGpuCanvas`, `addNode`, `createAgentView().describe()` |
| Reusable | Atlas, planner and live-node ideas; agent-view JSON shape (MIT) |
| Deps | None at runtime; Chrome/Edge 157+ with WebGPU |
| Windows | Nothing specific. All published benchmarks are from a Mac. |
| Limits | No isolation; cannot see changes inside iframes; cross-origin iframes draw blank [probe]; never unloads nodes |
| Integration | High; fights our runtime model |
| Verdict | **Study.** Depth: [04 §2](04-gpu-rendering-research.md), [03 §2.5](03-canvas-engine-comparison.md) |

### 1.2 WGPU

| Field | Value |
|---|---|
| Identity | https://github.com/gfx-rs/wgpu · MIT OR Apache-2.0 · Rust · native WebGPU implementation |
| Activity | v31.0.1 (2026-12-04), `866211c`. About 18.8k stars, daily pushes. Healthy. [source] |
| Architecture | wgpu-core plus wgpu-hal backends: DX12 and Vulkan first class on Windows, GL best effort. The core of WebGPU in Firefox, Servo and Deno; Chrome uses Dawn instead. |
| Files / APIs | `wgpu/src/api/device.rs:393` `create_texture_from_hal`; `wgpu-hal/src/dx12/device.rs:480` `texture_from_raw` (wrap a shared D3D12 resource) |
| Reusable | Nothing for a browser app |
| Deps | Rust toolchain; MSVC on Windows |
| Windows | First class |
| Limits | **Renders no HTML.** Live HTML must come from WebView2 or CEF as a shared texture. |
| Integration | Medium for rendering, high for HTML interop (shared handles, fences, device loss) |
| Verdict | **Reject.** It adds only native texture import, which only Architecture C would need. [04 §4](04-gpu-rendering-research.md) |

### 1.3 GPUI

| Field | Value |
|---|---|
| Identity | https://github.com/zed-industries/gpui (moved out of the zed monorepo) · Apache-2.0 · Rust · retained-mode native UI |
| Activity | Workspace 0.3.0, `0e797d0` (2026-12-11). About 5k stars. Pre-1.0: "releases can include breaking API changes". Very active. |
| Architecture | `Entity<T>` state plus `cx.notify()`. `Element` trait (`request_layout`/`prepaint`/`paint`). On Windows the renderer is **Direct3D 11** via DirectComposition (`gpui_platform_windows` default feature `d3d11`), not wgpu. wgpu is used on Linux and the web. |
| Files / APIs | `crates/gpui/src/elements/canvas.rs` (`canvas(prepaint, paint)`); `crates/gpui/src/window/native_view.rs` ("Only macOS shows native views so far"); `platform.rs:1363` `attach_native_view` → `None` by default; D3D11 `draw_surfaces` is a no-op (`directx_renderer.rs:966`) |
| Reusable | None for us |
| Deps | Rust, MSVC, its own crates |
| Windows | First-class platform crate (Zed ships on it), **but no WebView or native view embedding on Windows** |
| Limits | Cannot show HTML. Embedding WebView2 means a child HWND on top (airspace) or a fork with texture import. |
| Integration | Very high |
| Verdict | **Reject** as the foundation. Report B §2; [08 §4](08-architecture-comparison.md) |

### 1.4 Cydonia + Bezel

| Field | Value |
|---|---|
| Identity | https://github.com/crabtalk/cydonia · https://github.com/crabtalk/bezel · MIT · Rust · **`bezel-gpui`, a GPUI fork** (crabtalk/zed) |
| Activity | Bezel 0.2.37 `1a11840`, Cydonia `5dd1998` (both 2026-12-10). Created 2026-08-15. 216 and 327 stars. Essentially one author. About 70 changelog entries in 4 months: "expect changes". |
| Architecture | Bezel canvas (about 10k lines): a **JSON Canvas 1.0** document (`src/model.rs`), open node `type`, `Kind` closures for custom content, undo as inverse `Change` batches (`src/document.rs`). HTML artboards are WebView2 in **visual hosting**: `ContainerVisual` → Windows Graphics Capture → three shared D3D11 textures + fence → imported into the GPUI atlas (fork-only `external_image.rs`). Input is forwarded with `SendMouseInput` through inverse transforms. Off-screen pages are parked. Cydonia shows **thumbnails for every artboard and one live WebView for the hovered one**. |
| Files / APIs | `crates/canvas/src/{model,kind,edit,document,tool}.rs`; `crates/browser/src/page/windows/{mod,capture,input}.rs`; `crates/browser/design/canvas-surface.md`; Cydonia `crates/gui/src/view/design/{surface,preview}.rs`, `crates/mcp/src/tools/design.rs`, `crates/artifact/src/design/mod.rs` |
| Reusable | Ideas: JSON-Canvas-style open node model; the MCP shape `design_add_artboard` returning "the index.html path — write the artboard there"; snapshot-plus-one-live; canvas vs page input modes; logical page viewport independent of zoom |
| Deps | bezel-gpui fork, webview2-com, windows-rs, Axum (MCP), `notify` |
| Windows | **Windows path not run.** "Windows compilation and runtime checks are user-owned and have not run." IME caret and popup placement under transforms are unverified. |
| Limits | Fork dependency; one live WebView per hovered artboard; artboards on a row/column grid rather than free x/y |
| Integration | Very high as code |
| Verdict | **Study** (strongly; the closest native prior art). **Reject** as a dependency. Report B §3 |

### 1.5 HTML-in-Canvas

| Field | Value |
|---|---|
| Identity | https://github.com/WICG/html-in-canvas · W3C/WICG explainer · browser API |
| Activity | Explainer `dc97a59` (2026-12-03). **Shipped in Chrome 157 stable** (blog 2026-10-26); Edge 157 too. Renamed three times in 2026 (`content="drawable"`, `drawElementImage`, `drawElementImageToTexture`). |
| Architecture | Children of `<canvas content="drawable">` are laid out and can be drawn into 2D, WebGL or WebGPU; `onpaint` fires with `changedElements`; `updateElementGeometry` makes them hit-testable where drawn |
| Files / APIs | Explainer README §IDL; WICG #131 (cross-origin opt-in, open), #189 (memory leak, fix in Canary only) |
| Reusable | Not for objects |
| Deps | Chrome/Edge 157+ |
| Windows | Present in Chrome 158 here [probe]; `drawElementImageToTexture` untested (no `navigator.gpu` in the automation instance) |
| Limits | **Cross-origin and opaque-origin iframes draw blank** [probe]; memory leak with animated canvases; one engine only |
| Integration | Low to try, but useless for isolated objects |
| Verdict | **Reject for objects; watch #131.** [04 §3](04-gpu-rendering-research.md) |

---

## 2. Agent-first design and canvas projects (spec §3.2)

### 2.1 Paper (paper.design)

| Field | Value |
|---|---|
| Identity | https://paper.design · https://github.com/paper-design · app and MCP server **closed**. `agent-plugins` manifests say MIT (no LICENSE file); `shaders` Apache-2.0 |
| Activity | `agent-plugins` `e4635c6` (2026-11-10), `shaders` `0b37965` (v0.0.84). Commercial, active. |
| Architecture | HTML/CSS parsed into Paper's own node tree. MCP over stdio (`~/.paper/bin/paper mcp`, a bridge to the running app), legacy HTTP at `127.0.0.1:29979/mcp`, remote `mcp.paper.design` |
| Files / APIs | Tools: `get_basic_info` ("call this first"), `get_tree_summary`, `get_jsx`, `get_computed_styles`, `write_html{targetNodeId, mode}`, `update_styles{nodeIds}`, `get_screenshot`, `finish_working_on_nodes` [source test cases, 3p] |
| Reusable | Tool vocabulary; "edit by id, finish signal"; plugin packaging per harness; `@paper-design/shaders` as an optional library *inside* objects |
| Deps | — |
| Windows | Paper Desktop runs on Windows; `.mcpb` lists `win32` |
| Limits | Closed; proprietary node model, not source files |
| Integration | n/a |
| Verdict | **Study.** [06 §3](06-agent-integration-research.md) |

### 2.2 Onlook

| Field | Value |
|---|---|
| Identity | https://github.com/onlook-dev/onlook · **Apache-2.0** (Copyright 2024 On Off, Inc.) · TypeScript · **Electron 43**, React 19, React Flow 12, Zustand, CodeMirror 6, Claude Agent SDK, MCP SDK 1.32 |
| Activity | `056dd93` (2026-12-11); v2.0.2 (2026-11-19); about 28k stars; YC-backed, very active |
| Architecture | v2 is a desktop rewrite. Frames are Electron `<webview>`s behind a transparent shield on a React Flow canvas. **Artifacts** are one HTML doc + `manifest.json` + files per id on a sandboxed custom scheme with strict CSP. Frame idle pipeline: capture PNG → CDP `Animation.setPlaybackRate 0` + `Debugger.pause` → show PNG; wake reverses. Offscreen preview renderer with a bounded PNG cache. Localhost MCP (about 40 tools). |
| Files / APIs | `apps/studio/src/main/artifacts/{protocol,session,manifest,store,preview-cache,preview-disk,render-queue,offscreen}.ts`, `main/frames/{activity,picture,sharing}.ts`, `main/mcp/{server,tools}.ts`. `writeFiles(id, bundle, expectedUpdatedAt)` CAS. |
| Reusable | See §5: `preview-cache.ts`, `preview-disk.ts`, `protocol.ts` path rules, `manifest.ts` salvage, the `activity.ts` state machine (pure part) |
| Deps | Electron, Bun + Turborepo, node-pty, parse5, PostHog |
| Windows | Ships a Windows x64 build; Windows branches in code [source] |
| Limits | About 2,400 files in `apps/studio/src`; Bun (we are npm-only); built around a repo plus dev server; CDP freeze needs Electron's `webContents.debugger` (whether plain Chrome can do it: **pending spike, see 05**) |
| Integration | Medium for cherry-picked files; very high to fork |
| Verdict | **Reuse selected files, study deeply.** Report D §1; [06](06-agent-integration-research.md) |

### 2.3 FigCraft

| Field | Value |
|---|---|
| Identity | https://github.com/storytold/figcraft · MIT OR Apache-2.0 (brand assets excepted) · Rust · egui + tiny-skia vector editor |
| Activity | v0.20.0 `5c28fb7` (2026-12-11); active |
| Architecture | A Rust vector design app with a hand-written stdio MCP (protocol 2025-06-18). Typed core tools plus a `list_commands`/`run_command`/`batch` long tail. |
| Files / APIs | `crates/mcp/src/{server,tools,backend,headless}.rs`, `docs/mcp.md` (3,513 lines). `inspect_document{outline}`, `set_properties{ids}`, `screenshot{maxSize ≤ 1600}`, `batch` (one undo step, `$ref`), `wait_for_changes{after, timeoutMs ≤ 25 s}`, `agent_folders` |
| Reusable | Patterns: atomic `batch`, confined read/write roots, `wait_for_changes` long poll, 1600 px screenshot cap |
| Deps | Rust crates |
| Windows | Desktop build; `docs/mcp.md` covers Windows path confinement |
| Limits | Vector renderer, not an HTML runtime |
| Integration | n/a |
| Verdict | **Study.** [06 §3](06-agent-integration-research.md) |

### 2.4 Twombly

| Field | Value |
|---|---|
| Identity | https://twombly.app · npm `twombly` · CLI/app **proprietary** ("may not … reverse engineer"); plugin repo https://github.com/materic-inc/plugins **MIT** (Copyright 2026 Materic, Inc.) |
| Activity | npm 0.5.9 (2026-11-25), 31 versions since 2026-11-05; plugins `df62206` |
| Architecture | "A frame is a folder of static files." CLI and MCP: `add` (atomic multi-frame), `update` in place (keeps comments and position), `context` (what the person is looking at), `comments`, `done`. A Stop hook with `asyncRewake` long-polls `localhost:4747/hook` so a canvas comment wakes the session. Cloud-first canvases. |
| Files / APIs | Plugin: `twombly/hooks/claude.json` (38 lines), `twombly/hooks/hook.mjs` (110 lines, Node built-ins only), `skills/twombly/SKILL.md` |
| Reusable | **`hook.mjs` + `claude.json` (MIT)** for pins later; ideas: update-by-id, screenshot path returned from `add`, "the view is the person's" |
| Deps | CLI: `ws`, `playwright-core` |
| Windows | Hook handles a missing `getuid` (its ownership checks become no-ops); CLI otherwise unverified |
| Limits | Proprietary, cloud-first, static frames with no editor beside them; we did not read whether its frames run JS |
| Integration | Low (hook only) |
| Verdict | **Study (highest value for agent UX); reuse the MIT hook later.** [06 §5](06-agent-integration-research.md) |

### 2.5 Canvi

| Field | Value |
|---|---|
| Identity | https://github.com/sybil-solutions/canvi · **no licence (all rights reserved)** · Go 1.25 standard library + plain JS |
| Activity | `d60390e` (2026-12-11); created 2026-12-04; 120 stars; rolling release |
| Architecture | Content-addressed `blobs/<sha256>`, immutable `a/<id>/v/<n>.json` version maps, one `Head` moved by compare-and-swap (conflict returns the live head), append-only `events.jsonl`. CLI + skill, no MCP. Gallery previews are live `sandbox="allow-scripts"` iframes, at most 4 starting at once. |
| Files / APIs | `canvi/store.go` (`Commit` at :349), `server.go:673` (CSP sandbox), `web/shell.js:284-310` |
| Reusable | **Ideas only:** the history model ([planning 03](../planning/03-data-model.md) re-implements it) |
| Deps | None |
| Windows | **No**: CI builds Linux and macOS only |
| Limits | No licence; no canvas; Linux/Tailscale-centric |
| Integration | Low as a re-implementation |
| Verdict | **Study.** Report D §2 |

### 2.6 Design Studio

| Field | Value |
|---|---|
| Identity | https://github.com/itspatmorgan/design-studio · **MIT** (Copyright 2026 Patrick Morgan) · TypeScript · Vite, React 19, TanStack Router, Excalidraw 0.18, CodeMirror 6 |
| Activity | v0.6.1, `c414168` (2026-12-05); 218 stars; single author, early beta |
| Architecture | Canvases are `.excalidraw` files of embeddables pointing at app paths, rendered as same-origin iframes. **Live budget** in `liveViews.ts`. Agent tools are defined once and exposed both as `window.__studioCanvas` and as a CLI. |
| Files / APIs | `src/platform/modules/canvas/liveViews.ts` (83 lines, zero imports: `MAX_LIVE 30`, `MOUNT_INTERVAL_MS 150`, `EVICT_GRACE_MS 5000`, `SWEEP_INTERVAL_MS 3000`, `createMountGate`, `pickEvictions`), `liveViews.test.ts`, `Canvas.tsx`, `tools.ts`, `useCanvasFile.ts` |
| Reusable | **`liveViews.ts` verbatim** with its MIT notice |
| Deps | pnpm (we use npm; irrelevant for one file) |
| Windows | Node/Vite; nothing specific |
| Limits | Same-origin views (no isolation); Excalidraw model |
| Integration | Low |
| Verdict | **Reuse `liveViews.ts`; study the rest.** Report F §5 |

### 2.7 stackedlol/canvas

| Field | Value |
|---|---|
| Identity | https://github.com/stackedlol/canvas · **no licence** · plain Node ESM + one Canvas 2D `index.html` |
| Activity | `a212085` (2026-12-02), effectively a one-day release; 57 stars |
| Architecture | Headless Chrome over **raw CDP** (no Puppeteer) writes WebP thumbnails (1280×800, fixed 2.6 s settle, pool of 4), fresh by mtime. A Canvas 2D explorer draws `createImageBitmap` mips at 96 px, 240 px and full, and uses a live iframe only in a side drawer. |
| Files / APIs | `build.mjs` (`chromePath()` probes Windows paths), `serve.mjs`, `index.html` |
| Reusable | Ideas only: mip levels, mtime freshness, raw-CDP pipeline |
| Deps | None (Chrome; optional ffmpeg) |
| Windows | Yes (Windows Chrome/Edge path probing) |
| Limits | No licence; read-only; fixed sleep instead of a settle check |
| Integration | Trivial to re-implement |
| Verdict | **Study.** Report D §4 |

### 2.8 Paper Mirror

| Field | Value |
|---|---|
| Identity | https://github.com/maybepratikk/paper-mirror · **MIT** · Node ESM bridge + plain-JS viewer; npm `pmirror` |
| Activity | v0.7.5, `21dd547` (2026-12-08); 71 stars; frequent releases |
| Architecture | **Not a canvas.** Mirrors one selected Paper frame: Paper MCP `get_jsx` → HTML → `<iframe sandbox="allow-scripts" srcdoc>`. Comment pins → "send to agent". |
| Files / APIs | `bridge/{paper,render,watcher,comments,fonts}.mjs`, `web/src/app.js` |
| Reusable | Windows/macOS font discovery (`fonts.mjs`); comment-pin UX (next milestone) |
| Deps | Paper Desktop |
| Windows | Yes ("on a Mac or Windows"; Windows font scan) |
| Limits | Single frame; depends on Paper's metered API |
| Integration | n/a |
| Verdict | **Reject as a base; study pins.** Report D §5 |

### 2.9 Pencil (pencil.dev / pen.dev)

| Field | Value |
|---|---|
| Identity | https://pencil.dev · **proprietary**; no official public repo; CLI `@pen.dev/cli` (no licence stated) |
| Activity | Commercial; moved in 2026 from a typed `batch_design` DSL to **code mode** |
| Architecture | `.pen` JSON node tree (docs) — but the MCP on this machine says ".pen files are encrypted: access them only via the MCP tools". stdio MCP reaching the app over a Windows **named pipe**. |
| Files / APIs | Tools here [tool-desc]: `get_app_state`, `execute({uri, description, input \| editId + edits[{find, replace}]})`, `read_skill`, `get_style`, `comments`, `save` |
| Reusable | Ideas: retry a failed call by patching it (`editId` + find/replace); a 3–8-word `description` label shown to the user |
| Deps | Node ≥ 22.19 (CLI) |
| Windows | Supported (named pipe) |
| Limits | Closed, account-bound, vector model, format may change |
| Integration | n/a |
| Verdict | **Study** protocol ideas. [06 §3](06-agent-integration-research.md) |

### 2.10 Lunagraph

| Field | Value |
|---|---|
| Identity | https://www.lunagraph.com · app **proprietary**; `lunagraph/docs`, `agent-setup`, `lunagraph-skills` **MIT** |
| Activity | Helper repos last pushed late October 2026 (`36ec8b4`, `4bcbe47`, `ae3f4c0`) |
| Architecture | Real HTML/React canvas in a desktop app. Streamable HTTP MCP at `http://127.0.0.1:21209/mcp`. Tools `project_*`, `canvas_read`, `canvas_add`, `take_screenshot`, `mark_list`. |
| Files / APIs | `agent-setup/dna/bridge.mjs`: a 30-line stdio→HTTP proxy that answers `initialize` itself and **pins the session to one project**; `lunagraph-skills/evals/**/graders/*.md` |
| Reusable | Bridge + session pinning idea; eval/grader format (MIT) |
| Deps | — |
| Windows | Yes (Windows 10/11 installer, unsigned) |
| Limits | Closed app; tool schemas not public |
| Integration | n/a |
| Verdict | **Study.** [06 §3](06-agent-integration-research.md) |

### 2.11 Pond

| Field | Value |
|---|---|
| Identity | https://github.com/raphaelsalaja/pond · MIT · TypeScript, **Electron 44**, browser extension, Raycast, CLI |
| Activity | `8db5735` (2026-12-11); releases for macOS, Windows, Linux |
| Architecture | **Not a design canvas:** a local-first web-save library. Its MCP is on SDK v2 (`@modelcontextprotocol/server ^2.4.0`) and **ships its skill through the server** (`ext/skills`). |
| Files / APIs | `apps/desktop/src/main/core/agent/mcp/{server,tools}.ts`; `library_overview` ("call this first"), `view_saves` (160/480/1024 px presets), `show_saves` (MCP Apps) |
| Reusable | Skills-over-MCP pattern; image size presets. Companion repo raphaelsalaja/skills (MIT): `prototype`, `sketchbook`, `lab` produce exactly the content our canvas holds. |
| Deps | Electron |
| Windows | Supported. Checkout needs `core.longpaths` ("Filename too long"). |
| Limits | Out of scope as a product |
| Integration | n/a |
| Verdict | **Study** Pond's MCP; **reuse** the skills alongside (installed, not vendored). [06 §3](06-agent-integration-research.md) |

---

## 3. Extra finds: live code on a canvas

| Project | Identity | Activity | Architecture and key files | Reusable | Windows | Limits | Verdict |
|---|---|---|---|---|---|---|---|
| **Specular** | https://github.com/lklyne/specular · **PolyForm Shield 1.0.0** · TS, Electron 43 | `bc5253f` (2026-09-28) | Each page is a hidden `BrowserWindow` with `offscreen.useSharedTexture`; frames arrive as `VideoFrame` via `sharedTexture.setSharedTextureReceiver`; frame-rate LOD 60/30/15 fps by scale; CDP input. `src/main/runtime/page-host.ts`, `page-frame-rate.ts`, `CanvasItemSurface.tsx:95` | Ideas only | Mac-first (DMG/ZIP); unverified | One renderer per page; licence forbids competing use | **Study.** [04 §5](04-gpu-rendering-research.md) |
| **Frameground** | https://github.com/basta/frameground · MIT · React 19 + React Flow 12 + Vite plugin | `e701ab0` (2026-12-01) | One HTML file per frame in `projects/<id>/`; chokidar → SSE; live `allow-scripts allow-same-origin` iframe per node (`HtmlFrameNode.tsx`); no culling | File-sync loop | Node; nothing specific | No isolation, no budget | **Study** |
| **pmx-canvas** | https://github.com/pskoett/pmx-canvas · MIT · Bun, Preact signals, `bun:sqlite`, MCP SDK | `228c0ab` (2026-12-11) | `<iframe sandbox="allow-scripts">` cards (`src/client/nodes/HtmlNode.tsx`); **`will-change` only while moving** (`CanvasViewport.tsx:~301`); benchmark script | `will-change` toggle (technique) | Bun on Windows unverified | No iframe virtualisation; SQLite | **Study.** [03 §4.2](03-canvas-engine-comparison.md) |
| **DriftGrid** | https://github.com/jsbzy/driftgrid · MIT · Next.js 16, Tauri, Playwright, sharp, MCP | `8d6d113` (2026-07-09) | `projects/<client>/<project>/manifest.json` + `concept-N/vM.html`; WebP thumbs via Playwright (`load` + `document.fonts.ready`), `MAX_CONCURRENT_THUMBNAILS = 3`, staleness by mtime (`lib/thumbnails.ts`) | Thumbnail route logic (MIT) | Tauri build; unverified | Supabase cloud sharing | **Study** |
| **agentuse/artifacts** | https://github.com/agentuse/artifacts · MIT · Node + React | `216bc2b` (2026-11-06) | `feed.jsonl` + revision bundles; feed cards use `<iframe sandbox="">` (**scripts off**) as a cheap static tier (`Render.tsx:266`) | The "static, no-JS preview" idea | Node | Mounts once, never unmounts | **Study** |
| **Easel (mraza007)** | https://github.com/mraza007/easel · MIT · MCP ↔ WebSocket ↔ canvas | `f2653e4` | `<iframe srcDoc>` components (`ComponentFrame.tsx`); `get_screenshot` via html-to-image | Confirms the MCP ↔ WS ↔ page shape | — | In-page capture is fragile with cross-origin assets | **Study** |
| **UICanvas** | https://github.com/markvely/uicanvas · MIT | `ec17dd0` | MCP `get_screenshot` round-trips to the browser over WebSocket (`lib/mcp-tools.js:383`) | Same | — | Same | **Study** |
| **ccanvas** | https://github.com/DevoidSloth/ccanvas · Apache-2.0 · Tauri 2, React 18, Monaco 0.55 | `8cf5ead` (2026-11-30) | Infinite canvas of terminals, Claude agents, Monaco editors, embedded VS Code; `.ccnvs` workspaces | Agent-roster UX; Monaco on a canvas in Tauri on Windows | **Releases for Windows** | No HTML objects | **Study** |
| **tldraw make-real** | https://github.com/tldraw/make-real-starter · **AGPL-3.0** (starter) | `81baa9b` (2025-07-18) | `PreviewShape`: `<iframe srcDoc>` inert until double-click; `toSvg` asks the iframe for a screenshot by `postMessage` (no origin check). The SDK example "persistent iframe shape" (tldraw `eace0da`) parks iframes with **`Node.moveBefore`** | Ideas only (AGPL) | Browser | No culling | **Study.** [03 §4.1](03-canvas-engine-comparison.md) |

## 4. Extra finds: 2026 agent-canvas clones (README-level)

These come from report F §7. **Their code was not cloned or read**; every claim is from the README [doc] and unverified. Fields not listed (files, deps, integration) are unknown.

| Project | Identity | Activity | What it is | Worth taking | Windows | Verdict |
|---|---|---|---|---|---|---|
| **Quilt** | https://github.com/Bearisbug/Quilt · Apache-2.0 | 108 stars, pushed 2026-11-04 | **Closest architecture to ours**: a Hono server on `127.0.0.1:3100` with REST + Streamable HTTP MCP (57 tools, 7 resources) on one service layer; a **separate preview origin `127.0.0.1:3101`** serving HTML into iframes; an in-process job queue (lint, inject, screenshot); zod schemas in `packages/core`; no auth ("loopback only") | Tool list; preview-origin split; one service layer behind REST and MCP. Its previews share the MCP's hostname, so a port-agnostic origin check would let them call MCP ([06 §2.3](06-agent-integration-research.md)). | Unknown | **Study (code read before implementation)** |
| **easel (nemodleo)** | https://github.com/nemodleo/easel · MIT | 9 stars, 2026-12-08 | HTML design canvas for Claude Code and Codex over MCP; each frame a real iframe; one shared headless Chromium for screenshots and thumbnails that **closes after 2 min idle**; `plugin/hooks/wake.mjs` asyncRewake hook with **lost-wake retry** (re-announces up to 3 times). README: "on Windows the hook does nothing". Claims about 100 boards at 60 fps with thumbnails (unverified). | Idle-closing renderer; lost-wake retry | Hook is a no-op on Windows | **Study (code read before implementation)** |
| **draugh** | https://github.com/tridha643/draugh · **no licence** | 5 stars, 2026-12-10 | Local infinite canvas: live HTML cards (`allow-scripts` iframes), Markdown, diffs, Mermaid, git-versioned per card; DOM picker and ink; Streamable HTTP MCP with a **bearer token**; Node 24 | Ideas only | Unknown | **Study** |
| **irsim** | https://github.com/kafbit/irsim · **AGPL-3.0** | 7 stars, 2026-12-10 | Boards are `design/*.html` in sandboxed frames; comment bridge to Claude Code via a plugin | Ideas only | Unknown | **Study** |
| **straye** | https://github.com/Pallo-Studio/straye · **AGPL-3.0** | 29 stars, 2026-12-09 | "Open-source Paper alternative"; real HTML canvas; Streamable HTTP MCP | Ideas only | Unknown | **Study** |
| **chort** | https://github.com/deeflect/chort · **AGPL-3.0** | 10 stars, 2026-12-11 | HTML/CSS design canvas for coding agents over MCP | Ideas only | macOS only (README) | **Reject** |

Others listed in report F §7 (design-flow, kalka, antidraw, marver, Sheet, framesmith, genui-canvas and about ten 0–5 star repos) repeat the same loop and add nothing beyond the rows above.

---

## 5. What we lift, with licence and attribution duty

| What | From | Licence, commit | Code or idea | Attribution duty |
|---|---|---|---|---|
| `liveViews.ts` (live budget: 30 max, mount gate 150 ms, 5 s grace, 3 s sweep, LRU by count and area) + its test | Design Studio | **MIT**, `c414168` (`c4141684cb82…`) | **Code**, copied nearly verbatim | Keep the MIT copyright line "Copyright (c) 2026 Patrick Morgan" and the permission notice, in the file header or a `THIRD_PARTY_NOTICES` entry |
| `preview-cache.ts` (LRU 96 / 32 MiB, in-flight dedupe, generation invalidation, concurrency 2, queue 64) and `preview-disk.ts` + `keyed-queue.ts` | Onlook | **Apache-2.0**, `056dd93` | **Code**, adapted (inject our capture; `rev`/content hash instead of `updatedAt`) | Apache-2.0 §4: ship the licence text; mark each changed file "modified"; add a `THIRD_PARTY_NOTICES` entry "Portions derived from Onlook (https://github.com/onlook-dev/onlook, commit 056dd93), Copyright 2024 On Off, Inc., Apache-2.0". The borrowed files stay Apache-2.0. |
| `protocol.ts` path rules (decode, refuse `..` / `.` / empty / backslash, `realpath` must equal the expected path, MIME map, `no-store`) | Onlook | Apache-2.0, `056dd93` | **Code or close port** into our object host | Same as above |
| `manifest.ts` "salvage, don't throw" decoding; `expectedUpdatedAt` CAS | Onlook | Apache-2.0, `056dd93` | Idea, plus code if ported | Same as above if code is ported; none for the idea |
| `frames/activity.ts` pause state machine (`awake → capturing → pausing → paused → waking`) | Onlook | Apache-2.0, `056dd93` | Pure part as code; the Electron adapter does not port. Plain-Chrome method: **pending spike, see 05** | Same as above |
| Stop-hook rewake (`hooks/claude.json`, `hooks/hook.mjs`) for pins (next milestone) | Twombly / materic-inc plugins | **MIT**, `df62206` | **Code**, adapted (~40 lines) | Keep "Copyright (c) 2026 Materic, Inc." and the MIT notice in the file |
| History model: blobs + immutable numbered versions + head CAS + `events.jsonl` | Canvi | **No licence** | **Idea only**, re-implemented | None (no code copied) |
| Thumbnail mips (96 / 240 / full) and mtime freshness | stackedlol/canvas | **No licence** | **Idea only** | None |
| `Node.moveBefore` parking lot | tldraw example (SDK licence) / make-real (AGPL) | — | **Idea only** (plain DOM API) | None |
| `will-change` only while moving | pmx-canvas | MIT, `228c0ab` | Idea (already in our legacy canvas) | None |
| Wheel model | open-pencil | MIT | Code, already in `packages/geometry/src/wheel.ts` | Already attributed in the file header |
| Tool vocabulary, "call this first", finish signal, view etiquette | Paper, Pencil, Lunagraph, Twombly, FigCraft | Closed / mixed | Ideas only | None |
| Shared-texture frame-rate LOD | Specular | PolyForm Shield 1.0.0 | Ideas only; do not copy | None |
