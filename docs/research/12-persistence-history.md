# Research 12 · Persistence hardening and version history (Phase 7)

Researched 2026-12-14 for roadmap Phase 7. Our setup: Node 24 server on Windows 11 inside Electron, each object a folder of files plus `workspace.json`, content-addressed history (blobs + numbered version JSON per object + `events.jsonl`), writes by temp file + fsync + rename with retries, chokidar watcher (awaitWriteFinish 80 ms, per-object debounce 120 ms).

## TL;DR

- Keep temp + fsync + rename (`fs.rename` = `MoveFileExW(…, MOVEFILE_REPLACE_EXISTING)`). Same-volume rename is all-or-nothing in practice on NTFS; LevelDB and Go rely on it. No directory fsync on Windows (LevelDB, SQLite skip it there).
- A kill-mid-write test only covers process crashes (data in the page cache survives). That is the failure we can test; power-loss reordering is out of reach on Windows.
- Editors save in very different ways; the watcher **and** the folder scanner must ignore their temp/backup names, or they become object files.
- `git checkout` arrives as a storm: deletes and re-creates, folders vanishing and coming back. Treat a delete as tentative and re-check after a quiet window.
- Version history everywhere follows one shape: a list of rows (source label + time), compare with current, and **restore that never destroys** (it adds a new entry).

## A. Crash safety on Windows

- Node's `fs.rename` on Windows is `MoveFileExW(src, dst, MOVEFILE_REPLACE_EXISTING)`, without WRITE_THROUGH; `fs.fsync` is `FlushFileBuffers`. [libuv fs.c](https://raw.githubusercontent.com/libuv/libuv/v1.x/src/win/fs.c)
- Microsoft never documents MoveFileEx as atomic. [MoveFileEx](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-movefileexa); Go weighed MoveFileEx / ReplaceFile / transactions and kept MoveFileEx. [golang#8914](https://github.com/golang/go/issues/8914)
- NTFS journals metadata, so a rename survives a crash whole in practice. [atomic writes on Windows](https://learn.microsoft.com/en-us/archive/blogs/adioltean/how-to-do-atomic-writes-in-a-file)
- Directory fsync: LevelDB "On Windows no need to sync parent directory" ([env_windows.cc](https://raw.githubusercontent.com/google/leveldb/main/util/env_windows.cc)); SQLite syncs directories on Unix only and warns FlushFileBuffers can be disabled by registry ([atomic commit](https://www.sqlite.org/atomiccommit.html)).
- npm `write-file-atomic`: temp name with pid + counter, fsync, rename, unlink temp on error. [write-file-atomic](https://github.com/npm/write-file-atomic)
- VS Code's normal save writes in place and checks mtime/etag for conflicts; its `atomic` option is temp + rename. [files.ts](https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/platform/files/common/files.ts)
- Rename failures on Windows come from antivirus and the indexer holding handles; graceful-fs retries EACCES/EPERM/EBUSY with growing backoff. [graceful-fs](https://raw.githubusercontent.com/isaacs/node-graceful-fs/main/polyfills.js), [Old New Thing](https://devblogs.microsoft.com/oldnewthing/20211022-00/?p=105822)

## B. How editors save, and what to ignore

- VS Code writes in place: one change event.
- Vim may rename the original away and write a new file (`backupcopy`), creates a `4913` probe file and `.name.swp/.swo/.swx` swap files. [vim options](https://vimhelp.org/options.txt.html), [vim#15733](https://github.com/vim/vim/issues/15733)
- JetBrains "safe write": `name___jb_tmp___`, original renamed to `name___jb_old___`, then swapped. [IntelliJ settings](https://www.jetbrains.com/help/idea/system-settings.html)
- Sublime `atomic_save`: temp + rename. Notepad++: in place, backups elsewhere.
- chokidar's `atomic` (on by default) folds an unlink + add within 100 ms into one `change` and ignores `.swp/.swx`, `~` and `.subl*.tmp`. [chokidar](https://github.com/paulmillr/chokidar)
- Names to ignore in the watcher and the scanner: our temp pattern, `*~`, `.*.sw?`, `4913`, `*___jb_tmp___`, `*___jb_old___`, `*.subl*.tmp`, `.#*`, `#*#`, `~$*` (Office), `.crswap`, `Thumbs.db`, `desktop.ini`, `.DS_Store`.

## C. git checkout storms

- @parcel/watcher batches in native code: at most one event per path per batch (create+delete is dropped). [parcel watcher](https://github.com/parcel-bundler/watcher)
- webpack folds changes within `aggregateTimeout` (20 ms); gopls uses a 500 ms window for checkout bursts. [webpack watch](https://webpack.js.org/configuration/watch/), [gopls watcher](https://go.googlesource.com/tools/+/master/gopls/internal/filewatcher/fsnotify_watcher.go)
- VS Code suspends a watcher whose path was deleted and resumes it when it returns; it warns that the OS may drop events. [File Watcher Internals](https://github.com/microsoft/vscode/wiki/File-Watcher-Internals)

## D. Version history elsewhere

| Tool | Storage | Row | Restore |
|---|---|---|---|
| VS Code Local History ([1.66](https://code.visualstudio.com/updates/v1_66)) | per file, full content, 50 entries, 10 s merge window | source label ("File Saved") + time; tooltip date | adds an entry "File Restored"; compare with file / previous |
| JetBrains Local History ([docs](https://www.jetbrains.com/help/idea/local-history.html)) | 5 working days | timestamp list left, diff right; labels | revert file or one fragment; restore deleted files |
| Figma ([docs](https://help.figma.com/hc/en-us/articles/360038006754-View-a-file-s-version-history)) | autosave every 30 min | name, date/time, avatar; autosaves grouped | non-destructive: adds a checkpoint for "before" and one for the restored state |
| Penpot | History tab, 7 days | exact date and time, pin to name | restore any |
| tldraw / Excalidraw | no per-scene version list | — | — |

## E. Testing crash safety

- ALICE (OSDI'14) found 60 crash bugs in git, LevelDB, SQLite and others; the common ones are assuming one call persists before the next and assuming appends are atomic. [paper](https://www.usenix.org/conference/osdi14/technical-sessions/presentation/pillai), [summary](https://danluu.com/file-consistency/)
- Killing the process tests process crashes only. [crash-consistent apps](https://www.cs.utexas.edu/~witchel/378AC/lectures/037_crash_consistent_applications-slides.pdf)
- Invariants after restart: workspace parses and points only at real objects; working files equal the latest version; every version parses and its blobs exist; the events log parses (one torn tail repaired); no temp files; the next save works.

## Gap → fix (our code, 2026-12-14)

| Gap found | Fix |
|---|---|
| A temp file in a versions folder counted as a version (`parseInt("1.json.123.tmp")`), so reading "the latest" crashed | Only `N.json` counts; unreadable versions skipped |
| A kill between writing files and recording the version left history without the last edit | On start, record a version when the latest one is not what is on disk |
| Temp files and half-staged creates left after a kill | Sweep our own temp names on start; creates get a commit marker and roll forward or back |
| Half a line at the end of `events.jsonl` | Dropped on start |
| A broken `workspace.json` lost every position and round | Last good copy kept at each start and used as the fallback |
| Editor temp/backup files became object files | One ignore list for the scanner and the watcher |
| A file deleted mid-scan threw | Scanner and reads skip what vanished |
| A git checkout that removes and brings back an object dropped it to "Found on disk" | Tentative delete: re-check after a quiet window; a folder that comes back keeps its place |
| No way to see or bring back a version | Versions tab in the files panel; restore adds a new version |
