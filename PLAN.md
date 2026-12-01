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
| Workspace | pnpm 12 workspaces + version catalogs; no Turborepo/Nx |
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

## 3. Design system (extracted from paper-mirror, made monochrome)

Full spec: [`DESIGN.md`](DESIGN.md). Source: `paper-mirror/web/style.css`. We keep its structure, spacing, motion, glass, grain and component patterns. Every hue is removed: the green accent (`#7ed5a1`), amber status (`#fbbf24`, `#e0af57`), blue focus (`#2563eb`), and the green-tinted neutrals (`#eceeec`, `#a3a89f`, `#222620`, `#f3f5f1`) become pure neutrals. Implemented as `tokens.css` + CSS Modules on Base UI primitives. Dark theme only, permanently (no light theme).

### 3.1 Color tokens (pure neutral)

| Token | Value | Use |
|---|---|---|
| `--bg-0` | `#020202` | app background (+ grain averages to ≈ `#0a0a0a`) |
| `--bg-canvas` | `#0a0a0a` | infinite canvas background |
| `--surface-1` | `#171717` | panels, menus, cards, tooltips |
| `--surface-2` | `#222222` | dialogs |
| `--hairline` | `#262626` | panel borders, dividers |
| `--line` | `rgb(255 255 255 / 8%)` | hairlines on glass |
| `--line-strong` | `rgb(255 255 255 / 16%)` | kbd chips, input borders |
| `--fill-hover` | `rgb(255 255 255 / 5%)` | row hover |
| `--fill-hover-2` | `rgb(255 255 255 / 8%)` | icon button hover |
| `--fill-active` | `rgb(255 255 255 / 10%)` | pressed / open button |
| `--fill-selected` | `rgb(255 255 255 / 11%)` | selected segment thumb, selected row |
| `--fg` | `#fafafa` | primary text |
| `--fg-2` | `#e5e5e5` | menu text, row labels |
| `--fg-3` | `#d4d4d4` | highlighted secondary, checked icons |
| `--fg-muted` | `#a3a3a3` | secondary text |
| `--fg-icon` | `#8f8f8f` | idle icons on glass |
| `--fg-subtle` | `#737373` | idle icons, trailing hints |
| `--fg-faint` | `#525252` | underlines, disabled |
| `--inverse-bg` | `#ffffff` | primary button / chip |
| `--inverse-fg` | `#0a0a0a` | text on inverse |
| `--focus` | `rgb(255 255 255 / 90%)` | focus ring |
| `--glass` | `rgb(23 23 23 / 72%)` | floating toolbar + menus |
| `--glass-filter` | `blur(32px) saturate(100%) brightness(0.4)` | backdrop (no saturation boost, so colorful frames don't tint the UI) |

**Status without color:** connected = solid `--fg` dot; connecting = pulsing `--fg-subtle` dot. Lint severity uses icon shape/weight: error = filled circle-alert, warning = outline triangle, info = outline circle, needs-review = outline eye.

### 3.2 Canvas overlay (monochrome on any background)
Drawn on a **screen-space canvas2D** (DPR-aware), not SVG (tldraw saw up to 25× faster selection indicators after moving to canvas).
- **Selection outline:** 1px `#fff` inner + 1px `#000` outer.
- **Hover outline:** same at 50% opacity.
- **Handles:** 8×8 `#fff` squares, 1px `#0a0a0a` border.
- **Snap guides / measurements / spacing:** a second canvas with `mix-blend-mode: difference` (auto-inverts against whatever is under it); labels as inverse chips (11px).
- **Agent presence:** dashed dual-stroke outline + inverse chip "Claude · writing…".

### 3.3 Typography
- **Inter Variable** (100–900), antialiased. Mono: `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`.
- UI scale: **11** kbd/chips · **12** panel labels, tooltips · **13** menu rows, layers · **14** inputs, dialog body · **18** titles.
- Weights: 400 body · 500 labels/buttons · 650 dialog headings (`-0.01em`).
- `tabular-nums` in number inputs; `text-wrap: pretty` / `balance`.

### 3.4 Spacing, sizes, radii
- Spacing: `2 · 4 · 6 · 8 · 10 · 12 · 14 · 16 · 24 · 44`.
- Heights: 28 icon buttons/panel inputs · 30 pill segments · 36 dialog buttons · 38 command pill.
- Row ("card-row"): `16px icon · 10px gap · 1fr text [· 16px trailing]`, padding `8px 10px`.
- Radii: 4 · 6 · 8 · 12 · 18 · 999. Icons: Lucide 16px.

### 3.5 Elevation
- Menus/cards: `--surface-1` + inset 1px hairline. **No drop shadows.** Only dialogs: `0 24px 64px rgb(0 0 0 / 45%)`, backdrop `rgb(0 0 0 / 55%)`.
- Glass on a `::before` layer; `prefers-reduced-transparency` → solid `#171717`.

### 3.6 Motion
| Motion | Spec |
|---|---|
| Popover/menu enter | 200ms `cubic-bezier(0.32, 0.72, 0, 1)`, opacity + scale 0.97→1, origin = trigger |
| Popover/menu exit | 100–120ms `ease-in` |
| Tooltip | scale 0.6→1, 220ms in / 100–120ms out |
| Press | `scale: 0.96`, 150ms ease-out |
| Hover | 150ms ease |
| Icon/label swap | 260ms `cubic-bezier(0.25, 0.1, 0, 1)`, leaving item scale 0.5 + `blur(3px)`; stacked grid cell so width never jumps |
| Segmented thumb | 240ms `cubic-bezier(0.645, 0.045, 0.355, 1)` |
| Dialog | 220ms in / 150ms out, `@starting-style` |
| Reduced motion | opacity-only ≤100ms; grain animation off |

### 3.7 Signature details
TV-static grain behind app chrome (never over frames, paused while panning, toggleable) · floating glass tool pill at bottom center · width-stable swaps · kbd chips · invisible hover bridge under hover-cards.

### 3.8 Base components (`packages/ui`)
Button (primary = inverse, secondary = hairline, ghost) · IconButton · SegmentedControl · Menu/ContextMenu · Popover · Tooltip · Dialog · CardRow · Kbd · Input · NumberField (scrub, math expressions, `Mixed`) · Select · Toggle · ColorField (OKLCH + EyeDropper) · Tabs · Tree · ResizablePanel · Toast · StatusDot.

### 3.9 Editor layout
Left 240px: Pages · Layers · Assets (P5). Right 280px: Design / Lint / Export tabs. Bottom center: glass tool pill (Move, Frame, Rect, Text, Image, Pen (P8), Hand). Top: project menu left; zoom %, agent status, lint count right.

---

## 4. Phases

Each phase ends in something usable. Sizes: **S** (days), **M** (1–2 weeks), **L** (2–4 weeks).

### Phase 0 — Foundations · S
**Goal:** skeleton, schema, persistence core, design system.
- [ ] **Upgrade to Node 24 LTS.** pnpm 12 workspace + catalogs, TS 7 `noEmit`, Biome, Vitest, Playwright.
- [ ] `packages/ui`: `tokens.css` (§3), Inter + Lucide, base components on Base UI; playground page.
- [ ] `packages/schema`: Node/Op types + Zod schemas, `formatVersion`, migration runner.
- [ ] `packages/commands`: registry shape (`id`, input schema, handler, `readOnly`/`destructive` metadata, label/shortcut) — every later feature registers here.
- [ ] `packages/ops`: transactions, inverse ops, undo/redo, `beforeId` moves, gesture transactions.
- [ ] Server: Hono + ws on `127.0.0.1`, Host/Origin checks, token file, `server.json` lock (one server per project), versioned JSON message protocol (request ids, coalesced presence, never-dropped patches), pino.
- [ ] Persistence: journal-first, atomic debounced frame writes, startup replay, watcher with own-write detection.
- [ ] Doc store in the editor with per-node subscriptions; `pnpm dev` runs server + Vite (proxying API and WS).
- [ ] Project open/create → `.canvas/`.

**Done when:** `pnpm dev` opens the dark monochrome editor shell; killing the server mid-edit loses nothing on restart.

### Phase 1 — Canvas core · M
**Goal:** infinite canvas with frames rendered from the document, smooth from the start.
- [ ] Camera outside React, one rAF loop. Ctrl/Cmd+wheel and trackpad pinch → zoom to cursor (`exp(-clamp(dy,±24)*0.01)`); wheel → pan; space-drag and middle-drag (cancel `mousedown` to stop Windows autoscroll); `inputMode: auto|trackpad|mouse` setting; no inertia. Zoom shortcuts, zoom-to-fit.
- [ ] Two-level zoom: `transform` while moving; ~150ms after settling apply integer CSS `zoom = ceil(z)` for sharp re-raster (verified in current Chrome).
- [ ] Frames: same-origin `srcdoc` iframes, **no scripts inside**, CSP set. `frame-runtime` (editor realm) builds the DOM once (fragment / `innerHTML`) and patches through an id→element map; DOM writes batched first, reads after (never interleaved).
- [ ] `codec` props→CSS table for: auto-layout, sizing, fills, strokes (overlay pseudo-element), radius, shadows, blurs, text basics.
- [ ] **LOD skeleton:** frames are *live* when on-screen width ≥ ~240px (with hysteresis), capped at ~16 live; others *parked* (iframe kept, hidden) or *placeholder* (rect + title). Same-origin frames share the main thread, so this is needed from day one.
- [ ] Create/move/resize/rename/delete/duplicate frames; pages.
- [ ] Undo/redo wired to all of the above.

**Done when:** 50+ frames pan/zoom smoothly with sharp text; reload restores everything.

### Phase 2 — Direct editing · L
**Goal:** Figma-like hands-on editing. Built in order:

**2a. Selection & overlay**
- [ ] Overlay captures all pointer input; iframes get `pointer-events: none`.
- [ ] Hit-test by calling into the frame directly (`contentDocument.elementsFromPoint`) + Figma selection rules over the tree (click = top-level in frame, double-click enters, Ctrl+click deep select, Shift multi; marquee = touch inside frames) *(rules from open-pencil `hitTestSelectable`, MIT)*.
- [ ] Rects measured on demand, cached per frame revision; one ResizeObserver per frame root; Flatbush index per frame for marquee/snapping.

**2b. Transform**
- [ ] Move/resize/rotate with handles; Shift aspect / 15° rotation; Alt from center; multi-selection box. Resizing a Hug/Fill axis → Fixed; dragging a text side → fixed width + auto height; Ctrl ignores constraints when resizing a frame.
- [ ] Rounding: floats rounded to 0.01 on commit; pixel-grid snapping on by default.

**2c. Snapping & measurement** (`packages/geometry`)
- [ ] 8 screen-px threshold; edges, centers, equal-spacing (tldraw-style); only visible siblings; Ctrl disables while moving; Alt-hover red measurement lines.

**2d. Auto-layout drag & drop**
- [ ] Live sibling reflow (FLIP-animated), insertion bar when moving between containers, wrap midpoint rules, Ctrl-drag = absolute ("ignore auto layout").

**2e. Panels**
- [ ] Layers panel: Headless Tree + virtualized rows, rename, drag reorder, hide/lock, selection sync; fast at 10k nodes.
- [ ] Properties panel v1: auto-layout (direction, gap incl. auto, padding, 3×3 alignment, wrap, clip); sizing Fixed/Hug/Fill + min/max; X/Y, rotation, constraints; **appearance** (multiple fills incl. linear/radial/angular, multiple strokes with per-side width, inside/center/outside, dash); radius per corner; corner smoothing; opacity, blend; effects (drop/inner shadow, layer/background blur); text (local fonts via `queryLocalFonts`, weight, size, line height, letter spacing, align, case, decoration, resizing, max lines, vertical trim `text-box`); `tag` (semantic element).
- [ ] Mixed values across multi-selection; scrub with pointer capture (pointer lock optional); math in inputs (`Mixed+10`); one undo step per scrub via gesture transactions.
- [ ] Color: OKLCH picker (culori) + EyeDropper API.

**2f. Text, tools, clipboard, shortcuts**
- [ ] Inline text: Lexical 0.53 mounted inside the frame only while editing; runs ⇄ Lexical nodes; IME-safe; paste sanitized; one undo step per edit session; agent writes to that node blocked while you type.
- [ ] Insert tools: Frame (F), Rectangle (R), Text (T), Image (drop/paste file).
- [ ] Clipboard: copy writes HTML with our JSON embedded (Figma's trick) + `web application/x-canvas-studio+json`; paste routes internal JSON → images → SVG → plain text. (Paste arbitrary HTML as nodes arrives in Phase 3 with the codec parser.)
- [ ] Shortcuts via the command registry (tinykeys, `event.code`); cheat-sheet dialog. Note: Ctrl+W/T/N/Tab can't be captured in a browser tab.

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
- [ ] Undo: each tool call = one step (`author: agent`), `undo_turn` groups a turn; selective undo refuses if you edited the same fields since.
- [ ] **Minimal render service + `get_screenshot`** (moved up from Phase 4) so agents can see from day one; also enables the snapshot LOD tier.
- [ ] Agent presence (dashed outline + chip), activity feed.
- [ ] Guide + server `instructions`: workflow, design rules, "screenshot and lint before finishing".
- [ ] Folder sandbox: file-touching commands limited to the project folder; all file access through one module *(FigCraft)*.
- [ ] Integration: `claude mcp add` (stdio + http) docs, `.mcp.json`; Codex `config.toml` entry; **Claude Code plugin** in `plugin/` (MCP config, `canvas-design` SKILL.md, optional Stop hook enforcing screenshot+lint); same SKILL.md under `.agents/skills` for Codex.
- [ ] **Eval harness:** ~20 design tasks run through `claude -p` and `codex exec`; track success, tool calls, tokens; plus fuzz/junk-parameter tests for every tool *(Anthropic tool-writing guidance, FigCraft tests)*.
- [ ] Verify early: Codex's 2026-07-28 opt-in key and its `structuredContent` vs `content` behavior (from older source; may have changed).

**Done when:** from Claude Code or Codex, "design a pricing page on a new frame" streams in live, the agent screenshots and corrects it, and one `undo_turn` removes it.

### Phase 4 — Agent eyes: screenshots, tokens, lint · M
**Goal:** the agent sees real pixels and fixes its own mistakes.
- [ ] Render service: 2–3 warm Playwright `chromium-headless-shell` "shell" pages with fonts, tokens and frame-runtime preloaded; trees patched in via `evaluate` (no `setContent`); raw CDP for per-job DSF and `optimizeForSpeed`; cache by `(frame, rev, width, dsf, theme)`; deterministic (fonts ready, animations/caret off, pinned flags).
- [ ] `get_screenshot` full: `maxEdge` default 1568 (hard cap 2000), overview + zoomed crops, multiple widths, element map in returned-image pixel space; numbered marks **off by default** (weak evidence they help). Image tools return image + text only (Codex drops images when `structuredContent` is present).
- [ ] `compare_to` / diff: pixelmatch 8 regions mapped to node ids; reference compare = side-by-side + similarity score.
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

### Backlog (only if needed)
Sandboxed `run_script` tool · clickable prototype flows (motion Level 5) · Figma clipboard paste (kiwi decode) · `.fig` import · real code components on canvas · version-history UI · design-system extraction from an existing site · linesweeper (WASM) as a third boolean engine.

---

## 5. MCP tool set

Tools are thin adapters over `packages/commands`. Every tool has annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`), Zod input schema, and a steering error message on failure.

**Mutation result shape:** `{ ok, rev, undo_step, changed_ids, warnings, lint: summary, review: "not_viewed" | "viewed", next: hint }`. No auto-thumbnail (agent asks for screenshots explicitly; the result nudges it).

| Tool | What it does | Phase |
|---|---|---|
| `get_guide` | Workflow, design rules, tool tips | 3 |
| `get_canvas` | Pages, frames, positions, current selection | 3 |
| `get_design` | `view: outline \| html \| jsx \| props`, token budget with collapse/expand, `data-id`s | 3 |
| `create_frame` | New frame (name, size, position, page, optional initial HTML) | 3 |
| `write_html` | Replace a frame/node's content with HTML/JSX (+Tailwind), `baseRev` | 3 |
| `append_html` | Stream: `stream_id`, `seq`, chunk, `done` / `abort` | 3 |
| `edit_html` | Batch of str_replace edits on serialized HTML, `baseRev` | 3 |
| `update_nodes` | Atomic batch of ops: set props, rename, move, duplicate, delete, frame fit; later steps reference earlier results via `$ref`; one undo step | 3 |
| `history` | `undo` / `redo` / `undo_turn` / `list` | 3 |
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
| **paper-mirror** (MIT) | **Design system (§3), made monochrome**; local font discovery; MCP stdio client | Code |
| **tldraw / Excalidraw** | Camera/input handling, `inputMode` setting, canvas-drawn selection overlay | Idea |
| **Paper** (product) | Shape of the agent tool list | Idea |
| **Frameground** (MIT) | Project files on disk that agents and git can work with directly | Idea |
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
