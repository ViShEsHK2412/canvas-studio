# 07 — FigCraft deep dive (storytold/figcraft)

Researched 2026-12-01 from a shallow clone of `main` at commit `926be61` (committed 2026-12-01). The clone is in the session scratchpad at `…/scratchpad/repos/figcraft`. Every path below is relative to that clone. I also skimmed `storytold/vectorcraft` and `storytold/photocraft` (cloned next to it). I read the code and docs as data and did not build or run anything.

**TL;DR.** FigCraft is a huge, serious, Figma-shaped design app written in pure Rust: about 442k lines and v0.19 "alpha". It has an excellent command-registry and MCP design. But it renders with its own CPU rasteriser (tiny-skia) and its own text stack, not HTML/CSS. Its UI is egui, and its project rules forbid TypeScript and webviews. That is the opposite of our principle #3 ("real web output, rendered in Chromium"). **Don't use it as the base. Do borrow several of its patterns:** the command spec registry, the `list_commands` + `run_command` + `batch` with `$ref` discovery pattern, the automation read/write roots, the `design_context` and `compare_design` handoff tools, the design-audit rule list, the auto-layout parity rules, and possibly linesweeper compiled to WASM for booleans.

---

## 1. Stack, layout, size, license, maturity, platforms

**Stack.** Rust edition 2024 (MSRV 1.95), one Cargo workspace (`Cargo.toml`). Key dependencies:

| Area | Dependencies |
|---|---|
| UI | egui/eframe 0.37 on storytold's patched forks of egui and winit (`[patch.crates-io]`) |
| Raster | tiny-skia 0.12 (a CPU rasteriser) |
| Geometry | kurbo 0.13 |
| Booleans | linesweeper 0.5 |
| Text | skrifa + harfrust (a HarfBuzz port), plus icu_segmenter |
| Persistence | imbl (persistent maps) |
| Export | krilla (PDF), usvg (SVG import) |
| Plugins | wasmi (a metered WASM interpreter) |

About 35 shared crates come pinned to one rev of the team's private-ish monorepo `storytold/craft-libs`. That repo holds the `.fig`, Sketch, Penpot, zip, font store, control channel, UI host and settings code.

**Workspace layout.** Layering is enforced by `cargo xtask layers` (`xtask/src/layers.rs`; table in `docs/architecture.md`). Rust LOC were counted with `wc` over `*.rs`, tests included:

| Layer | Crate | LOC | Role |
|---|---|---|---|
| L0 | `crates/geom` | 1.8k | affine, shape builders (squircle corners, polygons, stars, arcs) on kurbo |
| L0 | `crates/color` | 2.4k | colours, OKLCH, P3, paints, blend modes |
| L1 | `crates/doc` | 17.8k | document model (pages, node tree in `imbl::OrdMap`, components, variables, prototypes) |
| L2 | `crates/layout` | 3.9k | auto layout (h/v/wrap/grid, hug/fill/fixed, min/max), constraints |
| L2 | `crates/text` | 10.0k | font DB, shaping, bidi, line layout, glyph outlines |
| L2 | `crates/pathops` | 4.2k | booleans (linesweeper), outline stroke, dashes, variable width, brushes |
| L2 | `crates/collab`, `crates/plugin` | 14.3k / 3.0k | multiplayer core (no I/O); WASM plugin sandbox |
| L3 | `crates/render` | 18.1k | scene → pixels on tiny-skia; retained/banded/LOD |
| L3 | `crates/format` | 46.4k | `.figcraft`, REST JSON, `.fig`, Sketch, Penpot, DTCG tokens |
| L4 | `crates/svg`, `crates/pdf`, `crates/vectordrawable` | 6.6k / 2.8k / 2.6k | exporters |
| L5 | `crates/engine` | **157.8k** | sessions, undo, **command registry**, tools, components sync, codegen, design audit |
| L6 | `crates/ui-egui` | 109.4k | the Figma-UI3-style frontend plus the control-channel server |
| L6 | `crates/mcp` | 5.3k | MCP server |
| L6 | `crates/collab-net` | 11.0k | WebSocket transport |
| apps | `figcraft`, `figcraft-cli`, `figcraft-server`, `figcraft-web` | 6.8k / 4.4k / 10.0k / 2.5k | desktop, CLI, collab server, browser build |

The total is **~442k lines of Rust** with **~7,200 `#[test]`s**. `docs/architecture.md` still says "~108,800 lines" as of 2026-10-10, so the codebase roughly quadrupled in seven weeks. For scale: VectorCraft is ~1.68M lines and PhotoCraft ~0.97M.

**License.** The whole workspace is `MIT OR Apache-2.0` (`license.workspace = true` in all 21 manifests; `LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE`). The exception is the ArtCraft brand assets, which are trademarked and must be removed in forks (`docs/brand/LICENSE-brand.txt`). Third-party pieces: linesweeper and kurbo are MIT/Apache, tiny-skia is BSD-3, and harfrust is MIT. Before copying anything, verify that the craft-libs pieces are under the same license. I did not clone craft-libs.

**Maturity and activity.**
- Self-described "early alpha", v0.19.0.
- Readiness: `ROADMAP.md` claims "~53% ready for real work" and "100% menu breadth (212/212)".
- Activity is extremely high: the docs change daily and revision tables date back only to 2026-10-09.
- `ROADMAP.md` says plainly that the app "was built in **~25 wall-clock hours by 4–6 parallel agents** (~110–150 agent-hours, ~1 agent-hour per 1,000 added lines)". It is an AI-agent-built codebase, governed by `AGENTS.md`, which is a shared "craft-contrib" rulebook.
- Only two contributor entries exist (`contributors/`).
- I couldn't fetch GitHub stars or issues because the API was rate-limited from this machine.

**Platforms.** It runs native on macOS, Windows (x64/ARM64 MSI and portable), Linux and FreeBSD. It also **runs in the browser**: `apps/figcraft-web` builds the entire engine and egui UI to `wasm32` with trunk and draws through eframe's wgpu backend (WebGPU with a WebGL2 fallback). The canvas pixels still come from the CPU tiny-skia renderer and are blitted through wgpu. The `web-release` profile notes the `.wasm` is ~22 MiB after wasm-opt and has to stay under a 25 MiB gate (`Cargo.toml` comments). There is no GPU vector renderer yet; `docs/gaps.md` estimates "30–60 h for a GPU path (vello or wgpu shaders)".

---

## 2. Document model, file format, commands, undo

**Document** (`crates/doc/src/lib.rs:222`). Its fields:
- `pages: Vec<NodeId>`
- `nodes: imbl::OrdMap<NodeId, Arc<Node>>`, a persistent ordered map with integer ids
- `styles`, `variables` (collections, modes, aliases, scopes)
- `images` by content hash
- `comments`, `libraries`, `document_colors`
- a `dirty` set, so layout, text and render revisit only what changed

**Node** (`crates/doc/src/node.rs:460`) is one flat struct with a `#[serde(flatten)] kind: NodeKind` plus common props:
- parent/children, visible/locked/opacity/blend
- `transform: Affine` (relative to the parent), `width`/`height`
- `fills`/`strokes: Vec<Paint>`, `stroke: StrokeProps`, `effects`, `corners`, `constraints`
- `layout: Option<AutoLayout>` and `child_layout`
- clip, mask and mask type
- layout grids, guides, export settings, prototype `interactions`, overflow/scroll

`NodeKind` (`node.rs:84`) has these variants: `Page`, `Frame`, `Group`, `Section`, `Rectangle`, `Ellipse{start,sweep,inner}`, `Polygon`, `Star`, `Line`, `Vector{network}`, `Text(TextData)`, `BooleanOp{op}`, `Component{props,prop_order}`, `ComponentSet`, `Instance{component, props}`, and `Slice`.

`AutoLayout` (`crates/doc/src/props.rs:1117`) has:
- `mode`, `wrap`, `gap`, `cross_gap`
- `padding[4]`, `main_align`, `cross_align`, `content_align`
- grid columns/rows with `GridTrack` (fixed/hug/fr)
- `strokes_included`, `reverse_z`

This is very close to our PLAN §2 vocabulary.

**File format.** `.figcraft` is a zip containing `document.json` (header `{"format":"figcraft","version":1,"imageIndex":[…]}` then the serde Document; see `crates/format/src/lib.rs`), images by hash, a `thumbnail.png`, and optional `branches/`. A plain `document.json` also opens. I unzipped `examples/ridgeline-app.figcraft`: the JSON is 285 KB and nodes are keyed by integer id with raw float colours (`{"r":0.117…}`). Saves are atomic, with autosave checkpoints and crash recovery. Imports: Figma REST JSON, `.fig` (best effort), Sketch, SVG and images. It is **one monolithic JSON per file**, unlike our plan of one file per frame for clean git diffs.

**Command engine** (`crates/engine/src/cmd.rs`). Every behaviour is a `CommandSpec { id, label, params: &'static str, history: bool, run: fn(&mut Session, &Value) -> Result<Value> }`, declared with `spec!(…)` in per-area modules (`cmd/arrange.rs`, `cmd/layout.rs`, `cmd/component.rs`, …) and collected once into a `OnceLock` registry with an id index. I counted 688 `spec!(` occurrences; the docs say 455+ distinct ids. Interesting details:
- **The params doc string is the schema.** It is a mini-DSL like `"{ids?, spacing?} (in vector edit mode…)"`. `doc_param_names` and `doc_needs_params` parse it, and `refuse_unknown_params` rejects misspelled keys with "unknown parameter `x` (it takes ids, spacing)". The docs double as validation for agents, cheaply, at the cost of no real JSON Schema.
- **Menus, shortcuts, the Actions palette, the CLI (`figcraft-cli run script.json`), the control channel, MCP and WASM plugins all dispatch by id.** Panels must change state only through `app.run(id, params)` or `app.set_props`. This is rule 14 of `AGENTS.md`.
- **Commands never open dialogs.** They call `Session::request_ui`, and programmatic callers drop those requests.
- **`catalog.rs` maps the Figma menu tree to command ids.** `cargo xtask parity` computes coverage, including a "headless reach" column.

**Execution and undo** (`crates/engine/src/session/exec.rs`, `session/undo.rs`). Undo is **snapshot based, not op/inverse based**, which is cheap because `Document` is persistent (structural sharing). `Session::execute` works like this:
1. Captures `before = (doc Arc, selection, page, uid)`.
2. Runs the command inside `guard::run`, which catches panics.
3. Runs post-checks: instance structure, live access, and finite geometry. The finite-geometry check uses `doc.changed_ids(before)` diffing, so it costs about the size of the edit.
4. Normalises (layout reflow, component sync).
5. On error, restores `before` wholesale; on success, pushes a history entry and a journal entry.

Other undo details:
- **Gestures** use `begin_interaction` → `preview(f)` (re-applied to the start snapshot each frame) → `commit_interaction`, which makes one undo step.
- **`grouped(label, f)` and `command.batch`** checkpoint everything for all-or-nothing behaviour.
- **In live sessions**, per-user undo goes through `figcraft-collab`.
- **Agents** run through `execute_as(agent, …)`, so their comments are signed and the UI shows an agent "presence" outline for 8 s.

---

## 3. Renderer, text, layout, feature set vs Figma

**Renderer** (`crates/render`). It is CPU only, on tiny-skia:
- isolated layers for opacity, blend, effects and masks
- drop/inner shadows with exact spread, layer/background/progressive blur, noise, texture and "glass" (refraction/dispersion)
- banded parallel rendering, retained re-rendering of dirty regions, and LOD when zoomed out

The same renderer produces canvas pixels and PNG exports. SVG and PDF walk the same scene and rasterise what those formats can't express. There is no wgpu vector path: wgpu is only egui's presenter.

**Text** (`crates/text`). It has its own stack: a font DB (embedded craft-fonts plus a system scan), harfrust shaping, unicode-bidi, ICU line breaking, OpenType features, variable axes and text on a path. So **text metrics are not the browser's**. That is exactly why they built `compare_design`, which flags text at twice the tolerance "since fonts and antialiasing differ between renderers".

**Auto layout** (`crates/layout/src/lib.rs`) is their own Figma-semantics engine:
- horizontal, vertical, wrap (both directions)
- grid with fixed, hug and `fr` tracks plus spans
- baseline alignment, min/max, strokes-included, absolute children with constraints
- text measurement injected through a `Measure` trait

`docs/auto-layout-parity.md` is a gem. It lists ~35 rules from Figma's docs, each with pass/fixed/added status and the test that pins it. Examples: Fill children share space by content box (border-box), a Fill child turns a hugging parent Fixed along the flow only, auto gap never goes negative, and `fr` tracks behave like `minmax(0,1fr)`.

**Feature parity.** Per the README and `docs/*-parity.md`, it is broadly Figma-complete on paper:

| Area | What exists |
|---|---|
| Components | instances, overrides that survive edits, component sets/variants, properties (text, boolean, instance swap), exposed nested instances, slots, swap, detach, reset; `docs/components-parity.md` |
| Libraries and variables | local and team libraries; variables (colour, number, string, boolean) with modes, aliases and scopes, DTCG import/export |
| Vectors | real vector networks (`crates/doc/src/vector.rs`: vertices, segments, regions), vector edit mode, shape builder, live boolean groups with an op per operand, flatten, outline stroke, variable-width strokes, squircles |
| Effects | the full set listed above |
| Prototyping | prototypes with variable expressions |
| Developer Mode | annotations, measurements, compare changes, codegen |
| Other | boards (FigJam-like), live multiplayer, plugins, 15 UI languages |

**Codegen** (`crates/engine/src/dev/codegen.rs`, `dev/codegen/*.rs`, `dev/tailwind.rs`, `dev/component_codegen.rs`, ~10.7k lines). Targets: CSS, HTML, React (TSX plus a stylesheet), **React + Tailwind v4** (fluid `w-full max-w-[…]`, variables as `@theme` utilities, and mobile-first `lg:` merging when given a mobile and a desktop frame), Vue, Leptos, SwiftUI, Compose, ArkUI, Flutter and Uno. Components become components with props, and instances become calls. Code Connect-style mappings live in `figcraft.connect.json`. Their own doc calls the output "a starting point, not a pixel-exact translation", because the design is not HTML. For us, HTML is the source of truth.

---

## 4. The MCP server in detail (`crates/mcp`, `docs/mcp.md` — 2,663 lines)

**Transport.** Newline-delimited JSON-RPC 2.0 over **stdio only**, protocol `2025-06-18` (also accepts `2025-03-26` and `2024-11-05`). It is hand-written, with no SDK (`crates/mcp/src/server.rs`). It caps lines at 32 MiB with streaming enforcement. It has no HTTP transport.

**Backends** (`crates/mcp/src/backend.rs`, trait `Backend { call(method, params), has_ui, describe, render_png }`):
- `figcraft-cli mcp --headless` runs an in-process engine `Session` with one untitled document (`headless.rs`).
- `figcraft-cli mcp --attach <port>` talks to the running desktop app's **control channel** (`docs/control-protocol.md`), which works like this:
  - loopback TCP with NDJSON `{id, method, params, token}`
  - a per-launch random token in a user-only file
  - requests queued onto the UI thread at the next frame, with a 60 s timeout (up to 600 s with `timeoutMs`)
  - at most 8 connections
  - transport failures are never auto-replayed: the error reports that the operation "may have completed"
- Plain `figcraft-cli mcp` reads `agent-connection.json`, which the ArtCraft Launcher writes, so the client config holds no port or token. It attaches to the open window, starting it if needed, else falls back to headless.

Both backends speak the same control methods (`engine.execute`, `document.inspect`, `node.get`, `ui.render`, `ui.screenshot`, …). The MCP layer is therefore a thin adapter over the same API the tests and CLI use. This matches our "server owns the document" model, except that for them the owner is the GUI process when attached.

**Tools.** There are 24 (`crates/mcp/src/tools.rs:741-764`):

| Group | Tools |
|---|---|
| Generic dispatch | `list_commands {filter?, brief?}`, `run_command {command, params}`, `batch {commands, label?, onError?}` |
| Typed core | `create_node {…, props, children}` (a nested tree in one call and one undo step), `set_properties {ids, props, fields?, outline?}`, `select`, `undo`, `redo` |
| Read | `inspect_document {depth, allPages, fields?, outline?}`, `get_node`, `inspect_ui`, `wait_for_changes` (long-poll for comment events) |
| Eyes | `screenshot {ids?, scale?, maxSize≤1600, window?}` (MCP `image` content), `export` (png/jpg/svg/webp/pdf/xml/fig, bytes or `path`) |
| Handoff | `design_context`, `export_assets`, `compare_design`, `component_mappings`, `sync_mappings` |
| Input simulation | `pointer {kind: click/drag/…, x, y, tool, modifiers, pressure}`, `key`, `type_text` |
| Files | `open_file`, `save_file` |

It also exposes:
- **resources:** `figcraft://document`, `figcraft://commands`, `figcraft://command/{id}`, `figcraft://node/{id}` and `figcraft://comments`
- **8 prompts:** `mobile_screen`, `design_system`, `landing_page`, `design_review`, `prototype_flow`, `fix_comments`, `watch_comments`, `implement_design`

**How 455+ commands are exposed without overwhelming the agent.** Agents never see 455 tools:
1. They get ~24 tools plus a long `INSTRUCTIONS` string (`server.rs:30`) that teaches the conventions: y-down, x/y relative to the parent, "use components for repeated UI", "verify with get_node and screenshot", and the design-audit commands.
2. Discovery is `list_commands {filter: "autoLayout", brief: true}`. `brief` omits the params docs and matches id, label and menu. Details for one command come from `figcraft://command/{id}`.
3. Execution is `run_command` or `batch`.

`batch` is the power tool:
- It is all-or-nothing by default, or per-step rollback with `onError: "continue"`.
- It is **one undo step**.
- Steps can be named with `"as"` and referenced later with `{"$ref":"card","field":"children/1/id"}` or `{"$step":n}`, so a whole nested component can be built in one call without guessing ids.
- `edit.duplicate {map:true}` returns an original-to-copy id map, so you can edit inside copies.

`fields` and `outline:true` give compact trees, with `characters` truncated at 120.

**Inspection and verification.**
- `screenshot` renders through the CPU renderer headless, or captures the window when attached.
- `design_context` returns, for each node, `explicit` (designer-set values), `derived` (absolute bounds, hug/fill-computed sizes), `tokens` (bound variables and styles), `unsupported` (props with no CSS equivalent, with a `why`), `missing` ("file stores no breakpoints"), and `truncated` budgets.
- `compare_design {image, id}` takes a **browser capture the agent made itself**. It returns per-layer `differences` (`kind: position|color|content`, offset, mean colours) with a 2% per-layer threshold and twice the tolerance for text.
- `design.audit / design.fix / design.rules / design.configure / design.assert` form a lint engine. `crates/engine/src/design/rules.rs` lists rules such as `spacing.off-grid`, `radius.off-scale`, `type.sizes` (>5), `type.families` (>2), `type.too-small` (<11px), `color.contrast`, `color.glow`, `color.colored-shadow`, `token.hardcoded-color`, `copy.hype`, `copy.exclamation`, `naming.auto`, `layout.no-auto-layout`, `layout.text-overflow` and `layout.clipped`. Each rule has a severity and a fixable flag, and there is a CI gate (`design.assert {failOn, minScore}`).

**Permission sandbox** (`docs/mcp.md` §"Confining file access").
- Headless MCP **refuses to start** without `--automation-read-root` and `--automation-write-root`. This is mandated by `AGENTS.md` rule 18 for every Craft app.
- Reads must fall inside a read or write root; writes inside a write root.
- Every engine file access goes through one module, `crates/engine/src/automation/file_access.rs`. `crates/engine/clippy.toml` **bans `std::fs` elsewhere in the engine**, so new commands are covered automatically.
- Paths are canonicalised, links are followed and the real path is compared. Paths are compared by whole components. Windows edge cases are handled: case, `\\?\`, UNC/WebDAV refusal, `CON`/`NUL`, ADS streams, and trailing dots.
- When roots are set, network commands are refused unless the server is allowlisted with `--automation-allow-server`.
- The roots are announced in `initialize.instructions`.
- An attached server inherits the app's own roots.

**Tests.**
- `crates/mcp/tests/it/agent_tasks.rs` contains end-to-end "realistic agent tasks": a card in one batch, components with overrides, Light/Dark variables, boolean subtract plus flatten, and export.
- `crates/mcp/tests/it/garbage.rs` is a proptest fuzz of random JSON into every tool, asserting the server still answers `ping`.
- Engine-wide "junk parameter sweeps" run every command with bad input.
- `AGENTS.md` rule 28: assert relations ("inside", "wider than"), not exact values.

---

## 5. Assessment against our plan

### (a) Should FigCraft be our base? **No.**

| Our requirement | FigCraft |
|---|---|
| Real HTML/CSS rendered in Chromium (WYSIWYG = what ships) | Own tiny-skia renderer and own text shaping. The canvas is a picture *of* a design; HTML/React is a lossy codegen with `unsupported` fields. This is the core architectural opposite. |
| React export that is the real thing | Codegen is decent (Tailwind v4, props from component properties), but it is translation, not identity. |
| Hackable by you in TypeScript | 442k lines of Rust; project rules forbid JS/TS and webviews; 35 git deps on craft-libs and forked egui/winit. Rebuilds are slow, and the UI is egui (immediate mode, not web CSS). |
| Lean | The opposite: multiplayer, boards, plugins, prototyping, 15 languages, `.fig`/Sketch/Penpot import, a collab server. Most of it is on our non-goal list. |
| Windows | Fine: native MSI plus portable builds, with careful Windows path handling. |
| Agents see real browser output | Agents see the tiny-skia render. Matching the browser requires a separate browser plus `compare_design`. |

If all we wanted were "a Figma clone agents can drive", FigCraft already exists. We could run it next to Canvas Studio as a reference and as a vector/illustration companion. But adopting it means giving up HTML-as-truth, which is the reason the project exists.

### (b) What to borrow

Code can be lifted where the license allows (MIT/Apache). Ideas can be re-implemented in TS.

1. **Command registry design (idea, high value).** One `CommandSpec {id, label, paramsDoc, history, run}` registry that the UI, shortcuts, palette, CLI, MCP and tests all dispatch through. Rules worth adopting:
   - Panels may only mutate through `run(id, params)`. This is enforceable in TS via an ESLint rule or a store API that is not exported.
   - Commands never open dialogs; they return UI requests.
   - Reject unknown params with a helpful "it takes …" message.

   Our PLAN already has "one ToolDef → MCP + internal use". Extend it so *editor actions* are ToolDefs too (Valibot schema instead of their doc-string DSL), and generate the palette and menus from it.
2. **MCP exposure pattern (idea, high value).** Keep ~20–25 typed tools (as PLAN §5 targets) plus a **`list_commands {filter, brief}` + `run_command` + `batch`** escape hatch for the long tail: align/distribute, layout tweaks, token ops. Our tool count stays small and nothing is unreachable. Copy these specifics:
   - batch is one undo step and atomic, with `onError: continue`
   - `as` / `$ref` / `$step` with `field` paths
   - `duplicate {map:true}`
   - `create_node` takes nested `children`, with error paths like `children[1].children[0]`
   - `fields`/`outline` compaction
   - per-command docs as a resource (`canvas://command/{id}`)
   - instructions text that states coordinate conventions and "verify with screenshot"
3. **`design_context` and `compare_design` (idea).** Our `get_jsx`/export path should return an `explicit`/`derived`/`tokens`/`unsupported`/`missing` split. `compare_design`'s per-layer diff output (kind/offset/expected-vs-actual colour, 2% per-layer threshold, text twice the tolerance) is a better shape for our `compare_to_reference`/`diff_screenshot` than a raw pixel-diff percentage. We already have the element map (id → box) from the Chromium pass, which makes per-layer attribution easy.
4. **Lint catalog (idea).** `crates/engine/src/design/rules.rs` overlaps PLAN §6 and adds rules we lack: `color.glow`, `color.colored-shadow`, `color.border-opacity`, `type.weight` (heading > 600), `type.negative-tracking`, `copy.hype`/`copy.exclamation`/`copy.trailing-period`, `icon.emoji`, `naming.auto`, `detail.shadow-count`. These are "AI slop" detectors, which suit agent output well. Also copy the `design.assert {failOn, minScore}` CI gate and the presets in `design.configure`.
5. **Sandbox (idea, cheap).** Require `--read-root`/`--write-root` for headless MCP. Route *all* server file I/O through one module and enforce it with an ESLint `no-restricted-imports` on `node:fs` outside it. Use realpath comparison by path segments, with the Windows cases from `docs/mcp.md`. Use loopback plus a per-launch token file for the HTTP transport, as their control channel does.
6. **Auto-layout semantics (idea, high value).** Our layout *is* CSS flexbox and grid, so we don't need their engine. We do need the **Figma→CSS mapping rules**, and `docs/auto-layout-parity.md` is a ready-made test list. Each row maps to a flex property or a guard in our property panel:
   - Fill splits by border-box → `flex: 1 1 0` with `box-sizing: border-box`
   - Fill on a hugging parent → parent becomes Fixed on that axis
   - auto-gap never negative
   - `fr` = `minmax(0,1fr)`
   - inside strokes included → `box-shadow: inset` or `border` with border-box
   - `reverseZ`
   - resize to the full available space → Fill

   Make each row a Vitest/Playwright case.
7. **Booleans: linesweeper via WASM instead of pathkit (worth a spike).**
   - **For:** linesweeper 0.5 (crates.io, MIT/Apache) is a pure-Rust robust sweep-line boolean on kurbo `BezPath` that works on **curves directly**. It compiles to wasm32, as FigCraft's web build proves, and it is small. `pathkit-wasm` is Skia PathOps, battle-tested but larger (~1 MB+), loosely maintained on npm, and also converts conics/curves.
   - **Against:** we'd have to write a ~100-line wasm-bindgen wrapper (SVG path string in/out) and ship a Rust toolchain in the build, or vendor a prebuilt `.wasm`. FigCraft also wraps it in `catch_unwind` because "version 0.4 can panic on rare near-degenerate input" and caps the work (`crates/pathops/src/budget.rs`: `MAX_SEGMENTS`/`MAX_CROSSINGS`). On wasm32 a panic aborts the instance, so run it in a Worker and recreate the worker on failure.
   - **Recommendation:** keep pathkit for phase 8. Prototype linesweeper only if pathkit gives curve-quality problems. If we do, also borrow `crates/pathops` ideas: an op per operand, normalising winding to even-odd, round-corners on results, and the complexity budget.
8. **Vector networks (idea).** `crates/doc/src/vector.rs` (vertices/segments/regions) and `vector_regions.rs`/`vector_faces.rs` are a clean reference model. They are Rust, so a port, not a lift. open-pencil (TS, MIT) remains the easier source for us.
9. **Test strategy (idea).**
   - a proptest-style fuzz of every MCP tool with random JSON, asserting "server still alive", using fast-check in TS
   - a junk-param sweep over every registry command
   - agent-task e2e tests (`crates/mcp/tests/it/agent_tasks.rs`)
   - the "every case is laid out twice and must not move" idempotence check for layout
   - relation-style asserts
   - a guard that rolls back a throwing op and fails only that command
10. **Smaller ideas:**
    - an agent presence outline on edited layers for 8 s with the agent's name (we have an "Agent activity" panel; this is the canvas equivalent)
    - `wait_for_changes` long-poll with a cursor
    - starter templates built *from commands*, which double as tests
    - never auto-replay a non-idempotent request after a transport failure
    - `instructions` that name the allowed roots

### (c) Red flags

- **Agent-generated at enormous speed.** By its own account ~25 wall-clock hours by 4–6 agents for the base, and now 442k lines. Docs are dense self-assessments ("~53% ready", hour estimates) and the code is heavily specified, but no human could have reviewed most of it. Treat behaviour claims as unverified until tested. Their own README admits multiplayer, `.fig` import and real-file layout parity are unverified ("Real Figma files laid out identically: not checked").
- **Supply chain and hackability.** 35 craft-libs crates are pinned to one git rev, plus forked egui/winit/krilla. Building needs `../craft-fonts`. A fork inherits that whole ecosystem and its RFC process (`AGENTS.md` rule 10: deps only from storytold).
- **Renderer fidelity vs the browser.** A non-browser renderer and text stack mean any HTML export will drift. That is acceptable for them, fatal for our goal.
- **Size and weight.** A ~22 MiB WASM web build and a CPU renderer for the canvas (a GPU path is not done). Our "lean" principle is violated by design.
- **Default public collab server** (`collab.craftapps.dev`): "Share ▸ Online" uploads unencrypted to a public server. It doesn't matter to us, but it's another reason not to fork the app wholesale.
- **Trademarks:** ArtCraft logos must be stripped in forks. Feature naming avoids Figma trademarks ("Developer Mode", not "Dev Mode"); we should do the same if we ever publish.

### Sibling apps (brief)

`storytold/vectorcraft` (~1.68M lines of Rust; crates include `pathops`, `mcp`, `js`, `trace`, `affinity`, `eps`, `three-d`) and `storytold/photocraft` (~0.97M lines; "500+ commands") share the same pattern: engine first, a command registry, CLI/control-channel/MCP on the same ids, egui UI, WASM builds and automation roots. VectorCraft's README advertises "exact curve booleans (no 'cannot perform operation')". Its `crates/pathops` would be the place to look if we ever want a stronger boolean or trace (image→vector) reference. Neither changes the recommendation.

---

## Key source paths (FigCraft)

| What | Paths |
|---|---|
| Architecture and rules | `docs/architecture.md`, `AGENTS.md`, `ROADMAP.md`, `docs/gaps.md` |
| Command registry | `crates/engine/src/cmd.rs`; example area: `crates/engine/src/cmd/arrange.rs` |
| Execute, rollback, undo | `crates/engine/src/session/exec.rs`, `crates/engine/src/session/undo.rs`, `crates/engine/src/guard.rs` |
| Model | `crates/doc/src/lib.rs` (Document), `crates/doc/src/node.rs` (Node, NodeKind), `crates/doc/src/props.rs` (AutoLayout), `crates/doc/src/vector.rs` (VectorNetwork) |
| Layout | `crates/layout/src/lib.rs`, `docs/auto-layout-parity.md` |
| Booleans | `crates/pathops/src/lib.rs`, `crates/pathops/src/budget.rs` |
| Format | `crates/format/src/lib.rs`, `examples/*.figcraft` |
| MCP | `crates/mcp/src/server.rs` (INSTRUCTIONS), `crates/mcp/src/tools.rs`, `crates/mcp/src/backend.rs`, `crates/mcp/src/headless.rs`, `crates/mcp/src/prompts.rs`, `crates/mcp/tests/it/agent_tasks.rs`, `crates/mcp/tests/it/garbage.rs`, `docs/mcp.md` |
| Control protocol | `docs/control-protocol.md`, `crates/ui-egui/src/control.rs`, `apps/figcraft/src/control_server.rs` |
| Sandbox | `crates/engine/src/automation/file_access.rs`, `crates/engine/clippy.toml` |
| Lint | `crates/engine/src/design/rules.rs`, `crates/engine/src/design/audit.rs`, `crates/engine/src/design/fix.rs` |
| Codegen and handoff | `crates/engine/src/dev/codegen.rs`, `crates/engine/src/dev/tailwind.rs`, `crates/engine/src/dev/component_codegen.rs`, `crates/engine/src/dev/design_context.rs`, `crates/engine/src/dev/visual_compare.rs` |
| Web build | `apps/figcraft-web/Cargo.toml`, `Cargo.toml` (`[profile.web-release]`) |
