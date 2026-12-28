# canvas-studio

> Canvas Studio is a local desktop app with an infinite canvas of live HTML/CSS/JS objects. Claude Code
> drives it over MCP: it builds designs on the canvas, the user comments on them, and Claude reads
> the comments and edits the code.

I want you to set up Canvas Studio for me and connect it to Claude Code. Do every step below yourself,
in order, without stopping to ask, except where a step says to ask.

OBJECTIVE: Canvas Studio is installed on this machine, Claude Code is connected to it, and the repo
I'm working in has a canvas.

DONE WHEN: `canvas doctor`, run in my repo, exits with code 0 and shows no `✗` line.

## TODO

- [ ] Find or install Canvas Studio
- [ ] Download Electron and build the canvas page
- [ ] Connect Claude Code
- [ ] Set up my repo
- [ ] Check with `canvas doctor`
- [ ] Tell me to restart Claude Code

## Words used below

- **My repo** is the folder this session is working in. If I didn't name one, use the current
  working folder. If it's the canvas-studio folder itself, skip step 4: the checkout keeps its
  canvas elsewhere and `npm run dev` opens it.
- **`CS`** is the folder that holds the Canvas Studio checkout. In the commands below, write its
  real path in place of `CS`.
- **`canvas <command>`** means: run `npm --prefix CS run --silent canvas '--' <command>` from my
  repo. The commands act on the folder you run them from. Example:
  `npm --prefix "$HOME/canvas-studio" run --silent canvas '--' doctor`. Keep the quotes around
  `'--'`: PowerShell drops a bare `--`, and npm then takes flags like `--yes` for itself, so nothing
  gets applied. In bash the quotes change nothing. This also holds when doctor's `→` lines say
  `canvas <command>`.

## 1. Find or install Canvas Studio

Check in this order and stop at the first that applies:

1. `canvas status` prints a line starting with `Agents:`: the installed app is on PATH. Type `canvas <command>`
   directly everywhere below, and skip step 2.
2. I named a folder that holds a canvas-studio checkout, or `$HOME/canvas-studio/package.json`
   exists with `"name": "canvas-studio"`. That folder is `CS`. Only if I asked for the latest
   version, run `git -C CS pull` and `npm install --prefix CS`.
3. Otherwise install it. It needs git, and npm 11 or newer (`npm --version`). Node.js 24 ships npm
   11; with an older npm, run `npm install -g npm@11` first. If that fails with EPERM, stop and ask
   me to update Node.js to 24. Then:

```sh
git clone https://github.com/ViShEsHK2412/canvas-studio.git "$HOME/canvas-studio"
npm install --prefix "$HOME/canvas-studio"
```

`CS` is now `$HOME/canvas-studio`. The install fetches a Node 24 runtime among the packages, so it
can take a few minutes. npm may warn that it skipped install scripts (`npm install-scripts`);
running Canvas Studio needs none of them, so leave them unapproved.

## 2. Download Electron and build the canvas page

```sh
npm --prefix CS run setup
```

This downloads Electron's binary (about 100 MB, once) and builds the canvas page into
`CS/apps/canvas/dist`. Without it the app can't start, or every canvas is blank. Run it again after
each `git pull`.

## 3. Connect Claude Code

From my repo:

```sh
canvas connect claude --dry-run
canvas connect claude --yes
```

The first line shows what changes: the `canvas` MCP server in `~/.claude.json` and 15 hooks in
`~/.claude/settings.json`. The second applies it. Both are user-wide, so every repo gets the canvas
without its own `.mcp.json`. Backups go to `~/.canvas-studio/backups`, and `canvas disconnect`
removes it all.

If the dry run says it will leave a file alone, stop: show me that line and ask before running it
again with `--replace`.

The hooks do nothing in a folder that has no canvas.

## 4. Set up my repo

From my repo:

```sh
canvas init --yes
```

This creates `.canvas/`, where designs, comments and history live, and keeps it out of git
(`.canvas/.gitignore`). It changes no other file in the repo.

Only if I asked for designs and comments to go in git for my team, use `canvas init --share --yes`
instead.

Don't run `canvas open`: it opens a window, and the app starts by itself, with no window, when
Claude first uses the canvas.

## 5. Check

From my repo:

```sh
canvas doctor
```

Read its marks:

- `✓` and `·` are fine. One `·` line says `canvas` isn't on PATH; that's expected with a checkout,
  and you're already using the form it suggests.
- `✗` is a problem, and doctor exits with code 1. Do what its `→` line says, then run
  `canvas doctor` again. If the same `✗` is still there after one fix, stop and show me the output.
- `!` is a warning: the canvas works. Don't try to fix it; pass it on to me in step 6.

Done means the last line is `All good.` or `Works, with warnings.`

## 6. Tell me to restart Claude Code

The MCP server and hooks load when a Claude Code session starts, so this session can't use the
canvas yet. Tell me:

- Canvas Studio is set up, with the folders you used for `CS` and my repo, and any `!` lines from
  `canvas doctor`.
- To restart Claude Code in my repo, then ask: "Call get_workspace on the canvas."
- To see the canvas: `npm --prefix CS run --silent canvas '--' open` from my repo opens its window.

EXECUTE NOW: work through the TODO list above until `canvas doctor` in my repo exits with code 0
and shows no `✗` line.
