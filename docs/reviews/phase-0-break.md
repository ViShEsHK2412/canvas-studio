# Phase 0 — adversarial break report

Date: 2026-12-01. Target: Phase 0 of PLAN.md. The done-when bar is "killing the server mid-edit loses nothing on restart".
Method: I ran my own servers (`npm exec -- node apps/server/src/main.ts --project <tmp> --port 44xx`) against throwaway projects in the session scratchpad. A Node 24 WebSocket client drove them. I also ran a second Vite (`CANVAS_PORT=4404 vite --port 5180 --bypass-lock`) so the UI could be attacked without touching `./sandbox`. Nothing in the repo was edited apart from this file.
Note: the `break` skill could not be invoked (it is reserved for the user, so run `/break` yourself). `break-ui` was used. Its toggle/fixture step was skipped because source edits were out of scope. The existing `?__state=` workbench, a 320/768px iframe harness and a live server were used instead.

Severity: **Critical** = silent loss of saved work on a realistic path · **High** = data loss / wrong data needing an unusual but plausible trigger · **Medium** = availability or a misleading UI · **Low** = hostile-only or cosmetic.

---

## C1 — Critical: a failed frame write is never retried; the change is dropped from disk and the journal is emptied

`apps/server/src/persist.ts:348-352`. `write()` records the new hash **before** `writeFileAtomic.sync`. When the rename fails, the retry sees `hashes.get(path) === hash && existsSync(path)` and skips the file. It then writes the checkpoint, truncates the journal and reports `clean`.

Repro (Windows, file held open by another program: antivirus, indexer, sync client, an editor):
1. Start a server on a fresh project and create a frame "original name".
2. `powershell -c "$f=[IO.File]::Open('<frames/ID.json>','Open','Read','Read'); sleep 2; $f.Close()"`
3. While the file is held, run `node.update {id, set:{name:'renamed while locked'}}`.
4. Wait 5 s.

Observed: one "Saving failed: EPERM … Retrying." notice and then nothing more. The file on disk still says `original name`, `checkpoint.json` = current rev, `journal.jsonl` = 0 bytes. The live doc says `renamed while locked`. Restarting loses the rename for good.
This was reproduced through the editor UI as well: an Enter in the Frame name field. The checkpoint went to rev 47 and the journal was emptied **while the file was still locked**.
Expected: retry the file until it succeeds. Never checkpoint or compact while any dirty file is unwritten.
Fix: set `hashes` only after a successful write. Also, `flushNow` should leave `dirty` and keep the journal when any write fails.

## C2 — Critical: changes recovered from the journal are never written to disk, then the next flush deletes the journal

`apps/server/src/server.ts:272` + `persist.ts:296`. Replay runs before `Persistence` subscribes, so `dirty` and `pending` are empty and `flushNow()` returns at once. The recovered changes exist only in memory and in the journal. The next normal flush (any edit) writes only its own dirty files, writes the checkpoint and truncates the journal.

Repro:
1. Create "Baseline frame". Then create frame "A" plus `x=123`, and hard-kill the server within 250 ms (`process.kill(pid)`).
2. Restart. The log says "recovered unsaved changes from the journal" and A is shown with x=123. No checkpoint is written and the journal is untouched.
3. Create frame "B" and wait 1 s. The flush writes B.json, canvas.json (still listing A), checkpoint rev 4 and an empty journal.
4. Kill and restart.

Observed: `page "Page 1": frames A have no file; removed`. Frame A is gone. An update-only edit is lost the same way.
Expected: per PLAN, "killing the server mid-edit loses nothing on restart".
Fix: after replay, mark every touched frame and canvas dirty, for example by subscribing Persistence before replay or by passing replay `touched` sets in. Then flush before accepting clients.

## H1 — High: deleting canvas.json is reported as "will be rewritten", but it is not, and the project then opens empty

`apps/server/src/watcher.ts:60-61`, `persist.ts:300` (only dirty keys are written), `project.ts:130` (`ensureProject` recreates a fresh page).
Repro:
1. Run a project with 3 frames.
2. `rm .canvas/canvas.json`. The warning says "canvas.json was deleted; it will be rewritten".
3. Make no top-level edit, then stop or crash the server and restart.

Observed: "created new project" with a **new** empty page. Every frame file is logged "not listed on its page; skipped", so the editor shows an empty project.
Expected: rewrite canvas.json right away (mark CANVAS dirty and flush).

## H2 — High: a second launch against a running project deletes every frame if canvas.json is missing

`apps/server/src/server.ts:245` runs `ensureProject` **before** `acquireLock` (line 256).
Repro:
1. Server A is running with frame "Important frame".
2. `rm canvas.json`.
3. Start a second server on the same project. It exits with "another Canvas Studio server … already owns this project".

Observed: B had already written a fresh canvas.json with a new page id. A's watcher applied it as an external edit: create the new page, delete the old one. Live doc frames = `[]` and the frame file was deleted from disk. This is undoable only while A stays up.
Expected: no write to the project before the lock is held.

## H3 — High: an agent's direct frame-file edit is silently lost while the user edits the same frame

`apps/server/src/watcher.ts:52-55` + `persist.ts:300-352`. The debounced flush rewrites the frame file inside chokidar's 120 ms `awaitWriteFinish` window. The watcher then reads our own content, `isOwnWrite` returns true, and the agent's edit disappears.
Repro (`extrace.mjs`):
1. A client sends `node.update x` every 40 ms.
2. At t=1 s, rewrite `frames/<id>.json` with `name: "AGENT EDIT"`.

Observed 3/3: both live and disk name are the old name, with no notice. With no concurrent edits, the same external edit is applied correctly.
Expected: detect that the file changed since our last write (mtime/hash before overwrite) and merge, or at least warn.

## H4 — High: frame ids that differ only in case share one file on Windows/macOS

`packages/schema/src/node.ts:4` allows `[A-Za-z0-9_-]`, and `persist.ts:46` uses the id as the file name.
Repro: `document.apply` creates frames `abc` and `ABC`, then restart. Agents choose their own ids through `document.apply` or by writing files.
Observed: only `ABC.json` exists. On restart: `frames abc have no file; removed`, and the "lower frame" is lost. At runtime the watcher also logged a bogus "rejected external edit" for `abc.json`.
Expected: reject ids that collide case-insensitively, or encode file names.

## M1 — Medium: a corrupt checkpoint discards the whole journal while claiming to replay it

`persist.ts:122-150`. An unreadable checkpoint sets rev 0. The journal is compacted, so it always starts at checkpoint+1, and replay stops at "gap before rev N".
Repro: crash with unflushed edits (journal holds rev 5-6, checkpoint 4), truncate `checkpoint.json` to 0 bytes, restart.
Observed: "checkpoint.json unreadable; replaying the whole journal" and then "journal: gap before rev 5; stopped replay". The edits are lost and rev resets to 0.
Fix: when the checkpoint is missing or unreadable, start at `firstEntry.rev - 1`.

## M2 — Medium: one invalid frame file stops the project from opening, even though the running server had a valid copy

`persist.ts:86-91` throws `LoadError` for any bad frame. `watcher.ts:69-72` leaves the bad file on disk and never rewrites it.
Repro: with the server running, make a one-character JSON typo in a frame file. The edit is "rejected" and the live doc stays intact. Restart.
Observed: the server refuses to start ("…json: not valid JSON …"), and the in-memory good version was never saved.
Fix: on rejection, either rewrite the good version or keep a `.rejected` copy. At load, skip the bad frame with a warning.

## M3 — Medium: a stale lock whose PID was reused locks you out for good

`apps/server/src/lock.ts:217`. Liveness is `process.kill(pid,0)` only. On Windows every external stop is a hard kill, so `server.json` is left behind, and PIDs are reused quickly.
Repro: write `server.json` with explorer.exe's PID and start the server.
Observed: "another Canvas Studio server (pid 19692, port 4999) already owns this project", with no hint how to recover.
Fix: also probe `http://127.0.0.1:<port>/api/health` with the token, and name the file in the error.

## M4 — Medium (UI): an unsaved name typed into a field is silently thrown away when the connection drops

`apps/editor/src/ui/Editor.tsx:336-342` (`disabled={!online}`) + `packages/ui/src/components/fields.tsx:262-286`.
Repro (live, editor on :5180):
1. Select a frame and type "My carefully typed new frame name" without pressing Enter.
2. Kill the server.

Observed: within about 1 s the field is disabled and shows the old name, with no toast. After reconnecting, the draft is gone.
Expected: keep the draft, and either queue it or commit it on reconnect, or at least tell the user.

## M5 — Medium (UI): each arrow-key press is its own undo step

`packages/ui/src/components/fields.tsx:169-178` commits on every ArrowUp/Down.
Repro: focus Y and press ArrowUp 20 times. Undo three times.
Observed: Y goes 20 → 19 → 18 → 17. Holding the key for about 15 s (500 repeats) fills `HISTORY_LIMIT` (`engine.ts:35`) and evicts all real history. The component doc says "One commit per drag or edit."
Fix: coalesce arrow steps (for example, commit on keyup or blur).

## M6 — Medium: the server can apply a change, then report failure and skip the broadcast (inferred, not reproduced)

`packages/ops/src/engine.ts:63-82`. The doc and rev are mutated before listeners run. If `Persistence.record` throws (`persist.ts:231`, `journalFd === null` after a failed reopen at `:335-338`), the caller gets `internal`, other clients never get the patch, and the change is on disk at the next flush. My ACL attempt to force the reopen failure did not trigger it, so this is from reading the code.
Fix: append the journal before applying, or roll back with `tx.inverse` when a listener throws.

## L1 — Low: deep trees take quadratic time to load and block the event loop
`packages/ops/src/doc.ts:96` (`isAncestor` per node) and `persist.ts:249-279`. A nested chain of 20,000 frames took 2.9–9.3 s **per** 5,000-op apply, during which the server was unresponsive. `loadProject` took 8.0 s. Past depth 100,000 the guards (`doc.ts:44,58`) throw a false "cycle in document".

## L2 — Low: an invalid client message is answered without its request id, so the caller hangs
`apps/server/src/app.ts:139-141`. A `cmd` with `baseRev: 2**53` (or `id` > 64 chars) gets a generic "malformed message ignored" notice. The client's promise never resolves; the editor would show "did not answer in time" after 10 s. Echo `id` when it is parseable.

## L3 — Low (UI): the server and editor disagree on the name length limit
The server accepted `'😀'.repeat(200)` (400 UTF-16 units, rev 16). The editor's `validName` (`Editor.tsx:286`) and `maxLength=200` count UTF-16 units, so any edit of that name fails with "Names can be at most 200 characters".

## L4 — Low: the schema accepts names the UI cannot show
Names of only spaces, newline or U+202E, plus text runs past `characters.length`, `min > max` sizing, and an empty `set` (which creates a no-op undo step labelled "Edit …") are all accepted (`node.ts:117`, `apply.ts:217`). A whitespace-only frame name renders as a 28px row with no visible or accessible label (span height 0).

## L5 — Low (UI): very large numbers turn into a raw schema error
Typing `1e307` in X: `clampRound`'s `value * 10**precision` overflows to `Infinity` (`numberField.machine.ts:139`) and is sent as `null`. Toast: "invalid input for node.update: ✖ Invalid input: expected number, received null → at set.x". `formatNumber` (`fields.tsx:23`) shows "Infinity" for a stored 1.5e307.

## L6 — Low (UI): real save-error toasts are much larger than the workbench fixture
The real EPERM notice is 389 characters with two full temp paths. It renders a 420×194 px error toast that never auto-dismisses (`app.ts:370`). The workbench `notice-errors` fixture uses a pre-shortened "…canvas.json", so the demo data is kinder than reality. The server should send a short message and log the details.

---

## What held up
- Host/Origin checks: `localhost.`, `evil.localhost`, `127.1`, `0x7f000001`, `127.0.0.1.nip.io`, and the `null`, `file://` and `chrome-extension://` Origins were all refused. Valid local variants (`[::1]`, `LOCALHOST`) were accepted.
- The lock held across 6/6 simultaneous double-starts.
- Hostile WS input did not crash the server: 2 MB nested arrays, 300k-deep objects, `__proto__` commands, moving a node before itself, duplicate delete ids, undo on an empty history.
- Crash recovery worked when no further edits followed the restart (replay itself is correct). The torn-last-line warning path is sound.
- Applying ops atomically and rolling back on failure behaved correctly in every case tried.
- UI layout: long, CJK and emoji names truncate with an ellipsis and a `title`. No horizontal overflow at 320 px or 768 px in `long-names`, `many-frames`, `notice-errors` or `version-mismatch`.
- `NUL`/`con` frame ids write normal files on Windows 11.

Scripts used: `C:\Users\VISHES~1\AppData\Local\Temp\claude\bfedc9ff5339195c\884476c7-f4a4-4b27-a0ee-7cb0ca37cb49\scratchpad\tools\` (`client.mjs`, `crash.mjs`, `partial.mjs`, `lockedrename.mjs`, `extrace.mjs`, `deep.mjs`, `hostile.mjs`, `load.mts`).
