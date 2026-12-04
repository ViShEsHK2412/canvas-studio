# 13 — Adoption map: agent-workflow ideas from pen.dev, Framer, Stitch, Claude Design, Lunacy (and Paper)

> Research date: 2026-12-02. Follows up report [12](12-free-canvas-products.md) §12(b). Scope: research only, no code. Every recommendation is mapped onto our architecture: command registry (`packages/commands`), ops and transactions (`packages/ops`), MCP adapters (`packages/mcp`, PLAN §5), and the on-disk `.canvas/` format.
> Method: official docs, changelogs, schema docs and SDK READMEs (sources at the end). The pen.dev MCP server connected here was probed with its read-only tools. `get_app_state`, `read_skill` and `get_style` all returned *"A document needs to be open in the editor to perform this action"*, so its SKILL.md text could not be read. Its tool *descriptions* and server instructions were read from the tool schemas instead. Claims based only on third-party sources are marked *(3rd-party)*.

---

## TL;DR

- **The shared pattern across all five products:** one agent turn is one reviewable unit. pen.dev and Lunacy make each committed batch one undo step. Framer puts external-agent work on a **branch** you review and apply. Stitch, Claude Design and pen.dev put **alternatives side by side** instead of overwriting. Claude Design and pen.dev let the human **point at an element** and hand the note to the agent. Our plan already has the core (one server, journal, `undo_turn`). What it lacks is the **review surface**: forks, notes and "what changed while you were away".
- **Lunacy has the most rigorous agent API we have seen.** It has 11 noun-tools, each with an `operation` enum, `expectedRevision`, `requestId` replay with `session.request_status`, a `validateOnly` dry run, closed schemas, and a rule that equal-value no-ops create no history. Copy the reliability mechanics; keep our workflow-shaped tools.
- **pen.dev moved from about 11 granular tools (`batch_design`, `batch_get`, `get_screenshot`, `snapshot_layout`, `get_variables`…) to `execute` + `read_skill` + `get_app_state` + `get_style`.** The lesson is the *skill-on-demand* tool, not the custom DSL: agents already write HTML fluently.
- **DESIGN.md (Google Labs, Apache-2.0, `alpha`) is a real spec with a CLI** (`npx @google/design.md lint | diff | export --format dtcg|tailwind`). Interop is cheap. Export it from `tokens.json` plus System-page rules. Import it into DTCG. The main loss is modes: DESIGN.md has no theme or mode concept.
- **Claude Code "channels"** (research preview) let an MCP server push events into a running session over stdio. Our stdio bridge could deliver "the human pinned a note on node X" live. It sits behind a dev flag for now, so it is a bonus, not the core of the loop.
- **Top 8 adoptions** are in §8. Net effect on PLAN §5: +1 tool (`inbox`). New options are `validate_only`, `from_frame`/`variants` and `format: design-md`. A `get_guide` path mode is added. Data-model additions are `exploration`, `theme`, `descendants`, `tweaks` and `.canvas/inbox.jsonl`.

---

## 1. pen.dev (Pencil)

### 1.1 How its agent workflow works
- **Surface.** The tools are `get_style`, `read_skill`, `get_app_state`, `execute`, `save` (removable with `--disable_save_tool`), `comments`, `browser` (desktop target) and `spawn_agents` (only with `--enable_spawn_agents`) ([AI integration](https://docs.pen.dev/getting-started/ai-integration)). The connected server describes them as follows: `read_skill()` *"returns the skill's SKILL.md"*, `read_skill({path})` reads *"a file referenced from SKILL.md (e.g. "execute.md", "guide/web-app.md")"*, and `get_style` lists or loads "visual style archetypes" with params. The CLI README lists the skill files as *"SKILL.md, pen-schema.md, execute.md, guides"* ([CLI README](https://cdn.jsdelivr.net/npm/@pen.dev/cli@0.3.5/README.md)).
- **`execute`** takes one `input` string in a JS-like DSL: `Get((n,c)=>{c.skipChildren();Print(n.id,n.name)})`, `rect=Insert(document,{type:"rectangle",…})`, `TakeScreenshot([rect])`, `Export()`. Its operations are *"Insert, Update, Delete, Move, Copy, Replace, SetVariables"*. The older, granular surface was `get_editor_state`, `batch_get`, `batch_design` (`I/C/R/U/D/M/G` lines, "aim for 25 operations per call", bindings valid only within the call), `get_guidelines(topic)`, `get_screenshot`, `snapshot_layout`, `get_variables`/`set_variables`, `find_empty_space_on_canvas`, `search_all_unique_properties` and `replace_all_matching_properties` ([Lullabot guide](https://lullabot.github.io/prompt_library/design/skills/pencil-designer/references/mcp-tools-guide.md), *3rd-party*).
- **Transport.** stdio MCP talks to the running app over a Unix socket or Windows named pipe, and the app must be running. Headless `pen interactive` starts *"a local editor without a GUI"* and needs an explicit `save()` ([CLI](https://docs.pen.dev/for-developers/pen-cli)). The server instructions say *".pen files are encrypted: access them only via the MCP tools"*, even though the schema docs describe JSON.
- **How users see changes.** The in-app chat shows tool activity. **Stop generation** keeps completed canvas changes. Parallel agents (1–6) run in **Divide and conquer** or **Build separate versions** mode. **Explore variations** creates up to 5 follow-ons in **Layout / Style / Creative** modes. Unwanted results are deleted via Layers ([AI agents](https://docs.pen.dev/core-concepts/ai-agents)).
- **Undo.** Plain Ctrl+Z, and *"Use Git history to revert if needed"* ([interface](https://docs.pen.dev/core-concepts/pencil-interface)). No agent-turn undo is documented.
- **Comments.** AI posts carry an `[AI]` prefix and *"only the owner can resolve"*.
- **Skills.** The composer loads SKILL.md from `.claude/skills`, `.codex/skills`, `.agents/skills` and others, with the workspace copy winning over the home copy.
- **Script nodes.** A script node renders a sandboxed `.js` file (sync, ≤ 2 s, ≤ 1000 nodes, seeded `Math.random`). `@input` lines become **properties-panel controls** that re-run the script ([code on canvas](https://docs.pen.dev/core-concepts/code-on-canvas)).

### 1.2 `.pen` schema vs our node model

| Concern | `.pen` (v2.26) | Ours (PLAN §2, `packages/schema/src/node.ts`) | Verdict |
|---|---|---|---|
| Sizing | `fit_content`, `fit_content(100)` fallback, `fill_container` | `Sizing{mode: fixed\|hug\|fill, value, min, max}` | Ours is richer. `value` already acts as the hug fallback when empty, so document that |
| Instance overrides | `descendants: {"ok-button/label": {content:"Save"}}`. No `type` = prop patch, with `type` = node replacement, `children` = slot replacement | Phase 5: "overrides keyed by path of main-side ids" | **Adopt the exact string-key form.** Our `NodeId` regex already forbids `/`, so `a/b/c` is unambiguous. Add the three entry kinds (patch / replace / children) |
| Themes | `themes: {mode:[light,dark], spacing:[…]}`. Variable values are `[{value, theme:{mode:"dark"}}]`, last match wins. A node's `theme` applies to its subtree | `tokens.resolver.json` (DTCG resolver) for modes. No per-node theme yet | **Adopt per-node `theme` (axis → value) on frames.** Map axes to DTCG resolver modifiers. The first value is the default |
| Ids | Unique across the document, no `/`, auto-generated | Lowercase `[a-z0-9_-]`, per-frame files | Keep. Add a test that ids are unique project-wide, because id paths assume it |
| Migrations | Converted on open, written on save. Docs say keep a copy of the original | `migrate()` in `files.ts`, refuses newer files | **Add a pre-migration backup** to `.canvas/history/pre-migrate/<v>/` |
| Notes | `note` node type | none | See §4 (notes live in the inbox, not in the tree) |
| Imports | `imports: {alias: "lib.pen"}` | none | Backlog (cross-project libraries) |

### 1.3 Minimal surface vs our ~12 tools
pen.dev's consolidation works because `execute` *is* a programming language and `read_skill` teaches it. We already chose markup as the agent's DSL (03 §3.2). Our `update_nodes` batch plus `list_commands`/`run_command` covers the long tail. What we should take is **`read_skill({path})`**: one skill tree served both as plugin files and through MCP, so Codex, Claude Code and evals read identical text.

### 1.4 Adopt / don't copy

| Mechanism | Why | Phase | Mapping | Effort | Risk |
|---|---|---|---|---|---|
| `get_guide({path})` serving the same files as `plugin/skills/canvas-design/` (SKILL.md + `schema.md`, `html.md`, `layout.md`…) | One source of guidance. Short tool descriptions | 3 | `packages/mcp/tools/get-guide.ts` reads `plugin/skills/canvas-design/**`, with a path allowlist | S | Drift between skill and server version → stamp `tool_surface` in the frontmatter |
| `descendants` id-path overrides + slot `children` replacement | Proven, readable on disk, git-diffable | 5 | `Instance.descendants: Record<IdPath, Patch \| {replace: Node} \| {children: Node[]}>` | S (design) | Path breakage when a main's child id changes → the variant re-key logic (PLAN §5) must rewrite paths |
| Per-node `theme` axes | Light/dark and density previews side by side on one canvas | 4 | `NodeProps.theme?: Record<axis, value>`. frame-runtime sets resolver context per subtree | S–M | CSS var scoping per subtree must be emitted per frame, not globally |
| Explore-variations modes (Layout/Style/Creative) and "separate versions" | Gives agents a vocabulary for forks | 3 | `create_frame({from_frame, variants})` (§3) | S | — |
| Script `@input` → panel controls | Precedent for agent-declared knobs | 4–5 | See tweaks (§4) | — | — |

**Don't copy:** the bespoke `execute` DSL (a second language to teach). Encrypted files (ours must stay plain JSON for git and direct agent edits). "App must be running" (our server runs headless). A WebGL renderer. Metered agent-days. "Revert via git" as the only agent undo.

---

## 2. Framer

### 2.1 How it works
- A remote MCP server at `https://mcp.framer.com/mcp` (Streamable HTTP + OAuth). Agents *"create pages, edit layouts, update content, manage CMS collections"*. Framer publishes no tool list, and aggregators disagree (Composio lists 156 tools, *3rd-party*). *"Once connected, your agent can work with your projects while the Framer editor is closed."* Review means opening the project and checking the canvas ([getting started](https://www.framer.com/help/articles/getting-started-with-framer-mcp/)).
- **Branches are the undo and review story.** *"Every change made by an external agent automatically happens on a branch"* (external-agents page). The MCP help adds: *"Review the result in Framer before you merge the branch or publish"* ([what you can do](https://www.framer.com/help/articles/what-you-can-do-with-framer-mcp/)). A branch is *"an isolated copy of your project"*. **Review Changes** shows a diff, and **Apply** is all-or-nothing. On conflicts, *"you may need to manually decide which version to keep"* ([branches](https://www.framer.com/help/articles/how-to-use-branches-in-framer/)). Framer 3.0 (Jun 2026) shipped Agents and Branching together ([blog](https://framer.com/blog/framer-3/)).
- The older local `@framer/agent` CLI bridge still covers localization.

### 2.2 vs our server-owns-document design
We already match "edit while closed": the server owns the document and the stdio bridge auto-starts it. What Framer adds is the **reopen experience**. When you come back, you need to see *what the agent did* and accept or revert it as a unit. Full project branches are heavy and multi-user oriented. For a single-user local tool, the cheap equivalents are:
1. **"Since you last looked" review** derived from the journal. Each agent turn gets changed-node outlines, a summary line, and **Keep / Undo turn** buttons.
2. **Forks** (§3) as opt-in frame-level branches when the agent should not touch the original.

| Mechanism | Phase | Mapping | Effort | Risk |
|---|---|---|---|---|
| Review-on-open: the editor stores `lastSeenRev` per page in `.canvas/` UI state. The activity panel lists agent turns after it (journal `author`, `turn_id`, `changed_ids`), outlines changed nodes, and offers "Undo turn" (`history.undo_turn`) or "Mark reviewed" | 3 | Journal entries already carry author. Add `turn_id` + one-line `summary`. Command `review.markSeen` | M | Selective undo after later human edits: reuse the PLAN rule (refuse and explain) |
| Agent writes into a fork when asked ("try it on a copy") | 3 | `create_frame({from_frame})` + `exploration` metadata | S | Fork sprawl → "discard others" command |

**Don't copy:** project-wide branches with merge/conflict UI (multi-user machinery we cut). OAuth and remote hosting. CMS and publishing.

---

## 3. Google Stitch

### 3.1 How it works
- **MCP / SDK.** The default endpoint is `https://stitch.googleapis.com/mcp` (API key or OAuth). The SDK exposes `project.generate(prompt, deviceType)`, `screen.edit(prompt, deviceType, modelId)` and `screen.variants(prompt, {variantCount 1–5 (default 3), creativeRange: REFINE|EXPLORE|REIMAGINE, aspects: LAYOUT|COLOR_SCHEME|IMAGES|TEXT_FONT|TEXT_CONTENT})`, plus `getHtml()`/`getImage()` ([SDK README](https://cdn.jsdelivr.net/npm/@google/stitch-sdk@0.3.5/README.md)). The tool set is `list_projects, get_project, list_screens, get_screen, generate_screen_from_text, edit_screens, generate_variants` ([tool catalog](https://davideast.github.io/stitch-mcp/tool-catalog)) plus design-system tools: create/update/list/apply design system, `upload_design_md`, and create-from-DESIGN.md ([Composio listing](https://docs.composio.dev/toolkits/google_stitch.md), *3rd-party*).
- **The server runs the model.** Every mutation is a *prompt*, and Stitch's Gemini does the design. The agent only orchestrates.
- **Iterations.** The March 2026 update made the canvas hold every iteration. An **Agent manager** runs parallel directions, and variants appear *next to* the source, never replacing it ([Google blog](https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/)).

### 3.2 DESIGN.md: the spec
From [`docs/spec.md`](https://raw.githubusercontent.com/google-labs-code/design.md/main/docs/spec.md) and the [repo README](https://github.com/google-labs-code/design.md):
- **Two layers:** YAML tokens (front matter and/or fenced `yaml` blocks, merged into one tree) are *normative*. The markdown prose is guidance.
- **Keys:** `version: alpha`, `name`, `description`, `omitted`, `colors` (requires `primary`), `typography` (`fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, fontFeature, fontVariation`), `rounded`, `spacing`, `motion` (`duration, delay, timingFunction`), and `components`. Groups nest up to 20 levels and flatten to dot paths. References use `{colors.primary-60}`.
- **Values:** CSS color strings (oklch allowed, converted to sRGB for contrast) and `px|em|rem` dimension strings.
- **Section order:** Overview · Colors · Typography · Layout · Elevation & Depth · Shapes · Motion & Micro-interaction · Voice & Content Strategy · Components · Do's and Don'ts. Unknown headings are kept. `` `@path/file#fragment` `` links other files.
- **CLI** `@google/design.md`: `lint` (11 rules incl. `broken-ref`, `contrast-ratio`, `orphaned-tokens`, `section-order`), `diff` (token-level, exit 1 on regressions), and `export --format dtcg|json-tailwind|css-tailwind`. Apache-2.0.

### 3.3 DESIGN.md vs our `tokens.json` (DTCG 2025.10) and the Phase 5 System page
| | DESIGN.md | Ours |
|---|---|---|
| Token values | CSS strings | DTCG typed values (color objects, `{value, unit}` dimensions) |
| Modes/themes | **None** | `tokens.resolver.json` modifiers |
| Rules | Prose sections, Do's/Don'ts | System page: checkable lint rules + written guidelines (`.canvas/system/`) |
| Components | Token-level props (`components.button.background: {colors.primary}`) | Real components (Phase 5) |

**Can we read/write it? Yes, as an interop format, never as the source of truth.**
- **Export** (`tokens({action:"export", format:"design-md"})` and an editor button) writes `<project>/DESIGN.md`. Front matter comes from the resolved **default** mode of `tokens.json`. Other modes go in a fenced `yaml` block under an unknown heading `## Modes` (preserved by spec) or are listed in `omitted`. Sections come from System-page guidelines in canonical order. Do's/Don'ts are generated from rules marked `kind: guideline`, and checkable rules are listed in plain English. Validate by running the official linter in tests.
- **Import** parses YAML → maps to DTCG (CSS color → `{colorSpace, components}` via culori, dimension strings → `{value, unit}`) → shows a diff against current tokens → applies as one transaction. Prose sections become System-page guideline drafts. As a cross-check, compare with `npx @google/design.md export --format dtcg`.
- **Why it helps:** Claude Code and Codex read a `DESIGN.md` at the repo root with no MCP at all, so designs started on our canvas stay on-brand when coded elsewhere. It is also the handoff format Stitch, Claude Code users and others already share.
- **Naming clash:** our *repository* has its own `DESIGN.md` (editor UI spec). That is harmless, since export targets the *user's* project root, but mention it in docs.
- **Phase:** export/import of tokens in **4** (S). Prose ↔ System page in **5** (S–M). Risks: the spec is `alpha` and will churn (pin the CLI version in tests). Round-trips lose modes and DTCG types like `cubicBezier` arrays → warn and list losses.

### 3.4 Iterations side by side vs our undo/versions
Undo is *linear time*: it answers "go back". Iterations are *space*: they answer "compare and choose". We need both, and they don't conflict. A fork is just a new frame created by one transaction (undoable like anything else).
- **Model:** `canvas.json` frame placement gains `exploration?: { group: string, of?: frameId, label?: string, status: 'candidate'|'picked'|'discarded' }`.
- **Commands:** `frame.fork` (duplicate beside the source, auto-placed right with a 100px gap, same group), `exploration.pick` (marks the winner, offers to discard or archive the others to a hidden "Explorations" page), and `exploration.compare` (zoom-to-fit the group).
- **MCP:** `create_frame({ from_frame, variants?: 1–5, labels?: string[] })` returns N empty-or-copied frames for the agent to fill. The *agent* chooses what to vary, so there is no server-side `creativeRange`. The guide teaches the vocabulary (refine / explore / reimagine × layout / color / type / content).
- **Phase 3**, effort S–M. Risk: canvas clutter → the "pick" flow archives the losers.

**Don't copy:** server-side generation tools (`generate_screen_from_text`). Our server has no model, and the agent *is* the designer. Also skip the hosted projects API and voice critique.

---

## 4. Claude Design

### 4.1 How it works
- Refine by *"conversation, inline comments, direct edits, or custom sliders (made by Claude)"*, then *"ask Claude to apply your changes across the full design"*. Onboarding *"builds a design system… by reading your codebase and design files"*. A *"handoff bundle that you can pass to Claude Code with a single instruction"* ([announcement](https://www.anthropic.com/news/claude-design-anthropic-labs)).
- **Comment loop (official tutorial):** *"turn on comments, click the element, write what you want"*. Claude *"makes the change and replies in the comment thread"*. Editors can send a comment to Claude as a request. Viewers cannot comment. Changes autosave. To branch, *"choose Duplicate… and work on the copy"*. Alternatives: *"ask for each approach on its own artboard… compare them side by side"* ([Academy](https://academy.claude.com/tutorials/using-claude-design-for-prototypes-and-ux)).
- **Tweaks panel:** sliders sit in *"a side panel that adjusts the design without round-tripping through the model"* (type scale, color temperature, spacing density, section order). The rule of thumb is *"If you can move a slider to fix it, never type it."* A known bug is that comments *"occasionally vanish before Claude reads them"* ([Muzli](https://muz.li/blog/claude-design-one-week-in-hacks-best-practices-tips-from-real-world-use/), *3rd-party*). Creating tweaks costs model tokens, while moving them does not. The Sep 2026 update added Claude Design inside Claude Code (`/design`, `/design-sync`) and checks output against the design system before showing it ([blog](https://claude.com/blog/claude-design-stays-on-brand-for-daily-work)).

### 4.2 Comment → apply vs our plan
PLAN lists **comments as a non-goal** (collaboration). The useful part here is **notes addressed to the agent**: element-anchored, persistent, single-user. Merge them with the proposed **skills inbox** ("apply skills to selection") into one queue:

```ts
// .canvas/inbox.jsonl (append-only, tracked in git by default)
InboxItem { id, created, author: 'human'|'agent',
  anchor: { frame_id, path: "hero/cta/label" /* id path */, rect?: Box /* fallback if node deleted */ },
  kind: 'note' | 'skill',            // skill = "apply <skill> to these nodes"
  text, skill?: string,
  status: 'open'|'claimed'|'done'|'dismissed', claimed_by?, turn_id?, reply?: string }
```

- **Editor:** press `C`, click an element, type the note. A numbered pin sits in the overlay (monochrome, per DESIGN.md). The Inbox tab lists items. The "Apply skill…" action on a selection creates `kind:'skill'`.
- **MCP:** a new tool `inbox({action: list|claim|reply|resolve, ids?})`. `get_canvas` returns `inbox: {open: n}`. Every mutation result's `next` mentions open notes on touched frames. `finish` (report 08) refuses to close a turn with *claimed* items unresolved. Resolving links the item to the `turn_id`, so "Undo turn" from the note works.
- **Delivery:** (a) the user says "apply my notes" in Claude Code or Codex, which works everywhere. (b) Optional: **Claude Code channels**. Our stdio bridge declares `capabilities.experimental['claude/channel']` and emits `notifications/claude/channel` with `meta: {frame_id, note_id}`, so a note appears in the open session as `<channel source="canvas" note_id="…">` ([channels reference](https://code.claude.com/docs/en/channels-reference)). This is a research preview: it needs `--dangerously-load-development-channels server:canvas`, events drop silently if not registered, and it is unavailable in `-p`. Codex has no equivalent. (c) Phase 10: the in-canvas agent box runs `claude -p "process inbox"`.
- **Why on disk:** it avoids Claude Design's vanishing-comment bug. Notes survive restarts, the agent can read them with file tools, and git shows them.
- **Phase:** 3 for the model + tool + pins (M). Channels are an experiment in 4 (S). Risk: scope creep toward collaboration comments, so keep it single-user with no threads beyond one agent reply.

### 4.3 Agent-generated sliders vs our planned DialKit panel
Report 09 already plans a `params` table for motion with an agent-generated DialKit 2.x panel. Generalize it now to **static design knobs**, because they need no motion engine:

```ts
// on a frame node (travels with the frame file)
tweaks?: Knob[]
Knob { id, label, kind: 'number'|'color'|'select'|'toggle',
  min?, max?, step?, options?: {label, value}[],
  bind: { node_ids: string[], prop: PropPath } | { token: string }   // one knob may drive many nodes
}
```

- An agent adds knobs via `update_nodes` op `{op:"tweaks", frame_id, knobs}`. The editor renders them as 28px DialKit-style rows in a **Tweaks** section of the Properties panel. Dragging is a **gesture transaction** (preview → commit = one undo step, author human). No model round trip, zero tokens. Knobs bound to tokens edit `tokens.json` (scope warning shown).
- This is the same idea as pen.dev's script `@input` controls, which validates it.
- **Phase:** 4 (after inspector rows exist in Phase 2; needs token binding). Effort M. Risks: bindings go stale after node deletion → lint rule "broken tweak binding". Knob sprawl → cap at 12 per frame.

### 4.4 Handoff bundle
Phase 6: `export({format:"handoff", frame_ids})` writes `.canvas/handoff/<name>/` containing `index.html`, `screenshot.png`, `DESIGN.md`, `tokens.css`, `intent.md` (frame notes + resolved inbox items + System rules used) and a `README` prompt for Claude Code. Effort S, because it reuses export.

**Don't copy:** hosted-only collaboration, slides/PPTX focus, shared links, and auto-checking every output against the system *before showing it* (we show live and let lint flag issues instead, which is cheaper and visible).

---

## 5. Lunacy (Icons8)

### 5.1 MCP tool list (from [lunacy.docs.icons8.com/mcp](https://lunacy.docs.icons8.com/mcp))
stdio process → the running app's local **Automation API** (`--host`/`--port`). The GUI must be running. Each tool takes one `request` object with an `operation`:

| Tool | Operations |
|---|---|
| `session` | get, request_status, toast |
| `documents` | list, activate, create, open, rename, reorder, save, close |
| `pages` | list, activate, apply |
| `components` / `styles` / `variables` | search, get, usage, apply (+ components.content) |
| `libraries` | list, connect, disconnect, import, refresh |
| `layers` | selected, get, area, viewport, context, set_selected, create, update, create_svg, replace_svg, delete, duplicate |
| `images` | get, screenshot_ids, screenshot_viewport, screenshot_area, export, insert |
| `history` | list, undo, redo |
| `documentation` | topic, free_format, prompt |

Mechanics: closed schemas (unknown ops or fields error). `expectedRevision` → `RevisionConflict` → *"reread and rebuild the intended change"*. `requestId` replay: *"retry the same target/request ID and payload, or query `session.request_status`"* (pending/completed/unknown). A changed payload under the same id → `RequestConflict`. `validateOnly`: *"does not edit the document or produce live IDs"*. Limits: 100 changes, 2 MiB JSON, replay retention 256 entries/1 h. *"A committed domain or page batch is one undo operation"*, and the AI-chat page adds that **equal-value no-ops create no history** and that cancelling a request does not undo submitted work. The built-in **AI Chat** (v15, 2026-11-28) uses any OpenAI-compatible endpoint (needs streaming tool calls) and the *same* 11 tool groups ([AI chat](https://lunacy.docs.icons8.com/ai-chat/), [release notes](https://lunacy.docs.icons8.com/release-notes/)).

### 5.2 Adopt
| Mechanism | Phase | Mapping | Effort | Risk |
|---|---|---|---|---|
| `validate_only: true` on every mutating tool → returns the would-be `MutationResult` (ops count, warnings, lint delta, conflicts) without journaling | 3 | `CommandContext.dryRun`. The engine applies to a scratch copy and discards it | S | Handlers with side effects outside the engine (files, render) must check `dryRun` |
| `history({action:"request_status", request_id})` | 3 | Uses the 10-min request cache already planned in 03 §6.2. Also refuse a reused id with a different payload hash | S | — |
| No-op suppression: equal-value sets produce no ops and no undo step | 0-patch / 3 | `packages/ops` apply: drop `update` ops whose value deep-equals the current one | S | — |
| Same tools for internal chat and external MCP | 10 | The in-canvas agent box calls the registry, which is already our principle | — | — |
| `session.toast`: the agent can surface a one-line message to the human | 3 | `get_canvas` has no write. Add `update_nodes` op `{op:"notify", text}` or put it on `finish({message})` | S | Spam → rate-limit |
| Snapping and "drag-to-reorder in auto layout" (v12/v14), already in report 12 | 2 | — | — | — |

**Don't copy:** one noun-tool per domain with ~50 operations (our workflow tools test better with agents, 03 §3). A first-party chat client with BYO model (we drive Claude Code/Codex, not provider APIs). A ZIP container format (FREE). A GUI-required server.

---

## 6. Paper (comparison baseline)

From report 08 and [paper.design/docs/mcp](https://paper.design/docs/mcp): the canonical sequence is `get_font_family_info → create_artboard → write_html → get_screenshot → finish_working_on_nodes`. The local MCP needs Desktop running with a file open. A newer **remote MCP** works with Desktop closed (details truncated in docs). Changes appear live with "visual feedback" while an agent examines a frame. Undo behaviour is undocumented. Paper is still the closest to our HTML-first design. The five products above add the review layer (forks, notes, turn review, tweaks) that Paper's public material does not show.

---

## 7. Cross-cutting: what we deliberately do NOT copy

1. **A server-side model** (Stitch generate/edit/variants, Lunacy and pen.dev built-in chat): the agent is external. Phase 10's box shells out to `claude -p`/`codex exec`.
2. **A custom scripting DSL** as the main write path (pen.dev `execute`): HTML/JSX + `update_nodes` stay. `run_script` stays in the backlog.
3. **Project branches with merge UI** (Framer): frame-level forks + turn review cover a single user.
4. **Multi-user comments, `[AI]` ownership rules and resolve permissions** (pen.dev, Claude Design): single-user inbox only.
5. **Encrypted or zipped files** (pen.dev, Lunacy FREE): plain sorted JSON in `.canvas/`.
6. **"App must be running" bridges** (pen.dev, Lunacy, Paper local): our headless server already avoids this.
7. **Validate-before-show gating** (Claude Design): live streaming + lint is more transparent.

---

## 8. Prioritized adoptions (top 8)

| # | Adoption | Source | Phase | Effort |
|---|---|---|---|---|
| 1 | **Reliability mechanics:** `validate_only` on all mutating tools, `request_status`, reject reused `request_id` with a different payload, no-op suppression | Lunacy | 3 (no-op rule: patch `packages/ops` now) | S |
| 2 | **Turn review on reopen:** journal `turn_id` + `summary`, `lastSeenRev`, changed-node outlines, Keep / Undo-turn buttons | Framer branches, pen.dev | 3 | M |
| 3 | **Forks / explorations side by side:** `exploration` placement metadata, `frame.fork`, `exploration.pick`, `create_frame({from_frame, variants})` | Stitch, pen.dev, Claude Design | 3 | S–M |
| 4 | **Agent inbox** (pinned notes + skill requests) in `.canvas/inbox.jsonl`, `inbox` tool, pins in overlay, `finish` integration. Channels push as an experiment | Claude Design, pen.dev | 3 (channels: 4) | M |
| 5 | **Skill-on-demand:** `get_guide({path})` serves `plugin/skills/canvas-design/**`, one source for plugin, Codex and MCP | pen.dev `read_skill` | 3 | S |
| 6 | **Agent-made tweak knobs** (`tweaks` on frames, DialKit rows, gesture transactions, token-bound knobs) | Claude Design, pen.dev `@input` | 4 | M |
| 7 | **DESIGN.md import/export** via `tokens({format:"design-md"})`. Prose ↔ System page. Lint with the official CLI in tests | Stitch | 4 (tokens), 5 (prose) | S–M |
| 8 | **Data-model alignment with `.pen`:** per-node `theme` axes ↔ DTCG resolver modifiers. `descendants` id-path overrides with patch/replace/children kinds. Pre-migration backups | pen.dev | 4 (theme), 5 (overrides), now (backup) | S |

Runner-up: the Claude-Code **handoff bundle** in Phase 6 (S).

### 8.1 Implied changes to PLAN.md §5 (MCP tool set)
- **`get_guide`:** add `path` (file inside the skill tree) alongside `topic`. The description says "call first if unsure, like a skill".
- **All mutating tools:** add `validate_only?: boolean`. Document that equal-value writes are no-ops (`changed: 0`, no `undo_step`).
- **`history`:** add `request_status` and `list` (turns with `turn_id`, author, summary, `reviewed`).
- **`create_frame`:** add `from_frame?` and `variants?: 1–5`, `labels?`. The result lists the new frame ids in the exploration group.
- **`update_nodes`:** new ops `tweaks` (set or replace knobs on a frame) and `notify` (one-line message to the human).
- **New tool `inbox`** (`list | claim | reply | resolve`). Annotations: RO false, destructive false, idempotent true for claim/resolve. Count becomes 13 core, still ≤ 16.
- **`get_canvas`:** add `inbox.open`, `explorations[]`, and `unreviewed_turns`.
- **`tokens`:** `format: "dtcg" | "design-md"` for import/export, with a `dry_run` diff.
- **`finish`** (from report 08): refuses while claimed inbox items are unresolved. Returns the review status.

### 8.2 Implied data-model changes
- `canvas.json` frame placement: `exploration?: {group, of?, label?, status}`.
- `NodeProps`: `theme?: Record<string, string>` (frames). `tweaks?: Knob[]` (frames).
- Phase 5 `Instance.descendants: Record<IdPath, Patch | {replace} | {children}>`, plus a project-wide id-uniqueness invariant.
- Journal entry: `turn_id`, `summary`, `request_id`, `payload_hash`. Editor-local `lastSeenRev`.
- New files: `.canvas/inbox.jsonl` (tracked), `.canvas/history/pre-migrate/` (ignored), optional `<project>/DESIGN.md` (export target).
- Non-goals text: change "comments" to "multi-user comments (single-user agent notes are in scope)".

---

## Sources

- pen.dev: https://docs.pen.dev/getting-started/ai-integration · https://docs.pen.dev/for-developers/the-pen-format · https://docs.pen.dev/core-concepts/ai-agents · https://docs.pen.dev/for-developers/pen-cli · https://docs.pen.dev/core-concepts/code-on-canvas · https://docs.pen.dev/core-concepts/pencil-interface · https://docs.pen.dev/design-systems/variables · https://docs.pen.dev/design-and-code/design-to-code · https://cdn.jsdelivr.net/npm/@pen.dev/cli@0.3.5/README.md · (3rd-party, older tool surface) https://lullabot.github.io/prompt_library/design/skills/pencil-designer/references/mcp-tools-guide.md · connected `pencil` MCP server tool schemas and instructions (2026-12-02)
- Framer: https://www.framer.com/help/articles/getting-started-with-framer-mcp/ · https://www.framer.com/help/articles/what-you-can-do-with-framer-mcp/ · https://www.framer.com/help/articles/how-to-use-branches-in-framer/ · https://framer.com/blog/framer-3/ · https://www.framer.com/help/articles/use-external-agents-with-framer/
- Stitch / DESIGN.md: https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/ · https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-design-md/ · https://raw.githubusercontent.com/google-labs-code/design.md/main/docs/spec.md · https://github.com/google-labs-code/design.md · https://cdn.jsdelivr.net/npm/@google/stitch-sdk@0.3.5/README.md · https://davideast.github.io/stitch-mcp/tool-catalog · (3rd-party) https://docs.composio.dev/toolkits/google_stitch.md
- Claude Design: https://www.anthropic.com/news/claude-design-anthropic-labs · https://academy.claude.com/tutorials/using-claude-design-for-prototypes-and-ux · https://claude.com/blog/claude-design-stays-on-brand-for-daily-work · https://claude.com/blog/how-the-product-designer-who-built-claude-design-uses-it-to-explore-ideas-before-building-them · (3rd-party) https://muz.li/blog/claude-design-one-week-in-hacks-best-practices-tips-from-real-world-use/
- Lunacy: https://lunacy.docs.icons8.com/mcp · https://lunacy.docs.icons8.com/ai-chat/ · https://lunacy.docs.icons8.com/release-notes/ · https://lunacy.docs.icons8.com/free-format/
- Paper: https://paper.design/docs/mcp · report [08](08-paper-open-source.md)
- Claude Code channels: https://code.claude.com/docs/en/channels-reference · https://code.claude.com/docs/en/channels
- Internal: PLAN.md, reports 03, 08, 09, 12; `packages/schema/src/{node,files}.ts`, `packages/commands/src/registry.ts`
