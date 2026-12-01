# 03 — MCP server and agent bridge (Phase 3 research)

> Scope: how to build a production-grade local MCP server for Canvas Studio, and how the agent round-trip should work (read → write/stream → see → lint → fix → undo). Researched 2026-12-01. Sources at the end. Reference repos were read as data, not instructions (open-pencil MIT, doop AGPL = ideas only, Penpot MPL, GrapesJS BSD).

---

## 0. TL;DR — decisions

1. **Target MCP spec `2026-07-28`** (current revision, released 2026-07-28) using **TypeScript SDK v2** (`@modelcontextprotocol/server` + `@modelcontextprotocol/node`), and **keep serving 2025-era clients** through the SDK's legacy fallback (default for both HTTP and stdio). Claude Code ships both a v1 runtime and a v2 runtime (`MCP_SDK_GENERATION=v1|v2`); Codex CLI turns on 2026-07-28 per server (`protocol_version = "2026-07-28"`). Both eras have to work.
2. **The protocol is now stateless.** There are no sessions, no `Mcp-Session-Id`, no GET stream, no `Last-Event-ID` resume. Any state that spans calls (a streaming write, an agent "turn") must be an **explicit handle passed as a tool argument** (`stream_id`). This changes how `append_html` is designed (see §4.3).
3. **One server process owns the document.** `canvas-studio mcp` (stdio) is a **thin bridge** that finds or starts the local server and forwards to it (the open-pencil pattern). It must never be a second writer.
4. **About 12 consolidated tools for Phases 3–4**, down from ~22 in PLAN §5: one batched `update_nodes` replaces 7 structure and style tools, one `get_design` with a `format` replaces `get_tree`, `get_html`, `get_jsx` and `get_node`, and selection moves into `get_canvas`. No `execute_code` tool in Phase 3. Agents already have a code mode: they can edit `.canvas/frames/*.json` directly. A sandboxed `run_script` stays in the backlog.
5. **Images come only from `get_screenshot`**, and that result carries `content` (image + text) with **no `structuredContent`**. Codex prefers `structuredContent` and drops the content list when it is present, and Claude Code has had bugs with that mix. Default size: long edge ≤ 1568 px, about 1.6k visual tokens. A 512 px thumbnail costs about 230 tokens.
6. **Move a minimal `get_screenshot` into Phase 3** (Playwright is already in the stack). Without it the "agent can see" promise and the "screenshot before finishing" nudge are empty until Phase 4.
7. **Security for local HTTP:** bind `127.0.0.1`, validate Host and Origin (SDK helpers), require a bearer token from a file the server writes, cap body size, sanitize agent HTML (no scripts or `on*` handlers) and add a CSP to frame documents. This matters because frames are **same-origin** iframes.

---

## 1. The current MCP spec (2026-07-28) and what clients support

### 1.1 What changed from 2025-11-25 (the revision most writing still assumes)

| Area | 2025-11-25 | **2026-07-28 (current)** | Impact on us |
|---|---|---|---|
| Handshake | `initialize` / `initialized` | **Removed.** Every request carries `_meta["io.modelcontextprotocol/protocolVersion" \| "clientCapabilities" \| "clientInfo"]`. New `server/discover` RPC (servers MUST implement it) | The SDK handles this. Read client identity per request for agent presence ("Claude" vs "Codex") |
| Sessions | `Mcp-Session-Id` | **Removed.** List endpoints must not vary per connection | Streams and turns need explicit handles |
| HTTP GET stream / resumability | GET SSE stream, `Last-Event-ID` | **Removed.** A broken stream loses the request, and the client re-issues it with a new id | Retried calls must be safe: idempotency keys and `seq` (§6) |
| Server→client requests (sampling, elicitation, roots) | Server sends JSON-RPC requests | **MRTR:** the server returns `resultType: "input_required"` with `inputRequests`, and the client retries with `inputResponses` | We don't need any of these. Skip |
| Change notifications | `resources/subscribe`, GET stream | `subscriptions/listen` (one long-lived POST stream) | Optional. Our tool list is static |
| Progress / log notifications | Any stream | Only on the **response SSE stream of the request they belong to** | Use progress for slow screenshots and multi-width renders |
| Logging, Sampling, Roots | Active | **Deprecated** (twelve-month window). `logging/setLevel` and `ping` removed | Log to **stderr** or a file, never via MCP logging |
| Tasks | Experimental core | Moved to the **`io.modelcontextprotocol/tasks` extension** (poll `tasks/get`) | Not needed: every tool finishes in < 30 s |
| HTTP headers | `MCP-Protocol-Version` | Also **required** `Mcp-Method` and `Mcp-Name`. Mismatch → `400` + `-32020 HeaderMismatch` | The SDK handles this |
| Lists | — | `ttlMs` + `cacheScope` required. **Deterministic tool order SHOULD** (helps the prompt cache) | Register tools in a fixed order |
| Schemas | Restricted | Any JSON Schema 2020-12 keywords. `structuredContent` can be any JSON value | — |
| Errors | — | `-32020..-32099` reserved for the spec. Resource-not-found → `-32602` | Use `isError` results (§3.6) |

**Still true (core):** tools, resources, prompts; `structuredContent` + `outputSchema`; content blocks `text | image | audio | resource_link | resource`; tool annotations; cancellation (stdio: `notifications/cancelled`; HTTP: **closing the response stream is the cancel**); pagination via `cursor`; server `instructions`.

**Annotations** are hints only (clients MUST treat them as untrusted unless the server is trusted). The fields are `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`. Per the spec schema, the defaults when omitted are pessimistic (destructive = true, open world = true), so **set all four explicitly on every tool.**

**Stateful tools (non-normative spec guidance):** "return an explicit handle from a creation tool and accept that handle as an argument", put the lifetime in the description, and return a tool execution error that says so on an expired handle. This is exactly the shape `append_html` needs.

### 1.2 What Claude Code actually does (code.claude.com/docs/en/mcp, current)

| Behaviour | Value | Design consequence |
|---|---|---|
| Runtimes | v1 = SDK 1.x (initialize era). v2 = SDK 2.0 + 2026-07-28. `MCP_SDK_GENERATION`, `MCP_PROTOCOL_NEGOTIATION=auto\|legacy` | Serve both eras |
| Tool search | **On by default**: only tool names + server instructions load at start. Tools are fetched on demand | Server `instructions` must say *when* to search for our tools. Optionally `_meta["anthropic/alwaysLoad"]: true` on 4–5 core tools |
| Description limits | Server instructions and upfront tool descriptions: **4,096 chars**. Deferred tool descriptions: **16,384** (search matches only within the first 4,096) | Put keywords and the critical rule in the first lines |
| Output limits | Warning at 10k tokens. Default max **25,000 tokens** (`MAX_MCP_OUTPUT_TOKENS`). Text results **> 50,000 chars** are saved to a file and replaced by a path. `_meta["anthropic/maxResultSizeChars"]` raises this per tool (ceiling 500k) | Default `get_design` budget ≈ 20k chars. Set `maxResultSizeChars: 120000` on `get_design` for explicit big reads |
| Errors | `isError` text > ~11k chars is cut to its first and last 5k | Keep errors short. Put fresh HTML in errors only under a budget |
| Images | PNG/JPEG/GIF/WebP shown inline (may be downscaled). The original is saved to `tool-results/` and the path is given to Claude | Inline images are fine. The full-res file is free for Claude |
| HTTP response size | Fails above **16 MiB** per response/event | Cap screenshots well below this |
| Annotations used | `readOnlyHint` → **runs in parallel** with other read-only calls. `readOnlyHint`/`idempotentHint` → **auto-retried once on reconnect** | Set them accurately. Make `append_html` truly idempotent via `seq` |
| `_meta["anthropic/requiresUserInteraction"]` | Forces a prompt on every call | Don't use (it kills flow) |
| Timeouts | `MCP_TIMEOUT` (startup), per-server `timeout` ms, tool idle 30 min stdio / 5 min HTTP, calls **auto-backgrounded after 2 min** | Keep every tool < 30 s |
| Schema rules | Top-level property names 1–64 chars `[A-Za-z0-9_.-]`. **No root-level `anyOf/oneOf/allOf`** (it gets flattened). Full tool name ≤ 128 | Put unions inside properties (`target: {frame_id}\|{new_frame}`) |
| Per-call meta | Sends `_meta["claudecode/toolUseId"]` (Codex sends `callId`, per open-pencil `registration.ts`) | Log it in the activity feed |
| Elicitation | Supported (form + url) | Not needed |
| Resources | `@server:uri` mentions | Optional nice-to-have (§7.4) |

### 1.3 What Codex CLI does (official docs + source)

- **Transports:** stdio and Streamable HTTP (no legacy SSE). Config is in `~/.codex/config.toml` or a trusted project's `.codex/config.toml` (§7.2).
- **Defaults:** `startup_timeout_sec = 10`, **`tool_timeout_sec = 60`**. Per-tool `output_token_limit`. `enabled_tools`/`disabled_tools`. Approval modes `auto|prompt|writes|approve`.
- **Server instructions:** Codex reads `instructions` and advises keeping **the first 512 characters self-contained**.
- **2026-07-28:** opt-in per server with `protocol_version = "2026-07-28"` (since v0.147, per a third-party write-up; verify against the Codex changelog). The default stays initialize-era, so our server must accept it.
- **Result conversion (codex-protocol source):** if `structuredContent` is present and not null, Codex **serializes only `structuredContent`** as the tool output and **ignores `content`, images included**. Image blocks become `input_image` data URLs. Any `resource`/`resource_link`/audio block makes it drop the multimodal list. This was read from codex-protocol 0.63; later releases may differ, but design defensively:
  - **Rule A:** a tool that returns an image must not return `structuredContent`.
  - **Rule B:** a tool that returns `structuredContent` must make it **self-sufficient** (hints, warnings and next steps go inside it, not only in the text).
  - **Rule C:** don't put `resource_link` or embedded `resource` next to images. Give a file path in text instead.

### 1.4 Feature adoption matrix for Canvas Studio

| Feature | Use? | Why |
|---|---|---|
| Tools | **Yes** (the core) | |
| `structuredContent` + `outputSchema` | **Yes, for non-image tools**, with the same JSON as a text block (spec SHOULD) | Typed for tests and evals. Codex reads it |
| Image content | **Yes, `get_screenshot` only** | §5 |
| Tool annotations | **Yes, all four on every tool** | Parallel reads and safe retries in Claude Code |
| Server `instructions` | **Yes**, ≤ 1,500 chars, first 512 self-contained | Drives tool search (Claude Code) and Codex |
| Progress notifications | **Yes**, when the client sent a `progressToken` (multi-width screenshot, big commit) | Cheap. Harmless if ignored |
| Cancellation | **Yes**: honour `AbortSignal` in handlers (render jobs, parse) | |
| Pagination (`tools/list`) | No (12 tools) | |
| Resources | **Optional (Phase 4+)**: `canvas://frame/{id}.png` and `.html` for human `@`-mentions | Not on the agent's critical path |
| Prompts | **No**: use a Skill instead (§7.3) | Prompts become slash commands, which skills already cover |
| Elicitation / sampling / roots / logging | **No** | Deprecated or unnecessary |
| Tasks extension | **No** | Ops are short |
| `subscriptions/listen`, `listChanged` | No (static tool list). Declare `listChanged: false` | |
| MCP Apps extension | Backlog idea only (interactive canvas inside Claude Desktop) | Out of scope |

---

## 2. Security for a localhost MCP server

The spec's own Streamable HTTP security section: servers **MUST validate `Origin`** (an invalid present Origin → **403**), **SHOULD bind 127.0.0.1**, and **SHOULD authenticate all connections**, "Without these protections, attackers could use DNS rebinding to interact with local MCP servers from remote websites."

### 2.1 Recommended posture

| Control | Spec |
|---|---|
| Bind | `127.0.0.1` only (never `0.0.0.0`). Port: fixed default (for example `7438`) with fallback, recorded in a discovery file |
| Host check | `localhostHostValidation()` from `@modelcontextprotocol/node` (allows `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>`). Reject other `Host` values with 403 (defeats DNS rebinding) |
| Origin check | `localhostOriginValidation()`. A **missing** Origin is OK (CLI clients don't send one). A **present** Origin must be the editor's own origin. Apply the same check to the editor WebSocket upgrade |
| Auth token | 32 random bytes (base64url) generated on first run, stored in `~/.canvas-studio/token` (user-only ACL on Windows via `icacls`, `0600` elsewhere). Required as `Authorization: Bearer` on `/mcp` and on the WS handshake. Compare with `crypto.timingSafeEqual`. The editor gets it injected into the served HTML. Stdio needs none (the client spawned the process, and the bridge reads the token file) |
| Discovery file | `~/.canvas-studio/server.json` = `{ pid, port, version, startedAt }` (no token inside) |
| Body limits | 4 MB per HTTP request. Per-field limits in §4.8. Reject with a clear `isError` naming the limit and the alternative (stream it) |
| Rate / concurrency | One mutating op at a time per frame (queue). Reads are concurrent |
| stdio hygiene | **stdout carries only newline-delimited JSON-RPC.** Route `console.log` to stderr at the very top of the entry (`console.log = console.error`). Log to `~/.canvas-studio/logs/*.log`. Never print banners. Handle `EPIPE` and stdin close → exit |
| Paths | Asset tools take paths **only inside the project folder** (resolve + `startsWith(root)`), like open-pencil `resolveSafePath` |
| Agent HTML | Sanitize (§8.5), plus a CSP `<meta>` in every frame document: `script-src 'nonce-<runtime>'` |

Why sanitization is not optional: frames are **same-origin `srcdoc` iframes** (needed for the frame-runtime), so an agent-written `<script>` or `onerror=` would run with full access to the editor and its token. A stray script from an LLM is far more likely than an attack, but the effect is the same.

---

## 3. Tool design principles (Anthropic guidance applied)

From "Writing effective tools for agents" (Anthropic Engineering):

1. **Fewer, workflow-shaped tools.** "More tools don't always lead to better outcomes." Consolidate multi-step operations and avoid overlap.
2. **Namespacing.** Claude Code already prefixes `mcp__canvas__`, and Codex prefixes by server, so short verb_noun names are enough. Keep one stable naming scheme.
3. **Return meaningful context.** Use names over UUIDs. Keep the IDs needed for follow-up calls. Offer a `response_format`-style verbosity switch ("concise used about one-third of the tokens").
4. **Token efficiency.** Use pagination, filtering and truncation with sensible defaults, and when truncating, "steer agents with helpful instructions".
5. **Actionable errors**, not codes or tracebacks.
6. **Descriptions are prompts.** Write them for a new teammate. Use unambiguous parameter names (`frame_id`, not `frame`). Use strict input models. Small description edits gave large gains.
7. **Evaluate**: realistic multi-call tasks, programmatic loops, and tracking accuracy, tool calls, tokens, errors and runtime (§6.5).

### 3.1 How many tools?

Claude Code's tool search defers definitions, so raw count matters less for context. **Selection accuracy** still drops with overlap. Our target is **≈12 tools in Phases 3–4 and ≤ 20 by Phase 8**. Paper has about 22, doop exposes about 55 (it needs its huge `INSTRUCTIONS` block plus `get_guide` to steer), and open-pencil exposes about 115.

### 3.2 Code execution: single `execute_code` vs many tools

- **Penpot** exposes `execute_code` (JS in the plugin context, a persistent `storage` object) plus `high_level_overview` and `penpot_api_info` docs tools. It is powerful, but the agent must learn a large API, and every mistake is a runtime exception.
- **Anthropic, "Code execution with MCP":** presenting tools as code APIs cut one workflow from 150k to 2k tokens (98.7%) by filtering data in the sandbox. The cost is "secure sandboxing, resource limits, and monitoring".

**For a canvas:** the agent's main output is *markup* (HTML/JSX), which is already a dense, well-known DSL. Code mode shines for bulk transforms ("rename 300 layers", "replace every #1a1a1a with token `fg`"), which are rare.

**Hybrid recommendation:**
- Phase 3: no code tool. `update_nodes` takes **batched ops** (up to 200), which covers most bulk edits. The agent can also edit `.canvas/frames/*.json` with its own file tools (the server validates and applies the diff as ops). That *is* code mode, with the agent's own sandbox.
- Backlog: `run_script({ code })` executing in **QuickJS-wasm** (`quickjs-emscripten`; not `node:vm`, which is not a sandbox) with a tiny typed API (`doc.find(selector)`, `doc.update(id, patch)`, `doc.tokens`). Limits: 5 s, 64 MB. It returns the ops it produced as one undo step. Ship it only if evals show agents struggling with bulk edits.

### 3.3 Server `instructions` (draft, ~1,300 chars; first 512 self-contained)

```
Canvas Studio: a local design canvas. Frames are real HTML/CSS. Use these tools whenever the user asks to design, mock up, lay out, restyle, or screenshot UI on "the canvas".
Loop: get_canvas → create_frame (or pick a frame) → write_html or append_html (stream one section per call) → get_screenshot → lint → fix with edit_html/update_nodes → repeat until lint has 0 errors.
ALWAYS screenshot and lint before you say you are done.

Rules:
- Keep every data-id attribute on elements you keep; never invent data-ids; new elements get none.
- Prefer flex/grid (auto-layout) over absolute positioning. Use tokens: var(--color-*), var(--space-*), text-* classes from get_tokens.
- Inline styles or Tailwind classes only; no <script>, no event handlers, no external CSS.
- Small changes: edit_html (exact, unique old_str) or update_nodes. Never rewrite a whole frame to change one thing.
- If a write is rejected for a conflict, the human edited those nodes: re-read with get_design and redo your change on top.
- get_guide(topic) has deeper guidance: "html", "layout", "typography", "tokens", "review".
```

### 3.4 Description style for each tool

The first sentence says *what and when*, the next lines give constraints, then one short example. Keep each under about 1,200 chars (always under the 4,096 upfront limit). Put search keywords early (Claude Code tool search reads only the first 4,096 chars).

### 3.5 Input schema conventions (from open-pencil `core/tools/schema.ts`, MIT)

- **Strict objects** (`v.strictObject`), so a misspelled argument fails loudly instead of being dropped.
- **Accept numeric strings for numbers** (`toolNumber`: union of number | numeric string → `Number`). LLMs often send `"24"`. Advertise only `number` in JSON Schema.
- **Compact JSON Schema:** drop `$schema`, `additionalProperties:false` and empty `required` from the advertised schema. Validate against the full schema.
- One `ToolDef { name, description, input, output?, annotations, execute }` is the source for MCP, the editor's command palette and tests (open-pencil `defineTool` and `registerTools`).
- SDK v2 accepts any **Standard Schema** library, so Valibot works directly. open-pencil already runs `@modelcontextprotocol/server` v2 with Valibot (`StandardSchemaWithJSON`, `@valibot/to-json-schema`).

### 3.6 Error contract

Validation, conflict, not-found and limit failures are **tool execution errors** (`isError: true`) so the model can self-correct. The spec says clients SHOULD pass these to the model. Protocol errors are only for unknown tools or malformed JSON-RPC.

Shape (text JSON, plus `structuredContent` with the same object):

```json
{ "error": "conflict", "message": "Nodes h3k9 and p2x1 were edited by the human since rev 41.",
  "fix": "Re-read with get_design({frame_id:'f1', ids:['h3k9','p2x1']}) and re-apply your change.",
  "current_rev": 44, "details": { ... } }
```

Every error has `error` (a stable code), `message` (one sentence) and `fix` (the next call to make). Keep it under 3k chars, because Claude Code middle-truncates errors above ~11k.

---

## 4. The tool set: precise spec (Phases 3–4)

Shared types:
- `NodeId` = short base36 id, 6 chars (`"h3k9a2"`), stamped as `data-id`. Short, stable ids cut hallucinated or truncated ids.
- `Target` = `{ frame_id }` | `{ node_id }`.
- `Rev` = per-frame monotonic integer. The document-level rev is the max.
- Every **mutating** result (`MutationResult`):

```ts
{ ok: true, frame_id, rev, undo_step: "s_8f2",          // id usable by history tools
  changed: { created: number, updated: number, deleted: number },
  roots: [{ id, name, type }],                         // top-level nodes created/replaced (≤20)
  id_map?: Record<string,string>,                       // only when agent-provided temp ids were remapped
  warnings: string[],                                   // repairs, dropped CSS, sanitization
  lint?: { errors: n, warnings: n, top: Finding[≤3] },  // static rules (Phase 3), measured (Phase 4)
  review: "not_viewed" | "viewed",                      // has the agent screenshotted since this rev?
  next?: string }                                       // one-line nudge
```

### 4.1 Tool table

| # | Tool | Replaces (PLAN §5) | Annotations (RO / Destr / Idem / Open) | Phase |
|---|---|---|---|---|
| 1 | `get_guide` | same | T / F / T / F | 3 |
| 2 | `get_canvas` | get_canvas, get_selection | T / F / T / F | 3 |
| 3 | `get_design` | get_tree, get_html, get_jsx, get_node | T / F / T / F | 3 |
| 4 | `create_frame` | same (+ optional initial html) | F / F / F / F | 3 |
| 5 | `write_html` | write_html | F / **T** / F / F | 3 |
| 6 | `append_html` | append_html (streaming) | F / **T** / **T** (seq-deduped) / F | 3 |
| 7 | `edit_html` | edit_html (batched) | F / **T** / F / F | 3 |
| 8 | `update_nodes` | update_styles, set_text, move/duplicate/delete/rename_nodes, update_frame | F / **T** / F / F | 3 |
| 9 | `history` | undo, redo, undo_turn | F / **T** / F / F | 3 |
| 10 | `get_screenshot` | get_screenshot (+ diff via `compare_to`) | T / F / T / F | **3 (min)** / 4 (full) |
| 11 | `lint` | lint, lint_fix (`fix:true`) | F (with fix) / F / T / F → split if evals show misuse | 4 |
| 12 | `get_tokens` / `set_tokens` | same | T… / F… | 4 |

`diff_screenshot` and `compare_to_reference` become options of `get_screenshot` (`compare_to: {rev} | {image_path}`), which is one fewer tool to pick from. Phase 5+ adds `components` (list/create/instance/set_props as one `action` tool or 2–3 tools), Phase 6 `export`, Phase 8 `vector` and `search_icons`.

### 4.2 Read tools

**`get_canvas({ page_id? })`** → `{ project, pages:[{id,name}], page_id, frames:[{id,name,x,y,w,h,rev,nodes,lint_errors,review}], selection:{frame_id, ids:[...], names:[...]}, human_editing:[ids] }`. Frames are capped at 200 per page, sorted by position, and the result says `truncated` if more exist.

**`get_design({ frame_id? , ids?, format, depth?, expand?, max_chars? })`**
- `format`: `"outline"` (default) | `"html"` | `"jsx"` | `"props"`.
  - `outline`: one line per node, `h3k9 frame "Hero" row gap16 pad24 fill(1440×hug)`, indented. About 15 tokens per node. Good for orientation and for picking ids.
  - `html` / `jsx`: **canonical serialization** with `data-id` on every element (§4.6).
  - `props`: full JSON props of the `ids` (max 50 nodes). This replaces `get_node`.
- **Budgeted compaction:** `max_chars` default **20,000** (about 5k tokens, under Claude Code's 50k-char spill threshold), hard max 120,000 (with `_meta["anthropic/maxResultSizeChars"]: 120000`). Serialization is breadth-aware: when the budget would be exceeded, the deepest or largest subtrees collapse to a placeholder element
  `<div data-id="k2p9" data-collapsed="14 nodes, 3.2k chars"></div>`
  and long text, `src` data and SVG `d` are elided as `…[+812 chars]`. The result includes `{ truncated: true, collapsed: ["k2p9", ...], hint: "Call get_design with expand:['k2p9'] or ids:['k2p9'] to read these subtrees." }`.
- `depth` (default unlimited within budget) and `expand` (ids to force-expand) let the agent zoom in.
- Output: `{ frame_id, rev, format, text, truncated, collapsed[], hint? }` with `text` as the payload.

### 4.3 Writing and streaming

**`create_frame({ name, width, height?, x?, y?, page_id?, html? })`**: `height` omitted means hug. Without `x`/`y` the frame is placed to the right of the last frame with a 100 px gap. With `html`, it creates and writes in one call (consolidation). Returns a `MutationResult`.

**`write_html({ target, html, mode?, base_rev? })`**
- `mode`: `"replace_children"` (default for frames) | `"replace"` (the node itself) | `"append"` | `"prepend"` | `"before"` | `"after"`.
- `html` max 256 KB (larger → "use append_html"). JSX is accepted too: auto-detected when the content parses as a JSX expression, or set via `syntax: "jsx"`.
- **Id reconciliation:** elements carrying a `data-id` that exists in the target subtree **update that node in place** (ops: update/move). A `data-id` that is unknown or duplicated → new node (a warning lists them). Elements without an id → matched by type + name + sibling index against removed nodes (open-pencil matching), else created. This keeps component overrides, comments and token bindings alive across rewrites.
- Atomic: parse → sanitize → map CSS → diff → apply ops as **one undo step**. On parse failure, nothing is applied.

**`append_html` streaming protocol**

Why streaming is multi-call: an MCP tool call reaches the server only after the model has generated *all* of its arguments. Live building on canvas therefore means *several sequential calls*, each costing a model round trip, so aim for **3–8 chunks per page**, one section each.

| Call | Arguments | Server behaviour |
|---|---|---|
| start | `{ target, mode: "replace_children"\|"append", chunk, seq: 0 }` (no `stream_id`) | Creates stream `s_xxxx` (handle with 10-minute idle TTL, stated in the description), soft-locks the target, shows the agent-presence chip, parses and previews. Returns `{ stream_id, seq: 0, received_bytes, preview: {complete_elements, open_tags:["section","div"]} }` |
| chunk | `{ stream_id, chunk, seq: n }` | Appends **only if `seq == last+1`**. A duplicate `seq` returns the same response (idempotent retry). A gap returns `isError: "expected seq 3"` |
| done | `{ stream_id, chunk?, seq, done: true }` | Final parse with repair → sanitize → reconcile → **commit as one undo step**. Returns a `MutationResult` + `stream_id` + repairs |
| abort | `{ stream_id, abort: true }` | Discards the preview. Nothing touches the document |

- **Preview vs commit (from doop's idea):** preview nodes are *ghosts*. They are rendered by the frame-runtime from the healed partial parse, but are not in the document, the journal or undo. Only `done` creates ops. The editor shows completed elements solid and the still-open element faded.
- **Partial HTML repair:** re-parse the whole buffer each chunk with `parse5.parseFragment(buf, { sourceCodeLocationInfo: true })`. That takes under 1 ms for 50 KB, so incremental parsing isn't worth its complexity. An element is "complete" when its `sourceCodeLocation.endTag` exists (or it is void). parse5's HTML5 algorithm auto-closes open elements at EOF, so the healed tree is always valid. Drop a trailing incomplete *tag* (`<div cla`) before parsing (a regex on the last `<` without a matching `>`).
- **Throttle** preview patches to about 150 ms (PLAN phase 7 already says this).
- **Limits:** chunk ≤ 64 KB, stream total ≤ 1 MB, ≤ 50 chunks.
- **Conflicts during a stream:** the target is soft-locked. Human edits *inside* the target are allowed but flagged. At `done`, if the human touched nodes the stream replaces, return a `conflict` error with the stream kept alive for 2 minutes, so the agent can `abort` or re-send `done` with `force: true` (which keeps the human-edited nodes and appends the new content).

### 4.4 `edit_html` (str_replace)

`edit_html({ frame_id, edits: [{ old_str, new_str, replace_all?: false }], format?: "html"|"jsx", base_rev? })`
- Operates on the **canonical serialization at the current rev** of the frame (the same text `get_design` returns with no collapse).
- **Batch** of up to 20 edits, applied sequentially to the text. All-or-nothing. **One undo step** (like Claude Code's MultiEdit).
- Rules, each with a specific error:
  1. `old_str` must occur **exactly once** (`not_found` / `ambiguous` with occurrence count and the 2 nearest line numbers). `replace_all: true` opts out.
  2. **Whitespace-tolerant fallback:** if the exact match fails, retry with runs of whitespace normalized. Accept only if that yields exactly one match. A warning says so.
  3. **Collapse markers** (`data-collapsed`, `…[+N chars]`) in `old_str` → error `elided_content` ("you copied a collapsed view; call get_design with expand").
  4. **Balanced tags:** `new_str` must open and close the same element structure as `old_str` (count opening and closing tags per name with a tokenizer pass). Otherwise `unbalanced` with the offending tag.
  5. Result must re-parse with no parse errors in the edited region.
  6. **Already-applied detection:** if `old_str` is absent but `new_str` is present exactly once and the last op by this client touched that region → return `ok` with `warnings:["edit already applied at rev N"]`. This makes Claude Code's reconnect-retry harmless.
- After the text edit, the server re-parses and **reconciles by data-id** (as in `write_html`), so only changed props become ops.

### 4.5 `update_nodes` (structured, batched)

`update_nodes({ ops: Op[≤200], base_rev? })`, where each op is one of:

```ts
{ op: "set", id, props?: Partial<NodeProps>, css?: Record<string,string|null>, text?: string }
{ op: "rename", id, name }
{ op: "move", id, parent_id, index? }        // reorder = move within same parent
{ op: "duplicate", id, parent_id?, index? }   // returns new ids in id_map
{ op: "delete", id }
{ op: "frame", id, x?, y?, width?, height?, fit_content?: boolean, page_id? }
```

- `props` uses the Figma-vocabulary schema (`layout.gap`, `width: {mode:'fill'}`, `fills`, …). `css` accepts raw CSS properties and maps them through the codec table. Unknown properties land in the `css` escape hatch, with a warning.
- Atomic (validated before apply) and **one undo step**. Errors cite `ops[i]`.
- `text` sets plain text. Rich runs come through `write_html`/`edit_html` (`<span>` styling) to avoid a second rich-text API.

### 4.6 Canonical serialization and `data-id` instructions

Determinism is what makes `edit_html` reliable. The same tree always gives byte-identical text:
- 2-space indent, one element per line, text nodes inline when short.
- Attribute order: `data-id`, `data-name` (only if it differs from the auto-name), `class`, `style`, then the rest alphabetical.
- `style` properties in codec-table order, values normalized (`#RRGGBB`/`rgb()` as stored, px lengths as `16px`).
- Token-bound values print as `var(--token)`.

**Agent rules (in the guide and the descriptions):** keep `data-id` on every element you keep or move. Never invent or edit ids. Omit `data-id` on new elements. When duplicating, drop the id from the copy. `data-name="Hero"` sets the layer name.

### 4.7 Conflicts (`base_rev`)

- `base_rev` is optional on every mutating tool. If given, the server checks **per node**: for each node the write touches, has any op by *another author* changed it since `base_rev`? If not → apply (non-overlapping concurrent edits merge naturally). If yes → `isError`:

```json
{ "error":"conflict", "current_rev":44,
  "changed":[{"id":"h3k9","by":"human","fields":["fills","text"]}],
  "fresh": "<section data-id=\"h3k9\" …>…</section>",   // ≤ 6k chars, the affected subtree(s)
  "fix":"Re-apply your change on top of 'fresh' (keep the human's edits), then retry without base_rev or with base_rev 44." }
```

- **Soft locks:** nodes the human is dragging or typing in (reported by the editor over WS) reject agent writes with `error:"locked"` and `retry_after_ms: 1500`.
- `edit_html` is naturally conflict-checked (`old_str` must match current text), so `base_rev` is rarely needed there.

### 4.8 Size limits (summary)

| Item | Limit |
|---|---|
| HTTP body | 4 MB |
| `write_html.html` | 256 KB |
| `append_html.chunk` / stream | 64 KB / 1 MB / 50 chunks |
| `edit_html.edits` | 20 edits, each `old_str` ≤ 16 KB |
| `update_nodes.ops` | 200 |
| Nodes created per call | 5,000. Tree depth 64 |
| `get_design` | default 20k chars, max 120k |
| `get_screenshot` | ≤ 4 images per call. Each ≤ 2576 px long edge. Total base64 ≤ 8 MB |
| Text field strings | 100k chars |

### 4.9 Undo / history

`history({ action: "undo"|"redo"|"undo_turn", steps?: 1, frame_id? })` → `{ rev, undone:[{step, author, summary}] }`.
- Each tool call = one step, `author: {kind:'agent', client:'claude-code'|'codex', call_id}`.
- **"Turn" without sessions:** the protocol has no session or turn id, so a turn = the maximal run of consecutive steps from the same client with no human step between them and no gap > 3 minutes. The activity feed shows turn boundaries. `undo_turn` refuses (and explains) if a human edited the same fields since, which is PLAN's selective-undo rule.

### 4.10 Lint and review in the results

Mutations return `lint` (counts + top 3 findings, ~150 tokens) and `review: "not_viewed"`. When `review` is `not_viewed`, `next` says: `"Call get_screenshot({frame_id}) and check spacing, hierarchy, contrast, overflow before finishing."` (doop's REVIEW_NUDGE pattern, reworded). This works for every client, Codex included, because it lives in the result rather than in client hooks.

---

## 5. Images: screenshots for agents

### 5.1 Cost model (Anthropic vision docs)

- Visual tokens = **⌈w/28⌉ × ⌈h/28⌉**.
- Tiers: **high-resolution (Claude 4.7 and later): max long edge 2,576 px, max 4,784 tokens. Standard: 1,568 px, 1,568 tokens.** Larger images are downscaled (aspect preserved), and API limits are 8000×8000 px and 10 MB per image.
- Heavy JPEG compression hurts text legibility (per the docs). Formats: PNG, JPEG, GIF, WebP.

| Screenshot | Visual tokens (formula) |
|---|---|
| Thumbnail 512×320 | 19×12 = **228** |
| 768×480 | 28×18 = **504** |
| Desktop frame 1440×900 @1× | 52×33 = **1,716** (standard tier rescales to ~1,568) |
| Tall landing page 1440×4000 | high-res → 927×2576 ≈ **3,128**. Standard → 564×1568 ≈ 1,176 (text barely legible) |

### 5.2 `get_screenshot` spec

`get_screenshot({ frame_id | node_id, detail?: "thumb"|"normal"|"high", widths?: number[≤3], crop?: {x,y,w,h}, scale?: 1|2|3, marks?: boolean, tiles?: boolean, compare_to?: { rev } | { image_path } })`

- `detail`: `thumb` (long edge ≤ 512) | **`normal` (default, long edge ≤ 1568 and ≤ ~1,600 tokens)** | `high` (≤ 2576, ≤ 4,784). The server resizes itself, so what we return is exactly what the model sees and the `marks` coordinates line up.
- Tall frames: when height/width > 2, `normal` returns a **scaled overview + a hint**: "use `crop` or `tiles:true` for legible detail". `tiles:true` returns ≤ 4 viewport-height tiles.
- `scale: 2` with `crop` = zoom into a node for detail (the plan's "2–3× for detail").
- `marks`: numbered labels drawn on elements, plus a text **element map** `[{mark, id, name, box}]`, capped at 60 entries and largest-first.
- `compare_to`: returns the diff overlay image + `{changed_ratio, changed_box}` (pixelmatch). This replaces `diff_screenshot` and `compare_to_reference`.
- **Format:** PNG by default (UI text, flat colours, small files at these sizes). `format:"jpeg"` (q≈85) only for photo-heavy frames. Never apply lossy compression twice.
- **Result shape (Codex-safe):** `content: [ {type:"image", ...}, {type:"text", text: JSON({frame_id, rev, size, est_tokens, element_map?, saved_path, lint?})} ]`, with **no `structuredContent` and no `resource_link`.** `saved_path` points to a full-res PNG in `.canvas/history/shots/` so agents with file tools can re-open it. Claude Code also keeps its own copy.
- Calling it sets `review: "viewed"` for that frame and rev.

### 5.3 Inline image vs resource link

Inline images are the only thing both clients reliably feed to the model. Resource links aren't followed automatically, and in Codex a non-text/image block demotes the whole list to JSON text. Use **file paths in text** for "full resolution available". Expose `canvas://frame/{id}.png` as a resource only for human `@`-mentions in Claude Code.

### 5.4 No auto-thumbnails on writes

PLAN Phase 4 says "auto-thumbnail returned after large writes". Recommendation: **don't attach images to mutation results.** It breaks Rule A, because mutations carry `structuredContent`. It also spends ~230–1,700 tokens per write, often on intermediate states, so the agent ends up paying for images it would skip. Use the `review:"not_viewed"` nudge instead, plus a `screenshot:"thumb"` opt-in on `append_html` `done` / `write_html`, in which case that one result omits `structuredContent`.

---

## 6. Reliability

### 6.1 Timeouts

- Codex kills tools at **60 s by default**, and Claude Code backgrounds calls after 2 minutes. Budget: reads < 1 s, writes < 3 s, screenshot < 10 s (warm Chromium pool), multi-width < 20 s.
- Internal deadline of 30 s → `isError: "timeout"` with a hint (for example "reduce widths").
- Render jobs honour `AbortSignal`. On HTTP, a closed response stream = cancel.

### 6.2 Idempotency and retries

- The 2026 spec has no stream resumption, so clients re-issue requests, and Claude Code auto-retries `readOnly`/`idempotent` tools once on reconnect.
- Reads are naturally idempotent. `append_html` is idempotent through `(stream_id, seq)`.
- Writes accept an optional `request_id` (client-chosen string). The server caches `(request_id → result)` for 10 minutes and returns the cached result on a repeat. Also mark `edit_html` already-applied detection (§4.4).
- Keep `idempotentHint:false` on writes, because the hint applies to all calls of the tool.

### 6.3 Concurrency (agent + human, two agents)

- Single writer: the server, with an op queue **per frame** (FIFO). Ops from WS (human) and MCP (agents) interleave at op granularity.
- Per-node rev stamps enable the `base_rev` check (§4.7).
- Two agents (Claude + Codex) on the same frame work, with presence chips per client, and they conflict only on overlapping nodes.

### 6.4 Versioning the tool surface

- `serverInfo.version` = semver. Tool names are stable. Breaking input changes → a new optional field, never a renamed field.
- `get_guide` returns `tool_surface: "2026.12"` so skills and evals can assert compatibility.
- Keep tool order deterministic (spec SHOULD, and it helps the prompt cache).

### 6.5 Testing and evals

1. **Unit:** each `ToolDef.execute` against an in-memory store (no MCP).
2. **Protocol:** SDK v2 client (`@modelcontextprotocol/client`) in Vitest over **both** stdio and HTTP, and **both eras** (send a legacy `initialize`, then a modern `_meta` request). Assert `tools/list` snapshot (names, annotations, schema size), `server/discover`, Host/Origin/token rejection (403/401).
3. **MCP Inspector:** `npx @modelcontextprotocol/inspector` (2.x supports 2026-07-28) for manual pokes. Its CLI mode can script smoke tests.
4. **Agent e2e (PLAN §9):** scripted sessions → assert document state.
5. **Agent evals (Anthropic method):** about 20 realistic tasks with verifiable outcomes, for example:
   - "Build a 3-tier pricing section at 1440 wide using tokens" → frame exists, 3 cards, 0 lint errors, all colours token-bound.
   - "Change the CTA to say X and make it full-width" → only those nodes changed.
   - "The human moved the logo; now restyle the nav" → no clobbering.

   Run them with `claude -p --mcp-config eval.mcp.json --output-format stream-json` and `codex exec --json`. Collect **success, tool calls, input/output tokens, isError count, wall time**. Also check whether the agent screenshotted before finishing. Keep a held-out task set. Feed transcripts back to Claude to refine descriptions ("agent-optimized tools outperformed expert-written ones"). Claude Code also has `claude plugin eval` for plugin-bundled eval suites.

---

## 7. Integration

### 7.1 Claude Code

```bash
# stdio (recommended default: auto-starts/attaches to the local server)
claude mcp add canvas --scope user -- npx -y canvas-studio mcp
# or, while developing in the monorepo
claude mcp add canvas -- node C:/path/canvas-studio/apps/server/dist/cli.js mcp

# HTTP (server already running, e.g. editor open)
claude mcp add --transport http canvas http://127.0.0.1:7438/mcp \
  --header "Authorization: Bearer ${CANVAS_STUDIO_TOKEN}"
```

Project-scoped `.mcp.json` (committed into a design project; `${VAR:-default}` expansion is supported):

```json
{ "mcpServers": {
    "canvas": { "type": "stdio", "command": "npx", "args": ["-y", "canvas-studio", "mcp", "--project", "${CLAUDE_PROJECT_DIR:-.}"] }
} }
```

Scopes: `local` (default, `~/.claude.json`), `project` (`.mcp.json`), `user`. Optional per-server `"timeout": 60000`. A `canvas-studio setup claude` command can print or run these.

### 7.2 Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.canvas]
command = "npx"
args = ["-y", "canvas-studio", "mcp"]
startup_timeout_sec = 20      # Chromium warm-up can exceed the 10 s default
tool_timeout_sec = 60
# protocol_version = "2026-07-28"   # opt-in on recent Codex; omit for initialize-era

# HTTP alternative
[mcp_servers.canvas_http]
url = "http://127.0.0.1:7438/mcp"
bearer_token_env_var = "CANVAS_STUDIO_TOKEN"
```

CLI forms: `codex mcp add canvas -- npx -y canvas-studio mcp`; `codex mcp add canvas --url http://127.0.0.1:7438/mcp`. Skills for Codex live in `.agents/skills/<name>/SKILL.md` (repo) or the user skills dir, and Codex reads `SKILL.md` lazily.

### 7.3 Claude Code plugin + skill

```
integrations/claude-plugin/
  .claude-plugin/plugin.json      { "name": "canvas-studio", "version": "0.1.0", "description": "...", "author": {"name": "..."} }
  .mcp.json                       { "mcpServers": { "canvas": { "command": "npx", "args": ["-y","canvas-studio","mcp"] } } }
  skills/canvas-design/SKILL.md   frontmatter: name, description ("Use when designing UI on the Canvas Studio canvas…")
  hooks/hooks.json                optional Stop hook (below)
```

- Plugin tools are named `mcp__plugin_canvas-studio_canvas__<tool>`. Paths can use `${CLAUDE_PLUGIN_ROOT}`. Validate with `claude plugin validate`. Note that plugin names must not start with `claude-`.
- **SKILL.md content:** the design loop, the HTML dialect (flex/grid, tokens, `data-id` rules), quality checkpoints (fit, spacing scale, hierarchy, contrast, alignment, realistic copy), and the closing ritual: *get_screenshot (normal) → lint → fix → screenshot again*. Keep the body under about 300 lines, with deeper topics in `references/` and `get_guide`. Ship the same SKILL.md for Codex under `.agents/skills/canvas-design/`.
- **Enforcing "screenshot and lint before finishing":** three layers:
  1. Server `instructions` + per-result `review:"not_viewed"` nudges (all clients).
  2. Skill text.
  3. Claude Code only: a plugin **Stop hook** that calls `GET http://127.0.0.1:<port>/api/review-status` and blocks stopping (exit code 2 with a reason) when any frame this session's client wrote has `review:"not_viewed"` or lint errors > 0. Keep it a soft block (allow a second stop) so it can't loop forever.

### 7.4 Optional resources

`canvas://frame/{id}.html` and `canvas://frame/{id}.png` (templates). These let the human type `@canvas:frame/...` in Claude Code to pull a frame into context. Low priority.

---

## 8. Codec: agent HTML/JSX → node tree

### 8.1 HTML parser: parse5 (keep)

| | parse5 | htmlparser2 |
|---|---|---|
| Spec compliance | Full WHATWG tree construction (implicit `tbody`, `p` auto-close, EOF auto-close) | Forgiving but not spec tree building |
| Speed | Slower (roughly 2–4× in community benchmarks) | Fastest JS parser |
| Location info | `sourceCodeLocationInfo` (start/end tags) | Indices only |

Agent HTML is small (≤ 256 KB), so parse5 takes a few ms. **Spec compliance matters** because the tree we store must equal what Chromium renders, and EOF auto-close is the streaming "healer". End-tag locations give "element complete" detection for previews. Keep parse5. Use `parse5-htmlparser2-tree-adapter` only if `css-select` is needed (§8.3).

### 8.2 JSX parser

| | @babel/parser | oxc-parser | sucrase |
|---|---|---|---|
| AST | Babel AST, very robust error recovery (`errorRecovery:true`) | ESTree/TS-ESTree, Rust (napi + wasm) | Transformer only, no usable AST |
| Speed | Baseline | Roughly 3–5× faster (oxc benchmarks) | n/a |
| Deploy | Pure JS (editor + server + Electron, no native) | Native binary per platform (wasm fallback) | — |

**Recommendation: `@babel/parser`** (as in PLAN). JSX inputs are small, it runs in the browser too (paste JSX into the editor), and it has no native-binary friction for the Electron phase. Revisit oxc only if profiling shows parse time matters. The JSX subset accepted: one root expression; `className`, `style={{…}}` object literals, string/number literals; `{"text"}`; `.map()` and conditionals → **reject with a helpful error** ("static JSX only; expand lists"). `<cs-instance>`/component tags in Phase 5.

### 8.3 CSS → node props

- **Inline `style`:** parse declarations with **css-tree** (pure JS, browser-safe, value-level AST and `lexer.matchProperty` validation) → codec mapping table → props. Anything unmapped → `css` escape hatch (warning lists them).
- **lightningcss** is faster and gives typed values, but it is native (wasm build exists) and normalizes or minifies. Use it in the *export* path (minify) if needed, not for parsing intent.
- **`<style>` blocks from agents:** support a safe subset by **inlining** rules with simple selectors (`.class`, `tag`, `#id`, descendant/child) in specificity order (match with `css-select` on the parse5 tree, juice-style). Rules with pseudo-classes, `@media` and keyframes → frame-level `css` escape hatch, kept verbatim (with a warning). The guide says "prefer inline styles or Tailwind classes".
- **Computed-style fallback:** never use Chromium computed styles as the *source* (they lose intent like hug/fill/%), but use them in lint to catch mapping drift.

### 8.4 Tailwind classes written by agents

Agents write Tailwind fluently, and it maps neatly to props. Resolve classes **at parse time** with the Tailwind v4 compiler:

1. At project load, `compile(css)` from `tailwindcss` (or `@tailwindcss/node`) with `@import "tailwindcss"` + an `@theme` generated **from `tokens.json`**. Cache the compiler.
2. Per write: collect class candidates → `build(candidates)` → CSS text → parse rules `.cls { decls }` with css-tree.
3. Resolve `var(--…)` and `calc()` against the theme map (a tiny evaluator: v4 emits `calc(var(--spacing) * 4)`). **When a value comes from a theme variable that is a project token, set `tokenBindings` automatically**: `bg-primary` → fill bound to token `primary`. That is free design-system adherence, and lint will love it.
4. Variants (`hover:`, `md:`, `dark:`) → keep in the `css` escape hatch as raw rules (or drop with a warning in v1). State/responsive design is out of the node model for now.
5. Export (Phase 6) regenerates Tailwind from props, so classes don't need to be preserved verbatim.

Verify the exact `compile()`/`build()` signatures against the installed v4.x typings. Third-party docs disagree on `@tailwindcss/node`'s variant.

### 8.5 Sanitization (before mapping)

Allowlist approach on the parse5 tree:
- **Drop elements:** `script`, `iframe`, `object`, `embed`, `base`, `meta`, `link` (except preconnect, which is also dropped in v1), `form` actions, `noscript`, `template`, plus `<style>` once its rules are processed (§8.3).
- **Drop attributes:** all `on*`, `srcdoc`, `formaction`, `javascript:`/`vbscript:` URLs, and `data:` URLs except `image/*` (size-capped at 512 KB, else ask to use an asset path).
- **CSS:** strip `expression(`, `-moz-binding`, `behavior`, and `url(javascript:`. External `url()` is allowed (http/https) with a warning. Prefer `.canvas/assets/`.
- **SVG:** allow the presentation subset (Phase 8 brings svgo). Strip `<script>` and `<foreignObject>`.
- Report every removal in `warnings` so the agent learns ("removed onclick on h3k9: interactions are not supported").
- Defence in depth: frame `srcdoc` documents get a CSP meta `default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline' 'self'; font-src 'self' data:; script-src 'nonce-RUNTIME'`.

---

## 9. Architecture notes for `packages/mcp`

```
packages/mcp/
  tools/*.ts          defineTool({ name, description, input: v.strictObject, output?, annotations, execute(ctx, args) })
  registry.ts         ordered list (deterministic)
  server.ts           createMcpHandler(() => { const s = new McpServer(info, { instructions }); register(s); return s })
  http.ts             node:http on 127.0.0.1 + localhostHostValidation + localhostOriginValidation + bearer check + body limit
  stdio-bridge.ts     `canvas-studio mcp`: read ~/.canvas-studio/server.json → spawn server detached if absent →
                      serveStdio(factory whose handlers proxy each tools/call over HTTP to the owner process)
  result.ts           ok()/fail()/mutation() builders enforcing Rules A–C and size caps
```

- **Stdio as a bridge:** stdio servers are spawned *per client session*, but the document must have exactly one writer. The stdio process either proxies to the running server (preferred; open-pencil `stdio/bridge.ts` does this over HTTP/unix socket with a 35 s deadline) or, if none is running, starts one detached and then proxies. If the server can't start, return a clear error: *"STOP and tell the user …"* (open-pencil's `APP_NOT_CONNECTED_MESSAGE` pattern).
- SDK v2 `createMcpHandler` runs the factory **per request** (stateless). Keep the store, render pool and stream registry at module scope and close over them.
- Legacy clients: the defaults (`legacy:'stateless'` on HTTP, `'serve'` on stdio) are right. Don't set `'reject'`, because a Cursor report shows that modern-only servers lock out initialize-era clients.

---

## 10. Recommended changes to PLAN.md

1. **§1 Tech stack, MCP row:** "`@modelcontextprotocol/server` + `@modelcontextprotocol/node` (SDK v2, spec 2026-07-28, legacy-client fallback on)". Valibot via Standard Schema.
2. **§4 Phase 3:**
   - `append_html` uses an explicit `stream_id` + `seq` (the spec has no sessions). Preview = ghost nodes, commit on `done`, 10-minute TTL, `abort`.
   - `edit_html` takes a **batch** of edits, uses canonical serialization, a whitespace-tolerant fallback, refuses collapsed markers, and detects already-applied edits.
   - Add **`stdio` = bridge to the single server process** (discovery file + auto-start).
   - Add **security items**: Host/Origin validation, token file, body limits, HTML sanitization + frame CSP.
   - **Pull a minimal `get_screenshot` (normal/thumb, crop) into Phase 3.** Leave marks, widths, diff and lint measurement in Phase 4.
   - Add an **agent eval harness** (about 20 tasks, `claude -p` + `codex exec`, metrics) as a Phase 3 exit criterion.
   - Plugin: `integrations/claude-plugin` (MCP config + `canvas-design` skill + optional Stop hook). The same SKILL.md for Codex in `.agents/skills/`.
3. **§4 Phase 4:** drop "Auto-thumbnail returned after large writes" in favour of a `review:"not_viewed"` nudge + opt-in `screenshot:"thumb"`. `diff_screenshot`/`compare_to_reference` become `get_screenshot({compare_to})`. `lint_fix` becomes `lint({fix:true})` unless evals say otherwise.
4. **§5 tool table:** collapse to **about 12 tools**: `get_guide, get_canvas (incl. selection), get_design (outline|html|jsx|props), create_frame (optional html), write_html, append_html, edit_html, update_nodes (batched set/rename/move/duplicate/delete/frame), history (undo|redo|undo_turn), get_screenshot, lint, get_tokens/set_tokens`. Change the mutation return type to the `MutationResult` in §4 (adds `undo_step`, `warnings`, `review`, `next`; drops `thumbnail`).
5. **§8 codec:** add **Tailwind v4 compile-at-parse** (auto `tokenBindings`), css-tree for declarations, `<style>` inlining subset. Keep parse5 + @babel/parser.
6. **Backlog:** `run_script` (QuickJS sandbox, op-producing) only if evals show bulk-edit pain. MCP resources for `@` mentions. MCP Apps.

---

## Sources

- MCP spec changelog 2026-07-28: https://modelcontextprotocol.io/specification/2026-07-28/changelog (latest: https://modelcontextprotocol.io/specification/latest/changelog)
- MCP Streamable HTTP (2026-07-28): https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
- MCP transports overview: https://modelcontextprotocol.io/specification/2026-07-28/basic/transports
- MCP tools (annotations, structured content, errors, stateful tools): https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- MCP release post: https://blog.modelcontextprotocol.io/posts/2026-07-28/
- Claude blog, "Bringing MCP 2026-07-28 to Claude": https://claude.com/blog/bringing-mcp-2026-07-28-to-claude
- TypeScript SDK (v2 main, v1 branch): https://github.com/modelcontextprotocol/typescript-sdk
- SDK v2 docs: https://ts.sdk.modelcontextprotocol.io/v2/ · HTTP serving: https://ts.sdk.modelcontextprotocol.io/v2/serving/http.html · Legacy clients: https://ts.sdk.modelcontextprotocol.io/v2/serving/legacy-clients.html · Tools: https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html
- Claude Code MCP docs (limits, tool search, annotations, images, scopes, timeouts): https://code.claude.com/docs/en/mcp
- Claude Code plugin manifest reference: https://code.claude.com/docs/en/plugins-reference
- Codex MCP docs: https://learn.chatgpt.com/docs/extend/mcp?surface=cli (redirect from https://developers.openai.com/codex/mcp)
- Codex skills: https://developers.openai.com/codex/skills
- codex-protocol `CallToolResult` conversion (structuredContent precedence, images): https://docs.rs/codex-protocol/0.63.0/src/codex_protocol/models.rs.html
- Codex 2026-07-28 opt-in (third-party): https://codex.danielvaughan.com/2026/08/15/mcp-2026-07-28-stateless-protocol-codex-cli-v0147-migration-multi-round-trip-cacheable-discovery/ · rmcp upgrade PR: https://github.com/openai/codex/pull/35720
- MCP client compatibility matrix (Zuplo): https://zuplo.com/learn/mcp/compatibility
- Claude Code image + structuredContent bug (fixed v2.1.128): https://claudeissues.com/issue/54737-bug-mcp-tool-results-image-content-blocks-dropped-when-structuredcontent-is-also
- Cursor: modern-only servers reject legacy clients: https://forum.cursor.com/t/mcp-client-cannot-connect-to-modern-only-2026-07-28-streamable-http-servers-legacy-initialize-rejected/172536
- Anthropic, "Writing effective tools for agents": https://www.anthropic.com/engineering/writing-tools-for-agents
- Anthropic, "Code execution with MCP": https://www.anthropic.com/engineering/code-execution-with-mcp
- Claude vision docs (token formula, tiers, limits): https://platform.claude.com/docs/en/build-with-claude/vision
- Tailwind v4 `compile()` API (third-party mirror; verify against typings): https://mintlify.com/tailwindlabs/tailwindcss/api/compile
- Reference repos (local): open-pencil `packages/mcp/src/{tool/registration.ts,tool/metadata.ts,tool/schema.ts,result.ts,browser-rpc.ts,stdio/bridge.ts}`, `packages/core/src/tools/schema.ts`; doop `server/mcp.ts` (append_frame_html / edit_frame_html / INSTRUCTIONS / REVIEW_NUDGE; ideas only); Penpot `mcp/packages/server/src/tools/ExecuteCodeTool.ts`; GrapesJS `packages/webmcp`.
