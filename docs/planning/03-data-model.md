# Planning 03 · Data model

Everything the tool knows lives in plain files under one **workspace** folder. Source code and canvas layout never share a file: **moving or resizing an object never rewrites its source** (spec §8.2).

---

## 1. Folder layout

```text
<workspace>/                       default: ./workspace (git-ignored); override: npm start -- --workspace D:\path
  workspace.json                   rounds, layout, camera — the only file a drag writes
  objects/
    object-001/
      index.html                   source (required)
      styles.css                   source (optional; created empty by the UI's "new object")
      script.js                    source (optional)
      manifest.json                identity + metadata; never position
      assets/…                     optional images/fonts the object references relatively
    object-002/ …
  .canvas/                         derived or recoverable; safe to delete (loses history + thumbnails only)
    server.json                    lock: pid, port, startedAt (one server per workspace)
    events.jsonl                   append-only log of every change (who, what, revision)
    history/
      blobs/<sha256>               content-addressed file bodies
      objects/<id>/<n>.json        version n: { files: { path: sha256 }, by, time, msg }
    thumbs/<id>/<contentHash>@<w>.webp   snapshot mips (e.g. @96, @320, @full)
    trash/<id>-<time>/             deleted objects (restorable)
```

Why this shape:
- Source is real files at predictable paths: the agent, VS Code and git can all read them (spec §8.4).
- `workspace.json` holds positions so a drag of 10 objects is **one** small write, and object folders stay clean in diffs.
- History is Canvi's model (blobs + immutable numbered versions + one moving head) re-implemented, not copied (Canvi has no licence).

## 2. `manifest.json` (per object)

```json
{
  "schema": 1,
  "id": "object-007",
  "name": "Pricing card — dense",
  "round": "round-003",
  "revision": 12,
  "contentHash": "9f2c…",
  "viewport": { "width": 1280, "height": 800 },
  "entry": "index.html",
  "createdAt": "2026-12-12T10:04:11.201Z",
  "updatedAt": "2026-12-12T10:31:02.877Z",
  "createdBy": "agent",
  "lastEditBy": "user"
}
```

| Field | Meaning |
|---|---|
| `id` | Stable, never reused. `object-NNN` from a counter in `workspace.json`. It is also the hostname label: `object-007.obj.localhost` (lowercase, `[a-z0-9-]`, ≤ 63 chars). |
| `name` | Human label shown on the canvas; from the agent or the user. |
| `round` | Round the object was born in. Survives dragging it elsewhere. |
| `revision` | Integer, +1 on every accepted source write. The compare-and-swap key ([04](04-agent-api.md) §3). |
| `contentHash` | sha256 over sorted `(path, sha256(bytes))` of all source files and assets. Thumbnail cache key. |
| `viewport` | The CSS viewport the page is laid out at (iframe width/height in world px). Resize changes this, not the source. |
| `entry` | Always `index.html` in v1. |
| `createdBy`, `lastEditBy` | `agent` / `user` / `external` (file watcher). Feeds the later "hand-edited" badge (N2). |

The manifest is written by the server only. If someone edits it by hand and it fails to parse, the server rebuilds it from the folder and `workspace.json` (Onlook's "salvage, don't throw").

## 3. `workspace.json`

```json
{
  "schema": 1,
  "nextObject": 8,
  "nextRound": 4,
  "camera": { "x": -420, "y": 130, "zoom": 0.35 },
  "rounds": [
    {
      "id": "round-003",
      "name": "Denser pricing cards",
      "prompt": "5 variants of the pricing card, denser",
      "createdAt": "2026-12-12T10:04:11.180Z",
      "origin": { "x": 0, "y": 5200 },
      "collapsed": false
    }
  ],
  "objects": {
    "object-007": { "x": 1440, "y": 5280, "width": 1280, "height": 800, "z": 7, "hidden": false }
  }
}
```

| Concept | Rule |
|---|---|
| **Round** | A named group created together. Rounds stack top to bottom in creation order; each is a row. Name comes from the agent (from the user's prompt) or the user. Collapsing a round hides its objects to a one-line label. |
| **Auto-placement** | New round → origin below the lowest existing content + 400 px gap. Its objects are laid left→right at their viewport width with a 160 px gap. An object added to an existing round goes at the end of that row. |
| **Free drag** | Dragging writes only `objects[id].x/y`. The object keeps its `round` (so the label can say "from round 3"), but is no longer row-positioned. A "re-flow round" action snaps a round's objects back into the row. |
| **Layout entry ≠ object** | A layout entry without a folder is dropped at load (logged). A folder without a layout entry is placed into a round called "Found on disk". |
| **Camera** | Saved debounced (1 s) so reopening returns to the same view. |

## 4. Runtime-only state (never persisted)

| State | Owner | Values |
|---|---|---|
| Frame state | app frame manager | `unloaded` · `loading` · `live` · `pausing` · `paused` · `waking` · `error` |
| Selection | app | object ids; mirrored to the server so `get_workspace` can report it |
| Visible set | app | ids on screen; mirrored like selection |
| Last runtime errors | server (from the app) | last 20 per object, for `get_object` and the code panel |

## 5. Versions and backups (spec §8.4)

- Every accepted write creates history version *n* for that object: the file map points at blobs, so unchanged files cost nothing.
- **Coalescing:** user edits to the same object within 2 s of each other extend the same version (typing does not create 300 versions). Agent writes are always their own version.
- Restore = write version *n*'s files as a new revision (history only grows).
- `events.jsonl` records `{seq, time, by, type, id, revision}` for every create/update/move/delete. It is what a later "what changed since I looked" (tango `get_changes`, legacy research 22) reads.
- Deleting an object moves its folder to `.canvas/trash/`; nothing is destroyed by the UI or the agent.

## 6. Concurrency rules

1. One server per workspace (`.canvas/server.json` lock, reclaimed if the PID is dead — legacy `lock.ts`).
2. All writes go through the store's single queue; each file write is temp-file + rename, **per file** (never a whole-folder swap). On Windows a rename can fail while another program holds the file (antivirus, indexer, an editor), so renames retry with backoff (5 tries, 20→320 ms) before reporting an error.
3. Source writes carry a `baseRevision`. Mismatch → `409 conflict` with the current revision and files; nothing is merged automatically (R9: never silently lose an edit).
4. External edits (VS Code, git) are noticed by the watcher → treated as a write by `external` with revision +1. If the code panel has unsaved text for that file, it shows the conflict banner instead of replacing the text.
5. Layout writes have no CAS: last write wins (dragging is the user's; the agent moves things only through `arrange` and it is rare).
