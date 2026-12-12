# Canvas Studio — Build Plan

A personal, local-only design canvas with Figma-level editing, where AI agents (Claude Code, Codex) design directly on the canvas through MCP, like Paper. Web app on localhost first, Electron wrapper later.

> Status: **planning, research complete** (v2 of this plan, 2026-12-01). No code written yet.
> Detailed research behind every decision lives in [`docs/research/`](docs/research/) — see §12 for the index.

---

## 0. Principles

1. **Local and personal.** No accounts, no cloud, no telemetry, no billing, no multiplayer. Files live in your project folder.
2. **Lean.** Every feature must earn its place. If a reference repo has it, that is not a reason to build it.
3. **Real web output.** Designs are rendered as real HTML/CSS in Chromium, so what you see is what ships.
4. **Agents are first-class users.** Everything you can do by hand, an agent can do through a tool, and the agent can *see* the result (real screenshots + lint).
5. **One command registry.** The UI, MCP tools, a future CLI and tests all call the same commands. No separate "agent API". *(from FigCraft/PhotoCraft)*
6. **One server per project.** Exactly one process owns a project's files and undo history. Everything else (editor tabs, agents) is a client. *(research 00, 03)*
7. **One shared undo history.** Human and agent edits live in the same history; each agent tool call is one step.
8. **Crash-safe by default.** Every change is journaled before anything else happens.
9. **Desktop-ready from day one.** Server (Node) and UI (web) are separate, so Electron later is a wrapper, not a rewrite.

### Non-goals (explicitly cut)
Auth/users/teams · cloud sync/hosting · real-time multiplayer · comments · prototyping links/player · plugin marketplace · billing · analytics/telemetry · i18n · mobile apps · browser extension · per-tool plugins (one MCP server serves every agent) · raster painting (brushes, healing, clone stamp) · mesh gradients / envelope distort · `.fig` import (backlog).

---

## 1. Architecture

**Decision: A2 — structured design document, rendered as real HTML/CSS.**
The source of truth is a JSON node tree using Figma's vocabulary (auto-layout, fixed/hug/fill, fills, strokes, effects, text runs, components). It is rendered to real DOM inside iframes. Agents write HTML/JSX (with Tailwind classes allowed) or structured ops; both become the same ops on the same tree.

```
┌──────────────────────────── Editor UI (React 19 + Vite, localhost) ──────────────────────────┐
│  Camera (outside React, one rAF loop)                                                         │
│  Frames: same-origin srcdoc iframes, NO scripts inside — frame-runtime runs in the editor     │
│          realm and patches each frame's DOM directly via an id→element map                    │
│  Overlay: screen-space canvas2D (selection, handles) + difference-blend canvas (guides)       │
│  Panels: Layers · Properties · Lint · Agent activity      Doc store with per-node subscriptions│
└───────────────▲──────────────────────────────────────────────────────────────────────────────┘
                │ WebSocket (versioned JSON: ops, previews, presence) — Host/Origin + token check
┌───────────────┴──────────────────────── Local server (Node 24, one per project) ─────────────┐
│  Command registry (every action)  →  Ops + transactions + undo/redo + revisions              │
│  Journal (JSONL, written first)  →  atomic debounced frame files  →  replay on startup        │
│  Codec: HTML/JSX/Tailwind ⇄ node tree (stable data-ids, sanitized)                           │
│  Render service: warm Playwright headless-shell pages → screenshots, thumbnails, measurements │
│  Lint engine · Exporter (HTML/CSS, React+Tailwind) · File watcher (own-write detection)       │
│  HTTP (Hono) on 127.0.0.1: editor assets · WebSocket · MCP Streamable HTTP                    │
└───────────────▲──────────────────────────────────────────────────────────────────────────────┘
                │ MCP (stdio via thin bridge, or Streamable HTTP)
        Claude Code · Codex · any MCP client
```

- **The server owns the document.** MCP works with the editor closed; Electron later runs the same server in its main process.
- **`canvas-studio mcp` (stdio) is a thin bridge**, never a second writer: it finds the running server through `.canvas/server.json` (port + token + pid), starts it if absent, and forwards calls.
- **Ops, not snapshots.** Every change becomes ops (`create`, `update`, `move` with `beforeId` sibling anchor, `delete`) inside a **transaction**. Undo applies inverse ops as a new transaction.
- **Gesture transactions.** Drags/scrubs use `begin → preview* → commit | cancel`. Previews travel on a preview-only WebSocket channel and never enter history; commit is one undo step.
- **Security (localhost is not safe by default):** bind `127.0.0.1`; validate `Host` and `Origin` on HTTP and WebSocket upgrades (DNS-rebinding protection); bearer token from a token file for MCP HTTP and WS; request size caps; agent HTML sanitized (no `<script>`, no `on*` handlers, no `javascript:` URLs) plus a strict CSP on frames — frames are same-origin, so a stray script could reach the editor.

### Tech stack (versions verified 2026-12-01)

| Concern | Choice |
|---|---|
| Runtime | **Node 24 LTS** (machine currently has 22.14 → upgrade first) |
| Workspace | npm workspaces (user preference: no pnpm); Node 24 supplied by the `node` dev dependency; no Turborepo/Nx |
| TypeScript | TS 7, `noEmit` type-check per package; packages export `src/*.ts`; server runs on Node's built-in type stripping → **no build step** for packages |
| Lint/format | Biome 2.6 |
| Tests | Vitest 5 (root projects), Playwright for visual/e2e |
| Editor | React 19 + React Compiler 1.0, Vite 8, Zustand (UI state) + small custom doc store (per-node subscriptions) |
| UI primitives | Base UI 1.9 (NumberField has scrub built in), CSS Modules over `tokens.css`, Lucide, Inter Variable |
| Shortcuts | tinykeys behind the command registry, matched by `event.code` |
| Layers tree | Headless Tree 1.8 + `@tanstack/react-virtual` |
| Geometry | own `geometry` package, `flatbush` spatial index |
| Color | `culori` (OKLCH, CIEDE2000) |
| Rich text | Lexical 0.53 (pinned), mounted in the frame only while editing |
| Server | Hono 4 + `ws` 8 on one `node:http` server, pino (stderr in stdio mode) |
| Persistence | append-only JSONL journal, `write-file-atomic` 8, chokidar 6, content-hash own-write detection |
| Schema | **Zod 4** (MCP SDK v2 depends on it; Standard Schema + JSON Schema for tools) |
| MCP | `@modelcontextprotocol/server` 2.x (spec 2026-07-28) with legacy-client fallback |
| Codec | parse5, `@babel/parser` (JSX), css-tree, Tailwind 4.3 compiler (agent classes → CSS → props/tokens) |
| Render service | Playwright 1.65 `chromium-headless-shell`, raw CDP for per-job DSF + fast captures, `sharp` for resize/WebP |
| Visual diff | pixelmatch 8 (OKLab) |
| Lint | own rules + `axe-core` |
| Tokens | W3C DTCG 2025.10 + resolver file for modes; own compiler → CSS vars; Terrazzo as reference/validator |
| Export | Tailwind 4.3 `canonicalizeCandidates` + `getClassOrder`, Prettier, `pdf-lib` |
| Vectors (P8) | `pathkit-wasm` behind an engine interface, `path-bool` fallback, `bezier-js`, `svgo` 4, `svg-path-commander` |
| Desktop (P10) | Electron (not researched in depth yet) |

### Repository layout

```
canvas-studio/
  apps/
    editor/              React editor UI
    server/              Node server entry: http/ws, store, journal, watcher, render, mcp transport
  packages/
    schema/              Node tree + Op types + Zod schemas, formatVersion + migrations
    commands/            THE command registry: every action (typed input, handler, metadata)
    ops/                 apply/invert ops, transactions, gesture transactions, undo, rebase checks
    geometry/            matrices, transform/resize math, snapping, measurement, drop index, hit-test helpers
    frame-runtime/       runs in the editor realm: build/patch frame DOM, rect measurement, text-edit host
    codec/               node props ⇄ CSS table; HTML/JSX/Tailwind ⇄ tree; data-id matching; sanitizer
    render/              Playwright page pool, screenshot, thumbnails, measurement pass
    lint/                rules, findings, fixes, presets
    tokens/              DTCG parse/resolve → CSS variables, Tailwind @theme
    export/              HTML/CSS + React/Tailwind codegen, PNG/PDF/SVG
    mcp/                 MCP tool adapters over `commands` + guide/instructions
    ui/                  design system: tokens.css + base components
  plugin/                Claude Code plugin: .mcp.json, skills/canvas-design/SKILL.md, hooks
  docs/research/         research reports (§12)
  desktop/               (phase 10) Electron shell
  PLAN.md
```

### On-disk project format (inside any project folder)

```
<your-project>/
  .canvas/
    canvas.json            formatVersion, pages, frame placement (x, y, w, h), settings
    frames/<frameId>.json  one file per frame (node tree), stable key order → clean git diffs
    components/<id>.json   main components (phase 5)
    tokens.json            DTCG 2025.10 tokens (colors, spacing, type, radii, shadows)
    tokens.resolver.json   modes/themes (light/dark…)
    assets/                images, fonts
    lint.json              rule toggles + preset (optional)
    journal.jsonl          append-only transaction log          (gitignored)
    history/               per-frame version snapshots           (gitignored)
    cache/thumbs/          persisted frame thumbnails (WebP)     (gitignored)
    server.json            running server lock: pid, port, token (gitignored)
```

**Persistence flow:** transaction → append to `journal.jsonl` (fsync) → apply in memory → broadcast → debounced atomic write of changed frame files (temp + rename) → checkpoint marker. On startup, replay journal entries newer than the last checkpoint. External edits (agent editing `frames/*.json` directly, git checkout) are detected by the watcher, compared by content hash to ignore our own writes, validated by schema, and applied as a diff transaction; invalid files are rejected with a readable error and never half-applied.

---

## 2. Data model (summary)

```ts
Node {
  id: string                 // stable; stamped as data-id in HTML/JSX the agent reads
  type: 'frame' | 'text' | 'image' | 'vector' | 'instance' | 'boolean'
  name: string
  tag?: string               // semantic element for export: button, nav, h1, ul, a, img…
  children?: string[]
  // geometry (floats, rounded to 0.01 on commit; pixel-grid snapping on by default)
  position: 'auto' | 'absolute'          // auto = participates in parent auto-layout
  x, y, rotation, flipX, flipY
  width:  { mode: 'fixed'|'hug'|'fill', value?, min?, max? }
  height: { mode: 'fixed'|'hug'|'fill', value?, min?, max? }
  constraints?: { h: 'left'|'right'|'leftRight'|'center'|'scale', v: ... }
  // auto-layout (frames)
  layout?: { mode: 'none'|'row'|'column'|'grid', gap, rowGap, padding[4], align, justify,
             wrap, spaceBetween, clip, reverseZ?, grid?: {...} }
  // paint ("appearance": multiple fills and strokes per node)
  fills: Paint[]             // solid | linear | radial | angular | diamond | image; opacity + blend each
  strokes: Stroke[]          // paint + width (per-side) + align inside|center|outside + dash
  radius: [tl, tr, br, bl], cornerSmoothing
  effects: Effect[]          // dropShadow | innerShadow | layerBlur | backgroundBlur (+ P9 extras)
  opacity, blendMode, isolate, hidden, locked
  // text
  text?: { characters: string, runs: StyleRun[],   // run offsets in UTF-16 code units; '\n' = paragraph, ' ' = line break
           resizing: 'autoWidth'|'autoHeight'|'fixed', align, verticalTrim, maxLines, paragraphSpacing, ... }
  // escape hatch + bindings
  css?: Record<string, string>                    // anything the panel doesn't model
  tokenBindings?: Record<propPath, tokenName>
  exportSettings?: ExportSetting[]
}
```

- The `codec` package owns a single **node props ⇄ CSS** mapping table. Rendering, HTML export, React export and parsing agent HTML all use it. FigCraft's `docs/auto-layout-parity.md` becomes our test-case list for this table.
- Text is rendered with the **same DOM shape Lexical produces**, so entering edit mode causes no layout jump.
- `formatVersion` in `canvas.json`; `schema` ships migrations for every bump.

---

## 3. Design system (editor UI)

The full spec lives in **[`DESIGN.md`](DESIGN.md)**. Summary:
- **Sources:** paper-mirror's look (MIT) + DialKit's control model (MIT) + ideas from darkroom.engineering's DialKit fork (re-implemented).
- **Strictly monochrome, dark only, permanently.** State shown by lightness, weight and icon shape, never hue.
- **Minimal:** instant by default; only 100ms hover color and 100ms fade-in for popovers; no scale, blur, springs, sliding or looping motion.
- **Every inspector control is a 28px filled row** with the label inside: drag to scrub, click/Enter to type, math allowed, Escape cancels, full keyboard support.
- **Canvas overlays** use white+black dual strokes and difference-blend guides so they read on any design.
- Ready-to-use `tokens.css` in `DESIGN.md` §12.

## 4. Phases

Each phase ends in something usable. Sizes: **S** (days), **M** (1–2 weeks), **L** (2–4 weeks).

### Phase 0 — Foundations · S — ✅ done (2026-12-01)
Reviewed with better-interface, break-ui, animate/web-animation-design; all HIGH/critical findings fixed with regression tests. Reports: [docs/reviews/](docs/reviews/). Deviations: native form elements instead of Base UI for now (fewer dependencies, full keyboard support); ids are lowercase-only (case-insensitive file systems).
**Goal:** skeleton, schema, persistence core, design system.
- [x] **Node 24** via the `node` dev dependency; npm workspaces, TS 7 `noEmit`, Biome, Vitest. (Playwright arrives with the render service in Phase 3.)
- [x] `packages/ui`: `tokens.css` (DESIGN.md §12), Inter (bundled) + Lucide, base components on native elements; playground + states workbench.
- [x] `packages/schema`: Node/Op types + Zod schemas, `formatVersion`, migration runner.
- [x] `packages/commands`: registry shape (`id`, input schema, handler, `readOnly`/`destructive` metadata, label/shortcut) — every later feature registers here.
- [x] `packages/ops`: transactions, inverse ops, undo/redo, `beforeId` moves, gesture transactions.
- [x] Server: Hono + ws on `127.0.0.1`, Host/Origin checks, token file, `server.json` lock (one server per project), versioned JSON message protocol (request ids, coalesced presence, never-dropped patches), pino.
- [x] Persistence: journal-first, atomic debounced frame writes, startup replay, watcher with own-write detection.
- [x] Doc store in the editor with per-node subscriptions; `npm run dev` runs server + Vite (proxying API and WS).
- [x] Project open/create → `.canvas/`.

**Done when:** `npm run dev` opens the dark monochrome editor shell; killing the server mid-edit loses nothing on restart.

### Phase 1 — Canvas core · M — ✅ done (2026-12-04)
Reviewed with better-interface (+ animate, web-animation-design, stageshow n/a) and break-ui + a manual break attack; all HIGH/MEDIUM findings fixed with tests. Reports: [docs/reviews/phase-1-interface.md](docs/reviews/phase-1-interface.md), [docs/reviews/phase-1-break.md](docs/reviews/phase-1-break.md). Feel values from [docs/FEEL.md](docs/FEEL.md).
**Goal:** infinite canvas with frames rendered from the document, smooth from the start.
- [x] Camera outside React (`CameraStore` in services). Wheel/pinch model ported from open-pencil's measured Figma behaviour (MIT, `packages/geometry/src/wheel.ts`) instead of the earlier clamp formula; zoom to cursor; space/middle-drag pan (middle-click autoscroll suppressed); zoom 2%–6400%, power-of-two keyboard steps (Ctrl/Cmd ±, bare ± on the canvas, Ctrl+0 / Shift+0 = 100%, Shift+1 fit all, Shift+2 fit selection); zoom readout + menu in the top bar. `inputMode` setting deferred (auto detection is enough so far).
- [x] Two-level zoom: `transform` while moving; 150 ms after settling an integer CSS `zoom` (≤16) re-rasters frames sharply.
- [x] Frames: same-origin `srcdoc` iframes, `sandbox="allow-same-origin"` (no scripts), CSP; built only once the secured page has loaded. The editor-realm renderer patches by id (no virtual DOM).
- [x] `packages/codec` node→CSS: auto layout (flex/grid, gaps on the right axis, padding, alignment, wrap), fixed/hug/fill sizing, fills (layered, opacity), outside strokes as box-shadow and inside/center strokes on a top layer, radius, shadows, blurs (÷2), opacity, rotation, clip, text basics, safe css escape hatch.
- [x] **LOD:** live when on-screen width ≥ 240 px (stay ≥ 200), ≤ 16 live, ≤ 8 parked (placeholder shown, iframe kept hidden underneath), placeholders use the top-most fill.
- [x] Create / move / resize / rename / delete / duplicate (Ctrl+D, lands in free space) frames; pages. Gestures preview locally (no lag), commit as one undo step, never snap back when other changes arrive, Escape / window blur cancels, history shortcuts are ignored mid-drag.
- [x] Undo/redo wired to all of the above (fixed: redo state is published with the undo).
- [x] Hardening: coordinates/sizes within ±1,000,000; colours limited to real CSS colours; raw CSS blocks every resource-loading function, escapes and comments.
- [x] Dev script can never leave orphaned processes (Vite in-process; server stops when the dev script is gone).

**Done when:** 50+ frames pan/zoom smoothly with sharp text; reload restores everything. (Verified on 43 frames in a throttled background window via DOM checks; a visual smoothness check by eye is still worth doing.)

### Phase 2 — Direct editing · L
**Goal:** Figma-like hands-on editing. Built in order:

**2a–2c ✅ done (2026-12-04).** Reviewed with better-interface (15 findings) and a break attack (14 findings); all HIGH/MEDIUM fixed with tests except where noted. Reports: [docs/reviews/phase-2abc-interface.md](docs/reviews/phase-2abc-interface.md), [docs/reviews/phase-2abc-break.md](docs/reviews/phase-2abc-break.md).

**2a. Selection & overlay**
- [x] Overlay captures all pointer input; iframes get `pointer-events: none`; one gesture at a time (other pointers ignored).
- [x] Hit-test by calling into the frame (`contentDocument.elementFromPoint`, only for live frames) + Figma rules (`apps/editor/src/canvas/selection.ts`): click = topmost child, stays at the selection's depth, a selected top-level frame never captures its children, double-click enters, Ctrl+click deep, Shift toggles, locked/hidden (incl. ancestors) skipped. Marquee: page (frames with children must be enclosed) or inside an unselected frame's empty area (touch); Alt = enclose only.
- [x] Hover = click, auto-layout parent at 25%; Enter / Shift+Enter / Esc (parent, then clear) / Tab, Shift+Tab (no wrap, so focus can leave) / Ctrl+A; selection announced in a status region; canvas in the Tab order with a focus ring.
- [~] Rects are measured on demand from the frame DOM each overlay frame (pending patches flushed first). Per-revision cache, per-frame ResizeObserver and a Flatbush index are **deferred until needed** (2,000 children: hover ~1 ms, marquee 9–20 ms).

**2b. Transform**
- [x] Move / resize / rotate with handles, including rotated nodes and rotated parents (own axes); rotate from just outside the corners; Shift = aspect / 15° / axis lock; Alt = from centre; multi-selection union box (resize only when nothing involved is rotated). Dragged Hug/Fill axis → Fixed; text e/w drag → fixed width + auto height. Gestures follow the camera if you zoom mid-drag.
- [x] Live values on the pixel grid, commits rounded to 0.01; size / position / angle chip; arrow nudges 1 / 10 as one undo step (300 ms or before any other command).
- [x] Ctrl ignores constraints (2e); auto-layout children move by reordering (2d).
- [ ] Deferred: flipX/flipY on crossing (no flip props yet), Alt-drag duplicate.

**2c. Snapping & measurement** (`packages/geometry/src/snap.ts`)
- [x] 6 screen-px threshold (FEEL §4); siblings + parent box + parent padding box (top tier) or other top-level frames, culled to the viewport + 1 screen, cap 300; edges, centres, equal gaps (tldraw's two kinds); resize snaps only the dragged edges; rotated boxes snap by centre; Ctrl disables. Guides and Alt-hover measurements drawn as two-line strokes so they read on light and dark designs.
- [ ] Known gaps (Low): no snapping after a resize flips past the opposite edge; a change touching more than 5,000 layers is refused by the server's per-change op limit.

**2d. Auto-layout drag & drop**
- [x] Target follows the pointer (topmost container under it, skipping the dragged layers, locked and hidden ones; 8 px / 25% edge band drops beside a container in its parent's flow; a new target waits a frame and 2 px). Own auto layout: live reflow, siblings slide 100 ms (none with reduced motion, never on drop), the lifted layer follows the pointer as a translate. Another auto layout: insertion bar + target outline; midpoint rule after choosing the wrap line (`apps/editor/src/canvas/dropTarget.ts`). Plain frame or Ctrl: leaves the flow and drops where it is. Esc puts it back. Parents stop clipping while a layer is dragged out of them.
- [x] Keyboard path: arrow keys along the layout move a flow child one slot (one undo step each).
- [x] Reparenting keeps the visual position (`apps/editor/src/canvas/reparent.ts`: x/y and rotation converted into the new parent, Fill → Fixed outside a flow; break report phase 1, L4).
- [ ] Deferred: top-level frames never nest by dragging; a nested layer dragged onto empty canvas stays in its frame (rects/text can't sit on a page); Figma's "deeply nest" modifier.

**2e. Panels**
- [x] Layers panel (`apps/editor/src/ui/layers/`): own virtualized tree instead of Headless Tree (fixed 28 px rows make windowing ~20 lines); rename, drag reorder/reparent (insertion line), hide/lock, selection sync with auto-expand and scroll-into-view, full tree keyboard model. 10k layers: flatten ~2 ms, first render 30–55 ms, scroll 0.2–0.7 ms.
- [x] Properties panel v1 (`apps/editor/src/ui/inspector/`, schema/codec additions for gradients, per-side and dashed strokes, blend, corner smoothing, text case/decoration/max lines/trim, constraints). Constraints apply when a frame is resized by handle or panel; Ctrl while dragging a handle ignores them. Was: auto-layout (direction, gap incl. auto, padding, 3×3 alignment, wrap, clip); sizing Fixed/Hug/Fill + min/max; X/Y, rotation, constraints; **appearance** (multiple fills incl. linear/radial/angular, multiple strokes with per-side width, inside/center/outside, dash); radius per corner; corner smoothing; opacity, blend; effects (drop/inner shadow, layer/background blur); text (local fonts via `queryLocalFonts`, weight, size, line height, letter spacing, align, case, decoration, resizing, max lines, vertical trim `text-box`); `tag` (semantic element).
- [x] Keyboard path for editing a multi-selection (resize/position several layers from the panel; interface review 2a–2c, H5).
- [x] Mixed values across multi-selection; scrub with pointer capture + lock; math in inputs (`Mixed+10`, `*2` per layer); one undo step per scrub (local preview, one commit).
- [x] Color: OKLCH picker (culori) + EyeDropper API (packages/ui `ColorField` / `ColorPicker`).

**2f. Text, tools, clipboard, shortcuts**
- [x] Inline text: Lexical 0.53 mounted inside the frame only while editing; runs ⇄ Lexical nodes; IME-safe; paste sanitized; one undo step per edit session; agent writes to that node blocked while you type. Lexical 0.53.0 runs from the editor's realm against the text element inside the script-free same-origin iframe (no fallback surface needed); the iframe takes the pointer only during the session (wheel is handed back to the canvas). Runs ride on Lexical text nodes as node state (`apps/editor/src/text/`: `runs.ts` model, `lexical.ts`, `textEdit.machine.ts`, `textEdit.ts` = `services.textEdit`). Every keystroke previews; the session ends with one `document.apply` ("Edit text of …"; empty text deletes the layer). Client-side soft lock only: a patch touching the node keeps the typed text on top and toasts once; saving writes the user's text back (server half: Phase 3 "Conflicts").
- [x] Insert tools: Frame (F), Rectangle (R), Text (T) drawn on the canvas (drag = size, click = default, Shift square, Alt from centre; into the container under the pointer, its flow slot in an auto layout; frames also on the page) plus Ellipse (O) and Hand (H), from the square glass toolbar (DESIGN §9.17: gap-free 40px hits, shape flyout, tooltips with keys); back to Move after one layer unless Q locks the tool (`apps/editor/src/canvas/insert.ts`, `Toolbar.tsx`). Images: grid-placed (Excalidraw ⌈√n⌉ columns), placeholders while uploading, capped at half the view, Ctrl+Z cancels a pending upload.
- [x] Images: drop, paste or pick files → `POST /api/assets` → `<project>/assets/<sha256>.<ext>` (raster only, checked by magic bytes, 20 MB, token required), served at `/assets/<name>` (proxied by Vite, so frames load them as 'self'). Image layers render an `<img>` (fill / fit / stretch, alt text); Image section in the properties panel.
- [x] Clipboard: copy writes HTML with our JSON embedded (Figma's trick) + `web application/x-canvas-studio+json`; paste routes internal JSON → images → SVG → plain text. (Paste arbitrary HTML as nodes arrives in Phase 3 with the codec parser.) Plus Ctrl+Shift+V plain paste, paste centred in view when off-screen, smart Ctrl+D offset (tldraw), 5,000-layer limit with a plain message.
- [x] Shortcuts via the command registry (own 40-line `event.code` matcher instead of tinykeys: tinykeys also matches `event.key`); cheat-sheet dialog with a filter. Note: Ctrl+W/T/N/Tab can't be captured in a browser tab.


- [x] Spec-17 UI pass (docs/research/17-merged-ui-spec.md, from open-pencil, Penpot, tldraw, Excalidraw, FigCraft, Graphite, Onlook, Paper): captions on top, one row grid with an action lane, inline Fixed/Hug/Fill menus, ratio lock, rotate 90°, paint rows as one field, Typography with a "…" popover, real tooltips, layers 16px indent/fade/sweep. Workbenches: `#/inspector-states` (65 states) and `#/states`; all pass the layout audit.
- [x] Phase 2g (docs/plan-next.md, every item from a reference repo): align/distribute (+ Alt shortcuts), selection colours, ignore-auto-layout toggle, frame presets + orientation, reset per section, select parent, CSS sizes in W/H, Shift+A wrap, Ctrl-click padding, document colours; context menu, z-order, frame selection, group (= unclipped frame for now), ungroup, flip H/V (`flipX`/`flipY`), Alt-drag duplicate, Hand toggle, spacing bands, command palette (Ctrl+K); text overhaul (per-range styles, Ctrl+B/I/U, font picker, size presets, vertical align, paragraph spacing, edge double-click sizing, canvas no longer scrolls while typing); Base UI selects; no pointer lock; no layout shift (audited on 93 workbench states). File format v2 (text run styles) with a v1 migration.
- [ ] Open: real Figma groups (bounds from rendered children), rotation reflow of auto-layout children (renderer change), Scale tool (K), Shift+Enter soft line break.

**Deferred from Phase 2:** Smart Selection, Tidy up, Scale tool, grid track spans.

**Done when:** you can design a real landing-page section by hand without touching code.

### Phase 3 — Agent bridge (MCP) · M
**Goal:** Claude Code and Codex build on the canvas live, safely, and can see their work.
- [ ] MCP over **Streamable HTTP** (`127.0.0.1:<port>/mcp`, token) and **stdio** via the thin `canvas-studio mcp` bridge. SDK v2, spec 2026-07-28, legacy fallback on. Tools are adapters over `packages/commands`.
- [ ] Tool set (§5): ~12 typed tools + `list_commands`/`run_command` for the long tail.
- [ ] Codec: parse5 / @babel/parser / css-tree; **Tailwind classes compiled at parse time**, classes resolving to project tokens set `tokenBindings` automatically; sanitizer; `data-id` matching (id → type+name+position fallback) *(open-pencil matching)*; unknown CSS → `css` escape hatch. Enables "paste HTML as nodes".
- [ ] Streaming: `append_html` with `stream_id` + `seq` (idempotent retries), preview as ghost nodes, commit on `done`, TTL + `abort` *(doop idea)*.
- [ ] `edit_html`: batched str_replace edits, each `old` must match exactly once, balanced-tags check *(doop idea)*.
- [ ] Conflicts: writes carry `baseRev`; apply if touched nodes/attributes unchanged since, else reject with current HTML. Soft locks while you drag or type.
  - Text-edit lock (server half of 2f): the editor sends `lock.acquire {nodeId, reason: 'text'}` when `services.textEdit` becomes active and `lock.release` when it ends (also released on disconnect or a missed 30 s heartbeat). While held, agent writes touching the node (update/move/delete, or delete of an ancestor) are rejected with `locked` and a readable message ("the user is typing in <name>; retry after they finish"); user writes and the session's own commit pass. The client keeps its 2f fallback (keep the typed text, toast once) for writes that raced the lock.
- [ ] Undo: each tool call = one step (`author: agent`), `undo_turn` groups a turn; selective undo refuses if you edited the same fields since.
- [ ] **Minimal render service + `get_screenshot`** (moved up from Phase 4) so agents can see from day one; also enables the snapshot LOD tier.
- [ ] Agent presence (dashed outline + chip), activity feed.
- [ ] Guide + server `instructions`: workflow, design rules, "screenshot and lint before finishing".
- [ ] Folder sandbox: file-touching commands limited to the project folder; all file access through one module *(FigCraft)*.
- [ ] Integration: `claude mcp add` (stdio + http) docs, `.mcp.json`; Codex `config.toml` entry; **Claude Code plugin** in `plugin/` (MCP config, `canvas-design` SKILL.md, optional Stop hook enforcing screenshot+lint); same SKILL.md under `.agents/skills` for Codex.
- [ ] **Eval harness:** ~20 design tasks run through `claude -p` and `codex exec`; track success, tool calls, tokens; plus fuzz/junk-parameter tests for every tool *(Anthropic tool-writing guidance, FigCraft tests)*.
- [ ] From tango ([22](docs/research/22-tango-agent-bridge-and-patches.md)):
  - `preview` flag on `write_html` / `edit_html` / `update_nodes`: screenshot of the result in the same call (T1).
  - Static `warnings` on every write: unknown font (3 closest matches), zero-size or off-frame layers, empty text (T2).
  - `get_guide({topics})`: concise core + topic index, each topic also a `canvas://guide/<topic>` resource; pacing advice "one section per call" in `core` (T3, T4).
  - Sketch-from-code round trip: optional `source {file, line, note}` on nodes, `mark_baseline` / `get_changes` (diff by node id, property from → to), plugin commands `/sketch` and `/apply` (never commit) (T5).
  - Variations: 2–4 frame copies side by side with Apply / Discard chips; Apply refused if the original changed since (T6).
  - Screenshot by node id or unique name; agent server on/off switch in settings; port fallback range (T7, T9).
- [ ] Verify early: Codex's 2026-07-28 opt-in key and its `structuredContent` vs `content` behavior (from older source; may have changed).

**Done when:** from Claude Code or Codex, "design a pricing page on a new frame" streams in live, the agent screenshots and corrects it, and one `undo_turn` removes it.

### Phase 4 — Agent eyes: screenshots, tokens, lint · M
**Goal:** the agent sees real pixels and fixes its own mistakes.
- [ ] Render service: 2–3 warm Playwright `chromium-headless-shell` "shell" pages with fonts, tokens and frame-runtime preloaded; trees patched in via `evaluate` (no `setContent`); raw CDP for per-job DSF and `optimizeForSpeed`; cache by `(frame, rev, width, dsf, theme)`; deterministic (fonts ready, animations/caret off, pinned flags).
- [ ] `get_screenshot` full: `maxEdge` default 1568 (hard cap 2000), overview + zoomed crops, multiple widths, element map in returned-image pixel space; numbered marks **off by default** (weak evidence they help). Image tools return image + text only (Codex drops images when `structuredContent` is present).
- [ ] `compare_to` / diff: pixelmatch 8 regions mapped to node ids; reference compare = side-by-side + similarity score + edge profile along the middle lines (tango Redline, [22](docs/research/22-tango-agent-bridge-and-patches.md) T8).
- [ ] Tokens: DTCG 2025.10 `tokens.json` + resolver for modes; own compiler to CSS variables; token picker in panel; `tokenBindings`.
- [ ] Measurement pass: one columnar `evaluate` collecting rects, computed styles, and background samples.
- [ ] Lint engine (§6) with severities `error | warning | info | needs-review`, presets (`recommended`, `strict`, `accessibility`), `lint` + `fix:true`.
- [ ] Mutation results carry a short lint summary and `review: "not_viewed"` until the agent screenshots.
- [ ] Editor: lint badges on frames, Lint tab, "Fix safe issues", `lint.json`.

**Done when:** an agent-built frame comes back with zero lint errors after the agent's own fix pass.

### Phase 5 — Components & variants · L
- [ ] Model: `Component { id, name, props: PropDef[], root }`, variant sets, `Instance { componentId, propValues, overrides }`. PropDef: **boolean | text | instanceSwap | variant | slot** (slots GA in Figma 2026-06).
- [ ] **Overrides keyed by path of main-side ids** through nested instances (Figma's `guidPath`), not one layer id. Attribute groups: fill, stroke, text-style, text-content, effects, visibility, size.
- [ ] Follow Figma: inner layer order, position and constraints are **not** overridable.
- [ ] Render-time resolve: one pure `resolve(main, props, overrides)` cached per instance; editing a main becomes one style patch per instance, skipped where overridden.
- [ ] Variant switch: re-key layers by shared twin keys, then name path; keep an override only if that attribute was equal in both variants; text content kept when layer names match.
- [ ] UI: create component, assets panel, instance panel (props, reset, go to main, detach), expose nested instance props.
- [ ] MCP/commands: create component, create instance, set props, swap, list/get components; HTML form `<cs-instance component="Button" variant="primary">`.

**Done when:** editing a main Button updates every instance live while overrides stay intact, including nested ones.

### Phase 6 — Export · M
- [ ] HTML/CSS export with token CSS variables.
- [ ] React export: emit arbitrary-value Tailwind classes → Tailwind 4.3 `canonicalizeCandidates` against your theme → scale classes → `getClassOrder` sorting; semantic tags from `tag`; components → `.tsx` with typed props (variant → union, boolean → conditional, text → string, instanceSwap/slot → `ReactNode`/children); SVG → icon components; Prettier.
- [ ] **Export verification:** render the exported code and pixel-diff against the canvas automatically.
- [ ] `get_design` jsx/html views for agent-assisted export into your real repo.
- [ ] Images: PNG/JPG/WebP (1–3×), PDF (multi-frame merged with pdf-lib), SVG **only for vector nodes**. Per-node `exportSettings`.

**Done when:** an exported section drops into a Next.js + Tailwind app, the verification diff passes, and the classes read like hand-written Tailwind.

### Phase 7 — Performance at scale · M
- [ ] Full LOD tiers: **live** (≤ ~16, on-screen width ≥ ~240px, hysteresis) → **parked** → **snapshot** (WebP at 0.5× and 0.125× from the render service) → **board canvas** (below ~0.2 zoom, the whole board on one canvas) → unloaded.
- [ ] Persist thumbnails in `.canvas/cache/thumbs/` so 300-frame projects open instantly; cache budget by bytes (~128MB memory + ~96MB disk).
- [ ] Never thaw during gestures; thaw nearest-first, 2–3 per frame; heavy frames (>~5k nodes) freeze on camera move; agent streaming patches throttled ~150ms.
- [ ] Metrics: p95 frame time ≤ 16.7ms while panning, settle hitch ≤ 150ms, memory ceilings; optional COOP/COEP "perf mode" for `measureUserAgentSpecificMemory`.
- [ ] Benchmark project: 300 frames + one 10k-node frame, run in a headed browser.

**Done when:** the benchmark meets the metrics above.

### Phase 8 — Vectors · L
- [ ] Vector network model (vertices, segments with handles, regions) *(lift MIT data code from open-pencil)*; each network is one atomic value for ops/undo; derive + cache SVG `d`.
- [ ] Inline `<svg>` rendering; native SVG hit-testing for selection; `bezier-js` for split/bounds only.
- [ ] Shapes: ellipse (arcs/donut), polygon, star, line, arrow caps.
- [ ] Pen tool + node edit mode: mirrored/asymmetric/disconnected handles, bend, close/continue path *(behavior from open-pencil; UX ideas from VectorCraft)*.
- [ ] Live booleans as editable groups via a **boolean engine interface**: `pathkit-wasm` primary, `path-bool` fallback; ops in local coordinates, retry on failure; computed result cached in the file keyed by input hash. Flatten, outline stroke, **shape builder** *(VectorCraft idea)*.
- [ ] SVG import (`svgo` 4 keeping layers + `svg-path-commander`), "Copy as SVG" paste, icon search for agents (Iconify).

**Done when:** you can draw and boolean an icon with the pen tool and export clean SVG.

### Phase 9 — Visual fidelity extras · M
- [ ] Squircles: `corner-shape: superellipse()` with a fitted lookup table to Figma's smoothing (they differ); exact mode via `border-shape: shape()` (Chrome 147), whose two-shape mode also gives exact inside/outside strokes.
- [ ] Gradients: diamond (four quadrants), rotated/skewed transforms. No CSS Paint API (Houdini).
- [ ] Effects: blur = Figma value ÷ 2, shadows 1:1; progressive blur (stacked masked `backdrop-filter`); **noise via seeded canvas tiles** (Figma's noise is blocky pixel noise, not `feTurbulence`); texture and glass via SVG filters with `color-interpolation-filters: sRGB`; push opacity down to children when a descendant has background blur.
- [ ] **Adjustment layers** (non-destructive filter chains: brightness, contrast, saturation, curves/levels via `feComponentTransfer`) and image adjustments on image fills; non-destructive image crop *(PhotoCraft idea)*.
- [ ] Masks (vector, alpha, luminance), group isolation, `plus-darker` workaround (invert + `plus-lighter`).
- [ ] Workarounds: negative auto-layout gap, rotated children in auto-layout, text strokes outside/inside.
- [ ] Lint: "non-portable effect" rule with export fallbacks.

### Phase 10 — Desktop (Electron) + in-canvas agent · M
*(Research deferred until we get here.)* Electron shell running the same server; `capturePage` for screenshots; native menus; project folder association; in-canvas agent box running `claude -p` / `codex exec` with the canvas MCP; Windows packaging first.

### Later — Motion & interaction
*(Decision 6; research [09](docs/research/09-interactions-animation-dialkit.md) + [22](docs/research/22-tango-agent-bridge-and-patches.md) §4.)* Motion as data (states, interactions, timelines, `params`), sandboxed preview, agent-built DialKit panel. From tango: tuning controls are document data that the engine never clamps (only the control does), Reset returns to the agent's start values; springs as response/damping and easing as `cubic-bezier(...)` text; `get_changes` reports tuned motion in CSS / `motion/react` form.

### Backlog (only if needed)
Sandboxed `run_script` tool · clickable prototype flows (motion Level 5) · Figma clipboard paste (kiwi decode) · `.fig` import · real code components on canvas · version-history UI · design-system extraction from an existing site · linesweeper (WASM) as a third boolean engine · node/patch graph editor (Origami/tango style) as a second view over the motion data, only after Motion & interaction and clickable flows ([22](docs/research/22-tango-agent-bridge-and-patches.md) §5).

---

## 5. MCP tool set

Tools are thin adapters over `packages/commands`. Every tool has annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`), Zod input schema, and a steering error message on failure.

**Mutation result shape:** `{ ok, rev, undo_step, changed_ids, warnings, lint: summary, review: "not_viewed" | "viewed", next: hint }`. No auto-thumbnail (agent asks for screenshots explicitly; the result nudges it).

| Tool | What it does | Phase |
|---|---|---|
| `get_guide` | Workflow, design rules, tool tips; `topics` for depth (tango) | 3 |
| `get_canvas` | Pages, frames, positions, current selection | 3 |
| `get_design` | `view: outline \| html \| jsx \| props`, token budget with collapse/expand, `data-id`s | 3 |
| `create_frame` | New frame (name, size, position, page, optional initial HTML) | 3 |
| `write_html` | Replace a frame/node's content with HTML/JSX (+Tailwind), `baseRev` | 3 |
| `append_html` | Stream: `stream_id`, `seq`, chunk, `done` / `abort` | 3 |
| `edit_html` | Batch of str_replace edits on serialized HTML, `baseRev` | 3 |
| `update_nodes` | Atomic batch of ops: set props, rename, move, duplicate, delete, frame fit; later steps reference earlier results via `$ref`; one undo step | 3 |
| `history` | `undo` / `redo` / `undo_turn` / `list` | 3 |
| `baseline` | `mark` / `changes`: sketch-from-code round trip (tango `mark_baseline` / `get_changes`) | 3 |
| `variations` | `create` / `apply` / `clear` (tango) | 3–4 |
| `get_screenshot` | Real Chromium image, `maxEdge`, crop, widths, `compare_to` (before/after or reference) | 3 basic, 4 full |
| `list_commands` / `run_command` | Discover and run any registry command (long tail) | 3 |
| `lint` | Findings; `fix: true` applies safe fixes as one undo step | 4 |
| `tokens` | Get/set DTCG tokens and modes | 4 |
| `components` | Create/list/get, instances, props, swap | 5 |
| `export` | HTML / React / PNG / PDF / SVG | 6 |
| `vector` | Create from SVG path, boolean, flatten, outline stroke, icon search | 8 |

Target: ~12 core tools by end of Phase 3, ≤ 16 total. Paper ships ~22; FigCraft exposes 455 commands behind 24 tools via discovery — we follow that pattern at a smaller scale.

**Screenshot cost reference:** tokens ≈ ⌈w/28⌉ × ⌈h/28⌉; 1568px long edge ≈ 1.6k tokens; 512px ≈ 230 tokens.

---

## 6. Lint catalog (phase 4)

| Group | Rule | Severity | Auto-fix |
|---|---|---|---|
| Design system | Color near a token but not bound | warning | ✅ bind |
| | Raw value where a token exists (radius, shadow, font size) | warning | ✅ |
| | Broken token binding (token deleted/renamed) | error | ❌ |
| Scale | Spacing/padding/gap off scale | warning | ✅ snap |
| | Font size / line height off type scale | warning | ✅ |
| | Radius off scale | info | ✅ |
| Accessibility | Text contrast < 4.5:1 (3:1 large), WCAG 2.2, measured from pixels (render with text hidden, 5th percentile under each line) | error | ❌ suggest |
| | Non-text contrast < 3:1 (icons, control borders, focus) | warning | ❌ |
| | Target < 24px (WCAG 2.5.8) everywhere; < 44px on mobile-width frames | warning | ❌ |
| | Text < 12px | warning | ❌ |
| | axe-core semantic checks (alt text, heading order, landmarks, labels) | varies | ❌ |
| Layout bugs | Text overflowing/clipped | error | ❌ |
| | Child outside frame bounds | warning | ❌ |
| | Unintended sibling overlap | warning | ❌ |
| | Absolute positioning faking layout inside auto-layout | info | ❌ suggest |
| | Fixed widths that break at other frame widths | warning | ❌ |
| Consistency | Near-duplicate colors: CIEDE2000 ≤ 2 | warning | ✅ merge |
| | Similar colors: CIEDE2000 2–5 | info | ❌ |
| | Inconsistent gaps between sibling items | warning | ✅ |
| | Too many distinct radii/font sizes in a frame | info | ❌ |
| AI-slop | Generic agent habits: placeholder copy, gratuitous gradients, emoji icons, uniform "card soup", centered-everything layouts | needs-review | ❌ *(FigCraft-inspired)* |
| Portability | Effect with no clean export equivalent | info | ❌ fallback |

Thresholds and scales come from `tokens.json`; rules toggle in `lint.json`; presets: `recommended`, `strict`, `accessibility`.

---

## 7. Screenshot pipeline

1. Agent calls `get_screenshot`.
2. Server checks the render cache `(frame, rev, width, dsf, theme)`.
3. On miss: a warm shell page (fonts, tokens, frame-runtime preloaded) receives the tree via `evaluate`, waits for fonts and images.
4. Capture via CDP (clip to node if cropping; DSF per request), resize with `sharp` to `maxEdge`.
5. Return image + text summary (element map `[{ id, name, box }]` in returned-image pixels). No `structuredContent` on image tools.
6. `compare_to`: pixelmatch regions → node ids, or side-by-side + similarity for references.
7. The same pass feeds lint measurements and LOD thumbnails.

Works when the editor is closed.

---

## 8. What we take from each repo

"Code" = we may copy code. "Idea" = we rebuild it ourselves.

| Source | What we take | How |
|---|---|---|
| **doop** (AGPL) | HTML frames in iframes; two-level zoom sharpness; streaming `append_html`, str_replace `edit_html`; per-call journal undo; "screenshot and check" nudges; `claude -p` runner (P10) | Idea only |
| **open-pencil** (MIT) | Vector network + path code; selection rules (`hitTestSelectable`); snap/geometry math; JSX round-trip + id matching; lint/analyze + pixel-diff tool design; tool schemas via Standard Schema | Code where it lifts cleanly + ideas |
| **FigCraft / VectorCraft / PhotoCraft** (MIT/Apache) | One command registry for UI/CLI/MCP/tests; `list_commands` + atomic `batch` with `$ref`; folder sandbox; `design_context`/`compare_design` output shapes; AI-slop lint; auto-layout parity test list; fuzz/junk-param/agent-task tests; shape builder, appearance panel, adjustment layers | Ideas (+ test case lists) |
| **Penpot** (MPL) | Override attribute groups; change-op log; auto-layout semantics | Idea |
| **Onlook v2** (Apache) | Electron structure (P10); snapshot cache for offscreen frames; browser-first "lab mode" | Code/idea |
| **paper-mirror** (MIT) | **Design system (DESIGN.md), made monochrome**; local font discovery; MCP stdio client | Code |
| **tldraw / Excalidraw** | Camera/input handling, `inputMode` setting, canvas-drawn selection overlay | Idea |
| **Paper** (product) | Shape of the agent tool list | Idea |
| **Frameground** (MIT) | Project files on disk that agents and git can work with directly | Idea |
| **tango** (MIT) | `preview` on writes, static warnings with closest matches, topic guide, pacing guide, sketch-from-code `mark_baseline`/`get_changes` + `/sketch` `/apply` plugin, variations, edge-profile compare; later: controls as data, motion as code-shaped values, patch graph (backlog) | Idea |
| **GrapesJS** (BSD-3) | Tool naming, HTML/CSS parse/export ideas | Idea |

This is personal use, so AGPL doesn't restrict us, but we still don't copy doop code so the project stays clean if it's ever shared.

---

## 9. Testing strategy
- **Unit (Vitest):** schema + migrations, ops apply/invert, gesture transactions, journal replay, codec round-trips (node → HTML → node lossless), props⇄CSS table against the auto-layout parity cases, lint rules, token compiler, export snapshots.
- **Visual (Playwright):** reference frames vs stored baselines; pinned Chromium flags; per-category tolerances.
- **Figma golden pipeline (optional, P9):** export reference frames via Figma REST, convert with a test-only importer, compare with tolerances.
- **Export verification:** exported React rendered and diffed against the canvas.
- **MCP:** fuzz and junk-parameter tests per tool; MCP Inspector checks; eval harness (~20 tasks via `claude -p` and `codex exec`) tracking success, calls, tokens.
- **Perf:** benchmark project (P7) in a headed browser against the §4 Phase 7 metrics.

---

## 10. Before Phase 0
- [ ] Upgrade Node to 24 LTS (e.g. `winget install OpenJS.NodeJS.LTS` or nodejs.org installer).
- [ ] Answer the open questions below.

## 11. Decisions so far (2026-12-01)
1. **What gets designed:** UI, plus the SVG/vector art most people make in Figma → vectors matter; basic shapes + SVG import move into Phase 2, pen/booleans move earlier (see proposed order).
2. **Who leads:** both, equally. Human designs with the agent assisting, and the agent designs with the human correcting. Needs: agent sees your selection, soft locks + `baseRev` rejection instead of overwrites, `undo_turn`, visible agent presence, agent reads tokens/system.
3. **Where designs go:** only frames/components you choose are exported to code (React + Tailwind into a chosen repo folder, re-export updates the same files; or agent-assisted export into the real repo). Everything else stays on the canvas in the `.canvas/` format.
4. **In-canvas agent box:** undecided; stays last.
5. **Theme:** always dark. No light theme, ever.
6. **Animation & interactions:** wanted, but **later**. Research done ([09](docs/research/09-interactions-animation-dialkit.md)): motion stored as data (states, interactions, timelines, a tunable `params` table), played only in a sandboxed preview window (▶ chip / `P`), agent-generated DialKit 2.x panel from `params`, filmstrip "eyes", export to CSS or `motion/react`. Levels 0–4 planned as a late phase; Level 5 (clickable prototypes) to backlog unless changed.

### Proposed (awaiting confirmation)
- **New ideas from brainstorm:**
  - **Design System Studio:** a System page per project (foundations/tokens, components, patterns, rules). Rules are either checkable (lint, incl. plain-English → rule conversion) or written guidelines; agent gets a compact system summary every session; lint flags hand-built copies of existing components. Stored in `.canvas/system/`.
  - **Design System Playbook:** distilled (own words, no copied text) from the user's design-system books + public production systems (Material 3, Carbon, Primer, Polaris, Atlassian, HIG, Radix/shadcn) → token tiers, component conventions, default rules.
  - **Skills shelf:** browse `~/.claude/skills` + project skills, toggle active skills per project, "apply skills to selection" requests the agent picks up. Cap active skills for token cost.
  - **From Paper's open source ([08](docs/research/08-paper-open-source.md)):** thin per-agent plugin layout, a `finish` tool / turn boundary, font availability in `get_canvas`, find + computed values in `get_design`, "font not available" lint, `tokens import` from repo CSS, `@paper-design/shaders` as a Phase 9 shader fill (pinned, baked to images when not live).
- **Inline code editing beside the canvas ([10](docs/research/10-inline-code-editing-lunagraph.md)):** CodeMirror 6 (not Monaco). Phase 3: read-only Code tab (reuses `get_design`) + per-layer CSS/Tailwind field. After Phase 4: editable code panel for the selected subtree (parse in a worker → diff by `data-id` → ops, debounced live preview, one undo step per commit, last good preview kept on broken code, guard on mass deletions, edited nodes locked from agents, stale commits refused). Phase 6: editable JSX + Tailwind mode. Requirements: codec runs in browser + server; print→parse→print must be stable; add an `attrs` field to Node for `href`, `alt`, `aria-*` etc. Model: open-pencil's code panel (MIT).
- **Proposed phase order:** 0 Foundations → 1 Canvas → 2 Editing by hand (+ basic shapes, SVG import) → 3 Agents join → 4 Agent eyes → 5 Design System Studio (incl. components, rules, skills shelf) → 6 Vectors & pen → 7 Export to code → 8 Speed → 9 Visual effects → 10 Motion & interaction → 11 Desktop + agent box.

### Still open
- Which design-system books (and where), for the Playbook.
- Confirm the proposed phase order.

## 12. Research index
| Doc | Covers |
|---|---|
| [00-architecture-and-foundations](docs/research/00-architecture-and-foundations.md) | Tooling, state, schema, server, persistence, undo, UI primitives |
| [01-canvas-core-and-performance](docs/research/01-canvas-core-and-performance.md) | Camera/input, iframes, zoom, runtime, overlay, LOD, benchmarks (with measurements) |
| [02-direct-editing](docs/research/02-direct-editing.md) | Selection, transforms, snapping, auto-layout DnD, panels, text, clipboard, shortcuts, layers |
| [03-mcp-and-agent-bridge](docs/research/03-mcp-and-agent-bridge.md) | MCP spec 2026-07-28, security, tool design, tool spec, images, evals, integration, codec |
| [04-eyes-lint-tokens-export](docs/research/04-eyes-lint-tokens-export.md) | Render service, screenshots for LLMs, diff, DTCG tokens, lint, React/Tailwind export |
| [05-components-vectors-fidelity](docs/research/05-components-vectors-fidelity.md) | Components/overrides/slots, vectors/booleans, CSS fidelity, golden tests |
| [06-photoshop-illustrator-oss-ideas](docs/research/06-photoshop-illustrator-oss-ideas.md) | PhotoCraft, VectorCraft, FigCraft, Graphite, Inkscape ideas |
| [07-figcraft-deep-dive](docs/research/07-figcraft-deep-dive.md) | FigCraft architecture, MCP discovery pattern, what to borrow |
| [08-paper-open-source](docs/research/08-paper-open-source.md) | Paper's public repos, agent plugins, tool names, shaders |
| [09-interactions-animation-dialkit](docs/research/09-interactions-animation-dialkit.md) | Interactions/animation levels, motion data model, preview window, DialKit 2.x |
| [10-inline-code-editing-lunagraph](docs/research/10-inline-code-editing-lunagraph.md) | Code panel beside the canvas, Lunagraph, survey of code+canvas tools |
| [22-tango-agent-bridge-and-patches](docs/research/22-tango-agent-bridge-and-patches.md) | tango: agent tools, sketch-from-code round trip, variations, compare, motion controls, patch graph |
