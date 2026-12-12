# Planning 04 · Agent API (MCP)

The smallest tool set that covers the spec's agent requirements (§2.2 D, §8.3) and the interview's loop: create a round, read, edit without clobbering the user, arrange, capture, and know what the user means by "this one".

Transport: **MCP Streamable HTTP** at `http://127.0.0.1:4317/mcp`, served by the same Node process as the app, using the official TypeScript SDK (exact package and version: [research 06](../research/06-agent-integration-research.md)). Every tool goes through the same store as the UI, so the UI and the agent can never disagree.

---

## 1. Setup (one step, R12)

```sh
claude mcp add --transport http --scope user canvas http://127.0.0.1:4317/mcp
```

User scope, so it works from any project folder the user runs Claude Code in. The port is fixed (4317, changeable with `--port`). When the app is not running nothing listens, so Claude Code reports a connection failure for the `canvas` server; the setup docs say "start it with `npm start` in canvas-studio". (A ~40-line stdio bridge that answers "not running" — Paper, Onlook and Lunagraph ship one — is a later option, not v1.)

The server's MCP `instructions` field tells the agent the conventions in ~15 lines: one round per request, name rounds from the prompt, each object self-contained, put styles in `styles.css` (so the user's CSS edits hot-swap), read the selection before acting on "this", always pass `base_revision`.

## 2. Tools

| Tool | Input | Output | Notes |
|---|---|---|---|
| `get_workspace` | `{}` | rounds (id, name, object ids), objects (id, name, round, x, y, width, height, revision, state), **selection**, **visible**, camera zoom | Small: no source. The "what is the user looking at" call. |
| `get_object` | `{ id, files?: string[] }` | manifest + file contents (all source files by default) + `revision` + last runtime errors/console lines | Source is returned as text, marked untrusted. |
| `create_objects` | `{ round: { name, prompt? } \| { id }, objects: [{ name, files: { "index.html": …, "styles.css"?: …, "script.js"?: …, "assets/x.svg"?: … }, viewport?: {width,height} }], capture?: boolean }` | `{ round, objects: [{ id, revision, url }], captures?: image[] }` | **All or nothing.** One new round or append to an existing one. Placement is automatic. `capture: true` waits for load and returns images (same limits as `capture`) so the agent sees its result. |
| `update_object` | `{ id, base_revision, edits?: [{ file, old_text, new_text }], files?: { path: content \| null }, name?, viewport? }` | `{ revision }` or `{ conflict: { revision, files } }` | `edits` = exact text replace (each `old_text` must occur once; Claude artifacts' `edit_version` pattern); `files` = whole-file write or delete (`null`). All edits apply or none. |
| `arrange` | `{ moves: [{ id, x?, y?, width?, height? }] } \| { reflow_round: id }` | `{ ok }` | Layout only; never touches source. |
| `delete_objects` | `{ ids }` | `{ trashed: ids }` | Moves to `.canvas/trash`; restorable. |
| `capture` | `{ id } \| { ids } \| { visible: true }`, `{ wait_ms?, max_edge? }` | PNG/WebP image content (one per object) | **Limits:** long edge ≤ 1,568 px (default 1,280), at most 8 images per call (Claude Code caps a tool result at `MAX_MCP_OUTPUT_TOKENS`, 25k by default, images included); more ids → first 8 + a note. Source: the live frame if per-frame capture works in the app window (decided in Phase 1, [05](05-object-runtime.md) §5), otherwise the thumb renderer. |

Seven tools. Things deliberately **not** tools:
- `move_camera` / `show`: the view belongs to the user. (A later "highlight" ping is fine.)
- `list_objects` separate from `get_workspace`: one call is enough at ≤ 1,000 objects.
- Element-level DOM editing tools: objects are small; text edits on files are clearer and reviewable.

## 3. Conflict rule (R9)

- Every source write needs `base_revision`. The server compares it with the manifest's `revision`.
- Equal → apply, `revision + 1`.
- Different → **refuse**, return the current revision and files. The agent re-reads and re-applies its intent. Nothing is ever merged silently.
- The code panel uses the same rule against the same counter, so the user's save after an agent write also gets a conflict instead of overwriting (planning [06](06-rendering-pipeline.md) §5 for the banner).

## 4. Errors the agent can act on

| Code | When | Message shape |
|---|---|---|
| `not_found` | unknown id | lists nearest ids by name |
| `conflict` | stale `base_revision` | current revision + files |
| `edit_not_found` / `edit_ambiguous` | `old_text` matches 0 / >1 times | the file, the count |
| `invalid` | bad id/path (`..`, absolute, backslash), file > 2 MB, > 200 files | which field |

## 5. Security (detail in [08](08-security-model.md))

- Bound to `127.0.0.1` only.
- The app has **one** address, `http://127.0.0.1:4317`; `localhost:4317` redirects there, so the app's own Origin is always the same string. `Host` must be `127.0.0.1:<port>` (DNS-rebinding guard, legacy `security.ts`).
- Requests carrying an `Origin` header from anything but exactly `http://127.0.0.1:4317` get 403 (Onlook does the same), so web pages — including the objects themselves on `*.obj.localhost` — cannot call MCP. This check is ours: the SDK's built-in allowlist matches hostnames and ignores the port.

## 6. Later (not v1)

| Tool | Milestone | Source |
|---|---|---|
| `get_pins` / `resolve_pin` + Stop-hook rewake | N1 pins | Twombly hook (MIT), research 06 |
| `mark_baseline` / `get_changes` | later | tango T5 (legacy research 22), reads `events.jsonl` |
| `fork_object` (copy into a new round) | later | Onlook `fork_artifact` |
