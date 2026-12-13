# Planning 13 · Persistence hardening and version history (roadmap Phase 7)

Research: [12 · persistence and history](../research/12-persistence-history.md). Data model: [03 §5–6](03-data-model.md).

## Goal

Nothing is ever lost, and any earlier version of an object can be brought back.

## Today (2026-12-14)

| Area | State |
|---|---|
| Writes | temp + fsync + rename with retries (`atomic.ts`) |
| History | blobs + numbered versions + events log; user edits within 2 s coalesce |
| Trash | delete moves to `.canvas/trash`; Undo toast and files-panel "Restore object" |
| Crash recovery | broken manifests rebuilt; files changed while off counted as an outside edit; nothing else |
| Restore a version | not possible |
| Seeing versions | not possible |

## Design

1. **Crash recovery on start** (before the watcher):
   - sweep our own temp files (`name.<pid>.<n>.tmp`) everywhere;
   - creates write a commit marker after every staged folder is complete: with it, roll forward into the planned round; without it, roll back;
   - drop a torn last line from `events.jsonl`;
   - keep `.canvas/workspace.last-good.json` at each start and open it when `workspace.json` is broken;
   - the history must end with what is on disk; if not, record that state as a version.
2. **Watcher and scanner hygiene:**
   - one ignore list (our temp names, Vim swap and `4913`, JetBrains safe-write, Emacs locks, `~` backups, `.crswap`, OS metadata) for the scanner and the watcher;
   - a file that vanishes mid-scan is skipped;
   - a folder that disappears is re-checked after a quiet window before the object is dropped, and a folder that comes back (git checkout) keeps its place and round.
3. **Restore a version:** writes version *n*'s files as a new revision (history only grows), labelled "Restored from version *n*". Revision-checked like any edit, so it can't silently overwrite a newer edit. Undo = restore the version before it.
4. **Versions tab** in the files panel, after the file tabs:
   - one row per version, newest first: who (You / Claude / Outside) + what ("Edited", "Created", "Restored from 4"), relative time, exact time in the tooltip;
   - the current version is marked;
   - row actions: **Compare** (the existing compare view, version against current) and **Restore**;
   - no confirm dialog: restore is undoable through a toast (Figma and VS Code never destroy on restore).
5. **API:** `GET /api/objects/:id/versions`, `GET /api/objects/:id/versions/:n`, `POST /api/objects/:id/versions/:n/restore {baseRevision}`.

## Steps

1. Crash test harness (`crash.test.ts` + `fault-writer.ts`): 40 kills mid-write on one folder, invariants after each restart. ✔ fails on the old code (4 kinds of damage), passes on the new.
2. Recovery on start and the history fixes (design §1).
3. Watcher and scanner hygiene with tests: editor save patterns, a 200-file checkout, files deleted underneath, a folder removed and brought back (design §2).
4. Restore a version in the store + API + tests (design §3, §5).
5. Versions tab (design §4), checked in the running app on a spare port.
6. Docs: roadmap Phase 7 results; skill loop.

## Done when

- A17/A18 pass under fault injection: the crash test passes repeatedly.
- Watcher tests pass for every save pattern above.
- A version restores as a new revision, from the API and from the Versions tab, and Undo brings the previous one back.
- typecheck, biome and the full test suite are green.

## Not

- No named versions, no pruning or disk cap for history yet (blobs dedupe; revisit in Phase 8).
- No history for workspace layout (positions, rounds), only object files.
- No power-loss testing (out of reach on Windows; the write order covers it).
- No MCP tool for versions unless the user asks.
