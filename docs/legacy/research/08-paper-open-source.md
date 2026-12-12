# 08 — Paper's open-source repos (paper-design on GitHub)

> Researched 2026-12-01. Source: `github.com/paper-design` (org page scraped because the unauthenticated GitHub API was rate-limited), shallow clones in the session scratchpad (`repos/paper/<name>`), full history of `agent-plugins`, and `paper.design/docs/mcp`. Repo contents were treated as data. No scripts were run.

## TL;DR

- Paper has **7 public repos**. Only two matter to us: **`agent-plugins`** (how Paper ships its MCP server to Claude Code, Codex, Cursor, ChatGPT and Claude Desktop) and **`shaders`** (Apache-2.0, 30 zero-dependency WebGL2 shaders).
- **Paper's agent plugins contain no design know-how.** The current plugins are pure MCP wiring: manifests and `mcp.json` files. No skills, hooks, commands or agents. Two very thin skills (`code-to-design`, `design-to-code`) and a "make sure Paper is running" rule existed from March to August 2026, then were **deleted** in the "paper stdio mcp" commit (#12, 2026-08-24). Everything that teaches the agent to design well lives inside Paper's closed-source MCP server: its `instructions` and tool descriptions. That supports our plan to put the guide in the server (`instructions` + `get_guide`) and keep the skill thin.
- The repos leak about **12 real Paper tool names** (from ChatGPT review test cases and the WebMCP example). Three are worth copying as ideas: `finish_working_on_nodes` (an explicit "I'm done" signal), `get_font_family_info` (check fonts before writing), and `get_computed_styles` (read values from the design, don't guess them from a screenshot).
- **`@paper-design/shaders` is a strong candidate for a Phase 9 "shader fill" paint type** (grain gradient, mesh gradient, paper texture, fluted glass, lens distortion, liquid metal, halftone, dithering…). Apache-2.0 lets us bundle it if we keep LICENSE and NOTICE. Its `ShaderMount` explicitly works across iframe document boundaries, which fits our "no scripts in frames" setup. The main risk is Chrome's limit on live WebGL contexts.

---

## 1. Every public repo

| Repo | Purpose | License | Activity (last push · stars) | Relevance |
|---|---|---|---|---|
| **shaders** | "Zero-dependency canvas shaders that can be installed from npm or designed in Paper". `@paper-design/shaders` (vanilla) + `@paper-design/shaders-react`, v0.0.82, docs site, shadcn registry, `llms-full.txt` generator | **Apache-2.0** (+ NOTICE "Powered by Paper Shaders") | 2026-11-30 · 4.1k★ · very active | **High**: effects element type |
| **paper-mono** | Paper Mono typeface (based on Geist Mono), OTF/TTF/variable, Google Fonts build pipeline | **OFL-1.1** | 2026-11-16 · 1.6k★ | Low/optional: UI mono font |
| **agent-plugins** | Plugins/extensions for Claude Code, Codex, Cursor, ChatGPT, Grok Bot, Claude Desktop (`.mcpb`) | No LICENSE file; every manifest declares **MIT** | 2026-11-12 · 39★ · bursty | **High**: packaging pattern |
| **google-fonts-scripts** | Pulls Google Fonts metadata, renders an SVG/PNG preview of each family, packs them into AVIF sprite chunks for a font picker | None (all rights reserved) | 2026-10-01 · 21★ | Idea only (font picker previews) |
| **webmcp-agent-example** | Next.js + AI SDK harness that drives Paper embedded in an iframe through Chrome's **WebMCP** (`document.modelContext`) | None | 2026-07-10 · 7★ · one-off | Idea (P10 in-canvas agent) |
| **opentype.js** (fork) | Fork of opentype.js with tree-shakeable entry points | MIT | 2026-07-01 · fork | Possible (P8 text→outlines, font metadata) |
| **liquid-logo** | "Turn your logo into liquid metal" demo app | **PolyForm Shield 1.0** (non-compete) | 2026-04-20 · 1.5k★ · dormant | Don't copy. The effect also ships in `shaders` (`liquid-metal`) |

---

## 2. Agent plugins in depth (`paper-design/agent-plugins`)

### 2.1 Current structure (HEAD `e4635c6`, 2026-11-10)

```
.claude-plugin/marketplace.json      → name "paper", one plugin: ./plugins/paper-desktop
.cursor-plugin/marketplace.json      → paper-desktop + paper (remote)
.agents/plugins/marketplace.json     → Codex/"agent-plugins.org" marketplace: paper + paper-desktop,
                                       policy {installation: AVAILABLE, authentication: ON_INSTALL}
plugins/paper-desktop/
  .claude-plugin/plugin.json         → "mcpServers": "./mcp.claude.json"
  .codex-plugin/plugin.json          → "mcpServers": "./mcp.codex.json" + interface{displayName, defaultPrompt[3], screenshots…}
  .cursor-plugin/plugin.json         → "mcpServers": "./mcp.cursor.json"
  mcp.claude.json                    → { command: "${HOME}/.paper/bin/paper", args: ["mcp"] }       (stdio)
  mcp.cursor.json                    → { command: "${env:HOME}${env:USERPROFILE}/.paper/bin/paper", args:["mcp"] }
  mcp.codex.json                     → { type: "http", url: "http://127.0.0.1:29979/mcp" }
  README.md, assets/
plugins/paper/                       → remote server for ChatGPT/Codex/Grok/cloud Cursor
  plugin.json  ($schema agent-plugins.org 1.0.0; extensions.com.openai {interface, review.test_cases})
  mcp.json     → { type: "streamable-http", url: "https://mcp.paper.design" }  (OAuth found via 401 + resource_metadata)
claude-extensions/paper-desktop/     → Claude Desktop .mcpb (manifest v0.4, server.type "binary", tools_generated: true)
schemas/, scripts/validate-*.mjs     → JSON-schema + structure validators for every harness, run in CI
```

Notable details:
- **One server binary for every harness.** Paper Desktop installs a CLI at `~/.paper/bin/paper`, and `paper mcp` is a stdio bridge to the running app. This is the same design as our `canvas-studio mcp` thin bridge. Paper's docs now call stdio "recommended" and the fixed-port HTTP endpoint `127.0.0.1:29979/mcp` "legacy". The HTTP endpoint "works only while Paper Desktop is open with a file open".
- **Windows path trick (Cursor):** `${env:HOME}${env:USERPROFILE}` concatenates whichever variable is set, so one string works on macOS and Windows (commit "fix cursor plugin on windows").
- **Codex quirks they hit:** "Codex's parser rejects servers with extra keys" in `mcp.json`, so OAuth is not declared. Their validator capped `interface.defaultPrompt` at 128 characters per prompt and limited how many prompts there can be.
- **`.mcpb` uses `tools_generated: true`.** An early version (commit `7f69728`) hard-coded one tool, which tells us Paper's own description of its entry tool:
  > `get_basic_info`: "Get essential context about the current design: file name, page name, node count, list of artboards with their dimensions, and a list of font families used in the document. **Call this first to understand the canvas situation.**"

### 2.2 The deleted skills and rules (in history, Mar–Aug 2026)

Commit `0c9f020` added `plugins/paper-desktop/skills/{code-to-design,design-to-code}/SKILL.md` and `rules/ensure-paper-started.md`. Commit `f12a7c4` ("paper stdio mcp") removed them. Here they are in full:

`code-to-design/SKILL.md`
> description: Generate a Paper design from the project's codebase — using its tokens, styles, and components as context.
> Before starting, ensure Paper Desktop is running with a file open. If a connection to the Paper MCP server fails, remind the user to open Paper Desktop first.
> Read the project's stylesheets, design tokens, or theme files to understand the existing design language. Then create a new artboard in Paper and build the requested UI using the codebase's **actual colors, typography, spacing, and component patterns — not generic defaults.**

`design-to-code/SKILL.md`
> description: Turn a Paper design into production code using the project's existing conventions.
> Read the selected frame or artboard from Paper — including **structure, styles, text content, and computed layout**. Then generate production-ready components in the project's framework and coding style. Match the design's layout, spacing, typography, and colors using the codebase's existing conventions (e.g. Tailwind classes, CSS modules, design tokens, styled-components).

`rules/ensure-paper-started.md` (Cursor rule): "Before using any Paper MCP tools, ensure the Paper Desktop app is running…"

**What this tells us.** Paper never shipped design rules, screenshot/verify loops or hooks in its plugins. It dropped even the thin skills once the stdio CLI could start or connect to the app itself. The two workflows it promotes everywhere (README, Codex `defaultPrompt`, docs) are:
1. **code→design:** "Use the CSS styles from my repo and design a settings page in Paper". The agent reads the repo's stylesheets and tokens, makes an artboard, and builds with the real values.
2. **design→code:** "Implement my design from Paper in my codebase, using my code conventions". The agent reads the selected frame (structure, styles, text, images) and writes components in the repo's style.
3. **cross-MCP:** "Grab my tokens from Figma and create a design system on the canvas" (needs the Figma MCP), and "sync the content from the Notion Testimonials database with this frame" (docs).

There are no hooks, commands, agents or Codex `.agents/skills`. The empty templates `plugins/starter-simple` and `starter-advanced` (Cursor boilerplate with hooks, agents and commands) were added and then deleted.

### 2.3 Paper MCP tool names found in the repos

From the ChatGPT `review.test_cases` (`tools_triggered`) and the WebMCP example:

| Tool | Where seen | What it shows |
|---|---|---|
| `open_file` | remote plugin test | Remote server opens a file by URL |
| `get_basic_info` | mcpb, tests, WebMCP prompt | "Call this first" orientation tool |
| `get_tree_summary` | WebMCP system prompt | Compact outline of nodes (≈ our `get_design view:outline`) |
| `find_nodes` | tests | Search by name/text → ids |
| `get_screenshot` | tests | Rendered artboard image |
| `get_computed_styles` | tests | "Reports the button's computed values … **read from the design rather than guessed from a screenshot**" |
| `get_font_family_info` | tests | Called **before** `create_artboard`/`write_html` (font availability and weights) |
| `create_artboard` | tests | New top-level frame |
| `write_html` | tests | Add/replace HTML nodes |
| `set_text_content` | tests | Targeted text edit ("no other content changes") |
| `finish_working_on_nodes` | tests | Explicit end of a working session on nodes (clears agent presence / releases nodes) |
| `host_control_ping` | WebMCP (excluded from the model) | Host liveness probe |

The READMEs also describe JSX output, "update styles", "duplicate elements", export to image/PDF and read/write tokens, so there are more tools (our PLAN estimates ~22). The canonical create sequence from the test case is:
`get_font_family_info → create_artboard → write_html → get_screenshot → finish_working_on_nodes`.

### 2.4 Prompt wording that makes agents behave (WebMCP example `app/api/chat/route.ts`)

The example's system prompt is short and good. Key lines:
> "your tool calls mutate the real document and the user sees changes live."
> "Arguments: follow each tool's input JSON Schema EXACTLY… Do not invent parameters or guess IDs."
> "If you need an ID… call a read tool first (e.g. get_basic_info, get_tree_summary) and use the values it returns — never fabricate them."
> "Keep edits minimal and targeted. Don't delete or overwrite content the user didn't ask you to change."
> "When a tool returns an error, read the message (it often names the expected argument shape) and correct the call rather than blindly retrying."

The harness also caps text tool results at 6,000 characters with a steering note: `…[truncated N chars — ask for a narrower query if you need the rest]`. It passes image blocks through as media and puts prompt-cache breakpoints on the system prompt and the last message. It uses `claude-haiku-4-5` with `stopWhen: stepCountIs(12)`.

From `paper.design/docs/mcp` (user-facing guidance): "start with a small part of the design and then build up", "Structure designs with flex layouts and containers so the agent can understand the layout", "Commit changes at each substantial step", select the frame before asking for code, and restart long agent sessions when tools misbehave.

---

## 3. Other reusable pieces

### 3.1 `@paper-design/shaders` (Apache-2.0): yes, as a Phase 9 paint type

**What it is.** `ShaderMount` (814 lines, WebGL2) plus 30 fragment shaders, each with a typed `Params` interface, `Uniforms`, presets and docs metadata (`shader-defs/*-def.ts` with `min/max/step/recommendedRange/options/isColor`). Shaders: color-panels, dithering, dot-grid, dot-orbit, **fluted-glass**, gem-smoke, god-rays, **grain-gradient**, halftone-cmyk, halftone-dots, heatmap, image-dithering, **lens-distortion**, **liquid-metal**, **mesh-gradient**, metaballs, neuro-noise, **paper-texture**, **perlin-noise**, pulsing-border, **simplex-noise**, smoke-ring, spiral, **static-mesh-gradient**, **static-radial-gradient**, swirl, voronoi, warp, water, waves.

**Properties that fit our architecture:**
- **Works across iframes without scripts inside.** "nodeType check instead of `instanceof` to work across document boundaries (iframes, PiP windows)". It creates the `<canvas>` and a `style[data-paper-shader]` in `parentElement.ownerDocument`. Our editor-realm `frame-runtime` can call `new ShaderMount(frameElement, …)` with no script inside the frame.
- **Static shaders cost nothing after drawing.** "If set to 0, rAF will stop entirely so static shaders have no recurring performance costs". It also pauses when the tab is hidden or the element is off-screen (IntersectionObserver), and responds to `visualViewport` zoom.
- **Deterministic frames:** a `frame` constructor arg ("offset the starting u_time value and give deterministic results") plus `setFrame()` and `getCurrentFrame()`. That means repeatable screenshots in the render service and stable pixel-diff baselines.
- **Quality and cost controls:** `minPixelRatio` (default 2) and `maxPixelCount` (default 1920×1080×4).
- **Shared sizing model:** `fit none|contain|cover`, `scale`, `rotation`, `originX/Y`, `offsetX/Y`, `worldWidth/Height`. It maps cleanly onto a Paint.
- The canvas inherits `border-radius` and `corner-shape`, so it respects our radii and squircles. It's injected as `position:absolute; inset:0; z-index:-1`, so it sits behind children like a fill.
- **Agent-ready metadata:** `docs/src/generate-llms-txt.ts` turns the shader defs into an LLM reference. We can generate our Zod schemas and the guide's "shader fills" section from the same defs (shader-defs is in the docs package, also Apache).

**Risks and costs:**
- **WebGL context limit.** Chrome keeps about 16 live WebGL contexts per page, and each shader instance is one context. Same-origin frames share the editor's process. Mitigations: count shader fills against the "live" LOD budget, swap static shaders to a cached bitmap when not live or selected (render once → `toDataURL` → CSS background), and dispose on park. `dispose()` releases the context as of v0.0.82.
- **0.0.x versioning.** "Please pin your dependency – we will ship breaking changes under 0.0.x". Pin exactly, and store `shaderVersion` in the paint so migrations are possible (v0.0.81 renamed paper-texture params).
- **Lint and export:** shader fills aren't plain CSS. React export → `<GrainGradient … />` from `@paper-design/shaders-react` (adds a dependency). HTML export → a module script using `ShaderMount`, or a baked PNG/WebP fallback. This fits the planned "non-portable effect" lint rule.

**Where it fits.** PLAN §9 says "noise via seeded canvas tiles (Figma's noise is blocky pixel noise, not feTurbulence)". Keep that for **Figma-parity noise effects**. Paper shaders are a separate, richer **art fill** layer: grain gradients, mesh gradients, paper texture, fluted/lens glass over images, halftone/dither image treatments. That covers our "noise/gradient/glass" wish list with no shader work of our own.

### 3.2 Others
- **paper-mono (OFL):** we can bundle it as the editor's mono font (kbd chips, code views) in place of the `ui-monospace` stack, keeping the OFL text. Optional.
- **opentype.js fork (MIT):** tree-shakeable parsing is useful for P8 "outline text → vectors", for reading local font metadata (weights, axes) behind `get_font_family_info`-style answers, and for export subsetting.
- **google-fonts-scripts (no license):** idea only. Pre-rendered AVIF sprite chunks of every family name make a font picker instant. Only relevant if we add a Google Fonts picker next to local fonts.
- **webmcp-agent-example (no license):** idea for Phase 10. If the editor registers its command registry as **WebMCP tools** (`document.modelContext`), an in-canvas agent box could call the same commands in the browser. Chrome 150+ with an origin trial, so it's experimental: backlog.
- **liquid-logo (PolyForm Shield):** don't copy. Use `liquid-metal` from shaders.

---

## 4. Recommendations for PLAN

### 4.1 Plugin packaging (Phase 3) — copy the layout (MIT-declared)
Restructure `plugin/` the way Paper does: **one plugin folder, one manifest per harness, one MCP file per harness.**
```
plugin/
  .claude-plugin/marketplace.json            (repo root or plugin root)
  canvas-studio/
    .claude-plugin/plugin.json   → mcpServers: ./mcp.claude.json, + skills/, hooks/
    .codex-plugin/plugin.json    → mcpServers: ./mcp.codex.json, interface.defaultPrompt (≤128 chars each)
    mcp.claude.json              → { command: "canvas-studio", args: ["mcp"] }          (stdio bridge)
    mcp.codex.json               → stdio too, NO extra keys (Codex rejects them)
    skills/canvas-design/SKILL.md
    hooks/hooks.json             (optional Stop hook: screenshot+lint)
```
- **Install the bridge as a stable CLI path** (Paper: `~/.paper/bin/paper`). We use `%USERPROFILE%\.canvas-studio\bin\canvas-studio.cmd` plus the `${HOME}${USERPROFILE}` trick wherever a harness expands env vars. Then a plugin never depends on a dev checkout path.
- Prefer **stdio** in every manifest. Paper moved off its fixed-port HTTP endpoint for good reason (it only works while the app is open). Our bridge already auto-starts the server.
- Add a tiny **`validate-plugin` script** in CI (schema-check each manifest), as Paper does. Plugin formats change often.
- Reuse Paper's **positive/negative review test cases** format as seeds for our eval harness (§3 Phase 3). Example negatives: off-topic request, or touching a file outside the project.

### 4.2 Skill and guide content
Paper's lesson: **don't put the important rules only in the skill.** Codex, Cursor, raw `claude mcp add` and VS Code users never see it. Our split:
- **Server `instructions` (always delivered, ~300 words)**: orientation call first; never invent ids; minimal targeted edits; screenshot + lint before finishing; call `finish` when done.
- **`get_guide` (on demand)**: full design rules, workflows, shader-fill reference.
- **SKILL.md `canvas-design` (thin, ~1 page)**: when to use the canvas, the three workflows below, and a pointer to `get_guide`. Mirror it to `.agents/skills` for Codex.

Guide text to adapt (paraphrased from Paper, plus what Paper lacks):
1. "Call `get_canvas` first to understand the canvas situation" (fonts in the document, frames + sizes, selection).
2. "Follow each tool's input schema exactly. Never fabricate ids: get them from `get_canvas`/`get_design`."
3. "Keep edits minimal and targeted; don't overwrite content you weren't asked to change." Prefer `edit_html`/`update_nodes` over `write_html` for existing designs.
4. "Start with one section and build up; use auto-layout (flex) containers, never absolute positioning to fake layout." This matches our lint rule.
5. **code→design:** "Read the repo's stylesheets, tokens and theme first; build with its actual colors, type, spacing and components, not generic defaults." Also: import them as `tokens.json` before designing so lint can enforce them.
6. **design→code:** "Read structure, computed styles and text from `get_design` (jsx/props views), **not from a screenshot**; emit code in the repo's conventions; then verify." We go further than Paper here: render the exported code and diff it against the canvas.
7. On tool errors: "read the message; it names the expected shape; fix the call, don't retry blindly". Write our error messages so they actually do this.

### 4.3 Tool set changes (§5)
- **Add `finish` (or `history` action `end_turn`)**, modelled on `finish_working_on_nodes`. It closes the agent turn (the `undo_turn` boundary), clears the presence chip, runs lint, and returns the final summary plus whether `review` is still `not_viewed`. It gives the Stop hook and the eval harness a crisp "done" event. Net tool count stays ≤16 if it lives inside `history`.
- **Fonts in `get_canvas`** (families used plus locally available families/weights), modelled on `get_font_family_info`. This prevents the commonest silent failure: writing `font-family` that falls back to a default.
- **`get_design view:"props"` should return *computed* values** (resolved tokens, px). Paper's handoff test uses `get_computed_styles` for exactly this.
- **`find` in `get_design`** (query by name/text → ids), modelled on `find_nodes`, so the agent doesn't need the whole tree to edit one label.
- **Text result cap** (~6k characters) with a "narrow your query" hint, plus `get_design`'s token budget.

### 4.4 Lint
- New rule **"font not available"** (error): a `font-family` or weight that isn't installed/loaded → fallback rendering.
- Extend **portability** with shader fills: info + baked-image fallback on HTML export, plus a dependency note on React export.
- **Live-shader budget** (warning): more than N animated shader fills in one frame, or `speed>0` on a large area.

### 4.5 Export and import flows
- **design→code (P6):** keep our plan (Tailwind canonicalization + verification diff). Add a **"design-to-code" prompt template** in the skill that tells the agent to call `export` (react) *and* `get_design view:jsx` for the selection, then adapt to repo conventions. Shader fills export as `@paper-design/shaders-react` components with pinned params.
- **code→design (P3/P4):** add a command **`tokens import --from <css|tailwind config|DTCG>`**, so the "use my repo's styles" workflow becomes: import tokens → design → lint enforces tokens. Paper only *tells* the agent to read the CSS; we can make it a binding.
- **Cross-MCP (Figma/Notion):** costs nothing. Document it in the guide ("if a Figma MCP is connected, read variables → `tokens set`").

### 4.6 Shaders as an element type (P9, move up if wanted)
Add `Paint { type: 'shader', shader: 'grainGradient' | 'meshGradient' | 'paperTexture' | 'flutedGlass' | 'lensDistortion' | 'liquidMetal' | …, params, speed, frame, version }` to `fills[]`. Implementation steps:
1. `frame-runtime` mounts a `ShaderMount` in the frame DOM from the editor realm.
2. The LOD system bakes non-live shader fills to bitmaps.
3. The render service forces `speed:0` plus a fixed `frame` for screenshots.
4. The panel's controls and the Zod schemas are generated from `shader-defs` ranges.
5. Bundle LICENSE and NOTICE (Apache-2.0 §4) and pin the exact version.

Start with ~8 shaders: grain-gradient, mesh-gradient, static-mesh/radial-gradient, paper-texture, simplex-noise, fluted-glass, halftone-dots.

### 4.7 PLAN §8 table additions
| **Paper agent-plugins** (MIT-declared) | Multi-harness plugin layout, stdio CLI at a stable home path, Windows env trick, validators, review test-case format, `finish`/fonts/computed-styles tool ideas | Code (manifests) + ideas |
| **Paper Shaders** (Apache-2.0) | Shader fill paint type (P9), shader-def metadata → schemas/guide | Dependency (pinned) |
| **Paper Mono** (OFL) | Optional editor mono font | Font file |
