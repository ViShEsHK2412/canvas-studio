# 16 · A real desktop app, and one-step setup in any codebase

Research for a future planning doc (planning/16). It covers two goals:

1. **A proper Electron app.** You open it from the Start menu, a desktop shortcut, Explorer or a terminal command, not with `npm run dev`. Inside the app you can open a folder and switch between workspaces.
2. **One-step setup.** Using Canvas Studio in another repo, or in a new Claude Code session, should take one step: MCP, hooks and skills just work.

Roadmap Phase 6 ([planning/09](../planning/09-implementation-roadmap.md) §Phase 6) already built the shell and its spikes, and this doc doesn't repeat them: the window, the guards, captures over IPC, the esbuild server bundle and the NSIS installer. Here we cover what Phase 6 left out on purpose ("no custom protocol, no preload API, no auto-update"), plus the Claude Code side. Lines marked **(inference)** are our reasoning, not a quoted fact. Lines marked **(verify)** need a quick check before they are built on.

---

## 0. What exists today (read from the code)

| Piece | Today | Where |
|---|---|---|
| App start | `npm run dev` → `electron apps/desktop --dev`. The packaged exe exists but has never been the daily driver | root `package.json`, `apps/desktop/main.mjs` |
| Workspace | One per process, from `--workspace` / `CANVAS_WORKSPACE`. If neither is set: `<repo>/workspace` (dev) or `Documents/Canvas Studio` (packaged). There is no in-app way to open or switch folders | `main.mjs` L26–30, `apps/server/src/main.ts` L20–22 |
| Port | Fixed: `--port` / `CANVAS_PORT`, else **4317**. If the port is busy, the app exits with "is canvas-studio already running?" | `main.mjs` L31, `main.ts` L23, L91–93 |
| Chromium profile | `userData` is set to `<workspace>/.canvas/electron`, so the single-instance lock is **per workspace** (Electron scopes the lock to `userData`) | `main.mjs` L39–40 |
| Menu | `Menu.setApplicationMenu(null)`, because the default menu steals Ctrl+R, Ctrl+W and the zoom keys | `main.mjs` L42 |
| Server in the packaged app | `child_process.fork(server/main.mjs)` with `ELECTRON_RUN_AS_NODE=1`, an IPC channel and `CANVAS_PARENT_PID`. `asar: false` | `main.mjs` `startServer`, `scripts/desktop-build.mjs` |
| Installer | electron-builder 26.18, NSIS `oneClick`, `perMachine: false`, unsigned. No protocol, no PATH entry, no context menu, no updater | `scripts/desktop-build.mjs` |
| MCP | Streamable HTTP at `http://127.0.0.1:<port>/mcp`. Claude Code reaches it through **one user-scope entry**, `canvas → http://127.0.0.1:4317/mcp` in `~/.claude.json` | `apps/server/src/server.ts` L640, `~/.claude.json` |
| Hooks | `.claude/settings.json` **in this repo only**: comments `wait`/`check`, and flow `prompt`/`pre`/`skill`/`stop`. They run `node ${CLAUDE_PROJECT_DIR}/scripts/*.mjs` and reach `CANVAS_URL ?? 127.0.0.1:${CANVAS_PORT ?? 4317}` | `.claude/settings.json`, `scripts/comments-hook.mjs`, `scripts/flow-hook.mjs` |
| Skills and templates | Flows look in `~/.claude/skills` and `<repo>/.claude/skills`. Templates live in `~/.canvas-studio/flow-templates.json` | `server.ts` L86–89 |
| Workspace layout | `<workspace>/workspace.json`, `<workspace>/objects/`, `<workspace>/.canvas/{events.jsonl,history,thumbs,trash,comments,electron,…}`. Nothing writes a `.gitignore` | `store/store.ts` L104, L161 |

So, today, in another repo:
- Claude Code reaches **whatever server owns port 4317**. That might be a different workspace, so Claude edits the wrong canvas without noticing.
- None of the hooks exist there, so neither the comment wake-up nor the skill flows run.
- Opening that folder means running a terminal command with `--workspace`.
- Pointing the app at the repo root writes `objects/` and `workspace.json` into the root of the user's codebase.

---

## 1. Findings: Electron packaging and OS integration

### 1.1 Packager: electron-builder or Electron Forge

| | electron-builder (in use) | Electron Forge |
|---|---|---|
| Windows targets | NSIS (one-click or assisted), `nsis-web`, portable, MSI, AppX/MSIX | Squirrel.Windows (default), WiX MSI, MSIX, AppX |
| Auto-update | `electron-updater`, works with NSIS. "Squirrel.Windows is not supported" ([electron-builder auto-update](https://www.electron.build/docs/features/auto-update)) | Built-in `autoUpdater` over Squirrel, or `update-electron-app` with update.electronjs.org, which requires "a public GitHub repository" and builds "published to GitHub Releases" ([Electron updates](https://www.electronjs.org/docs/latest/tutorial/updates)) |
| Custom install steps | `nsis.include` → `build/installer.nsh` with `customInstall` / `customUnInstall` macros. "Changes to the uninstaller take effect one version later" ([NSIS docs](https://www.electron.build/docs/nsis)) | Squirrel runs your app with `--squirrel-*` flags on install, update and uninstall, which you handle with `electron-squirrel-startup` ([Forge Squirrel maker](https://www.electronforge.io/config/makers/squirrel.windows)) |
| Install location | Per-user NSIS → `%LOCALAPPDATA%\Programs\<name>` **(inference: electron-builder default, same folder VS Code's user setup uses)** | `%LOCALAPPDATA%\<name>` with versioned `app-x.y.z` folders **(inference)** |

**Decision: stay on electron-builder + NSIS.** It's already wired into `scripts/desktop-build.mjs`, it has the more flexible updater, and it gives us an installer script hook for the PATH, context menu and protocol entries. Switching to Forge would buy nothing for one Windows user.

Gotchas found in the installed `app-builder-lib@26.18.0`:
- `protocols` in the build config is **"macOS only"**, per the JSDoc on `Protocol` in `node_modules/app-builder-lib/out/options/PlatformSpecificBuildOptions.d.ts`, and no NSIS template mentions protocols. On Windows the protocol has to be registered at runtime with `app.setAsDefaultProtocolClient` or by an NSIS `customInstall` registry write.
- `fileAssociations` *is* handled by NSIS (`NsisTarget.js`). We have no file type, so it doesn't matter.

### 1.2 Installers: NSIS, Squirrel or MSIX
- **NSIS per-user one-click** (what we build now) needs no admin, installs a Start menu shortcut and a desktop shortcut (`createStartMenuShortcut` and `createDesktopShortcut` both default to true), and can run after it finishes. This is enough for a personal tool.
- **MSIX** would give a clean uninstall and the native Windows 11 context menu. It also brings package identity, virtualized AppData and Store-style signing rules **(inference)**. That's too much friction for now.
- VS Code ships both user and system setups. Its user setup "does not require administrator permissions", installs to `%LOCALAPPDATA%\Programs\Microsoft VS Code`, and "adds Visual Studio Code to your `%PATH%`" ([VS Code on Windows](https://code.visualstudio.com/docs/setup/windows)).

### 1.3 Code signing on Windows
- electron-builder signs through `win.azureSignOptions`: `publisherName` ("must match exactly the CommonName (CN)"), `endpoint`, `certificateProfileName` and `codeSigningAccountName`, plus the env vars `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` ([electron-builder Windows signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-win)).
- **Azure Artifact Signing** (renamed from Trusted Signing):
  - It offers an *Individual* identity validation: a government ID, then a Verified ID in Microsoft Authenticator with a Face Check.
  - It needs a paid Azure subscription; free and trial subscriptions are refused.
  - It doesn't issue EV certificates.
  - "SmartScreen reputation builds up automatically. The prompt stops appearing once the file hash has sufficient download history" ([Artifact Signing FAQ](https://learn.microsoft.com/en-us/azure/artifact-signing/faq)).
  - Basic tier: 5,000 signatures a month ([pricing](https://azure.microsoft.com/en-us/pricing/details/artifact-signing/)). A third-party listing quotes $9.99 a month; the official page didn't render the price.
  - Supported countries are listed in the quickstart prerequisites **(verify that the user's country is listed)**.
- **Unsigned is fine for personal use.** The cost is a SmartScreen "unknown publisher" prompt the first time you install. Signing matters only once the app is shared, or if auto-update should check the publisher.

### 1.4 Auto-update
- `electron-updater` + the GitHub provider: electron-builder writes `app-update.yml` into resources and `latest.yml` into the release. You don't call `setFeedURL`. A private repo works only if `GH_TOKEN` is set on the user's machine, which the docs call a special case ([electron-builder auto-update](https://www.electron.build/docs/features/auto-update)).
- The GitHub API allows 5,000 requests per hour per user, and one check costs up to 3 ([mirror of the docs](https://mintlify.com/electron-userland/electron-builder/guides/auto-update/setup)).
- **For one user, auto-update is worth little.** Rebuilding and re-running the installer does the same job. Add it only when the app is shared or released.

### 1.5 Single instance, argv and protocol
- `app.requestSingleInstanceLock([additionalData])`: "The single instance lock is scoped to the application's user data directory." A second instance is one that "shares the same user data directory" and, on Windows, "the same executable name" ([Electron app API](https://www.electronjs.org/docs/latest/api/app)).
- `second-instance(event, argv, workingDirectory, additionalData)`: argv "will not be exactly the same list of arguments", so pass the real request in `additionalData` (same page).
- **Consequence for us:** `main.mjs` sets `userData = <workspace>/.canvas/electron` *before* taking the lock. Each workspace is therefore its own Electron process with its own lock. A second launch for the *same* folder focuses that window, and a launch for another folder starts a whole new Electron (browser, GPU and utility processes) **(inference from the code + docs)**. That's wasteful on a low-memory machine, and no shared process exists to hold "recent workspaces".
- Protocol on Windows: `app.setAsDefaultProtocolClient(scheme)` in the packaged app. In dev it needs `process.execPath, [path.resolve(process.argv[1])]`. The URL arrives as the last argv item, in `process.argv` on a cold start and in `second-instance` when the app is already running ([deep links tutorial](https://www.electronjs.org/docs/latest/tutorial/launch-app-from-url-in-another-app)).
- Jump List: `app.setJumpList(categories)` (Windows) can show a custom "Recent workspaces" category of tasks that relaunch the exe with `--workspace <dir>`. `app.addRecentDocument` is for files the OS manages (same app API page).

### 1.6 How the bundled server runs
- Today: `fork()` with `ELECTRON_RUN_AS_NODE`. Electron's `runAsNode` fuse is on by default. "With this fuse disabled, `child_process.fork` throws". The recommended replacement is `utilityProcess` ([Electron fuses](https://www.electronjs.org/docs/latest/tutorial/fuses)).
- Phase 6 spike c already showed `utilityProcess` imports the server graph fine. Moving to it is low risk, and it's needed only if we later turn fuses off or use asar with integrity checks.
- **The same exe doubles as Node for helpers.** VS Code's `code.cmd` is `set ELECTRON_RUN_AS_NODE=1` followed by `"%~dp0..\Code.exe" "%~dp0..\resources\app\out\cli.js" %*` ([code.cmd](https://github.com/microsoft/vscode/blob/main/resources/win32/bin/code.cmd)). We can ship `bin/canvas-studio.cmd` the same way. Then hooks and the CLI don't need Node on PATH, which matters for users of the packaged app who don't have the repo's `node_modules/node`.

### 1.7 Where state belongs

| State | Where | Why |
|---|---|---|
| Canvas content and history | `<workspace>/` (`workspace.json`, `objects/`, `.canvas/events.jsonl`, `history`, `trash`, `comments`) | It belongs to the project and moves with it (planning/13) |
| Thumbnails | `<workspace>/.canvas/thumbs` (as now) | A cache, but tied to object revisions |
| Chromium profile (cookies, cache, localStorage of objects) | **userData**: `%APPDATA%\Canvas Studio\Partitions\ws-<hash>` through `session.fromPartition('persist:ws-<hash>')` | Tens of MB that don't belong in a codebase. Today it lands in `<repo>/.canvas/electron` |
| Recent workspaces, window bounds, last opened | userData `state.json` | Read only by the Electron main process |
| Running servers (port, pid, folder) | `~/.canvas-studio/instances/<hash>.json` **and** `<workspace>/.canvas/server.json` | Read by processes that **aren't Electron**: hooks, the MCP bridge, the CLI. `~/.canvas-studio/` already holds the flow templates |
| Flow templates | `~/.canvas-studio/flow-templates.json` (as now) | Shared by every workspace |

`<workspace>/.canvas/.gitignore` containing `*` is the `.venv`-style way to keep the folder out of git without touching the repo's own `.gitignore` **(inference: a common convention, not a spec)**.

### 1.8 How comparable apps handle it

| App | Open folder / recent | CLI | Protocol | Explorer |
|---|---|---|---|---|
| **VS Code** | Restores the last window. File > Open Recent. `-r` reuses the last window, `-n` opens a new one. `--user-data-dir` runs isolated instances ([CLI](https://code.visualstudio.com/docs/configure/command-line)) | `code .`: the `bin/code.cmd` shim on PATH, added by the installer task `addtopath` | `vscode://file/{path}`, `vscode://settings/…`, extension URI handlers | Optional unchecked tasks `addcontextmenufiles` / `addcontextmenufolders`. Classic `Software\Classes\directory\shell\<name>` keys on Windows 10. On Windows 11 a sparse **appx** package puts it in the top-level menu (`ShouldUseWindows11ContextMenu`) ([code.iss](https://github.com/microsoft/vscode/blob/main/build/win32/code.iss)) |
| **Cursor** | Fork of VS Code, same model | `cursor .` shim | `cursor://` | Same installer tasks **(inference: fork)** |
| **Zed** | A folder goes into the current window's sidebar by default. `-n` new window, `-a` add to project, `-r` replace ([Zed CLI](https://zed.dev/docs/reference/cli)) | `zed.exe` on PATH on Windows | The CLI opens `zed://` URLs, e.g. `zed zed://settings` | n/a |
| **Obsidian** | Vault switcher. A vault is identified by name or by a 16-character ID | none | `obsidian://open?vault=…`, and `open?path=<absolute>` finds "the most specific vault that contains that path". "Running the app once should be sufficient to register the Obsidian URI protocol" ([Obsidian URI](https://obsidian.md/help/Extending+Obsidian/Obsidian+URI)) | n/a |
| **Figma desktop** | Files open in the browser by default. An "Open links in desktop app" preference hands `figma.com` file links to the app ([Figma help](https://help.figma.com/hc/en-us/articles/22850791655831)) | none | `figma://` (registered by the app) | n/a |
| **Linear desktop** | Single workspace, account-based | none | `linear://` **(not verified: no source found)** | n/a |
| **tldraw offline** | The user's own tldraw desktop opens `.tldr` files | none | **(not checked)** | file association |

The patterns to copy:
1. **Restore the last workspace on launch.** Recent list in the app, Open Folder in place, a new window on request (VS Code, Zed).
2. **A path-based protocol**: `canvas-studio://open?path=…`, like Obsidian's `open?path` and `vscode://file`.
3. **A `.cmd` shim on PATH** that reuses the app exe as Node (VS Code).
4. **The classic Explorer folder verb** under "Show more options" on Windows 11. That's enough. The top-level Windows 11 entry needs an appx sparse package (VS Code), which isn't worth it.

---

## 2. Findings: Claude Code setup

### 2.1 MCP scopes ([Claude Code MCP docs](https://code.claude.com/docs/en/mcp))

| Scope | Stored in | Loads in | Notes |
|---|---|---|---|
| local (default) | `~/.claude.json` → `projects["<path>"].mcpServers` | that project only | Not shared, **no approval prompt**, outranks project and user |
| project | `<repo>/.mcp.json` | that project | Shared through git. Interactive sessions ask for approval first. A cloned repo in an untrusted folder can't approve its own servers |
| user | `~/.claude.json` → `mcpServers` | every project | Where `canvas → :4317` lives today |
| plugin | plugin `.mcp.json` or `plugin.json` `mcpServers` | while the plugin is enabled | Tools are renamed `mcp__plugin_<plugin>_<server>__<tool>` |

- Precedence: **local > project > user > plugin > claude.ai connectors**. "The entire server entry from that source is used; fields are not merged". Plugins and connectors are matched "by endpoint, not name".
- `claude mcp add --transport http <name> <url> --scope local|project|user` and `claude mcp add-json` add servers from a shell. A **local**-scope add applies to the folder it's run in **(inference from where local entries are stored)**.
- `.mcp.json` expands `${VAR}` and `${VAR:-default}` in `url` and `headers`.
- Failures:
  - An unreachable HTTP server shows `✘ Failed to connect` in `/mcp`. A first connect is retried three times on transient errors (connection refused included).
  - A server that drops mid-session gets five reconnect attempts with backoff, then `/mcp` → reconnect.
  - A stdio server that exits is marked failed until you reconnect it.

### 2.2 Plugins ([plugin manifest reference](https://code.claude.com/docs/en/plugins-reference), [install](https://code.claude.com/docs/en/plugins/install.md))
- Layout:
  - `.claude-plugin/plugin.json` (optional; only `name` is required)
  - `skills/<name>/SKILL.md`
  - `hooks/hooks.json` (the event map wrapped in `"hooks"`)
  - `.mcp.json`
  - `bin/` (on the Bash tool's PATH while the plugin is enabled)
  - `commands/`, `agents/`, …
- Variables:
  - `${CLAUDE_PLUGIN_ROOT}` changes on every update, so don't write state there.
  - `${CLAUDE_PLUGIN_DATA}` = `~/.claude/plugins/data/<id>/`, kept across updates.
  - `${CLAUDE_PROJECT_DIR}`.
  - All three are exported to hook commands and **stdio** MCP servers. For http servers they only substitute into `url`, `headers` and `headersHelper`.
- Use exec form (`command` + `args`) for hooks on Windows so paths with spaces stay one argument. Exec-form hooks keep native backslashes.
- `userConfig` prompts the user for values when the plugin is enabled (types: `string`, `number`, `boolean`, `directory`, `file`).
- Names starting with `claude-`, or using `claude`/`anthropic` as a whole word, are refused or warned. **`canvas-studio` is fine.**
- Marketplace sources: GitHub `owner/repo`, a git URL, **a local directory holding `.claude-plugin/marketplace.json`**, or a hosted JSON file.
  - `claude plugin install <name>@<marketplace> [--scope user|project|local]` works from a shell, without a session.
  - `claude plugin install <name> --marketplace <source>` adds the marketplace and installs in one step.
  - Plugins "loaded in place from a marketplace added from a local path aren't pinned" by `version`. A marketplace inside the app's install folder therefore **updates with the app** (manifest reference, `version`).
- Project-scope plugins: an `enabledPlugins` entry in `.claude/settings.json` turns the plugin on for collaborators, but each still runs `claude plugin install … --scope project` once. `extraKnownMarketplaces` declares the marketplace ([settings in cloud sessions](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions)).

### 2.3 Hooks ([hooks reference](https://code.claude.com/docs/en/hooks))
- Hooks are read from user, project, local, managed, plugin `hooks/hooks.json` and skill frontmatter, and **merge across levels**.
- `SessionStart` (matchers `startup`, `resume`, `clear`, `compact`, `fork`): plain stdout, or `hookSpecificOutput.additionalContext`, is placed "at the start of the conversation, before the first prompt". Use it to tell Claude "Canvas Studio is open for this folder at :4412" or "not open; say *open canvas* to start it".
- `asyncRewake: true` runs the hook in the background and wakes Claude on exit 2. Our comments `wait` hook already uses it.
- `CLAUDE_ENV_FILE` (SessionStart, Setup, CwdChanged, FileChanged) persists env vars **only for Bash/PowerShell commands Claude runs**, not for other hooks or MCP servers. So it **can't** carry the port to our hooks; they must find it themselves.

### 2.4 What a fresh session in an unprepared repo does today
1. The user-scope `canvas` entry connects to `:4317`. If the dev server runs there, Claude gets **that** workspace's canvas, which is the wrong one. If nothing runs there, `/mcp` shows `✘ Failed to connect` and Claude has no canvas tools.
2. No hooks: comments never wake the session, and skill flows are never enforced (the `pre` and `stop` hooks don't exist there).
3. Skills in `~/.claude/skills` still load (user scope), and flow templates still apply, because the server reads `~/.canvas-studio`.

---

## 3. Recommended design

### 3.1 Goal 1: the desktop app

**One Electron main process, one window and one server child per open workspace** (VS Code's model).
- Global `userData` = `%APPDATA%\Canvas Studio`, which is Electron's default once we stop overriding it.
- One app-wide single-instance lock.
- Each workspace window gets `session.fromPartition('persist:ws-<sha1(path)[0..12]>')`. The permission and navigation guards in `guard()` are installed per session (today they're on `defaultSession`).
- Object origins already differ per port (`*.obj.localhost:<port>`), so workspaces don't share storage even without partitions **(inference)**.
- `win`, `server`, `shotWins` and `port` move from module globals into a `Workspace` object. A `Map<dir, Workspace>` holds them all.

**Launch behaviour**

| Launched as | Result |
|---|---|
| Start menu, shortcut, no args | Reopen the last workspace(s) from `state.json`. On first run: `Documents\Canvas Studio` with the onboarding panel (§3.2) |
| `Canvas Studio.exe <dir>` or `--workspace <dir>` | Open or focus `<dir>` |
| `canvas-studio://open?path=<dir>` | Same as above (Obsidian `open?path`) |
| `canvas-studio .` in a terminal (shim) | Same, with `workingDirectory` resolved |
| Explorer → Show more options → "Open with Canvas Studio" (folder or folder background) | Same |
| Second launch while running | `second-instance` with `additionalData: { open: <absolute dir> }` → focus or open; the new process exits |

**Opening and switching inside the app, without a preload**
- The canvas page already talks only HTTP to its server, and the server already has an IPC channel to main (`frames/shell.ts`). Add server → main messages `{ t: 'app', op: 'openFolder' | 'openRecent' | 'newWindow' | 'recent' }`. The canvas UI calls `POST /api/app/<op>`, the server relays, and main shows `dialog.showOpenDialog({ properties: ['openDirectory'] })` and opens the result.
- This keeps Phase 6's "no preload API" rule. It also fits the Origin checks, because only the app origin can POST.
- Keys go through `before-input-event` in main (F12 is already handled there): Ctrl+O open folder, Ctrl+Shift+N new window, Ctrl+Alt+R or similar for recent. Still no application menu. **(verify that none of these collide with canvas shortcuts. A grep of `apps/canvas/src` found only z/v/h/c handlers.)**
- In the canvas top bar, the workspace name becomes a small dropdown: recent list, Open Folder…, Open in New Window, Reveal in Explorer. It follows DESIGN §9.17 and the minimal-toolbar rule; port the pattern from VS Code's or Zed's recent-projects picker, don't invent one.
- "Open Folder" replaces the current window's workspace: stop that server, start the new one, reload. That holds memory flat. "New Window" opens it beside the current one.
- Main mirrors the recent list into the Jump List (`app.setJumpList`, custom category "Recent").

**Ports**
- The packaged app never takes 4317. That stays the dev server's default, so the two can run side by side.
- Each workspace gets a **stable** port from `~/.canvas-studio/workspaces.json`: `{ "<dir>": 44xx }`, allocated from 4400–4499 on first open, then probed. If the stored port is busy, take the next free one and update the file.
- Stable ports keep any static MCP URLs and bookmarks valid. The discovery files (§3.2) make stability nice to have, not required.

**Folder layout inside a codebase.** See the open questions. Recommended: when the chosen folder already has code (a `.git`, `package.json`, or any files) and no `workspace.json`, the canvas root becomes `<folder>/.canvas-studio/`. `objects/` and `workspace.json` then don't land in the repo root. The registry records both `projectDir` (the repo) and `workspaceDir` (the canvas root).

**Packaging** (in `scripts/desktop-build.mjs` + a new `apps/desktop/build/installer.nsh`; move the stage out of `build/` or point `nsis.include` at a path that `rmSync(out)` doesn't wipe):
- NSIS stays per-user and one-click. Add `include: installer.nsh`:
  - `customInstall` writes `HKCU\Software\Classes\Directory\shell\CanvasStudio` and `…\Directory\Background\shell\CanvasStudio` (`"<exe>" "%V"`).
  - It adds `$INSTDIR\bin` to the user PATH.
  - It registers `HKCU\Software\Classes\canvas-studio` with `URL Protocol`. Calling `setAsDefaultProtocolClient('canvas-studio')` on every packaged start is a belt-and-braces fallback.
  - `customUnInstall` removes all of it.
- `bin/canvas-studio.cmd`: `set ELECTRON_RUN_AS_NODE=1` + `"%~dp0..\Canvas Studio.exe" "%~dp0..\resources\cli.mjs" %*`, the VS Code pattern. `cli.mjs` handles `canvas-studio [dir]` (send to the running app or launch it), `canvas-studio mcp` (the stdio bridge, §3.2), `canvas-studio hook <mode>` (the hook scripts) and `canvas-studio setup` (Claude Code wiring).
- Keep `asar: false` for now; the server and the shim read plain files.
- Version from root `package.json`, not the hard-coded `'0.1.0'`.
- Later: `win.azureSignOptions` once the app is shared, and `electron-updater` with `publish: { provider: 'github' }`. Both are optional for personal use.

**Server start inside the packaged app.** Unchanged: fork with IPC. Move to `utilityProcess.fork` only together with fuses or asar. Phase 6's "server dies with its parent" watch stays.

### 3.2 Goal 2: one-step setup in any repo and any session

Three layers, each useful alone.

**Layer A: discovery files (the foundation)**
- When it starts listening, the server writes:
  - `<workspaceDir>/.canvas/server.json` = `{ pid, port, url, mcp: url + '/mcp', workspaceDir, projectDir, version, startedAt }`
  - the same JSON at `~/.canvas-studio/instances/<hash>.json`
  - `<workspaceDir>/.canvas/.gitignore` = `*`, if it's missing
- It removes both JSON files on clean stop. Readers treat a file whose `pid` is dead (`process.kill(pid, 0)` throws) as stale and delete it.
- Every helper resolves "my canvas" the same way: take `CLAUDE_PROJECT_DIR` (or the cwd) and pick the instance whose `projectDir` or `workspaceDir` is that folder or its nearest ancestor. `CANVAS_URL` / `CANVAS_PORT` still win when set (dev, benches).
- `get_workspace` should also return `workspaceDir`. Then Claude can see which canvas it's on, and the bridge can refuse a mismatch.

**Layer B: a Claude Code plugin `canvas-studio`**, shipped inside the app and also kept in this repo as `plugin/`:

```
plugin/
├── .claude-plugin/plugin.json      name: canvas-studio, version from the app
├── .mcp.json                       { "canvas": { "command": "<shim>", "args": ["mcp"] } }   (stdio bridge)
├── hooks/hooks.json                comments wait/check, flow prompt/pre/skill/stop, SessionStart status
├── scripts/                        comments-hook.mjs, flow-hook.mjs, session-hook.mjs (+ shared discover.mjs)
└── skills/canvas/SKILL.md          short "how to use the canvas" skill (moves text out of MCP instructions only if useful)
```

plus `.claude-plugin/marketplace.json` next to it (a local marketplace named `canvas-studio`).

- **Hooks** run `node ${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs` in exec form (dev), or `<shim> hook x` (packaged, no Node needed). They find the server through Layer A and exit 0 quietly when there is none, as they do today.
- **SessionStart** adds one line of context, e.g. "Canvas Studio is open for this folder (port 4412)" or "Canvas Studio isn't open for this folder. If the user asks for canvas work, tell them to run `canvas-studio .` or click Open in the app." That's the answer to "a fresh session in a repo with no setup".
- **The MCP bridge** (`canvas-studio mcp`, stdio) proxies JSON-RPC to the HTTP `/mcp` it finds through Layer A for `CLAUDE_PROJECT_DIR`. Use the MCP SDK's client `StreamableHTTPClientTransport` and its server stdio transport; the repo already depends on `@modelcontextprotocol/server`. Why stdio and not a static HTTP URL:
  - The port no longer matters.
  - The session reaches *this* repo's canvas, never whatever owns :4317.
  - When no server is found, the bridge can either launch the app for the folder (`canvas-studio://open?path=`) and wait a few seconds, or answer with an error saying how to open it. It can send `tools/list_changed` once the server appears **(verify that Claude Code refreshes tools on `list_changed`)**.
- **Tool names change** to `mcp__plugin_canvas-studio_canvas__*`. `hooks.json` matchers must use the new names, and the user-scope `canvas` entry must go. Otherwise both load, because plugins are matched by endpoint and a stdio command isn't the same endpoint as `http://…:4317`. `flow.ts` text only says `create_objects/update_object`, so it doesn't change.

**Layer C: one button in the app ("Connect Claude Code")**, plus `canvas-studio setup` for the terminal. The onboarding panel shows three checks and fixes:

| Check | How | Fix (with consent, showing the exact command) |
|---|---|---|
| Claude Code installed | `claude --version` on PATH | Link to install docs |
| Plugin installed and enabled | `claude plugin list` output contains `canvas-studio@canvas-studio` | `claude plugin marketplace add "<installdir>\resources\claude-plugin"` then `claude plugin install canvas-studio@canvas-studio --scope user` |
| Old user-scope entry gone | `claude mcp get canvas` shows the `:4317` http entry | `claude mcp remove canvas -s user` (dev keeps it via this repo's `.claude/settings` or a local-scope entry instead) |
| This workspace seen by Claude | The server records the last MCP `initialize` per workspace | Shows "Connected · last call 2 min ago" or "Waiting: start `claude` in <projectDir>" with a copy button |

**Quick win before the plugin exists:** for the open workspace, the button runs `claude mcp add --scope local --transport http canvas http://127.0.0.1:<port>/mcp` with `cwd = projectDir`. Local scope beats user scope, so that repo stops reaching :4317, and nothing is written into the repo. Hooks still don't exist there until Layer B. The stable port makes this entry keep working.

Don't write `.mcp.json` into a user's repo by default. It's shared through git, triggers an approval prompt, and bakes a machine-specific port into the repo. Offer it only as "share with collaborators", using `${CANVAS_MCP_URL:-http://127.0.0.1:4400/mcp}`, or better, project-scope `enabledPlugins`.

---

## 4. Implementation plan, ranked by value against effort

| # | Step | Value | Effort | Files |
|---|---|---|---|---|
| 1 | **Discovery files + stable per-workspace ports.** Server writes and removes `.canvas/server.json`, `~/.canvas-studio/instances/*.json` and `.canvas/.gitignore`. Desktop allocates ports from `~/.canvas-studio/workspaces.json` (4400+, never 4317 when packaged). `get_workspace` returns `workspaceDir`. Shared `discover.mjs` used by both hook scripts | High: fixes "wrong canvas" and unblocks every later step | S | `apps/server/src/server.ts` (write on listen, remove in `stop`), `apps/server/src/main.ts`, `apps/server/src/mcp.ts`, `apps/desktop/main.mjs`, new `scripts/discover.mjs`, `scripts/comments-hook.mjs`, `scripts/flow-hook.mjs` |
| 2 | **Open folder, recent and restore, inside the app.** One main process, `Map<dir, Workspace>`, per-workspace partition, app-wide lock, `second-instance` with `additionalData`, positional dir argv, Ctrl+O and Ctrl+Shift+N, server→main `app` ops + `POST /api/app/*`, workspace dropdown in the top bar, Jump List, `state.json` in userData. Codebase folders get the `.canvas-studio/` canvas root (pending Q1) | High: the app opens directly and switches workspaces | M | `apps/desktop/main.mjs` (refactor), `apps/server/src/frames/shell.ts`, `apps/server/src/server.ts` (routes), `apps/canvas/src/…` top bar (read DESIGN.md first) |
| 3 | **"Connect Claude Code", quick version.** Onboarding panel + `claude mcp add --scope local …` for the open workspace, the copyable commands, and "Connected / waiting" from the last MCP `initialize` | High: one click makes MCP work in any repo | S | `apps/server/src/mcp.ts` (record init), `apps/server/src/server.ts` (status route), `apps/desktop/main.mjs` (runs `claude` via IPC op), canvas onboarding panel |
| 4 | **Plugin `canvas-studio` (hooks + SessionStart + skill), still on the local-scope HTTP MCP from step 3.** Move the hook entries out of `.claude/settings.json` into `plugin/hooks/hooks.json`, add `session-hook.mjs`, add a local marketplace, install from the onboarding panel. This repo loads it with `--plugin-dir plugin` or the same install | High: comment wake-up and skill flows in every repo | S–M | new `plugin/**`, `.claude/settings.json` (drop moved hooks), `scripts/*-hook.mjs` → `plugin/scripts/`, `scripts/desktop-build.mjs` (copy `plugin/` into resources) |
| 5 | **Installer integration.** `installer.nsh` (Explorer folder and background verbs, user PATH, `canvas-studio://`), `bin/canvas-studio.cmd` + `resources/cli.mjs` (open, setup, hook), `setAsDefaultProtocolClient`, protocol and argv parsing in main, version from package.json | Medium–high: `canvas-studio .`, right-click a folder, deep links | M | `scripts/desktop-build.mjs`, new `apps/desktop/installer.nsh`, new `apps/desktop/cli.mjs`, `apps/desktop/main.mjs` |
| 6 | **MCP stdio bridge in the plugin.** `canvas-studio mcp` proxies to the discovered server, can launch the app, refuses a mismatched workspace. Then remove the user-scope `:4317` entry and the step 3 local entries, and switch matchers to `mcp__plugin_canvas-studio_canvas__*` | Medium: no ports anywhere, works in brand-new repos without a click | M | new `apps/desktop/cli.mjs` `mcp` command (or `packages/bridge`), `plugin/.mcp.json`, `plugin/hooks/hooks.json` |
| 7 | **Make the packaged app the daily driver.** Install it on this machine, run Phase 5 link 1 (wake-up) inside it, keep `npm run dev` for development only | Medium | S | none (checklist), `docs/planning/09` progress |
| 8 | **Auto-update** with `electron-updater` + GitHub Releases (`publish: github`, `autoUpdater.checkForUpdatesAndNotify()` after the first window opens) | Low for one user | S–M | `scripts/desktop-build.mjs`, `apps/desktop/main.mjs`, `apps/desktop/package.json` (+ `electron-updater`) |
| 9 | **Code signing** with Artifact Signing (`win.azureSignOptions`) | Low until shared | S of code, paid account + ID check | `scripts/desktop-build.mjs`, CI secrets |
| 10 | **`utilityProcess` instead of fork, asar + fuses** | Low (hardening) | M | `apps/desktop/main.mjs`, `frames/shell.ts` (IPC shape), `scripts/desktop-build.mjs` |

Order: 1 → 2 and 3 in parallel → 4 → 5 → 6. Steps 7–10 whenever. Each step ends with `scripts/check-desktop.mjs` extended by its own case. The packaged checks run on a 44xx port and never touch 4317.

---

## 5. Open questions for the user

1. **Where does the canvas live inside a codebase?**
   - (a) `<repo>/.canvas-studio/`: objects hidden, could be committed or not. This is the recommendation.
   - (b) `<repo>/canvas/`: visible, meant to be committed.
   - (c) Outside the repo, in `%APPDATA%\Canvas Studio\workspaces\<hash>`: nothing in the repo at all.

   And should canvas objects be committed with the code?
2. **Open Folder: same window or new window by default?** The recommendation is same window (VS Code), with Ctrl+Shift+N for a new one, because memory is tight.
3. **The preload rule.** The plan keeps "no preload" by routing app actions through the server. Is that acceptable, or would you rather have a small preload for the folder dialog and the onboarding panel?
4. **Plugin MCP vs plain MCP entries.** The plugin renames tools to `mcp__plugin_canvas-studio_canvas__*`. Is that fine, or keep the short `mcp__canvas__*` names by staying on local-scope HTTP entries (step 3) and shipping the plugin with hooks and skills only?
5. **When there's no server for the repo**, should the bridge **launch the app** for that folder automatically, or only tell Claude how to open it?
6. **Explorer menu**: the classic entry under "Show more options" is cheap. Do you want the top-level Windows 11 entry, which needs an appx sparse package like VS Code's?
7. **Sharing**: is this ever going to other people? If yes: GitHub Releases, auto-update, Artifact Signing (paid Azure subscription, individual ID check; confirm your country is supported). If no, skip steps 8 and 9.
8. **This repo's own setup**: keep the dev server on 4317 with the user-scope entry, or move this repo to the plugin too, so there's one path for everything?

---

## Sources
- Electron: [app API](https://www.electronjs.org/docs/latest/api/app) · [deep links](https://www.electronjs.org/docs/latest/tutorial/launch-app-from-url-in-another-app) · [fuses](https://www.electronjs.org/docs/latest/tutorial/fuses) · [updates](https://www.electronjs.org/docs/latest/tutorial/updates)
- electron-builder: [NSIS](https://www.electron.build/docs/nsis) · [auto-update](https://www.electron.build/docs/features/auto-update) · [Windows code signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-win) · local `node_modules/app-builder-lib@26.18.0` (`PlatformSpecificBuildOptions.d.ts`, `NsisTarget.js`)
- Electron Forge: [Squirrel.Windows maker](https://www.electronforge.io/config/makers/squirrel.windows)
- Microsoft: [Artifact Signing FAQ](https://learn.microsoft.com/en-us/azure/artifact-signing/faq) · [pricing](https://azure.microsoft.com/en-us/pricing/details/artifact-signing/)
- Claude Code: [MCP](https://code.claude.com/docs/en/mcp) · [plugin manifest](https://code.claude.com/docs/en/plugins-reference) · [install plugins](https://code.claude.com/docs/en/plugins/install.md) · [hooks](https://code.claude.com/docs/en/hooks) · [persist env vars](https://code.claude.com/docs/en/hooks#persist-environment-variables) · [settings](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions)
- VS Code: [Windows setup](https://code.visualstudio.com/docs/setup/windows) · [command line](https://code.visualstudio.com/docs/configure/command-line) · [code.iss](https://github.com/microsoft/vscode/blob/main/build/win32/code.iss) · [code.cmd](https://github.com/microsoft/vscode/blob/main/resources/win32/bin/code.cmd)
- Others: [Zed CLI](https://zed.dev/docs/reference/cli) · [Obsidian URI](https://obsidian.md/help/Extending+Obsidian/Obsidian+URI) · [Figma desktop links](https://help.figma.com/hc/en-us/articles/22850791655831)
