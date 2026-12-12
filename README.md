# canvas-studio

A personal, local infinite canvas for Windows where every object is real, running HTML/CSS/JS. Claude Code creates and edits objects through MCP, and you edit their code beside them.

- Plan and phases: [PLAN.md](PLAN.md)
- Design system: [DESIGN.md](DESIGN.md)
- Research and planning: [docs/research/](docs/research/), [docs/planning/](docs/planning/)

> **Status:** Phases 1–3 done on branch `restructure/code-canvas`: the canvas runs real HTML objects in round rows, and Claude Code creates, reads, edits, arranges and captures them over MCP. Next: Phase 4 (code panel). The previous Figma-style editor is kept in `legacy/` for reference and is not built.

## Scripts

Requires npm 11+. The `node` dev dependency supplies Node 24 to every npm script.

| Command | What it does |
|---|---|
| `npm install` | Install workspace packages |
| `npm start` | Build the app and open it in its own Chrome window (workspace: `./workspace`; add `-- --workspace DIR` for another) |
| `npm run dev` | Same with Vite hot reload |
| `npm run standins` | Generate stand-in objects (`-- --out workspace-bench`) |
| `npm test` | All tests (Vitest) |
| `npm run typecheck` | Type-check every package |
| `npm run lint` / `npm run format` | Biome lint / auto-format |

## Connect Claude Code

Start the app (`npm start`), then once:

```sh
claude mcp add --transport http --scope user canvas http://127.0.0.1:4317/mcp
```

From any folder, ask Claude Code things like "5 variants of a pricing card" (a new named round appears live) or select a card and say "make the selected one tighter". If Claude Code says the `canvas` server failed to connect, the app is not running: start it with `npm start` in canvas-studio.

Tools: `get_workspace` (rounds, objects, your selection, what's on screen), `get_object`, `create_objects`, `update_object` (revision-checked exact edits), `arrange`, `delete_objects` (to the trash), `capture` (pictures, max 8 per call).

With `/prototype` or `/variant`-style skills, ask for variants "as a round on the canvas": each variant becomes one object in one round.

## Layout

```
packages/geometry  Camera, wheel and level-of-detail math (kept)
packages/ui        Design-system components and tokens (kept)
legacy/            The old Figma-style editor, server and packages (not built)
docs/legacy/       The old plan, research and reviews
```
