# 06 · Agent integration research

How Claude Code (in the terminal) should create, read, edit, arrange, delete and see objects on the canvas (spec §2.2 D, §4.5, §8.3). It covers:
- the MCP SDK we would build on;
- how Claude Code connects and what limits it imposes;
- how eight agent-first tools shape their APIs, and where they converge;
- conflict handling;
- the Stop-hook rewake (for pins, later);
- WebMCP.

It ends by checking the 7-tool API in [planning 04](../planning/04-agent-api.md) against all of this.

Labels: **[source]** = read in a clone at the commit named. **[npm]** = `npm view`, 2026-12-12. **[doc]** = vendor documentation fetched 2026-12-11/12. **[tool-desc]** = a live MCP tool schema read in this session. **[3p]** = third-party write-up. **[measured]** = run on this machine. **unverified** = not checked. Raw sources are reports C and F.

---

## TL;DR

- **Build our own MCP server.** No existing server manages "folders of HTML/CSS/JS on a canvas" locally: Paper, Pencil, Lunagraph and Twombly are closed; tldraw's is cloud-hosted; Excalidraw's are diagram-specific.
- **Use the official TypeScript SDK v2:**
  - `@modelcontextprotocol/server` **2.5.0** with `@modelcontextprotocol/node` **2.1.2**, both Apache-2.0 [npm];
  - `createMcpHandler(factory)` gives stateless Streamable HTTP that also serves 2025-era clients;
  - an image is a `{type:'image', data, mimeType}` content block.
- **The SDK's plain-`node:http` path does no Host or Origin checking**, and its helper allowlists ignore the port [source]. A page on `localhost:<any port>` would pass the default origin check. Our objects are safe because their Origin hostname (`<id>.obj.localhost`) is not `localhost`, `127.0.0.1` or `[::1]`. We still check the exact app origin ourselves.
- **Claude Code connects in one command:** `claude mcp add --transport http --scope user canvas http://127.0.0.1:4317/mcp`. Tool results, **images included**, are capped by `MAX_MCP_OUTPUT_TOKENS` (default 25,000) [doc]. So captures stay at about 1,600 px on the long edge or less, with few images per call.
- **The tools converge on six verbs:** orient, read, write-by-id, see, done, feedback. Nobody ships separate save tools. Big design tools moved to "code mode". **For us the agent's own file tools are code mode**, because objects are files. MCP only adds ids, placement, selection, capture, errors and conflict-safe writes.
- **Conflicts:** a base revision on every write, all-or-nothing edits, and refusal rather than merge. This combines Onlook's `expectedUpdatedAt`, the Claude artifacts `edit_version` exact-replace contract and Canvi's head CAS.
- **Pins later:** a `Stop` hook with `asyncRewake: true` that exits 2 wakes an idle Claude Code session [doc]. Twombly's MIT `hook.mjs` already does this.
- **WebMCP:** not useful now. It serves agents that run inside a browser page; ours runs in a terminal.
- **Planning 04's 7 tools fit the research.** Two points contradict it and need fixing (§9):
  - its `not_running` message cannot be delivered without a stdio bridge;
  - `capture` has no image size or count cap.

---

## 1. Can an existing MCP server be reused?

| Candidate | Why not |
|---|---|
| Paper, Pencil, Lunagraph | Closed; tied to their own apps and node models |
| Twombly | Closest model, but a proprietary CLI, cloud-first, static frames |
| tldraw `apps/mcp-app` (`eace0da`, MIT app) | Cloudflare-hosted; shapes are tldraw's; code mode over the tldraw Editor API |
| `yctimlin/mcp_excalidraw` (`4104b33`, MIT), official `excalidraw-mcp` | Excalidraw elements only |
| Claude artifacts MCP | Cloud pages, not a local canvas |
| Quilt (Apache-2.0, README only) | A whole app with its own data model; worth reading, not embedding ([02 §4](02-existing-project-analysis.md)) |

**No.** What we reuse instead:
1. the SDK (§2);
2. patterns from the tools in §4;
3. the browser MCPs the user already has (chrome-devtools-mcp, Playwright MCP) for deep clicking and typing inside an object, since every object has a stable loopback URL;
4. the agent's own file tools for source edits.

---

## 2. MCP TypeScript SDK

### 2.1 Packages [npm, 2026-12-12]

| Package | Version | Published | Licence | Notes |
|---|---|---|---|---|
| `@modelcontextprotocol/server` | **2.5.0** | 2026-12-08 | Apache-2.0 | deps `@modelcontextprotocol/core` 2.5.0, `zod ^4.2.0`, `@opentelemetry/api`. Subpaths: `.`, `./stdio`, `./ext/skills`, `./validators/ajv` |
| `@modelcontextprotocol/node` | **2.1.2** | 2026-10-23 | Apache-2.0 | `node:http` adapter. Peer `server ^2.4.0`; pulls in `hono` and `@hono/node-server` transitively |
| `@modelcontextprotocol/express` | 2.0.2 | 2026-10-02 | Apache-2.0 | Alternative adapter |
| `@modelcontextprotocol/sdk` (v1) | 1.32.2 | 2026-10-23 | MIT | Maintenance only since v2.0.0 (2026-07-27) |
| `zod` | 4.6.7 | 2026-10-12 | MIT | |

- Implements spec **2026-07-28**.
- v2 release cadence: 2.0.0 (07-27) → 2.5.0 (12-08), seven releases in about four months. Maintained by the MCP project.
- Clone `mcp-ts-sdk` @ `afbf9de`.

### 2.2 The pieces we use [source + doc: `docs/serving/http.md`, `docs/servers/tools.md`, published `.d.mts`]

- **`createMcpHandler(factory, opts?)`** returns `{ fetch, close, notify, bus }`.
  - The factory runs **per request** (stateless), so keep it cheap: register tools that call into the shared store.
  - Default `legacy: 'stateless'` also serves 2025-era (`initialize`-style) clients. `'reject'` would make the endpoint modern-only. **Do not use it** until we know which protocol era Claude Code 2.1.346 sends (unverified).
  - The default response mode is JSON, upgraded to SSE only when a handler emits progress.
  - A legacy `GET`/`DELETE` gets 405, which is fine for tool calls.
- **`toNodeHandler(handler)`** from `@modelcontextprotocol/node` adapts it to `node:http`.
  - The same package exports `localhostHostValidation`, `localhostOriginValidation`, `hostHeaderValidation(list)` and `originValidation(list)`.
- **Tools:** `server.registerTool(name, {description, inputSchema: z.object({...})}, handler)`.
  - v2 takes a full `z.object`, not v1's raw shape.
  - Arguments that fail the schema come back as `isError: true`, and the handler never runs.
- **Images:** `{ type: 'image', data: <base64>, mimeType: 'image/png' }`. One result may mix `text`, `image`, `audio`, `resource` and `resource_link` blocks.
  - Report C notes Codex drops `content` when `structuredContent` is also present. So image results carry content blocks only. That is from legacy research 03 and unverified for current Codex.
- **stdio:** `serveStdio(factory)` from `@modelcontextprotocol/server/stdio`, if we ever add a bridge (§9).
- **Skills extension:** `@modelcontextprotocol/server/ext/skills` can ship a guide inside the server, as Pond does. That is optional for us, because the `instructions` field is enough for about 15 lines.

Minimal shape (names checked against the `.d.mts`; full sketch in report F §1.2):

```ts
const handler = createMcpHandler(() => {
  const server = new McpServer({ name: 'canvas', version: '0.1.0' })
  server.registerTool('capture', { description: '…', inputSchema: z.object({ id: z.string() }) },
    async ({ id }) => ({ content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }] }))
  return server
})
const node = toNodeHandler(handler)
// our own Host + Origin checks run first, then node(req, res); listen on 127.0.0.1 only
```

### 2.3 Security: the Origin-port gap, and why `*.obj.localhost` objects are safe

From the SDK [source `packages/server/src/server/middleware/originValidation.ts`; doc `http.md:85`]:

1. "The handler trusts its caller: it validates no `Host` header, no `Origin` header, and no token." The Express, Hono and Fastify factories arm the checks on localhost binds. **On plain `node:http` you compose them yourself.**
2. The allowlists match the **hostname only, ignoring the port**. `localhostAllowedOrigins()` = `['localhost', '127.0.0.1', '[::1]']`.
3. A request **without** an `Origin` header always passes. That is how CLI clients such as Claude Code get through.
4. The opaque `Origin: null` (sandboxed iframes, `file:`) is always rejected.

**The gap:** with the default origin list, **any page served from `http://localhost:<any port>` or `http://127.0.0.1:<any port>`** can `fetch()` the MCP endpoint and call tools.
- That includes another dev server the user is running.
- It would include our objects if they were served from a loopback hostname on another port, as in Quilt's preview origin `127.0.0.1:3101` next to its MCP on `127.0.0.1:3100` (README; see [02 §4](02-existing-project-analysis.md)).
- Do not rely on CORS to stop this. A browser may still *send* the request even when it refuses to let the page read the answer, so the tool would run anyway. The refusal must happen server-side, before dispatch.

**Why our objects are safe:**
- They are served at `http://<id>.obj.localhost:4317/`. Their `Origin` hostname is `<id>.obj.localhost`, which is in none of the allowlists, so even the SDK's default check would return 403.
- Sandboxed-srcdoc objects, the fallback runtime, would send `Origin: null`, which is rejected.
- Planning goes further ([planning 08 §4](../planning/08-security-model.md)): a present `Origin` must equal the app origin **exactly**, port included. That also closes the gap for other local dev servers.

**DNS rebinding:** the `Host` check (`127.0.0.1:<port>` or `localhost:<port>`) is what stops a malicious site from rebinding a hostname to 127.0.0.1. Keep the legacy `security.ts` with its tests.

**Token:** optional. Claude Code supports `--header "Authorization: Bearer $TOKEN"` and `${VAR}` expansion in `.mcp.json` headers [doc]. Planning 08 accepts running without a token for a personal tool; the tools would not change if one is added.

**Do not resolve `*.localhost` from Node.** The Windows resolver and Node return `ENOTFOUND` or a public address on this machine [measured, [07 §3](07-windows-compatibility.md)]. Server-side tests must call `127.0.0.1` with a `Host` header.

---

## 3. How the agent-first tools shape their APIs

Full per-project fields are in [02](02-existing-project-analysis.md). Here, only the API shape.

| Tool | Transport | Orient | Read | Write | See | Done / feedback | Notable |
|---|---|---|---|---|---|---|---|
| **Paper** (closed) | stdio bridge `~/.paper/bin/paper mcp`; legacy HTTP `127.0.0.1:29979` | `get_basic_info` ("call this first"), `get_selection` | `get_tree_summary`, `get_jsx`, `get_computed_styles` | `write_html{targetNodeId, mode: insert-children \| replace}`, `update_styles{nodeIds}`, `set_text_content` | `get_screenshot(nodeId)` → image block | `finish_working_on_nodes` clears the "AI editing" mark | Every write addressed by node id; "no other content changes" [3p, source test case] |
| **Onlook v2** (Apache-2.0) | HTTP `127.0.0.1:47820/mcp` + stdio bridge that answers with no tools when the app is closed | `list_projects`, `get_design_context` | `read_artifact` (markup as untrusted text, never a machine path), `list_frames`, `get_node` | `create_artifact`, `set_artifact` (with `expectedUpdatedAt`), `place_artifact`, `fork_artifact`, `move_frame(s)` | `capture_frame` | — | Any request with an `Origin` header → 403; token or loopback OAuth [source `main/mcp`] |
| **Twombly** (closed CLI, MIT plugin) | stdio `npx twombly mcp` or hosted HTTP | `get_context` (what the person is looking at) | `list_frames` | `add_frames` (**atomic**: nothing placed unless all pass), `update_frame` (in place, keeps comments and position) | `add` returns a screenshot **path** to open | `done`; `get_comments`; Stop-hook rewake | "The view is the person's. Move it only when they ask." |
| **Pencil** (closed) | stdio, Windows named pipe to the app | `get_app_state` ("call it first") | `read_skill`, `get_style` | **`execute`** (a JS snippet; failed calls patched with `editId` + `edits[{find, replace}]`) | (inside `execute`) | `comments`; a 3–8-word `description` shown to the user | Moved from a typed DSL (`batch_design`, ≤ 25 ops) to code mode [tool-desc, 3p] |
| **Lunagraph** (closed app, MIT helpers) | HTTP `127.0.0.1:21209/mcp`; MIT stdio bridge | `project_list`, `project_pick` | `canvas_read` | `canvas_add` | `take_screenshot` | `mark_list` | Bridge **pins the session to one project**, so switching app tabs cannot redirect the agent [source `agent-setup/dna/bridge.mjs`] |
| **FigCraft** (MIT/Apache) | stdio, protocol 2025-06-18 | `inspect_document{outline}` | `get_node` | `create_node`, `set_properties{ids, props}`, `batch` (one undo step) | `screenshot{ids?, maxSize ≤ 1600}` | `wait_for_changes{after, timeoutMs ≤ 25 s}` long poll | Read/write roots confined (`agent_folders`) [source] |
| **Design Studio** (MIT) | In-page `window.__studioCanvas` + CLI from **one tool definition** | `context`, `describe` | `artifacts` | `create`, `update`, `move`, `delete` | `screenshot` | `point` | One definition, two transports [source `tools.ts`, `cli.ts`] |
| **Quilt** (Apache-2.0, README only) | Streamable HTTP `127.0.0.1:3100/mcp`, 57 tools + 7 resources | — | — | — | screenshot jobs in an in-process queue | "hand a job to a running Claude Code session" | REST and MCP on one service layer; separate preview origin (unverified, not read) |

Also read: tldraw MCP app (`search` + `exec`, all four tool annotations set explicitly, bounded 4–8 s waits); tldraw agent kit (every action carries an `intent` string; context = selection + viewport + screenshot); `mcp_excalidraw` (one dispatcher behind MCP, CLI and REST; headless screenshot); Figma MCP (`use_figma` runs Plugin API code; 48 KB result cap). Sources: report C §7.

---

## 4. What they converge on

| Concern | Converged answer | Evidence |
|---|---|---|
| First call | One cheap orientation call: ids, names, sizes, **selection**, view | Paper, Pencil, Twombly `context`, FigCraft, Pond, Excalidraw `describe_scene` |
| Ids | Server-minted stable ids; the agent never invents them | Paper prompt rules, Twombly, tldraw "simple string ids" |
| Partial updates | Patch by id: properties, or exact find/replace on text | Paper, FigCraft, Pencil `edits`, artifacts `edit_version` |
| No recreate | Replace content in place; delete + add loses comments, position and history | Twombly `update`, Paper `mode: replace` |
| Atomicity | Batch, then all-or-nothing | FigCraft `batch`, Twombly `--frames`, artifacts `edit_version` |
| Concurrency | Base revision → conflict error → re-read | artifacts `base_version`, Onlook `expectedUpdatedAt`, Canvi head CAS, Twombly "someone else changed a frame" |
| Move/resize | Geometry is data. MCP servers have no separate move tools; tldraw's in-app kit does, because it models gestures. | Paper, FigCraft, Excalidraw |
| Eyes | Image of one node or the view, long edge ≤ about 1,600 | FigCraft `maxSize ≤ 1600`, Paper, Pond presets 160/480/1024 |
| Proof after write | A screenshot with or right after the write | Twombly `add` → screenshot, legacy research 22 |
| Guide | Delivered by the server (`instructions`, guide tool, skills extension) | Paper, Pencil `read_skill`, Pond `ext/skills` |
| Code mode | Large surfaces collapse into `execute`/`exec` | Pencil, tldraw, Figma |
| View | Belongs to the user; agents do not move the camera unless asked | Twombly |
| Transport | stdio bridge to the running app, or loopback Streamable HTTP | Paper, Lunagraph, Onlook (both); Quilt (HTTP) |

**What this means for us:** our "code" is the object's own files. Claude Code already reads and edits files with diffs, and the server's watcher picks up the change (planning 03 §6). So **the agent's file tools are our code mode.** The MCP surface only needs what files cannot give:
- stable ids and rounds;
- placement;
- the user's selection and view;
- capture;
- runtime errors;
- a conflict-safe write path for agents that want it.

---

## 5. Conflict handling

Three working contracts:

| Contract | How it works | Strength | Source |
|---|---|---|---|
| **Onlook `expectedUpdatedAt`** | `writeFiles(id, bundle, expectedUpdatedAt?)` re-reads `manifest.json` from disk and refuses with `'stale'` if `updatedAt` differs. The commit writes a staged directory and swaps it in with sync renames. `updatedAt` is strictly monotonic (+1 ms if the clock didn't move). | Race-free inside one Node process (sync check-and-commit). No cross-process lock. The directory swap can fail on Windows with `EPERM`/`EBUSY` while any handle is open inside it (unverified for Onlook; known Windows behaviour). | [source] `store.ts:276-307, 358-380` @ `056dd93` |
| **Claude artifacts `edit_version`** | `{slug, base_version, edits:[{old_text, new_text}]}`. Each `old_text` must occur **exactly once**; edits apply in order; **all or nothing**; a stale `base_version` → conflict ("re-read and retry"). | The best agent-facing contract: small, reviewable, no whole-file rewrites, explicit failure modes | [tool-desc] in this session |
| **Canvi head CAS** | `Commit(id, {Base, …})` writes `v/<head+1>.json` and moves the head only if `Base == head`; on conflict it returns the live head. `Keep` carries unchanged files forward. | Clean history model: versions are immutable, the head is the only mutable thing | [source] `store.go:349` @ `d60390e` (no licence, idea only) |

**Our rule**, as already written in planning 03 §6 and 04 §3:
- An integer `revision` per object.
- Every source write carries `base_revision`.
- A mismatch is refused, with the current revision and files; nothing is merged.
- `edits` use the artifacts exact-once contract, and all apply or none do.
- Writes are per-file temp + rename, not Onlook's directory swap, because of the Windows locking caveat ([07 §6.1](07-windows-compatibility.md)).
- The code panel and the agent share the same counter.

---

## 6. Connecting Claude Code

Installed here: **Claude Code 2.1.346** [measured, report F]. Documentation: https://code.claude.com/docs/en/mcp [doc].

```sh
claude mcp add --transport http --scope user canvas http://127.0.0.1:4317/mcp
```

| Topic | Fact [doc] | Consequence |
|---|---|---|
| Scope | `--scope local` (default; this project, private), `project` (writes `.mcp.json`; **prompts for approval** in interactive sessions; reset with `claude mcp reset-project-choices`), `user` (every project) | **User scope**, because the user runs Claude Code from many folders (R12) |
| `.mcp.json` | `type` is required for URL servers (`"http"`; `"streamable-http"` is an alias); `${VAR}` and `${VAR:-default}` expand in `url` and `headers` | A token can be added later through `headers` |
| Output cap | `MAX_MCP_OUTPUT_TOKENS` defaults to **25,000**, and "tools that return images are still subject to it". A warning appears above 10,000. An HTTP body over **16 MiB** fails. | Captures ≤ ~1,600 px long edge (we use 1,568, matching legacy research 03), and **a limit on images per call** |
| Images | Shown inline, possibly scaled; original bytes saved under `~/.claude/projects/.../tool-results/` with the path given to Claude (≥ v2.1.283) | The agent can re-open a capture by path |
| Text results | Persisted to disk above 50,000 characters; `_meta["anthropic/maxResultSizeChars"]` raises it to ≤ 500,000 | Keep `get_object` source returns modest; large files are rare |
| Timeouts | `MCP_TIMEOUT` (startup, default 60 s for HTTP); per-server `timeout` or `MCP_TOOL_TIMEOUT`; idle HTTP call fails after 5 min | `capture` with `wait_ms` must stay well under that |
| Tool list changes | `list_changed` is honoured | Not needed: the tool set is fixed |
| Transport | SSE deprecated; no stated preference between stdio and HTTP for local servers | HTTP is fine |
| When the server is down | An HTTP server that is not listening shows as failed to connect. The tool *descriptions* are not available, so no custom "not running" text can reach the agent. That is our reading of how HTTP transport works, **unverified** in Claude Code's UI. | See §9 |

How many images fit is **unverified**. Claude's vision docs estimate image tokens at about width × height / 750, and downscale images over 1,568 px on the long edge [doc]. By that estimate one 1,568 × 980 capture is roughly 2,000 tokens, and 25,000 tokens holds about ten. Whether Claude Code counts images that way against `MAX_MCP_OUTPUT_TOKENS` is not documented. Measure it with the real tool before fixing a cap.

---

## 7. Stop hook and `asyncRewake` (for pins, next milestone)

Documentation: https://code.claude.com/docs/en/hooks [doc]

- **Synchronous `Stop` hook:**
  - Print `{"decision":"block","reason":"…"}` and exit 0, or exit 2 with the reason on stderr. Claude continues with that reason.
  - Guards: `stop_hook_active: true` in the input when Claude is already continuing, and a hard **8-consecutive-continuation cap** (`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`; it resets when Claude calls a tool).
- **`async: true`:** background; cannot block; its `additionalContext` arrives on the next turn.
- **`asyncRewake: true`:** background. **Exit code 2 wakes Claude**, with stderr (or stdout) shown as a system reminder: "An `asyncRewake` hook that exits with code 2 wakes an idle session immediately." `timeout` is enforced. In `-p` mode async hooks are killed at teardown.
- **`UserPromptSubmit`:** plain stdout or `additionalContext` (≤ 10,000 chars) is attached to the user's next prompt. This is the second channel for unread pins.
- **Windows:** use the `"command": "node", "args": [...]` form, which spawns with no shell.

**Prior art:**

| Project | How it works | Notes |
|---|---|---|
| **Twombly plugin** (MIT, `df62206`) | `hooks/claude.json`: `Stop` → `node hook.mjs wait claude`, `asyncRewake: true`, `timeout: 3600`; `UserPromptSubmit` → `hook.mjs check`. `hook.mjs` (110 lines) long-polls `POST localhost:4747/hook {cwd, session, wait}` for up to 55 min. On a comment it writes stderr and calls `exit(2)`. | Ownership checks on shared temp files are no-ops on Windows (`getuid` missing) [source] |
| **nemodleo/easel** (MIT, README only) | `wake.mjs` asyncRewake on `SessionStart` and `Stop`, `timeout: 86400`; polls every 2 s; re-announces up to 3 times if a wake was lost during a running turn | README: "on Windows the hook does nothing" |

**Plan, for N1 pins (not v1):**
1. `POST /hook` on our server holds the request until a pin addressed to the agent exists for that `cwd`, then answers `{text}`. It answers empty at once when no canvas matches.
2. A ~40-line `hook.mjs` adapted from Twombly's (MIT notice kept) runs as a `Stop` hook with `asyncRewake: true` and timeout about 3,600 s. On text it writes stderr and calls `exit 2`.
3. A `UserPromptSubmit` check attaches unread pins to the next prompt.
4. Copy easel's lost-wake retry.
5. On Windows use a per-workspace token file instead of file-ownership checks.

None of this has been run on Windows yet (**unverified**).

---

## 8. WebMCP

- WebMCP (`navigator.modelContext`) lets an agent loop **running inside a web page** call tools that the page or an embedded site exposes.
- Status [doc/3p]:
  - Chromium Intent to Experiment approved 2026-05-18 for M149–M156, desktop shipping planned for M157;
  - the spec is a W3C Web ML Community Group draft, "not on the Standards Track";
  - an Agentic Web WG charter was reported in review in November 2026 (unconfirmed).
- Paper's example embeds Paper with `<iframe allow="tools">` and needs Paper to allow-list the origin.
- **For us: not useful now.** Our agent is Claude Code in a terminal, speaking MCP over HTTP. An in-app chat panel, which the interview rejected for v1, could call our command functions directly without WebMCP.
- **Verdict: reject for v1.**

---

## 9. The API: planning 04's seven tools, checked against the research

[Planning 04](../planning/04-agent-api.md) defines: `get_workspace`, `get_object`, `create_objects`, `update_object`, `arrange`, `delete_objects`, `capture`. Each is checked here against §3–§6.

| Tool | Research support | Comment |
|---|---|---|
| `get_workspace` (rounds, objects, **selection**, **visible**, zoom; no source) | The universal "call this first" orient tool; tldraw agent kit and Twombly `context` both send selection and viewport | Agrees. It is what makes "make this one tighter" work (R6). |
| `get_object` (manifest, files, revision, recent runtime errors) | Onlook `read_artifact` returns markup as untrusted text; Paper `get_jsx` | Agrees. Returning console errors matches report C's design. Also return the object `url`, so the agent can hand it to chrome-devtools or Playwright MCP (Twombly `preview`). |
| `create_objects` (a round of objects, **all or nothing**, auto-placement, optional capture) | Twombly `add --frames` (atomic); Cydonia `design_add_artboard`; Onlook `create_artifact` | Agrees. Report C proposed a single `create_object`; the plural, round-based form follows the interview's "rounds of variants" (R7) and Twombly's atomic batch. |
| `update_object` (`base_revision`, exact-once `edits` or whole `files`, all or nothing) | artifacts `edit_version`; Onlook `expectedUpdatedAt`; Pencil find/replace | Agrees exactly with §5 |
| `arrange` (layout only) | Report C found that MCP servers fold geometry into the update tool | **A justified divergence.** Layout lives in `workspace.json`, not in the object's source, and needs no `base_revision` (planning 03 §6.5). A separate tool keeps "never touches source" obvious. |
| `delete_objects` (to trash) | Onlook keeps artifacts when nodes are removed; FigCraft undo | Agrees |
| `capture` (one, many, or visible; PNG content) | Every tool has a "see" call; FigCraft caps it at 1,600 px | Agrees in principle. **Two gaps** (below). |
| No `show` / camera tool | Twombly: "the view is the person's" | Agrees |
| No `execute` / code-mode tool | The agent's file tools are code mode (§4) | Agrees |

### Where the research contradicts planning 04 (to fix in planning)

1. **The `not_running` error cannot be delivered.**
   - Planning 04 §1 promises that when the app is down, the tools fail with "Canvas is not running — start it with `npm start`".
   - Its own error table marks `not_running` as "(bridge only)", but planning has **no bridge**: it is HTTP-only (planning 01 §4).
   - With HTTP transport and the app down, nothing is listening, so Claude Code reports a connection failure with no custom text (§6).
   - Options:
     - (a) add Paper/Onlook/Lunagraph's ~40-line stdio bridge (`serveStdio`), which can answer with that message when the app is closed;
     - (b) put the "start it with `npm start`" hint in the user-facing setup docs instead, and drop the promise.
2. **`capture` has no image size or count cap.**
   - `MAX_MCP_OUTPUT_TOKENS` (25,000) applies to image results [doc].
   - `capture {visible: true}` could return up to the live budget (16–30) PNGs, and `create_objects {capture: true}` returns one per object.
   - Add a default long edge of ≤ 1,568 px and a maximum number of images per call. Measure how many fit before fixing the number (§6). When over the limit, return an error naming the ids, or a downscaled contact sheet.
3. **"From the live frame if it is live (exact state)"** in `capture` depends on per-frame capture in plain Chrome. That is **pending spike, see 05**. Until then the documented path is the thumb renderer.
4. **Origin check implementation note (not a contradiction).** The SDK helpers ignore the port (§2.3), so planning 08's "a present Origin must equal the app origin" needs our own exact comparison (the legacy `security.ts`), not `localhostOriginValidation()`.
   - Planning 04 §5 also accepts both `127.0.0.1:<port>` and `localhost:<port>` as Host, while planning 08 names a single app origin (`http://127.0.0.1:4317`).
   - If the user ever opens `localhost:4317`, the app's own `/api` calls would carry a different Origin and be refused. Pick one canonical app origin, and redirect the other.

---

## 10. Verdict

| Item | Verdict | Reason |
|---|---|---|
| `@modelcontextprotocol/server` 2.5.0 + `@modelcontextprotocol/node` 2.1.2 | **Reuse** | Official, Apache-2.0, Streamable HTTP, serves 2025-era clients, image content |
| SDK Host/Origin helpers | **Do not rely on them alone** | Hostname-only, ignore the port; plain `node:http` arms nothing |
| Exact Host + Origin check (legacy `security.ts`), loopback bind | **Reuse (ours)** | Blocks DNS rebinding, other local dev servers and objects |
| Claude Code over HTTP, user scope | **Use** | One command; works from any folder |
| Planning 04's 7 tools | **Keep**, with the fixes in §9 | Matches the convergence and the conflict contracts |
| Existing MCP servers (Paper, Pencil, Lunagraph, Twombly, tldraw, Excalidraw) | **Reject as servers; study** | Closed or domain-specific |
| chrome-devtools / Playwright MCP | **Reuse** (user-installed) | Deep interaction inside an object via its URL |
| Twombly `hook.mjs` + `asyncRewake` | **Reuse later** (N1 pins) | MIT; proven pattern; Windows untested |
| WebMCP | **Reject for v1** | In-page agents only; draft spec |
| Code-mode `execute` tool | **Reject** | The object files plus the agent's file tools already are code mode |
