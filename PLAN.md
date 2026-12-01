# Canvas Studio — Build Plan

A personal, local-only design canvas with Figma-level editing, where AI agents (Claude Code, Codex) design directly on the canvas through MCP, like Paper. Web app on localhost first, Electron wrapper later.

> Status: **planning**. No code written yet. This file is the source of truth for scope and order.

---

## 0. Principles

1. **Local and personal.** No accounts, no cloud, no telemetry, no billing, no multiplayer. Files live in your project folder.
2. **Lean.** Every feature must earn its place. If a reference repo has it, that is not a reason to build it.
3. **Real web output.** Designs are rendered as real HTML/CSS in Chromium, so what you see is what ships.
4. **Agents are first-class users.** Everything you can do by hand, an agent can do through a tool, and the agent can *see* the result (real screenshots + lint).
5. **One shared undo history.** Human and agent edits live in the same history, each agent tool call is one step.
6. **Desktop-ready from day one.** Server (Node) and UI (web) are separate, so Electron later is a wrapper, not a rewrite.

### Non-goals (explicitly cut)
Auth/users/teams · cloud sync/hosting · real-time multiplayer · comments · prototyping links/player · plugins marketplace · billing · analytics/telemetry · i18n · mobile/iOS/Android apps · Chrome extension · per-tool plugins (one MCP server serves every agent) · `.fig` file import (maybe later, see backlog).

---

## 1. Architecture

**Decision: A2 — structured design document, rendered as real HTML/CSS.**
The source of truth is a JSON node tree using Figma's vocabulary (auto-layout, fixed/hug/fill, fills, strokes, effects, text runs, components). It is rendered to real DOM inside iframes. Agents write HTML/JSX or targeted ops; both are parsed into the same tree.

```
┌──────────────────────────── Editor UI (React + Vite, localhost) ─────────────────────────────┐
│  Infinite canvas (camera)   Frames = same-origin iframes + frame-runtime   Overlay (handles)  │
│  Layers panel   Properties panel   Toolbar   Lint panel   Agent activity                      │
└───────────────▲──────────────────────────────────────────────────────────────────────────────┘
                │ WebSocket (ops, presence, selection, patches)
┌───────────────┴──────────────────────── Local server (Node) ─────────────────────────────────┐
│  Document store (files on disk, chokidar watch)   Op journal + undo/redo + revisions          │
│  Parser/serializer (HTML/JSX ⇄ node tree, stable data-ids)                                   │
│  Render service (headless Chromium via Playwright → screenshots, measurements)               │
│  Lint engine (rules over tree + measured render)    Exporter (HTML/CSS, React+Tailwind)      │
│  MCP server (stdio + Streamable HTTP)                                                         │
└───────────────▲──────────────────────────────────────────────────────────────────────────────┘
                │ MCP
        Claude Code · Codex · any MCP client
```

- **The server owns the document.** The editor and agents are both *clients* that send ops. This means MCP works even if the editor tab is closed, and Electron later just runs the same server in its main process.
- **Ops, not snapshots.** Every change (human drag, agent write) becomes a list of ops (`create`, `update`, `move`, `delete`, `reorder`) with inverses. Undo, conflict checks, and live sync all use ops.

### Tech stack

| Concern | Choice |
|---|---|
| Language / tooling | TypeScript, pnpm workspaces, Vite |
| Editor UI | React 19, Zustand (editor state), camera state outside React |
| Server | Node 22, `ws`, `chokidar` |
| MCP | `@modelcontextprotocol/sdk` (stdio + Streamable HTTP) |
| Schema / validation | Valibot (shared between editor, server, MCP tool schemas) |
| HTML/JSX parsing | `parse5` (HTML), `@babel/parser` (JSX) |
| Rich text | Lexical (mounted only on the text node being edited) |
| Screenshots / measuring | Playwright Chromium (later: Electron `webContents.capturePage`) |
| Image diff | `pixelmatch` |
| Vectors (phase 8) | `pathkit-wasm` (Skia PathOps), `bezier-js`, `svgo`, `svg-path-commander` |
| Squircles | CSS `corner-shape: superellipse()` (Chrome 139+), `figma-squircle` for exact |
| Icons (editor UI) | Lucide |
| Font | Inter Variable |
| Desktop (phase 10) | Electron + electron-vite + electron-builder |

### Repository layout

```
canvas-studio/
  apps/
    editor/              React editor UI
    server/              Node server: store, ops, ws, render, lint, export, mcp entry
  packages/
    schema/              Node tree types + Valibot schemas + op types (shared)
    ops/                 apply/invert ops, journal, undo/redo, rebase checks
    frame-runtime/       script injected into every frame iframe (patching, hit-test, rects, text edit host)
    codec/               HTML/JSX ⇄ node tree, data-id stamping, CSS mapping (node props ⇄ CSS)
    render/              headless Chromium pool, screenshot, measure
    lint/                rules, findings, fixes
    export/              HTML/CSS + React/Tailwind codegen
    mcp/                 tool definitions (one ToolDef → MCP + internal use)
    ui/                  design system: tokens.css + base components
  desktop/               (phase 10) Electron shell
  PLAN.md
```

### On-disk project format (inside any project folder)

```
<your-project>/
  .canvas/
    canvas.json          pages, frame placement (x, y, w, h), canvas settings
    frames/<frameId>.json   one file per frame (node tree) → clean git diffs
    components/<id>.json    main components (phase 5)
    tokens.json          design tokens: colors, spacing scale, type scale, radii, shadows
    assets/              images, fonts
    history/             op journal + per-frame version snapshots (gitignored)
    lint.json            rule toggles (optional)
```

Agents should use MCP tools. Direct edits to `frames/*.json` also work: the server watches the folder, validates with the schema, and applies a diff as ops (bad files are rejected with a readable error, never half-applied).

---

## 2. Data model (summary)

```ts
Node {
  id: string                 // stable, stamped as data-id in HTML/JSX the agent reads
  type: 'frame' | 'text' | 'image' | 'vector' | 'instance' | 'boolean' (phase 8)
  name: string
  children?: string[]
  // geometry
  position: 'auto' | 'absolute'          // auto = participates in parent auto-layout
  x, y, rotation, flipX, flipY
  width:  { mode: 'fixed'|'hug'|'fill', value?, min?, max? }
  height: { mode: 'fixed'|'hug'|'fill', value?, min?, max? }
  constraints?: { h: 'left'|'right'|'leftRight'|'center'|'scale', v: ... }
  // auto-layout (frames)
  layout?: { mode: 'none'|'row'|'column'|'grid', gap, rowGap, padding[4], align, justify,
             wrap, spaceBetween, clip, grid?: {...} }
  // paint
  fills: Paint[]            // solid | linear | radial | angular | diamond | image, each with opacity + blend
  strokes: Stroke[]         // paint + width (per-side) + align inside|center|outside + dash
  radius: [tl, tr, br, bl], cornerSmoothing
  effects: Effect[]         // dropShadow | innerShadow | layerBlur | backgroundBlur (+ advanced in phase 9)
  opacity, blendMode, isolate, hidden, locked
  // text
  text?: { characters: string, runs: StyleRun[], resizing: 'autoWidth'|'autoHeight'|'fixed',
           align, verticalTrim, maxLines, paragraphSpacing, ... }
  // escape hatch
  css?: Record<string, string>   // anything the panel doesn't model (from agent HTML)
  tokenBindings?: Record<propPath, tokenName>
}
```

The `codec` package owns a single **node props ⇄ CSS** mapping table (Figma vocabulary → CSS). Rendering, HTML export, React export, and parsing agent HTML all use the same table.

---

## 3. Design system (extracted from paper-mirror, made monochrome)

Source: `paper-mirror/web/style.css`. We keep its structure, spacing, motion, glass, grain and component patterns. We remove every hue: the green accent (`#7ed5a1`), amber status (`#fbbf24`, `#e0af57`), blue focus (`#2563eb`), and the slightly green-tinted neutrals (`#eceeec`, `#a3a89f`, `#222620`, `#f3f5f1`) become pure neutrals.

Dark theme only (like the source). Light theme is a later, optional token swap.

### 3.1 Color tokens (pure neutral)

| Token | Value | Use |
|---|---|---|
| `--bg-0` | `#020202` | app background (+ grain averages to ≈ `#0a0a0a`) |
| `--bg-canvas` | `#0a0a0a` | infinite canvas background |
| `--surface-1` | `#171717` | panels, menus, cards, tooltips (solid) |
| `--surface-2` | `#222222` | dialogs |
| `--hairline` | `#262626` | panel borders, dividers (solid) |
| `--line` | `rgb(255 255 255 / 8%)` | hairlines on glass |
| `--line-strong` | `rgb(255 255 255 / 16%)` | kbd chips, input borders |
| `--fill-hover` | `rgb(255 255 255 / 5%)` | row hover |
| `--fill-hover-2` | `rgb(255 255 255 / 8%)` | icon button hover |
| `--fill-active` | `rgb(255 255 255 / 10%)` | pressed / open button |
| `--fill-selected` | `rgb(255 255 255 / 11%)` | selected segment thumb, selected row |
| `--fg` | `#fafafa` | primary text, titles |
| `--fg-2` | `#e5e5e5` | menu text, row labels |
| `--fg-3` | `#d4d4d4` | highlighted secondary, checked icons |
| `--fg-muted` | `#a3a3a3` | secondary text, descriptions |
| `--fg-icon` | `#8f8f8f` | idle icons on glass |
| `--fg-subtle` | `#737373` | idle icons, trailing hints |
| `--fg-faint` | `#525252` | underline colors, disabled |
| `--inverse-bg` | `#ffffff` | primary button / chip background |
| `--inverse-fg` | `#0a0a0a` | text on inverse |
| `--focus` | `rgb(255 255 255 / 90%)` | focus ring (was blue) |
| `--glass` | `rgb(23 23 23 / 72%)` | floating toolbar + menus |
| `--glass-filter` | `blur(32px) saturate(100%) brightness(0.4)` | backdrop (saturate dropped to 100% so colorful frames behind don't tint the UI) |

**Status without color:** connected = solid `--fg` dot; connecting = pulsing `--fg-subtle` dot; error = solid dot + icon + text. Lint severity uses **icon shape and weight**, not color: error = filled circle-alert, warning = outline triangle, info = outline circle.

### 3.2 Canvas overlay colors (monochrome on any background)
Designs can be any color, so overlays must stay visible on white and black frames without a hue:
- **Selection outline:** 1px `#fff` inner + 1px `#000` outer (dual stroke).
- **Hover outline:** same dual stroke at 50% opacity.
- **Resize handles:** 8×8 `#fff` squares, 1px `#0a0a0a` border, radius 1.
- **Snap guides / measurements / spacing:** 1px lines with `mix-blend-mode: difference` (auto-inverts against whatever is under them), labels as inverse chips (`#fff` bg, `#0a0a0a` text, 11px).
- **Agent presence:** dashed dual-stroke outline + inverse chip "Claude · writing…".
- **Multiplayer cursor colors:** none (single user).

### 3.3 Typography
- Family: **Inter Variable** (100–900), `-webkit-font-smoothing: antialiased`. Mono: `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`.
- Base: `16px / 1.5`.
- Scale used in UI: **11** (kbd, canvas chips) · **12** (panel labels, tooltips, fine print) · **13** (menu rows, layer names, body UI) · **14** (inputs, dialog body, commands) · **18** (dialog/empty-state titles).
- Weights: **400** body · **500** labels/titles/buttons · **650** dialog headings (`letter-spacing: -0.01em`).
- Numbers in the properties panel: `font-variant-numeric: tabular-nums`.
- `text-wrap: pretty` for paragraphs, `balance` for short centered copy.

### 3.4 Spacing, sizes, radii
- Spacing steps: `2 · 4 · 6 · 8 · 10 · 12 · 14 · 16 · 24 · 44`.
- Control heights: **28** icon buttons / panel inputs · **30** pill segments · **36** dialog buttons · **38** command pill.
- Row pattern ("card-row"): grid `16px icon lane · 10px gap · 1fr text [· 16px trailing]`, padding `8px 10px`.
- Radii: **4** small rows/kbd · **6** menu rows · **8** menus, cards, tooltips · **12** inputs-in-cards · **18** dialogs · **999** pills, icon buttons, toolbar.
- Icons: Lucide, 16px.

### 3.5 Elevation
- **"Elevated, not floating":** menus and cards get `--surface-1` + `inset 0 0 0 1px var(--hairline)` (or `outline: 1px solid var(--line)` on glass). **No drop shadows.**
- Only dialogs get a shadow: `0 24px 64px rgb(0 0 0 / 45%)`, backdrop `rgb(0 0 0 / 55%)`.
- Glass layer lives on a `::before` pseudo-element so menus inside can blur too. `prefers-reduced-transparency` → solid `#171717`.

### 3.6 Motion
| Motion | Spec |
|---|---|
| Popover/menu enter | 200ms `cubic-bezier(0.32, 0.72, 0, 1)`, opacity 0→1, scale 0.97→1, `transform-origin` = trigger |
| Popover/menu exit | 100–120ms `ease-in` (leaves faster than it arrives) |
| Tooltip enter / exit | scale 0.6→1, 220ms same curve / 100–120ms ease-in |
| Press | `scale: 0.96`, 150ms ease-out |
| Hover color/bg | 150ms ease |
| Icon/label swap | 260ms `cubic-bezier(0.25, 0.1, 0, 1)`: leaving item → opacity 0, scale 0.5, `blur(3px)`; arriving → sharp. Labels stacked in one grid cell so width never jumps |
| Segmented thumb | 240ms `cubic-bezier(0.645, 0.045, 0.355, 1)` |
| Dialog | 220ms in / 150ms out, with `@starting-style` |
| Status pulse | 1.6s ease-in-out, opacity 1→0.35 |
| Reduced motion | all scale/blur transitions off, opacity-only ≤100ms; grain animation off |

### 3.7 Signature details to keep
- **TV-static grain** behind the app chrome (SVG `feTurbulence`, 8% opacity, jumps 20×/s, GPU only). Never over frames. Toggle in settings; paused while panning.
- **Floating glass pill toolbar** (tools at the bottom center, like Paper), draggable.
- **Width-stable swaps** (`.stack` pattern) for Copy→Check, Play→Pause, etc.
- **kbd chips** in menus (`inset 0 0 0 1px rgb(255 255 255 / 16%)`, 11px/500).
- **Invisible hover bridge** under hover-cards so they don't close while moving the pointer.

### 3.8 Base components (package `ui`)
Button (primary = inverse, secondary = hairline, ghost) · IconButton · SegmentedControl (sliding thumb) · Menu / ContextMenu · Popover · Tooltip/Hint · Dialog · CardRow · Kbd · Input · **NumberInput with drag-to-scrub** · Select · Toggle · ColorField (monochrome UI chrome, but it edits any color) · Tabs · Tree (layers) · ResizablePanel · Toast · StatusDot.

### 3.9 Editor layout
- Left panel 240px: Pages · Layers (tree) · Assets/Components (phase 5).
- Right panel 280px: Properties (Design / Lint / Export tabs).
- Bottom center: floating glass tool pill (Move, Frame, Rect, Text, Image, Pen (phase 8), Hand, Comment-less).
- Top left: project name + menu. Top right: zoom %, agent status dot, lint count.
- Canvas: `--bg-canvas` with grain off by default inside the canvas area.

---

## 4. Phases

Each phase ends in something usable. Sizes are relative: **S** (days), **M** (1–2 weeks), **L** (2–4 weeks) of focused work.

### Phase 0 — Foundations · S
**Goal:** project skeleton, shared schema, design system.
- [ ] pnpm monorepo, TS config, lint/format, Vitest, Playwright installed.
- [ ] `packages/ui`: `tokens.css` (section 3), Inter + Lucide, base components (Button, IconButton, Menu, Popover, Tooltip, Dialog, CardRow, Kbd, Input, NumberInput-scrub, SegmentedControl, Tree, ResizablePanel).
- [ ] UI playground page showing every component (doubles as visual test).
- [ ] `packages/schema`: Node, Paint, Stroke, Effect, Text, Layout types + Valibot schemas; Op types.
- [ ] `apps/server` boots, serves editor, opens WebSocket; `pnpm dev` starts both.
- [ ] Project open/create: pick a folder → creates `.canvas/`.

**Done when:** `pnpm dev` opens an empty dark editor shell in the browser, styled per section 3, pointed at a project folder.

### Phase 1 — Canvas core · M
**Goal:** infinite canvas with frames that render from the document.
- [ ] Camera: pan (space/middle-drag/trackpad), zoom (ctrl+wheel/pinch, `Z`, `Shift+0/1/2`), zoom-to-fit.
- [ ] Two-level zoom for sharpness (*from doop*): `transform` while moving, integer CSS `zoom` re-raster ~200ms after settling.
- [ ] Frames = same-origin `srcdoc` iframes with **frame-runtime** injected: renders node tree → DOM keyed by `data-id`, applies op patches directly (no React inside frames).
- [ ] Node props → CSS via the `codec` mapping table (auto-layout, sizing, fills, strokes via overlay pseudo-element, radius, shadows, blur, text basics).
- [ ] Create / move / resize / rename / delete / duplicate frames; pages.
- [ ] Ops + journal + undo/redo (`packages/ops`), each gesture = one step.
- [ ] Persistence: write `canvas.json` and `frames/*.json` (debounced), file watcher applies external changes.

**Done when:** you can create several frames, pan/zoom smoothly with sharp text, reload, and everything is still there; undo/redo works.

### Phase 2 — Direct editing · L
**Goal:** Figma-like hands-on editing inside frames.
- [ ] Hover + selection inside frames: frame-runtime hit-tests and reports rects (batched per animation frame) → parent overlay.
- [ ] Overlay layer (screen-space SVG): selection dual-stroke, handles, rotation, multi-select, marquee (drag-select), deep-select (double-click / Cmd+click).
- [ ] Move/resize/rotate elements; in auto-layout parents, drag = reorder with insertion indicator; absolute children move freely.
- [ ] Snapping + smart guides + spacing measurements (Alt to measure) (*snap math from open-pencil*).
- [ ] Insert tools: Frame (F), Rectangle (R), Text (T), Image (drop/paste file).
- [ ] Layers panel: tree, rename, reorder by drag, hide/lock, select sync.
- [ ] Properties panel v1:
  - Auto-layout: direction, gap (incl. auto/space-between), padding, alignment grid, wrap, clip content.
  - Sizing: Fixed / Hug / Fill, min/max; position X/Y, rotation; constraints.
  - Fills (multiple, solid/linear/radial/angular, opacity), strokes (width per side, inside/center/outside, dash), radius (per corner), corner smoothing (CSS `corner-shape`), opacity, blend.
  - Effects: drop shadow, inner shadow, layer blur, background blur.
  - Text: font family (local fonts lookup *from paper-mirror*), weight, size, line height, letter spacing, align, case, decoration, resizing mode, truncate/max lines, vertical trim (`text-box`).
- [ ] Inline text editing with Lexical; mixed styles per range → `runs`; one undo step per edit session.
- [ ] Clipboard: copy/paste/duplicate within the app; paste plain SVG/HTML as nodes.
- [ ] Keyboard shortcuts (Figma-compatible where sensible) + shortcut cheat-sheet dialog.

**Done when:** you can design a real landing-page section by hand without touching code.

### Phase 3 — Agent bridge (MCP) · M
**Goal:** Claude Code and Codex can build on the canvas live.
- [ ] `packages/mcp`: one `ToolDef` (Valibot schema + handler) per tool, exposed over **stdio** (`canvas-studio mcp`) and **Streamable HTTP** (`127.0.0.1:<port>/mcp`) (*ToolDef pattern from open-pencil*).
- [ ] `codec`: HTML/JSX ⇄ node tree with stable `data-id`s; match by id, then by type+name+position (*from open-pencil matching*); unknown CSS → `css` escape hatch.
- [ ] Streaming writes: `append_html` with `start/chunk/done`; preview only completed elements, commit on `done` (*from doop*).
- [ ] `edit_html` str_replace on serialized HTML (exactly-once match, balanced-tags check) (*from doop*).
- [ ] Conflict handling: agent writes carry `baseRev`; apply if touched nodes unchanged, else reject with fresh HTML. Soft lock on nodes you are dragging/typing in.
- [ ] Undo integration: each tool call = one step, `author: agent`; "Undo agent turn" groups a turn; selective undo refuses if you edited the same fields since.
- [ ] Agent presence: dashed outline + chip on the frame/nodes being edited, activity feed panel.
- [ ] `get_guide` + MCP `instructions`: how to use the tools, design-quality rules, "screenshot and lint before finishing" nudge (*from doop/paper*).
- [ ] Setup docs + one-liners for Claude Code (`claude mcp add ...`) and Codex (`~/.codex/config.toml`), plus a `SKILL.md`.

**Done when:** from Claude Code you can say "design a pricing page on a new frame" and watch it stream in, then undo it in one step.

### Phase 4 — Agent eyes: screenshots, tokens, lint · M
**Goal:** the agent sees real pixels and fixes its own mistakes.
- [ ] Render service: pool of headless Chromium pages (Playwright); load frame HTML + fonts + tokens; wait for fonts/images.
- [ ] `get_screenshot(target, { scale, crop, widths[], marks })` → PNG + element map (id, name, box). `marks` draws numbered labels on elements.
- [ ] `diff_screenshot` before/after → overlay image + changed-pixel ratio + changed box (pixelmatch).
- [ ] `compare_to_reference(frame, image)` → diff vs a pasted mockup.
- [ ] Auto-thumbnail returned after large writes.
- [ ] Tokens: `tokens.json` (colors with modes light/dark, spacing scale, type scale, radii, shadows) → CSS variables; token picker in properties panel; `tokenBindings` on nodes.
- [ ] Lint engine (section 6 catalog): measure pass in headless Chromium (computed colors, real backgrounds behind text, rects) → rules → findings `{ rule, severity, nodeId, message, fix? }`.
- [ ] Every mutating tool returns a short lint summary; `lint` (full) and `lint_fix` (safe fixes as one undo step) tools.
- [ ] Editor: lint badge on frames, Lint tab with clickable findings, "Fix safe issues" button, `lint.json` rule toggles.

**Done when:** an agent-built frame comes back with zero lint errors after the agent's own fix pass, and the agent's screenshot matches what you see.

### Phase 5 — Components & variants · L
**Goal:** reusable components with Figma-style overrides.
- [ ] Model: `Component { id, name, props: PropDef[], root }`, variant sets, `Instance { componentId, propValues, overrides }`.
- [ ] Instances **resolved at render time** (main + props + overrides), so they never drift; no sync pass.
- [ ] Overrides keyed by source-layer id, grouped by attribute group (fill, stroke, text-style, text-content, geometry, effects, visibility) (*from Penpot touched-groups*).
- [ ] Component properties: boolean, text, instance-swap, variant. Swap keeps overrides by matching layer names (*from open-pencil*).
- [ ] UI: create component (Ctrl+Alt+K), assets panel, instance panel (props, reset overrides, go to main, detach).
- [ ] MCP: `create_component`, `create_instance`, `set_instance_props`, `list_components`, `get_component`; HTML form `<cs-instance component="Button" variant="primary">`.

**Done when:** editing a main Button updates all instances live while each instance's text/overrides stay intact.

### Phase 6 — Export · M
**Goal:** designs become code.
- [ ] HTML/CSS export (frame or selection), CSS variables for tokens.
- [ ] React export (deterministic): JSX, styles as **Tailwind** (mapped to your token scale, arbitrary values otherwise) or CSS modules; components → separate `.tsx` with typed props (variant → union, boolean → conditional, text → string, swap → `ReactNode`); SVG → icon components; Prettier formatted; write to a chosen folder.
- [ ] `get_jsx` / `get_html` tools for **agent-assisted export** (agent rebuilds the frame in your real repo with your components).
- [ ] Image export: PNG/JPG (1×/2×/3×), SVG (for vectors), PDF, via the render service. Per-layer export settings.

**Done when:** an exported pricing section drops into a Next.js + Tailwind app and looks identical.

### Phase 7 — Performance at scale · M
**Goal:** hundreds of frames stay smooth.
- [ ] Level of detail per frame: **live** (≤ ~20 nearest visible, zoom ≥ 0.25) → **frozen** (snapshot image) → **placeholder** (rect + title below zoom ~0.03) → **unloaded** (*snapshot cache idea from onlook*).
- [ ] Snapshot cache: LRU ~48 images / 64–128MB, mip levels (1×, 0.25×), re-capture after edits when idle.
- [ ] Never thaw during gestures; thaw nearest-first, 2–3 per animation frame.
- [ ] Heavy frames (> ~5k nodes) freeze on any camera move.
- [ ] Agent streaming morphs throttled to ~150ms.
- [ ] Benchmark project: 300 frames / 10k-node frame; track pan FPS, memory, time-to-interactive.

**Done when:** the 300-frame benchmark pans at 60fps+ and zooms out to the whole board without stalls.

### Phase 8 — Vectors · L
**Goal:** near-Figma vector editing.
- [ ] Vector network model (vertices, segments with handles, regions) (*lift MIT data code from open-pencil `scene-graph` vector-network + paths*); derive SVG `d` and cache.
- [ ] Render each vector as inline `<svg>`; inside/outside strokes via 2× stroke + clip/mask; angular/diamond fills via clipped conic/quadrant gradients.
- [ ] Shapes: ellipse (arcs/donut), polygon, star, line, arrow (caps).
- [ ] Pen tool + node edit mode: add/remove points, mirrored/asymmetric/disconnected handles, bend tool (*behavior ported from open-pencil pen/vector editor*).
- [ ] Live booleans (union/subtract/intersect/exclude) as editable groups, recomputed on change with `pathkit-wasm`; flatten; outline stroke.
- [ ] SVG import (`svgo` + `svg-path-commander`), Figma "Copy as SVG" paste, Iconify icon search tool for agents.
- [ ] MCP: `create_vector` (SVG path), `boolean`, `flatten`, `outline_stroke`.

**Done when:** you can draw and boolean an icon with the pen tool and export clean SVG.

### Phase 9 — Visual fidelity extras · M
- [ ] Exact Figma squircle option (`figma-squircle` clip-path + rebuilt stroke/shadow).
- [ ] Diamond gradient, rotated/skewed gradient transforms.
- [ ] Progressive blur (stacked masked `backdrop-filter`), noise, texture, glass (`backdrop-filter: url(#svg)`).
- [ ] Image fill modes (fill/fit/crop/tile) + adjustments (exposure, contrast, saturation, temperature, tint, highlights, shadows) via SVG filters.
- [ ] Masks (vector, alpha, luminance), group isolation, Plus-darker workaround.
- [ ] Workarounds: negative auto-layout gap, rotated children in auto-layout, text strokes outside/inside.

### Phase 10 — Desktop (Electron) + in-canvas agent · M
- [ ] Electron shell (electron-vite + electron-builder): main process runs the same server; window loads the same editor (*structure from onlook v2*).
- [ ] Switch render service to Electron offscreen windows / `capturePage`.
- [ ] Native menus, file association for project folders, recent projects, auto-start MCP HTTP endpoint.
- [ ] In-canvas agent box: select → type instruction → runs `claude -p --mcp-config <canvas mcp>` (or Codex) and streams progress into the activity feed (*runner pattern from doop desktop*).
- [ ] Packaging for Windows (NSIS) first.

### Backlog (only if needed)
Light theme · Figma clipboard paste (kiwi decode from open-pencil `packages/fig`) · `.fig` import · real code components on canvas (render your repo's components) · reference-image compare UI · prototyping links · version history UI beyond snapshots · design-system extraction from an existing site.

---

## 5. MCP tool set

All tools are thin wrappers over ops; every mutating tool returns `{ ok, rev, changedIds, lint: summary, thumbnail? }`.

| Tool | What it does | Phase |
|---|---|---|
| `get_guide` | How to use the canvas, design rules, workflow | 3 |
| `get_canvas` | Pages, frames, positions, selection | 3 |
| `get_selection` | What you currently have selected | 3 |
| `get_tree` | Outline of a frame/node (ids, names, types), depth-limited | 3 |
| `get_html` / `get_jsx` | Serialized node with `data-id`s (deep nodes collapsed when large) | 3 |
| `get_node` | Full props of one node | 3 |
| `create_frame` | New frame (name, size, position, page) | 3 |
| `write_html` | Replace a frame/node's content with HTML/JSX | 3 |
| `append_html` | Stream HTML in chunks (`start`/`chunk`/`done`) | 3 |
| `edit_html` | str_replace on serialized HTML (exactly one match) | 3 |
| `update_styles` | Set props/CSS on nodes by id (structured) | 3 |
| `set_text` | Set text content / runs | 3 |
| `move_nodes` / `duplicate_nodes` / `delete_nodes` / `rename_nodes` | Structure edits | 3 |
| `update_frame` | Move/resize/fit-to-content a frame | 3 |
| `undo` / `redo` / `undo_turn` | History | 3 |
| `get_screenshot` | Real Chromium PNG + element map, crop/scale/widths/marks | 4 |
| `diff_screenshot` | Before/after pixel diff | 4 |
| `compare_to_reference` | Diff vs a reference image | 4 |
| `lint` / `lint_fix` | Findings / apply safe fixes | 4 |
| `get_tokens` / `set_tokens` | Design tokens | 4 |
| `create_component` / `create_instance` / `set_instance_props` / `list_components` | Components | 5 |
| `export` | HTML / React / PNG / SVG / PDF | 6 |
| `create_vector` / `boolean` / `flatten` / `outline_stroke` / `search_icons` | Vectors | 8 |

Target: ~25 focused tools (Paper has ~22; open-pencil ~115 is too many for agents to choose well).

---

## 6. Lint catalog (phase 4)

| Group | Rule | Auto-fix |
|---|---|---|
| Design system | Color close to a token but not bound | ✅ bind token |
| | Raw value where a token exists (radius, shadow, font size) | ✅ |
| Scale | Spacing/padding/gap off the spacing scale | ✅ snap to nearest |
| | Font size / line height off the type scale | ✅ |
| | Radius off the radius scale | ✅ |
| Accessibility | Text contrast < 4.5:1 (3:1 large text), measured against real background | ❌ suggest |
| | Interactive element < 44×44 (configurable) | ❌ suggest |
| | Text < 12px | ❌ |
| | Image without alt text | ❌ |
| Layout bugs | Text overflowing / clipped | ❌ |
| | Child outside frame bounds (unintended) | ❌ |
| | Unintended overlaps between siblings | ❌ |
| | Absolute positioning inside auto-layout used to fake layout | ❌ suggest auto-layout |
| | Fixed widths that break at other frame widths | ❌ |
| Consistency | Near-duplicate colors (ΔE < 3) | ✅ merge |
| | Inconsistent gaps between sibling cards/items | ✅ |
| | Too many distinct radii/font sizes in one frame | ❌ |

Rules read thresholds and scales from `tokens.json`; any rule can be turned off in `lint.json`.

---

## 7. Screenshot pipeline (phase 4)

1. The agent calls `get_screenshot`.
2. The server serializes the frame (the same HTML the editor renders) plus fonts, assets and tokens.
3. A warm headless Chromium page loads it at the frame width (or each requested width) and waits for fonts and images.
4. Capture, optionally cropped to a node and scaled 2–3× for detail; optionally numbered marks drawn on elements.
5. Return the PNG (MCP image content) plus a JSON element map: `[{ mark, id, name, box }]`.
6. The same pass collects measurements for lint (computed styles, rects, background behind each text node).

Works when the editor is closed. In Electron (phase 10) the same interface uses `capturePage`.

---

## 8. What we take from each repo

"Code" = we may copy code (license allows). "Idea" = we rebuild it ourselves.

| Source | What we take | How |
|---|---|---|
| **doop** (AGPL) | Frames as real HTML in iframes with an injected runtime (patch, hit-test, text edit); streaming `append_html` and str_replace `edit_html` tools; two-level zoom sharpness trick; per-tool-call journal/undo; "screenshot and check" nudges; in-canvas `claude -p` runner | Idea only |
| **open-pencil** (MIT) | Vector network + path code; snapping/geometry math; undo pattern; one ToolDef → MCP/CLI; JSX round-trip with stable ids + matching; lint/analyze and pixel-diff tool design; MCP → live app bridge | Code where it lifts cleanly + ideas |
| **Penpot** (MPL) | Component override tracking by attribute groups; change-op log; auto-layout semantics | Idea |
| **Onlook v2** (Apache-2.0) | Electron structure (main/preload/renderer, typed IPC, process supervision, electron-vite/builder config); snapshot cache for offscreen frames; "lab mode" browser-first dev | Code/idea |
| **paper-mirror** (MIT) | **Design system (section 3), made monochrome**; local font discovery; minimal MCP stdio client | Code |
| **Paper** (product) | Shape of the agent tool list | Idea |
| **Frameground** (MIT) | Project files on disk that agents/git can work with directly | Idea |
| **GrapesJS** (BSD-3) | Tool naming, HTML/CSS parse/export ideas | Idea |
| **Puck** | Nothing significant | — |

License note: this is personal use, so AGPL does not restrict us, but we still don't copy doop code, so the project stays clean if it's ever shared.

---

## 9. Testing strategy
- **Unit (Vitest):** schema, ops apply/invert, codec round-trips (node → HTML → node is lossless), CSS mapping table, lint rules, export snapshots.
- **Visual (Playwright):** render reference frames and compare screenshots against stored baselines (catches CSS-mapping regressions).
- **Agent e2e:** scripted MCP sessions (create frame → write → edit → screenshot → lint → undo turn) asserting document state.
- **Perf:** benchmark project from phase 7, run on demand.

---

## 10. Open questions (answer before or during phase 2)
1. What will you mostly design: app UI, landing pages, mobile, or illustration? (Decides if phase 8 moves earlier.)
2. Who leads: agent drafts + you refine, or you design + agent assists? (Shifts phase 2 vs 3 emphasis.)
3. Where do finished designs go: into existing React repos (prioritize agent-assisted export) or standalone?
4. In-canvas agent box (phase 10) — wanted earlier?
5. Light theme ever needed?
