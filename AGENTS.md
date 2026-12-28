# Working on Canvas Studio

Notes for coding agents changing this repo. To install Canvas Studio or connect it to a repo, follow
[INSTALL.md](INSTALL.md).

## Setup

- npm only, version 11 or newer. No pnpm or yarn; `package-lock.json` is the lockfile.
- `npm install`, then `npm run setup` once: it downloads Electron's binary (Electron 45 no longer
  does that on install) and builds the canvas page. `npm run build` rebuilds only the page. The `node` devDependency puts Node 24 in
  `node_modules/.bin`, so npm scripts run on Node 24 whatever Node is installed. Code runs as
  TypeScript directly (type stripping): only `apps/canvas` and the installer have a build step.

## Run it

- `npm run dev`: the Electron app, opened on this repo's own canvas.
- `npm run canvas '--' <command>`: the `canvas` CLI from source. Quote the `'--'`: PowerShell drops
  a bare one and npm then eats the command's flags.
- Test runs that start the app use a throwaway home and hub port, so they never touch the user's
  real canvas or Claude Code settings:
  `CANVAS_HOME=<temp dir> CANVAS_HUB_PORT=4338 HOME=<temp dir> USERPROFILE=<temp dir>`. The real hub
  is on port 4317 and project servers use 4400–4499; leave those alone. Stop only the processes you
  started.

## Before you finish

1. While iterating: `npx vitest run <path>`, for example `npx vitest run apps/cli/src/doctor`.
2. Then `npm run typecheck`, and `npm test` when the change crosses packages.
   `apps/server/src/watcher.test.ts` can time out under the full run; rerun that file alone before
   treating it as a failure.
3. `npx biome check --write <changed files>`. Format only the files you changed.
4. A UI change is checked in the running app (`npm run dev`), not only by tests.

## Rules

- Read [DESIGN.md](DESIGN.md) before building or changing UI. Its tokens are the only source of
  colours, type and spacing.
- `packages/ui/src/theme.css` is generated from DESIGN.md: change DESIGN.md, then run
  `npm run ds:theme`. `packages/ui/src/cssData.generated.ts` comes from `scripts/css-data-gen.ts`.
  Don't edit either by hand.
- Everything a project owns lives in its `.canvas/` folder, which git ignores. This repo's own
  canvas is local only; `legacy/` and `docs/` are local only too.
- `canvas connect` and `canvas path` write to the user's real Claude Code settings and Windows PATH.
  In tests, point `HOME`/`USERPROFILE` at a temp dir and set `CANVAS_PATH_KEY`, or use `--dry-run`.

## Where things are

| Folder | What it is |
| --- | --- |
| `apps/desktop` | Electron shell: windows, the hub on port 4317 that routes agents to projects, updates, the installer build |
| `apps/server` | One server per project: objects, rounds, comments, history, captures and the MCP tools (`src/mcp.ts`) |
| `apps/canvas` | The canvas page (React + Vite): infinite canvas, code panel, comments, skill flow |
| `apps/cli` | The `canvas` command: `mcp` stdio bridge, `hook`, `connect`, `init`/`open`, `trust`, `doctor`, `path`, `update` |
| `packages/runtime` | Scripts injected into every object: the object stub (`stub.js`) and element picking (`inspect.js`) |
| `packages/projects` | The project registry in `~/.canvas-studio` and the `.canvas/` folder format |
| `packages/geometry` | Camera, hit testing, layout maths |
| `packages/ui` | Tokens (`tokens.css`, `theme.css`) and shared components |
| `scripts` | Build, benchmark, quality and design-system scripts behind the npm scripts |
