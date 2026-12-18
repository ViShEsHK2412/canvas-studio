# canvas-studio

A personal, local infinite canvas for Windows where every object is real, running HTML/CSS/JS. Claude Code creates and edits objects through MCP, and you edit their code beside them.

- Plan and phases: [PLAN.md](PLAN.md)
- Design system: [DESIGN.md](DESIGN.md)
- Research and planning: [docs/research/](docs/research/), [docs/planning/](docs/planning/)

> **Status:** Phases 0–9 done on branch `restructure/code-canvas`: a desktop app (Electron) with an infinite canvas of live HTML objects in round rows, a CSS-first code panel, comments that wake Claude Code, skill flows, version history, rulers and guides, and a hang guard for objects stuck in a loop. Claude Code creates, reads, edits, arranges and captures objects over MCP. The previous Figma-style editor is kept in `legacy/` for reference and is not built.

## Scripts

Requires npm 11+. The `node` dev dependency supplies Node 24 to every npm script.

| Command | What it does |
|---|---|
| `npm install` | Install workspace packages |
| `npm start` | Build the canvas and open the desktop app (workspace: `./workspace`; add `-- --workspace DIR` for another) |
| `npm run dev` | The desktop app with Vite hot reload |
| `npm run dev:chrome` / `npm run start:chrome` | The same in a Chrome window instead of Electron (fallback) |
| `npm run desktop:build` | Package the desktop app (`apps/desktop/build/`) |
| `npm run standins` | Generate stand-in objects (`-- --out workspace-bench`) |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run e2e` | Acceptance A1–A19 end to end: builds, launches the app on a temp workspace (port 4332), drives it as you and as an agent, restarts it |
| `npm run typecheck` | Type-check every package |
| `npm run lint` / `npm run format` | Biome lint / auto-format |

## Connect Claude Code

Start the app (`npm start` or `npm run dev`), then once:

```sh
claude mcp add --transport http --scope user canvas http://127.0.0.1:4317/mcp
```

From any folder, ask Claude Code things like "5 variants of a pricing card" (a new named round appears live) or select a card and say "make the selected one tighter". If Claude Code says the `canvas` server failed to connect, the app is not running: start it in canvas-studio.

This repo's `.claude/settings.json` adds the hooks: canvas comments wake an idle session (`scripts/comments-hook.mjs`) and the skill flow is enforced per turn (`scripts/flow-hook.mjs`), which also hands Claude the flow's prompt blocks with every message and again after compaction. Copy the `hooks` block into another project's settings to get them there too.

Tools: `get_workspace` (rounds, objects, your selection in detail, what's on screen, what you did since its last look, the element you picked with its CSS cascade, the skill flow), `get_object` (files, line ranges or an outline), `create_objects` (from scratch or from an object plus edits), `update_objects` and `set_style` (revision-checked edits; each answers with what changed on the page and the rule that did it), `find`, `inspect` (layout tree and problems), `capture` (pictures: crops, full page, widths, dark, hover; max 8 per call), `check_spacing`, `arrange`, `delete_objects` (to the trash), `comments` (your sent comments; resolve and wait in the same tool), `report_skill`.

An object stuck in a loop is stopped after 5 s without an answer and marked "not responding"; the others keep running. It runs again when its code changes or when you double-click it.

With `/prototype` or `/variant`-style skills, ask for variants "as a round on the canvas": each variant becomes one object in one round.

## Layout

```
apps/canvas        The canvas page (React + the canvas engine)
apps/server        Local server: object store, REST, WebSocket events, MCP
apps/desktop       Electron shell: window, object renderer, offscreen pictures
packages/runtime   The stub injected into every object page (messages, picking, hang pings)
packages/geometry  Camera, wheel and level-of-detail math (kept)
packages/ui        Design-system components and tokens (kept)
legacy/            The old Figma-style editor, server and packages (not built)
docs/legacy/       The old plan, research and reviews
```
