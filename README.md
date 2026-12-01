# canvas-studio

A personal, local-only design canvas with Figma-level editing, where AI agents (Claude Code, Codex) design directly on the canvas through MCP.

- Plan and phases: [PLAN.md](PLAN.md)
- Editor design system: [DESIGN.md](DESIGN.md)
- Research behind the decisions: [docs/research/](docs/research/)

## Run it

Requires npm 11+. You don't need Node 24 installed system-wide: the `node` dev dependency supplies it to every npm script.

```sh
npm install
npm run dev
```

Then open http://127.0.0.1:5173. With no `--project`, the server uses `./sandbox` (git-ignored) as the project folder and creates it on first run.

To open a real project, run the server yourself:

```sh
npm run start -w @canvas/server -- --project path/to/your/project
```

Designs are saved inside that project in a `.canvas/` folder, one JSON file per frame.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Server (port 4317) + editor (port 5173) together |
| `npm test` | All tests (Vitest) |
| `npm run typecheck` | Type-check every package |
| `npm run lint` / `npm run format` | Biome lint / auto-format |

Dev-only pages: `/#/playground` shows every UI component; `/?__state=typical#/states` shows the editor in each state (switcher bottom-left).

## Layout

```
apps/server     Node server: project files, journal, lock, HTTP + WebSocket API
apps/editor     React editor
packages/schema Document, ops, file formats, protocol (shared)
packages/ops    Apply/undo ops, transactions, gestures
packages/commands  The one command registry used by UI, agents and tests
packages/ui     Design-system components and tokens
```
