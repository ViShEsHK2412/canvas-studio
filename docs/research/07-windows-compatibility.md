# 07 · Windows compatibility

This is a personal tool for one Windows laptop (spec §2.2 E). This document records what that laptop is, which shells can host the canvas on it, how Chrome on it places and throttles our object iframes (measured), and the Windows-specific traps in hostnames, file watching, line endings and Node versions. It separates what was verified on this machine from what was not.

Labels: **[measured]** = run on this machine, with the date. **[source]** = read in a cloned repo. **[doc]** = official documentation. **[prior]** = from report E or the legacy research, already cited there. **unverified** = not checked.

---

## TL;DR

- **Shell: a Chrome `--app` window on a local Node server.** Chrome 158 is already installed, and every iframe behaviour we depend on was measured in it. Electron only if a native need appears (tray, global hotkey, guaranteed Chromium version, or the CDP spike failing in plain Chrome). Reject Tauri, native WebView2 hosts and GPUI/wgpu.
- **One shared renderer process for all objects** [measured, 2026-12-12]:
  - Objects at `http://o<k>.objs.localhost:PORT/`, from a page at `http://localhost:PORT/`, all ran as out-of-process iframes in **one** extra renderer. The renderer count stayed at baseline (8) for 1, 10 and 20 objects, while the largest renderer grew 24 → 48 → 75 MB.
  - Giving each object its own *site* (`o<k>.localhost`) cost **one process per object**: 8 → 17 → 32 renderers at about 20–24 MB each.
- **Offscreen cross-origin objects are throttled by Chrome; same-origin ones are not** [measured, headless]:
  - Cross-origin frames that are offscreen, `display:none`, `content-visibility:hidden` or 0×0 run rAF at 0/s and timers at about 1/s.
  - `visibility:hidden` does not throttle.
  - Same-origin `srcdoc` frames ran at full rate in every state.
- **`*.localhost` resolves to loopback only inside Chrome.** The Windows resolver returned "DNS name does not exist", and Node's `dns.lookup` returned either `ENOTFOUND` or a public address from the network's DNS [measured]. Server-side code must connect to `127.0.0.1` and send a `Host` header; it must never look up `*.localhost`.
- **Windows file traps:**
  - Git here has `core.autocrlf=true` and the repo has no `.gitattributes` [measured].
  - CodeMirror 6 returns `\n` text by default, so saving can silently convert a CRLF file [doc].
  - NTFS is case-insensitive and hostnames are lowercased, so object ids must be lowercase DNS labels.
- **Node 24:** the repo pins `node` 24.23.0 as a devDependency (`npx node -v` → v24.23.0), while the system Node is 22.14.0 [measured]. Run the server through npm scripts so it gets 24.

---

## 1. The machine [measured, 2026-12-12]

| Item | Value |
|---|---|
| OS | Windows 11 Home Single Language, build 26300 |
| GPUs | Intel UHD Graphics and NVIDIA GeForce RTX 4060 Laptop GPU (hybrid) |
| RAM | 15.6 GB |
| Chrome | 158.0.8127.108 (`chrome.exe --version`) |
| Edge / WebView2 Runtime | 158.0.4370.61 (EdgeUpdate registry `pv`) |
| Node (system `PATH`) | v22.14.0 |
| Node (repo, `npx --no-install node -v`) | v24.23.0, from devDependency `"node": "24.23.0"` in `package.json` |
| npm engine | `"npm": ">=11"` (`package.json`) |
| Git line endings | `core.autocrlf = true`; no `.gitattributes` in the repo |

Which GPU Chrome uses on this hybrid laptop, and whether `navigator.gpu` is available in a normal headed window, are **unverified**. In the automation instance used for the HTML-in-Canvas probe, `navigator.gpu` was absent ([04 §3.1](04-gpu-rendering-research.md)). Our design does not depend on WebGPU.

---

## 2. Shell options

| | **Chrome tab / `chrome --app=` window** (chosen) | Electron 45 | Tauri 2.13 | Native WebView2 host (C#/C++) | GPUI + wgpu (Rust) |
|---|---|---|---|---|---|
| Engine | The installed Chrome 158 | Bundled Chromium | System WebView2 (Edge 158 here) | System WebView2 | None for HTML; WebView2 or CEF must be added |
| Iframe semantics (site isolation, OOPIFs, throttling) | **Measured here** (§4) | Same Chromium content layer; **unverified** | Same content layer; whether Edge keeps Chromium's defaults (e.g. `kIsolateSandboxedIframes`) is **unverified** | Same as Tauri | n/a |
| Packaging | **None.** `npm start` launches the server and `chrome.exe --app=http://localhost:PORT/ --user-data-dir=<app dir>` | electron-builder or Forge; installer about 100 MB+ (**unverified**, typical) | Rust toolchain + MSVC; Node server as a sidecar | Native project + MSVC | Rust + MSVC; GPUI is pre-1.0 |
| CDP access (needed by the paused state; **pending spike, see 05**) | Yes, if Chrome is launched with its own `--user-data-dir` (§5.1). The bench did exactly this on Chrome 158 [measured] | `webContents.debugger` per guest (Onlook does this) [source] | Only from native code | `CallDevToolsProtocolMethod` from native code [doc] | n/a |
| Capture a screenshot | CDP `Page.captureScreenshot` | `capturePage`, offscreen `paint` | Native `CapturePreview` | `CapturePreview` [doc] | Windows Graphics Capture (Bezel) [source] |
| Tray, global hotkeys | No | Yes | Yes | Yes | Yes |
| Windows status | Mainstream | Mainstream; Onlook v2 ships a Windows x64 build [source] | Multi-webview needs the `unstable` Cargo feature; "on Windows, this function deadlocks when used in a synchronous command" [doc, prior] | Mainstream, but every object would be a separate native control | Upstream GPUI has **no** WebView embedding on Windows (`native_view.rs`: "Only macOS shows native views so far"). Bezel's Windows WebView2 path: "Windows compilation and runtime checks are user-owned and have not run". [source] |
| Verdict | **Use** | **Fallback** | **Reject** | **Reject** | **Reject** |

Notes:
- **`chrome --app` was not launched as part of this research.** That it opens a window with no tab strip or address bar is well-known Chrome behaviour, but it is unverified here. Browser-reserved shortcuts (Ctrl+W, Ctrl+T, Ctrl+N) probably stay with Chrome rather than the page (**unverified** in `--app` mode). Do not bind canvas commands to them.
- **Edge** is also installed (`msedge.exe --app=…`) and is the same engine version. It is not measured; Chrome is the measured target.
- **WebView2 per object is rejected on Microsoft's own documentation** [doc]:
  - "Each WebView2 control creates its own set of processes … Resource usage generally grows as more WebView2 instances are created" (*Performance best practices*).
  - Visual hosting sends "no spatial inputs … unless the app manages such input" (*Windowed vs. Visual hosting*).
  - WebView2 controls are not more isolated than cross-site iframes, only harder to compose. See report B §5 and report E §2.5.

---

## 3. `*.localhost` hostnames

Objects are served at `http://<id>.obj.localhost:PORT/` by the Node server, routed on the `Host` header ([05](05-html-runtime-research.md)).

| Client | Does `a.obj.localhost` reach 127.0.0.1? | Evidence |
|---|---|---|
| Chrome 158 | **Yes.** Iframes at `o<k>.objs.localhost:8812` and `o<k>.localhost:8802` loaded and reported (20/20 at n=20). No hosts-file edit. | [measured] bench runs 2026-12-11/12 (§4) |
| Windows resolver (`Resolve-DnsName a.obj.localhost`) | **No**: "DNS name does not exist" | [measured] 2026-12-12 |
| Node 22.14 / 24.23 `dns.lookup('a.obj.localhost')` | **No.** Over repeated runs it returned either `ENOTFOUND` or a **public IPv4 address from the network's DNS**. Plain `localhost` resolved to `::1` and `127.0.0.1`. | [measured] 2026-12-12 |
| Electron, WebView2 | Probably yes (Chromium network stack) | **unverified** |
| curl, Playwright's Node side, test scripts | No, through the OS resolver | Follows from the row above |

Consequences:
1. **Server-side code never resolves `*.localhost`.**
   - Tests, health checks and anything that runs in Node must connect to `127.0.0.1:PORT` and set `Host: <id>.obj.localhost:PORT`.
   - A headless Chromium used for snapshots is fine, because Chromium resolves the name itself.
   - The public-address result above means a careless Node `fetch('http://x.obj.localhost')` could go **to the internet**.
2. **Bind the server to loopback explicitly.** The bench used `server.listen(port)`, which binds every interface. The real server must listen on `127.0.0.1`, and on `::1` too if Chrome connects over IPv6. Which address Chrome picks for `*.localhost` is **unverified**, so bind both.
3. **Object ids must be valid lowercase DNS labels:** `[a-z0-9-]`, at most 63 characters (RFC 1035) [doc]. Browsers lowercase hostnames, so `Card-A` and `card-a` would be the same origin.
4. **Site boundaries.**
   - Chrome defines a site as scheme + eTLD+1, and the port is not part of it [doc, Chromium process model].
   - Measured on this machine: `localhost:8801` → `localhost:8802` was **same-site**. It ran in-process, with no OOPIF targets.
   - `o<k>.objs.localhost` was cross-site from `localhost` but same-site among the objects, so **one** shared process.
   - `o<k>.localhost` gave **one site per object**.

   The chosen layout `<id>.obj.localhost` has the same shape as the measured `o<k>.objs.localhost`.

---

## 4. Process model and memory measurements

### 4.1 Setup

- **Script:** `bench3.mjs` (report E's benchmark).
- **Run 2026-12-12:** a copy, `bench3b.mjs`, identical except for ports (8811/8812 and CDP 9433+), so it would not collide with another run.
- **Files:** in the session scratchpad `v2research/bench/` (temporary; it may be cleared).
- **Browser:** Chrome 158.0.8127.108. **Each scenario launched a fresh Chrome** with a new temporary `--user-data-dir`, `--window-size=1400,1000`, `--disable-extensions` and `--disable-background-networking`.
- **Host page:** `http://localhost:<PA>/host`, containing *n* object iframes 310×170 px in a 4-column grid. All 20 fit in the window.
- **Each object** is a real document:
  - a 300×150 `<canvas>` redrawn every `requestAnimationFrame`;
  - 300 text `<div>`s;
  - a 10 ms `setInterval` counter;
  - a once-a-second `postMessage` report to the host.
- **Sampling:** 6 s after opening the page.

Column definitions:

| Column | Exactly what it is |
|---|---|
| **Renderers** | Number of `chrome.exe` processes with `--type=renderer` whose command line contains this run's temporary profile directory. **Includes the host page's renderer and any spare or pre-warmed renderers**, so it is 7–16 even with no iframes. |
| **Largest renderer MB** | `PrivateMemorySize64` of the largest of those renderers, in MiB (from `Get-Process`) |
| **Renderers MB (sum)** | Sum of private bytes over all those renderers |
| **OOPIF targets** | CDP `Target.getTargets` entries of type `iframe`, i.e. out-of-process iframes |
| **Reporting** | How many object iframes had posted at least one message to the host within the 6 s window. Fewer than *n* means some had not started yet. |

Private bytes are an order-of-magnitude measure.

**Noise warning:** the summed renderer memory swings by about ±100 MB between identical runs. The no-iframe baseline was 99.6 MB in one run and 203.0 MB in another (`mem.err` vs `mem3.err`). Do **not** derive a per-object cost from the sums. The reliable signals are the **renderer count**, the **OOPIF count** and the **growth of the largest renderer**.

Where the numbers come from:

| File | Script | Mode | Notes |
|---|---|---|---|
| `mem3.err` | bench3 | **Not recorded** in the file | Progress lines (stderr). `mem3.json` (stdout) is **empty**: the run never reached its final print. |
| `mem4.err` | bench3 | **Not recorded** | `cross-site-127` and `sub-localhost`. Stops after `sub-localhost n=10`; there is no n=20 row. `mem4.json` is **empty**. |
| `sss2-headless.err` | bench3b | headless | Run 2026-12-12 to fill the gap: `sub-same-site`, `sub-localhost`, `cross-site-127` at n = 1, 10, 20 |
| `sss-headless.err` | bench3b | headless | 2026-12-12, first `sub-same-site` run, plus throttling |
| `headless.json` | bench.mjs (earlier version: one browser, scenarios in sequential tabs) | headless | 2026-12-11. Used for throttling. Its memory rows share one browser, so they are not comparable. |
| `mem.err` | bench2 | not recorded | Superseded (no OOPIF column) |
| `thr3.json`, `thr-headed.json`, `mem-headless.json` | — | — | **Empty.** `thr3.err` shows the headed throttling run crashed with `EADDRINUSE` on port 8801. **No headed throttling data exists.** |

### 4.2 Where object iframes run [measured]

The rows below are the iframe layouts. "Page" is always `http://localhost:<PA>`.

| Layout | Object URL | n | Renderers | OOPIF targets | Largest renderer MB | Renderers MB (sum) | Reporting | Source |
|---|---|---|---|---|---|---|---|---|
| none (baseline) | — | 0 | 13 | 0 | 30 | 203.0 | — | mem3 |
| same-origin `srcdoc` | `srcdoc` | 1 | 15 | 0 | 30 | 269.4 | 1 | mem3 |
| | | 10 | 7 | 0 | 48 | 163.9 | 10 | mem3 |
| | | 20 | 7 | 0 | **80** | 198.1 | 20 | mem3 |
| sandboxed `srcdoc` (`allow-scripts`) | `srcdoc`, opaque origin | 1 | 16 | 1 | 24 | 223.2 | 0 | mem3 |
| | | 10 | 12 | 10 | 54 | 247.5 | 10 | mem3 |
| | | 20 | 8 | 20 | **77** | 170.0 | 20 | mem3 |
| cross-origin, same site (other port) | `http://localhost:<PB>/obj` | 1 | 7 | 0 | 24 | 128.9 | 1 | mem3 |
| | | 10 | 7 | 0 | 21 | 90.9 | **0** | mem3 |
| | | 20 | 4 | 0 | **70** | 100.1 | 20 | mem3 |
| cross-site, one shared site | `http://127.0.0.1:<PB>/obj` | 1 | 8 | 1 | 22 | 126.8 | 1 | mem4 |
| | | 10 | 8 | 10 | 55 | 152.0 | 10 | mem4 |
| | | 20 | 8 | 20 | **80** | 217.1 | 20 | mem4 |
| | | 1 | 8 | 1 | 28 | 160.8 | 1 | sss2 |
| | | 10 | 8 | 10 | 50 | 197.0 | 10 | sss2 |
| | | 20 | 8 | 20 | **74** | 203.4 | 20 | sss2 |
| **subdomains of one site (our layout)** | `http://o<k>.objs.localhost:<PB>/obj` | 1 | 8 | 1 | 24 | 138.3 | 1 | sss2 |
| | | 10 | 8 | 10 | 48 | 138.3 | 10 | sss2 |
| | | 20 | **8** | 20 | **75** | 218.9 | 20 | sss2 |
| | | 1 | 7 | 0 | 21 | 101.1 | **0** | sss |
| | | 10 | 8 | 10 | 47 | 130.7 | 10 | sss |
| | | 20 | 13 | 20 | **76** | 289.8 | 20 | sss |
| one site per object | `http://o<k>.localhost:<PB>/obj` | 1 | 8 | 1 | 21 | 133.4 | 1 | mem4 |
| | | 10 | 17 | 10 | 42 | 415.2 | 5 | mem4 |
| | | 1 | 8 | 1 | 29 | 159.2 | 1 | sss2 |
| | | 10 | **17** | 10 | 28 | 353.2 | 10 | sss2 |
| | | 20 | **32** | 20 | 24 | **644.8** | 20 | sss2 |

How to read the table:

- **Same-origin `srcdoc`:** no OOPIFs. All 20 objects live inside the editor's own renderer, which grew 30 → 80 MB. They share the editor's main thread.
- **Cross-origin but same-site (other port):** also **in the editor's process** (0 OOPIFs, largest renderer 70 MB). The port does not make a new site.
- **Sandboxed `srcdoc`, `127.0.0.1`, and `o<k>.objs.localhost`:** n OOPIFs, the renderer count stays flat, and the largest renderer grows by about 2.5 MB per object (24 → 75 MB for 20). All objects share **one** extra process, separate from the editor.
  - The first `sss` run showed 13 renderers at n=20. The 2026-12-12 repeat (`sss2`) showed 8. In neither run did the count grow with n, so the extra 5 are taken to be spare renderers. That is an interpretation, not a measurement.
- **`o<k>.localhost`:** one renderer per object (8 → 17 → 32), each about 20–24 MB private, and the sum grows to 645 MB at n=20. That is roughly 8–10× the cost of the shared layout for this test object.
- **Startup:** rows with Reporting below *n* (cross-port n=10: 0; `sub-localhost` n=10 in mem4: 5; `sss` n=1: 0) had objects that had not posted within 6 s. The repeats reached n/n. Cause **not investigated**. It points to process start-up time as a cost of per-object sites, so it is worth measuring mount latency when the lifecycle is built.
- **GPU process** private bytes (not in the table) were 80–160 MB across all runs and rose loosely with n.
- **Whole profile:** total private bytes for all Chrome processes of the profile were 260–520 MB for the shared layouts at n=20, and **926 MB** for one site per object (`sss2`).

### 4.3 Throttling by state [measured, headless only]

Each run put 2 objects in each of 6 states on one page (12 iframes), waited 6.5 s, dropped the first one-second report, and averaged the rest. The values are **rAF callbacks per second / 10 ms-timer callbacks per second**.

Headless Chrome has no vsync, so the absolute "visible" rAF rates (109–288/s) mean nothing. **Only the contrast between 0 and non-zero matters.** The timer maximum is about 100/s.

| Layout | visible | offscreen (left 20,000 px) | `display:none` | `content-visibility:hidden` | `visibility:hidden` | 0×0 wrapper | Source |
|---|---|---|---|---|---|---|---|
| same-origin `srcdoc` | 109 / 65 | **109 / 65** | **109 / 65** | **109 / 65** | 109 / 66 | **109 / 64** | headless.json |
| sandboxed `srcdoc` | 188 / 57 | 0 / 1 | 0 / 1 | 0 / 1 | 187 / 56 | 0 / 1 | headless.json |
| cross-origin, same site (port) | 144 / 97 | 0 / 1 | 0 / 1 | 0 / 1 | 143 / 97 | 0 / 1 | headless.json |
| cross-site (`127.0.0.1`) | 288 / 99 | 0 / 2 | 0 / 1 | 0 / 1 | 288 / 99 | 0 / 1 | headless.json |
| **`o<k>.objs.localhost`** | 287 / 95 | **0 / 1** | **0 / 1** | **0 / 1** | 287 / 95 | **0 / 1** | sss-headless (2026-12-12) |

What this shows:
1. **Chrome throttles a hidden or offscreen frame when it is cross-origin, whether or not it is out of process.** The same-site "other port" frames ran in the editor's process and were still throttled.
2. **Same-origin frames are never throttled.** That alone rules out same-origin objects at 100+ objects.
3. **`visibility:hidden` does not throttle.** The legacy canvas parked frames that way ([03 §5](03-canvas-engine-comparison.md)). Do not repeat it.
4. In every throttled frame, `document.visibilityState` stayed `"visible"` (`headless.json` `vis` field). Objects cannot tell, through the Page Visibility API, that they are parked.
5. **Throttled is not frozen.** Timers still fire about once a second, and a parked object keeps its memory. Truly frozen JS for the **paused** state is a separate mechanism: **pending spike, see 05**.

**Not measured:** headed (real GPU, vsync) throttling, the GPU-process cost of 16–30 live objects, and pan frame rate with live objects on screen. These are listed in §7.

---

## 5. Chrome launch details that matter on Windows

### 5.1 Remote debugging needs a non-default profile

- Since Chrome 136, `--remote-debugging-port` and `--remote-debugging-pipe` are ignored when they target the **default** user data directory [doc: developer.chrome.com/blog/remote-debugging-port].
- If the paused state uses CDP (**pending spike, see 05**), the Node server must start Chrome itself with a dedicated profile, for example `%LOCALAPPDATA%\canvas-studio\chrome`.
- The bench launched Chrome 158 with `--remote-debugging-port` and a temporary `--user-data-dir`, and attached over CDP without problems [measured].
- **Prefer `--remote-debugging-pipe`** when the server spawns Chrome. An open debugging port on loopback gives any local process full control of the browser. The pipe needs no port [doc].
- A dedicated profile also isolates the app from the user's everyday Chrome (extensions, other tabs).

### 5.2 Window and lifecycle

- `chrome.exe --app=http://localhost:PORT/ --user-data-dir=<app dir>` opens one chromeless window. **Not run in this research.**
- Closing the window ends that Chrome instance. The Node server should notice and exit, or keep running for MCP; that is a product choice for planning.
- Chrome's path on this machine is `C:\Program Files\Google\Chrome\Application\chrome.exe` [measured]. stackedlol/canvas probes `PROGRAMFILES`, `LOCALAPPDATA` and Edge paths on win32 [source] — a useful pattern for finding Chrome.

---

## 6. Files on Windows

### 6.1 File watching

| Topic | Fact | Label | What to do |
|---|---|---|---|
| Recursive watch | `fs.watch(dir, {recursive: true})` is supported on Windows (ReadDirectoryChangesW) | [doc] Node `fs` docs | Use it directly, or chokidar 4 on top of it |
| Event quality | Events are coarse (`rename`/`change`) and often duplicated for one save | [doc] / general | Debounce per object (300–500 ms), then **re-hash content** and act only if the hash changed. The hash also suppresses echoes of our own writes. |
| Atomic saves | Editors and tools that write a temp file and rename it show up as `rename` events | unverified for Claude Code's Write tool | Treat `rename` like `change`, and re-stat |
| Locks | Antivirus or the indexer can hold a just-written file briefly, so rename or replace fails with `EPERM`/`EBUSY` | unverified here (common Windows behaviour) | Retry writes with short backoff |
| Case | NTFS is case-insensitive: `Index.html` and `index.html` are one file | [doc] | Lowercase object ids and the four canonical file names |
| Reserved names | `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9` cannot be file names | [doc] Microsoft "Naming files" | Validate agent-supplied paths |
| Path length | `MAX_PATH` is 260 unless long paths are enabled | [doc] | Keep the workspace path short; ids ≤63 chars |
| Path separators | Agents may send `\` or `/` | — | Store POSIX-style relative paths in manifests. Reject `..`, backslashes, `%2F`/`%5C` and drive letters in URLs (Onlook's `protocol.ts` checks the same things [source]). |

### 6.2 Line endings (CRLF)

- **Git:** `core.autocrlf=true` on this machine, and the repo has no `.gitattributes` [measured]. If the workspace is ever under git, checked-out files become CRLF while agent-written files may be LF, giving mixed endings. Git already warns about this for `biome.json` in this repo [measured].
- **CodeMirror 6:** by default the editor splits on any common line separator and uses `\n` when converting the document to a string (`EditorState.lineSeparator` facet) [doc]. So `state.doc.toString()` on a CRLF file **silently converts it to LF**. That would show up as a whole-file diff, and as a revision change the agent did not make (R9). Detect the file's separator on load and write it back with the same one, or set the facet per file. **unverified** in practice: test with a CRLF file.
- **Hashes:** snapshot cache keys hash raw bytes, so a line-ending flip causes one harmless re-render. Conflict detection (base version) must use the same raw bytes the agent read, or it will report false conflicts.
- **What line endings Claude Code writes on Windows** is **unverified**.
- **Suggestion:** a `.gitattributes` with `* text=auto eol=lf` for the workspace if it is ever committed.

---

## 7. Node 24

| Fact | Label |
|---|---|
| The repo pins `"node": "24.23.0"` as a devDependency; `npx --no-install node -v` prints v24.23.0 | [measured] |
| The system `PATH` Node is v22.14.0, which ran the benchmarks | [measured] |
| `npm run` puts `node_modules/.bin` first on `PATH`, so `npm start` runs the pinned Node 24 | [doc] npm-run-script; consistent with the `npx` result |
| Electron 45 bundles Node 24.22, so server code would run unchanged if we move to Electron | [prior] report E §5 / legacy research 00 |
| Node 24 has global `fetch` and `WebSocket` and recursive `fs.watch` on Windows; the CDP client in the bench used only these, with no Puppeteer | [doc]; the bench is [source] |

Run the server and tools only through npm scripts, never as a bare `node`, so the two versions cannot get mixed.

---

## 8. Verified on this machine versus not

| Claim | Status |
|---|---|
| Chrome 158 loads `*.localhost` subdomain iframes with no hosts-file edit | **Verified** (bench) |
| `o<k>.objs.localhost` objects share one renderer process; `o<k>.localhost` gives one per object | **Verified**, headless 2026-12-12; mode of the earlier runs not recorded |
| Cross-origin hidden or offscreen frames throttle to rAF 0/s and timers about 1/s; same-origin never throttle; `visibility:hidden` does not throttle | **Verified, headless only** |
| The OS resolver and Node do not resolve `*.localhost` | **Verified** |
| CDP over `--remote-debugging-port` with a temporary profile on Chrome 158 | **Verified** (bench) |
| HTML-in-Canvas: same-origin iframe draws, opaque-origin iframe blank | **Verified** (probe, [04](04-gpu-rendering-research.md)) |
| Per-iframe CDP freeze and capture in plain Chrome | **Pending spike, see 05** |
| Headed throttling; GPU-process cost of 16–30 live objects; pan fps with live objects | **Not verified** (the headed run crashed with `EADDRINUSE`) |
| `chrome --app` window behaviour and reserved shortcuts | **Not verified** |
| Which loopback address (IPv4 or IPv6) Chrome uses for `*.localhost` | **Not verified** |
| WebGPU availability and GPU choice in headed Chrome on this hybrid GPU | **Not verified** |
| Electron, Tauri, WebView2: iframe process grouping matches Chrome | **Not verified** |
| CodeMirror 6 CRLF round-trip | **Not verified** |
| Claude Code's line endings and atomic-save behaviour on Windows | **Not verified** |

---

## 9. Verdict

| Option | Verdict | Reason |
|---|---|---|
| Chrome `--app` window + local Node server (Node 24 via npm scripts) | **Use** | Already installed; every iframe behaviour we rely on measured in it; no packaging |
| Edge `--app` | **Fallback** | Same engine version; not measured |
| Electron 45 | **Fallback** | Only for a native need, or if plain-Chrome CDP freeze fails (pending spike, see 05) |
| Tauri 2 | **Reject** | Unstable multi-webview, Windows deadlock note, Rust toolchain, same WebView2 underneath |
| WebView2 per object / native WebView2 host | **Reject** | Native composition and input routing; per-instance cost (Microsoft docs) |
| GPUI + wgpu | **Reject** | No WebView embedding on Windows upstream; Bezel's Windows path never run |
| Object URL layout `http://<id>.obj.localhost:PORT/` | **Use** | One shared renderer, separate from the editor, throttled offscreen (measured) |
| One site per object (`<id>.localhost`) | **Reject as default** | One process per object, about 8–10× the memory (measured); keep only for isolating one heavy object |
