# 06: Open-source Photoshop and Illustrator remakes, and ideas to borrow

Researched 2026-12-01. Star counts and versions vary between sources. Read the READMEs before relying on any of these figures.

## 1. What "PhotoCraft" is: no real ambiguity

**PhotoCraft**: https://github.com/storytold/photocraft. This is almost certainly the project meant. It launched in October 2026 as a clean-room Photoshop reimplementation in pure Rust by the ArtCraft team (Brandon Thomas). It belongs to a family of "Crafting Apps" that also includes VectorCraft, FigCraft, LightCraft and FilmCraft. The launch got wide press coverage, e.g. https://propakistani.pk/2026/10/09/free-open-source-copies-of-photoshop-premiere-and-lightroom-are-here/.
- **License:** MIT or Apache-2.0. The ArtCraft name and logos are trademarked.
- **Stack:** 24 Rust crates with layering enforced at build time. It has a pure-data document model and a command engine, with a thin egui UI on top. A GPU compositor on wgpu (Metal, Vulkan, DX12, WebGPU) is tested against a CPU reference compositor. It uses copy-on-write 256x256 sparse tiles, which make undo cheap. The whole app compiles to WASM.
- **Features:** 16 adjustment layers, 27 blend modes, layer styles, pixel and vector masks, clipping masks, smart objects, a brush engine with pressure and tilt, and PSD read/write. The README claims 307 of the 309 psd-tools test files re-save with the render kept. It also has a standalone `craft-psd` crate.
- **Agents:** One registry of 500+ commands is shared by the UI, the CLI, a JSON control channel and the MCP server (`photocraft-cli mcp`, headless or bridged to the running app). There is also a loopback-only `--control` channel for inspecting UI state and taking screenshots.
- **Status:** Early alpha. Activity is very high (about 18k commits). Reported stars range from 15k to 82k depending on the source.

**Other candidates, for completeness:**
- miniPaint (MIT, vanilla JS and Canvas2D): https://github.com/viliusle/miniPaint
- Pixous (web raster editor, work in progress): https://github.com/vimcaw/pixous
- PhotoQuill (WebGPU, closed source for now; the author says the PSD parser and renderer may be released under MIT): https://dev.to/tools_crazy_e6532397d4aa8/building-a-browser-based-photoshop-alternative-with-webgpu-3nne

Photopea is not open source.

## 2. Open-source Illustrator equivalents

| Project | URL | License | Stack | Notes |
|---|---|---|---|---|
| **VectorCraft** | https://github.com/storytold/vectorcraft | MIT/Apache-2.0 | Rust, egui, WASM; crates `geom`, `doc`, `pathops`, `svg`, `pdf`, `effects` | Alpha, self-assessed at about 62-65% Illustrator parity. Pen and Direct Selection, Pathfinder, Shape Builder, Smart Guides, an Appearance panel, multiple artboards, Live Blends, Gradient Mesh, Envelope Distort and live effects. Exports SVG, PDF and PDF-compatible `.ai`. JSON doc format with structural-sharing undo. MCP via `vectorcraft-cli mcp`, with `--automation-read-root` and `--automation-write-root` sandboxing. |
| **Graphite** | https://github.com/GraphiteEditor/Graphite | Apache-2.0 | Rust (Graphene node engine), WASM, Svelte UI | Procedural and non-destructive: every tool edit becomes an edit to the node graph. Desktop release candidates RC1 and RC2 came out from Dec 2025 to Jan 2026; 1.0 is not out yet. Raster compositing is still experimental. |
| **Inkscape** | https://inkscape.org | GPL | C++/GTK | The mature option. 1.4.3 is the current release. 1.5 is in development (GTK4; pages become standard `svg:view`). Live Path Effects. GPL means no code lifting, ideas only. |
| (bonus) **FigCraft** | https://github.com/storytold/figcraft | MIT/Apache-2.0 | Rust; tiny-skia, **linesweeper** (booleans), **kurbo**, skrifa/HarfRust | A Figma clone with vector networks, editable booleans, auto layout, variants and variables, a 400+ command MCP server, and an immutable ordered-map document model. This is our closest analogue. Self-rated 49%, alpha. |

Penpot (MPL-2.0, https://github.com/penpot/penpot) is still the most relevant SVG/DOM-native reference.

## 3. Ideas worth borrowing for our HTML/CSS canvas

**Architecture and agent integration (highest value):**
1. **One command registry behind every surface.** The UI, CLI, MCP and a control channel all dispatch the same typed commands. All three Craft apps work this way. Our MCP tools should be thin wrappers over the same command and op layer the UI uses, not a parallel API.
2. **Headless and attached modes.** `mcp` runs either standalone on a file or attached to the running app. Add a `--control` loopback channel for screenshots and UI-state inspection. This maps onto our iframe renderer plus Playwright snapshot.
3. **Filesystem sandbox flags for agents** (read and write roots), following VectorCraft.
4. **Structural-sharing undo** with an immutable doc (FigCraft's ordered map, VectorCraft's approach) and round-trip property tests on the JSON format.
5. **A CPU reference renderer cross-checked against the GPU renderer.** Our equivalent is golden-image tests that compare the Chromium render against a resvg/tiny-skia export for vector nodes.

**Features that fit HTML/CSS well:**
- **Appearance panel:** a stack of fills and strokes per node. Render it as layered `background-image` gradients, or as multiple SVG `<path>` elements for vectors. Strokes map to `box-shadow` inset or `outline` only approximately, so use SVG for exact strokes.
- **Blend modes:** CSS `mix-blend-mode` and `background-blend-mode` cover the 16 separable and non-separable modes. Photoshop's other modes (Linear Burn, Vivid Light, Divide and so on) need WebGL. Expose only the CSS set.
- **Adjustment layers and filters:** use non-destructive `filter:` chains (brightness, contrast, saturate, hue-rotate, blur, drop-shadow) and `backdrop-filter` for "adjustment layer affects what's beneath". Curves and Levels can be done with SVG `<feComponentTransfer>` referenced via `filter:url(#id)`.
- **Masks:** CSS `mask-image` (alpha or luminance) and `clip-path: path()`. Clipping masks map to a parent with `overflow:hidden` or `clip-path`.
- **Layer styles:** drop shadow, inner shadow, glow and stroke map to `box-shadow`, `filter: drop-shadow` and `-webkit-text-stroke`. Bevel/Emboss and Satin do not fit, so skip them.
- **Image crop and adjust:** store crop as `object-fit`/`object-position` plus a transform, never destructively. Bake on export only.
- **Pen tool UX** (VectorCraft and FigCraft): click for a corner point, drag for a smooth one, Alt to break handles, a Direct Selection mode, and smart guides. **Shape Builder** (drag across regions to union them, Alt-drag to subtract) works on top of our pathkit booleans: compute planar faces from the vector network, then hit-test.
- **Editable booleans:** keep operands as children of a boolean node (FigCraft, Figma) and recompute the result path on change.
- **Artboards:** we already have frames. Inkscape 1.5's move to `svg:view` pages is a hint for our SVG export.

**Things that do not fit:** painterly brush engines, healing and clone stamp, and pixel tiles. These belong in a separate raster-layer node rendered via `<canvas>`, or should be out of scope. Gradient mesh, envelope distort and 3D revolve need a canvas or WebGL island too, so defer them.

## 4. Code that could be lifted (permissive licenses only)
- **linesweeper** and **kurbo** (Rust, Apache-2.0/MIT, used by FigCraft) are robust curve booleans and geometry. They are a possible WASM alternative to pathkit if Skia's PathOps has trouble on edge cases.
- **VectorCraft's `pathops`, `svg` and `pdf` crates, and PhotoCraft's `craft-psd`** (MIT/Apache). These are not published standalone, so we would need to vendor them. `craft-psd` is useful if we ever add PSD import.
- **miniPaint** (MIT) has JS filter and effect implementations for Canvas2D.
- **Do not lift** Inkscape code (GPL). For Penpot (MPL-2.0), file-level copying is fine but keep any modified files open.

The overall takeaway is to copy the Craft apps' command-registry and MCP architecture and use CSS and SVG features for effects. Leave pixel painting to an optional canvas node.
