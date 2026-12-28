# Canvas Studio

A local desktop app with an infinite canvas of live HTML/CSS/JS objects, built to work with Claude
Code. Claude builds designs on the canvas over MCP, one row (a *round*) per request. You select,
compare and comment on them, and Claude reads the comments and edits the code. Each repo keeps its
canvas in its own `.canvas/` folder.

- Objects are real pages: each is a small folder (`index.html`, `styles.css`, `script.js`,
  `assets/`) that runs live.
- Click any element to see the CSS rules that style it, and edit them in the code panel.
- Comments pinned to an object wake an idle Claude Code session.
- Live screens show your repo's own dev server on the canvas. Picking an element there tells Claude
  its source file and line.
- Skill flows: a list of skills Claude has to run at each step, checked by hooks.

Built and tested on Windows. The code is cross-platform (Electron) but untested on macOS and Linux.

## Set it up with Claude Code

Open Claude Code in the repo you want a canvas for and paste:

```text
Set up Canvas Studio for this repo: read https://raw.githubusercontent.com/ViShEsHK2412/canvas-studio/main/INSTALL.md and follow it.
```

It installs Canvas Studio into `~/canvas-studio` (or uses a copy that's already there), connects
Claude Code, sets up the repo and checks the result with `canvas doctor`. Then restart Claude Code.

## Set it up by hand

You need git, Claude Code (run once) and npm 11 or newer. Node.js 24 ships npm 11.

```sh
git clone https://github.com/ViShEsHK2412/canvas-studio.git "$HOME/canvas-studio"
cd "$HOME/canvas-studio"
npm install
npm run setup
npm run canvas '--' connect claude --yes
```

`connect` adds the `canvas` MCP server to `~/.claude.json` and its hooks to
`~/.claude/settings.json`, once for every repo. Add `--dry-run` to see the changes first.
`npm run canvas '--' disconnect` takes them out again.

Then set up each repo, running the command from that repo:

```sh
npm --prefix "$HOME/canvas-studio" run --silent canvas '--' init --yes   # creates .canvas/, kept out of git
npm --prefix "$HOME/canvas-studio" run --silent canvas '--' doctor       # no ✗ lines: "All good."
```

Restart Claude Code in that repo and ask for something, such as "five variants of a pricing card
on the canvas". The app starts by itself when Claude first uses the canvas. To see it, run
`canvas open` (below) or `npm start` from `~/canvas-studio`.

## The canvas command

From a checkout, `canvas <command>` is
`npm --prefix "$HOME/canvas-studio" run --silent canvas '--' <command>`, run from the folder it should
act on. Keep the quotes around `'--'`: PowerShell drops a bare `--`, and npm then swallows flags
such as `--yes`. In bash the quotes change nothing. The packaged app installs a real `canvas` command instead.

| Command | What it does |
| --- | --- |
| `connect [claude]` | Connect Claude Code: MCP server and hooks. `--dry-run` shows the changes, `--plugin` installs it as a Claude Code plugin instead |
| `disconnect` | Undo `connect` |
| `init [dir]` | Give a repo a canvas (`.canvas/`). `--share` puts designs and comments in git for a team, `--undo` takes it out, `--from <folder>` moves an old canvas in |
| `open [dir]` | `init`, then open the repo's canvas window |
| `trust [dir]` | Let the repo's own code run in its canvas: Tailwind config and plugins, its dev server for live screens. `--off` goes back to safe mode |
| `status` | Whether the app runs, what's connected, whether this folder has a canvas |
| `doctor` | Check everything and say how to fix what's wrong |
| `path add\|remove` | Put `canvas` on the Windows PATH (the installer's option) |
| `update [on\|off]` | Automatic updates for the packaged app |
| `mcp`, `hook` | Run by Claude Code itself, not by you |

## When something's wrong

Run `canvas doctor` in the repo. Every problem comes with the fix on its `→` line.

- **Claude can't see the canvas tools.** Restart Claude Code: a session loads MCP servers and hooks
  when it starts.
- **The app won't start, or the canvas is blank.** Run `npm run setup` in `~/canvas-studio`: it
  downloads Electron and builds the canvas page. Do it again after each `git pull`.
- **Port 4317 is taken.** An older Canvas Studio window is still running. Close it.
- **Remove everything.** `canvas disconnect`, `canvas init --undo` in each repo, then delete
  `~/canvas-studio` and `~/.canvas-studio`.

## Working on Canvas Studio

[AGENTS.md](AGENTS.md) has the commands, rules and folder map for changing this repo, and
[DESIGN.md](DESIGN.md) the design system every piece of UI follows.

| Command | What it does |
| --- | --- |
| `npm run dev` | The app with hot reload, on this repo's own canvas |
| `npm start` | Build, then open the app |
| `npm run dev:chrome` | The canvas in Chrome instead of Electron |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run e2e` | End-to-end acceptance run against a temporary canvas on port 4332 |
| `npm run typecheck` | Type-check every package |
| `npm run lint` / `npm run format` | Biome |
| `npm run desktop:build` | Package the Windows installer into `apps/desktop/build/` |

Third-party code and its licences are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
