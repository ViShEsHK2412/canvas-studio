# 22 — tango: agent bridge, sketch-from-code round trip, and the patch graph

> **Scope.** What canvas-studio can take from tango, for Phase 3 (agent bridge), Phase 4 (agent eyes) and the later motion and interaction phase. Nothing here is built yet; this doc is the plan to build from.
> **Source.** **tango** ([github.com/heyadam/tango](https://github.com/heyadam/tango), MIT © 2026 Adam Presson, commit `d3f6c7b`, 2026-12-05, shallow clone read 2026-12-08). A native macOS app (Swift 6.4, Core Animation, Metal) for designing interactive phone prototypes where every view is a patch in a node graph. Files read: `README.md`, `AGENTS.md`, `tango-product-spec.md`, `docs/editor-and-assistant.md`, `docs/engine-and-patches.md`, `docs/tools.md`, `Sources/PaperEditor/AgentServer.swift`, `AgentListener.swift`, `AgentVariations.swift`, `SketchChanges.swift`, `Redline.swift`, `AssistantToolbox.swift` (`staticWarnings`), `Integrations/claude-code/**`.
> **Licence.** MIT: we may port ideas and, where it ever applies, code with the MIT notice in the file header. In practice nothing ports as code (Swift/AppKit); everything below is **idea**, rebuilt in TypeScript.
> **Confidence.** **[src]** read in source this session. **[doc]** read in tango's docs, not traced in code.

---

## 0. Summary

| # | Idea | Where it lands | Effort |
|---|---|---|---|
| T1 | `preview` flag on write tools: screenshot returned in the same call | Phase 3 (basic), 4 (full) | S |
| T2 | Static warnings on every write: unknown font/icon with 3 closest matches, zero-size / off-frame layers | Phase 3 | S |
| T3 | `get_guide` with `topics`: concise core + topic index; same topics as MCP resources | Phase 3 | S |
| T4 | Pacing guide: build one section per call so the user sees it grow | Phase 3 (guide text) | XS |
| T5 | Sketch-from-code ⇄ apply-back: `source` on every node, `mark_baseline`, `get_changes`, plugin `/sketch` + `/apply` | Phase 3 (plugin), later full | M |
| T6 | Variations: agent makes 2–4 directions side by side, user clicks Apply, the rest are discarded | Phase 3 or 4 | M |
| T7 | Target layers by name/id instead of coordinates; `frames: true` returns visible boxes | Phase 3 (screenshot), 4 (element map) | S |
| T8 | Reference compare adds an edge profile along the middle lines | Phase 4 | S |
| T9 | Small: port fallback range, agent server on/off switch, "Undo offered only while the document still equals `after`" | Phase 3 | XS |
| T10 | Tuning controls are document data (never clamp in the engine; clamp in the control) | Motion phase | M |
| T11 | Springs as `response`/`damping`, easing as `cubic-bezier(...)` text | Motion phase | S |
| T12 | `get_changes` reports motion numbers in code form (CSS / `motion/react`) | Motion phase | S |
| T13 | Node/patch graph editor (Origami-style) | Backlog, after the motion phase | XL |

---

## 1. What tango is

- **One sentence [doc]:** lay out a screen, then cable a tap to a state, the state to a spring, and the spring to a card's size, position and corners; a live Viewer plays it as you build.
- **Views are patches [doc]:** the outline, the canvas, the Inspector and the graph show the same views; behaviour is cables between them.
- **Agents [src]:** an MCP server over HTTP at `127.0.0.1:47821/mcp` (falls back to 47822–47830), JSON-RPC handled in `AgentServer` with no sockets so tests drive it directly; `AgentListener` carries it over HTTP. Answers `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list|read`, `prompts/list|get`.
- **Its own assistant** uses the same tool schemas as outside agents (`AgentServer.tools`), with no file or shell tools [doc]. We already plan the same: tools are adapters over `packages/commands`.

### 1.1 Tool list [src]

`get_reference`, `list_documents`, `new_document`, `get_document`, `edit_document`, `view_prototype`, `interact_prototype`, `create_variation`, `apply_variation`, `clear_variations`, `set_window`, `mark_baseline`, `get_changes`, `compare_prototype`, `undo`, `redo`. 16 tools, close to our ≤ 16 target.

Prompts: `sketch_from_code(target)`, `apply_changes(notes?)`, `ideate_variations(goal, count 2–4)`, `add_design_tools(focus?)`.

Resources: `tango://documents`, `tango://document/front`, `tango://reference/{core,patches,components,tools,shaders,scenes,assets,sketch}`.

---

## 2. Phase 3 items

### T1 — `preview` on write tools [src]

`edit_document` takes `preview: true | {tap?, view?, seconds?, screen?, frames?}` and returns a JPEG of the result in the same round trip. Saves one call per edit, which is most of an agent's calls.

**For us:** `write_html`, `edit_html`, `update_nodes` take `preview?: true | { frameId?, width?, maxEdge? }`. Default off. Phase 3 uses the minimal render service; Phase 4 adds crops and widths. The result keeps `review: "viewed"` when a preview was returned (§5 result shape), so the "screenshot before finishing" nudge is satisfied.

### T2 — Static warnings on every write [src]

`AssistantToolbox.staticWarnings` runs after every edit, with no model round trip:

- unknown icon or font name → up to 3 closest matches. Scoring: exact 100, prefix 50, contains 35, +15 per shared word (≥ 2 chars) in the name, +8 per word in the tags; ties go to the shorter name;
- fixed views off screen or with no size;
- new patches with no cables (no equivalent for us).

**For us:** add to the mutation result's `warnings`:

- `font-family` not in installed + `COMMON_FAMILIES` + `GENERIC_FAMILIES` (`apps/editor/src/ui/inspector/fonts.ts`; the server needs its own list, see open question Q1);
- Lucide icon name unknown (once icons exist);
- a layer with width or height 0, or wholly outside its frame;
- text with empty content.

This is a stopgap until the Phase 4 lint engine; keep it under 1 ms per call.

### T3 — Guide by topic [src]

`get_reference` without arguments returns the concise core + a topic index; `topics: ["patches"]`, `["all"]` for more. The server `instructions` stay ~15 lines and say "call `get_reference` once before your first edit". Each topic is also a resource.

**For us:** `get_guide({ topics?: ('core'|'html'|'layout'|'text'|'tokens'|'components'|'sketch'|'all')[] })`. Mirror each topic as `canvas://guide/<topic>`.

### T4 — Pacing guide [src]

tango's `pacingGuide`, paraphrased: a write reaches the app only when the agent has written all of it, so a big batch is a minute of nothing for the user. For anything larger than a few layers, build one call per section (header, list, footer) in the order a designer would; refs from earlier calls still work. Small changes stay one call.

**For us:** put this in the `core` guide. It complements `append_html` streaming: agents that don't stream still show progress.

### T5 — Sketch from code ⇄ apply back [src]

The loop:

1. `/sketch <file or view>`: the agent reads the code, builds the screen with `source` (file, line, what it is) on every view, checks against a real screenshot if it has one (`compare_prototype`), then `mark_baseline({source})`.
2. The user changes things in the app.
3. `/apply`: `get_changes({pictures: true})` returns what differs from the baseline: views changed (each property from → to), added (with `parent` and `after`), removed, moved, reordered; under `motion`, each changed animation with its numbers as SwiftUI and Reanimated write them. Views are matched **by id**, so a rename or move is reported as that, not as delete + add.
4. The agent edits the code at each `source`, in the code's own way: a value from a token or shared style is either changed at the token (saying how many places that touches) or overridden locally; ask when unclear.
5. Report file by file, list what could not be carried over, `mark_baseline` again. **Never commit**; the user reviews the diff.

The plugin is two short markdown commands plus `.mcp.json` (`Integrations/claude-code/commands/{sketch,apply}.md`).

**For us:**
- Schema: optional `source?: { file: string, line?: number, note?: string }` on any node (≤ 512 chars, project-relative path).
- Baseline: `<project>/.canvas/baselines/<frameId>.json` (the frame's node tree at that rev). One baseline per frame.
- Tools: `mark_baseline({ frameId, source })`, `get_changes({ frameId, pictures? })` → `{ changed: [{id, name, source, prop, from, to}], added: [{id, parent, after}], removed, moved, reordered }`. Diff by node id; reuse `packages/ops` inverse logic where it fits.
- Plugin: `plugin/commands/sketch.md` and `apply.md`, adapted from tango's text (React/Tailwind instead of SwiftUI/React Native; token change vs local override rule kept).
- Our edge: the codec already speaks HTML/JSX + Tailwind, so a sketch is often a near-direct import.

### T6 — Variations [src]

`create_variation({title})` → id; edits with `variation: id` go to that copy; tango shows them side by side in a Viewer Deck with mirrored touches; `apply_variation` puts one in place of the document as one undo step and discards the others (also those made by other agents: `variationApplied`); `clear_variations`. The `ideate_variations(goal, count 2–4)` prompt drives it.

**For us:** a variation = a copy of the frame placed to its right, marked `variationOf: frameId` and titled; a chip on each ("Apply", "Discard"). Apply = replace the original's content with the variation's (one undo step, ids of the original kept for the matched layers), then delete the other variations. Refuse Apply if the original changed since the variations were made (tango's `documentMoved` rule), with a message, so the user's later edits are never silently thrown away.

### T7 — Targets by name, boxes on request [src]

`view_prototype`/`interact_prototype` accept `view: "<name|id|ref>"` instead of coordinates, resolved from live layout; `frames: true` returns `{id, name, x, y, width, height}` of visible views.

**For us:** `get_screenshot({ frameId, nodeId? | nodeName? })` crops to a node by id or unique name; `boxes: true` returns the element map (already planned for Phase 4) in returned-image pixels.

### T9 — Small things [src]

- Port: first port fixed, fall back over a short range, write the active URL to a file local tools read (we already have `server.json`).
- An on/off switch for the agent server in settings ("Let coding agents control canvas-studio").
- Agent Undo card is offered only while the document still equals the agent's `after` (Redo while it equals `before`); matches our planned selective-undo refusal.
- Agent activity: `onActivity(name)` at call start, `nil` at the end, for a live "agent is working" indicator (our planned presence chip).

---

## 3. Phase 4 item

### T8 — Edge profile in reference compare [src]

`Redline` (pure functions on pixels) reports for a region: each side's content box, the share of pixels that differ, and **edges along the lines through the middle** (`across`, `down`; edge = colour jump above tolerance 22), plus a side-by-side picture with differences in red. The edge lists show misalignment as numbers ("their edges at 16, 64, 312; ours at 16, 68, 312") that a model reads better than a heat map.

**For us:** add `edges: { across: number[], down: number[] }` for both sides to `compare_to` results, next to the pixelmatch score.

---

## 4. Motion and interaction phase (later)

Our plan (research 09) already stores motion as data: states, interactions, timelines and a tunable `params` table, played in a sandboxed preview, with a DialKit panel the agent builds from `params`. tango's "design tools" confirm that shape and add:

### T10 — Controls are document data [src]

- Each tuning control (slider, stepper, toggle, colour, picker, text, 2D pad, spring, curve, live graph, button, sample inputs, value monitor) is a real object in the document: saved, undoable, wired to what it drives.
- **The engine never clamps.** A control passes its value on; only the panel clamps and snaps what it writes. So removing a control keeps exactly the value it gave, and editing a range never changes a value.
- The values an agent gives a control when making it are the control's start, so Reset returns to them.
- A Button press is not an edit (not an undo step).

**For us:** `params` rows get `{ id, kind, value, min?, max?, step?, options?, start }` and a `drives: path[]` list; removing a row bakes its value into what it drove.

### T11 — Motion values as code-shaped values [src]

Springs as `response` (s) and `damping` (0–1); easing as `cubic-bezier(x1, y1, x2, y2)` text or a named curve. Both export directly to CSS and `motion/react` (`{ type: 'spring', duration, bounce }` maps from response/damping).

### T12 — Motion in `get_changes` [src]

When the user tunes a spring or curve, `get_changes` follows the control to the animation it drives and reports the numbers in code form, so `/apply` writes them into the codebase.

---

## 5. The node/patch graph (backlog)

### How it works [doc]

- Every layer is also a node with an input per property (x, y, width, height, opacity, radius…) and frame outputs (where layout put it, one frame late so a view can feed its own inputs without a cycle).
- Behaviour nodes: gestures (tap, drag, pinch, hover), state (toggle, counter), animation (spring, easing), maths, network requests, AI calls, shaders, video, 3D.
- Cables connect outputs to inputs; the runtime evaluates the graph per frame; loops are lifted (one row per index).
- **Levels:** the graph shows one container at a time (double-click steps in, Cmd-Up out); a container publishes inner ports on its outside so big graphs stay readable.
- Stack/Grid/Scroll are settings of a view, not separate kinds, so "Change to" keeps cables and children.

### Why not now

- canvas-studio is a Figma-style static design tool; "prototyping links/player" is out of scope in §0 of PLAN.md.
- A graph editor is a second editor about as large as the canvas, and a new big surface (conflicts with the minimal toolbar and panel rule).
- Figma itself uses simple prototype links ("on click → navigate / smart animate") plus variables, not nodes.

### If we ever do it

Order: (1) motion phase as data + DialKit (T10–T12); (2) Figma-style interactions (clickable prototype flows, already in Backlog); (3) only then a graph view over the same data, where nodes are a different **view** of interactions and params rather than a new model. Take from tango: per-level graph, published ports, frame outputs one frame late, controls-as-nodes, "engine never clamps".

---

## 6. Not taken

Metal shaders, 3D scenes, video patches, the iPhone player and device link, the multi-provider chat assistant (Claude/OpenAI/Gemini/local), multi-agent teams on private store copies, extensions in sandboxed JavaScript. Different product.

## 7. Open questions

- **Q1.** T2 font check on the server: the server cannot see the user's installed fonts (the editor reads them through Local Font Access). Either the editor reports its font list to the server on connect, or the server warns only against `COMMON_FAMILIES` + generics + fonts already used in the file. Prefer the first.
- **Q2.** T6 variations on the canvas vs in a separate overlay: canvas copies are simpler and survive reloads; decide when building.
- **Q3.** T5 baselines per frame vs per project: per frame matches how screens map to code files.
