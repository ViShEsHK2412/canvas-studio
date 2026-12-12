# 05 · HTML runtime research

How each object's real HTML/CSS/JS runs: isolation, process model, lifecycle (live / paused / unloaded), capture, hot updates and errors. Sources: research report E (runtime, editor, shell), D (Onlook, Design Studio, Canvi, stackedlol), the CDP spike and the Phase 1 benchmark ([10](10-benchmarks.md)). Labels: **[measured]** on this machine, **[source]** code read at a named commit, **[doc]** official docs, otherwise *unverified*.

---

## TL;DR

| Question | Answer |
|---|---|
| Runtime | **Cross-origin iframe per object**, served by our Node server at `http://<id>.obj.localhost:4317/` from `objects/<id>/`. Real files, real relative URLs, JS and CSS isolation, own `localStorage`. |
| Process model | App (`127.0.0.1`) and objects (`obj.localhost`) are different sites → objects render out of process; **all objects share one renderer process** [measured]. One site per object (`<id>.localhost`) gives one process each, at 3× CPU and 2.3× memory for no frame-rate gain [measured, 10 S6]. |
| Pausing | **Cooperative pause in the injected stub** (rAF, timers, Web Animations, media): 16 objects idle at 0.7 cores instead of 4.6–8, state kept [measured]. Onlook's CDP `Debugger.pause` works per frame only with one process per object [measured], so it is rejected. |
| Offscreen | Chrome throttles hidden/offscreen cross-origin frames by itself: rAF 0/s, timers ~1/s [measured headless; research 07]. |
| Camera motion | **Live frames must not be visible while the camera moves**: zooming over visible frames re-rasterises each one (24–56 fps); hiding them gives 143 fps pan / 129 fps zoom [measured, 10 S11]. Show snapshots during motion. |
| Capture | CDP from the server to the app window: `Page.captureScreenshot` on the **app page** with `clip` = the frame's rect, ~40 ms [measured]. Only works for frames on screen; hidden/offscreen → blank. Headless thumb renderer (playwright-core, ~85–170 ms per object [measured, F]) for objects never seen live. |
| Hot update | CSS: stub swaps `<link>` for `<style>`, no reload. HTML/JS: reload after debounce, keep last good on parse error. |
| Errors | Stub forwards `error`, `unhandledrejection`, resource errors and console with file:line (real files → real URLs). |

---

## 1. Isolation options

| Option | JS isolation | CSS isolation | Process | Offscreen throttling | Storage | Real files | Verdict |
|---|---|---|---|---|---|---|---|
| Plain DOM in the app | none | none | app's | none | app's | no | reject |
| Shadow DOM | **none** (same realm) | partial (selectors only; inherited props, `@font-face`, `@keyframes` leak) | app's | none | app's | no | reject |
| Same-origin iframe | **none** (`parent.document` reachable) | full | app's main thread | **never** [measured] | app's | yes | reject for JS objects |
| Sandboxed srcdoc (`allow-scripts`, opaque origin) | yes | full | out of process, shared (Chrome 127+ `kIsolateSandboxedIframes`) [source + measured] | yes | **broken** (opaque origin) | no | fallback |
| **Cross-origin iframe, `<id>.obj.localhost`** | yes | full | out of process, one shared [measured] | yes [measured] | own origin | **yes** | **chosen** |
| Cross-origin, one site per object (`<id>.localhost`) | yes | full | one per object [measured] | yes | own | yes | only for a future "isolate this heavy object" toggle |
| WebView2 per object | yes | full | per site | app-managed | own | yes | reject: native HWND composition, input routing, blurry scaling [doc] |

Sandbox attribute: `allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads`. `allow-same-origin` keeps the object's own origin (storage works) and is safe because that origin is a different site from the app. No `allow-top-navigation`.

**`*.localhost` resolves only inside Chrome** [measured, research 07]: Windows DNS and Node's `dns.lookup` do not resolve it. Server-side code (thumb renderer, tests) must connect to `127.0.0.1` with a `Host` header, or launch Chrome, which resolves it itself.

## 2. Process model [measured]

From research 07's headless run and the CDP spike (headed):

| Object hostnames | Renderer processes for 12–20 objects | Objects share a process? |
|---|---|---|
| `o<N>.obj.localhost` (one site) | flat (+1 for all objects) | yes |
| `o<N>.localhost` (site per object) | +1 per object, ~35 MB each | no |

Consequence: in the shared process, one object's busy main thread slows the other objects (not the app). A runaway loop in one object stalls all live objects until it is unloaded — planning/09 Phase 7 adds a hang guard.

## 3. Lifecycle

| State | DOM | CPU | Memory | Shown |
|---|---|---|---|---|
| **live** | iframe visible, running | full | full | the page |
| **paused** | iframe kept; stub pause (rAF, timers, animations, media held) | ~0 | kept | the page's last frame (still painted) or its snapshot |
| **unloaded** | iframe removed | 0 | 0 | snapshot |

- **Who is live**: Design Studio `liveViews.ts` (MIT, `c414168`, 83 lines, no imports) — count + area budget, 1 mount per 150 ms, LRU eviction with 5 s grace, sweep every 3 s. Lifted as is.
- **What non-live looks like**: Onlook's idle pipeline idea (`apps/studio/src/main/frames/activity.ts`, Apache-2.0, `056dd93`): picture first, then freeze, never during a camera gesture, wake reverses. Our freeze is the stub's cooperative pause instead of CDP.
- **Cooperative pause coverage**: rAF callbacks, `setTimeout`/`setInterval` callbacks (held once per function, run once on resume), `document.getAnimations()` (CSS animations/transitions, WAAPI, which GSAP does not use), `<video>/<audio>`. **Not covered**: GSAP's own ticker uses rAF (covered), but Web Workers, WebSockets, `requestIdleCallback` and busy loops keep running. Good enough for agent-written variants; measured 0.59–0.73 cores for 9–16 paused objects.
- **`moveBefore` parking** (tldraw example): whether it keeps a cross-origin frame's state is unverified; the frame manager keeps iframes in one container and never re-parents them, so it is not needed.

## 4. Camera motion (the decisive measurement)

[10](10-benchmarks.md) S4/S9/S10/S11/S12: with ~10 visible live frames, pan runs at 50 fps (animated) or ~120 fps (paused/static), and zoom at 31–56 fps **whatever the content does**, because each zoom step re-rasterises every out-of-process frame at the new scale. Hiding the frames while the camera moves gives 143 fps pan and 129 fps zoom. So:

- On gesture start: every live frame is hidden and its snapshot shown in place; frames are stub-paused (they are invisible anyway).
- 150 ms after the last camera change: frames are shown again and resumed; the live budget pass runs.
- If an object has no snapshot yet, its frame stays visible during the gesture (correct but slower). Snapshots are taken as soon as a frame settles, so this window is short.

## 5. Capture and freeze through CDP (spike, 2026-12-12)

The server launches the app window itself (dedicated `--user-data-dir`, `--remote-debugging-port` on 127.0.0.1) and attaches over CDP.

| Call | Where | Result |
|---|---|---|
| `Target.setAutoAttach {autoAttach, flatten}` | app page session, after load | every object iframe becomes a target |
| `Page.captureScreenshot {clip}` | **app page** session, clip = frame rect (CSS px) | works; median ~40 ms PNG, ~35 ms JPEG; output = CSS size × DPR |
| `Page.captureScreenshot` | iframe session | refused: "only on top-level targets" |
| capture of an offscreen frame | — | blank image (Chrome does not paint offscreen frames) |
| capture with the window minimized | — | hangs → skip while `document.visibilityState === 'hidden'` |
| capture with the window covered | with `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding` | works |
| Onlook freeze (`Debugger.enable`, `Animation.setPlaybackRate 0`, `Debugger.pause`, `Runtime.evaluate 'void 0'`; wake `Debugger.disable`, rate 1) | iframe session | works and resumes in the same state, 85–180 ms to pause — **freezes every object sharing the process** |
| `Page.setWebLifecycleState`, `Emulation.setScriptExecutionDisabled`, `Emulation.setCPUThrottlingRate` | iframe / page | unusable (top-level only / breaks rAF / whole process) |

Onlook's capture (`picture.ts:61`, Electron `capturePage({stayHidden, stayAwake})`) can capture hidden guests; plain Chrome cannot. Ideas kept from it: wait two rAF frames before capturing, reject single-colour images (`hasInk`), send `mouseLeave` first so hover styles don't get baked in.

**Decision:** CDP is used for **capture only**, from the app page with a clip, while the frame is visible. Freezing is the stub's job. Electron is not needed.

## 6. Hot updates and errors

- **CSS**: app posts `{type:'css', file, text}`; stub replaces `<link href=file>` with `<style data-canvas-file>` (or updates it). No reload, JS state kept.
- **HTML/JS**: write file → reload the frame after 400 ms debounce. A JS parse check runs first (lezer/acorn); on a syntax error the last good page stays and a diagnostic is shown (CodePen's behaviour).
- **Errors**: stub hooks `error` (capture phase, so resource errors too), `unhandledrejection` and `console.*` (100 messages/s cap), with file paths made relative to the object. Scripts from CDNs without `crossorigin` report "Script error." (browser muted-errors rule).

## 7. Verdicts

| Item | Verdict |
|---|---|
| Cross-origin iframe on `*.obj.localhost`, shared process | **use** |
| One site per object | reject as default (cost), keep as a possible per-object toggle |
| Stub cooperative pause | **use** |
| Onlook CDP freeze | reject (freezes neighbours in the shared process) |
| CDP clip capture from the app page | **use** for live/visible frames |
| playwright-core thumb renderer (installed Chrome) | **use** for objects never seen live |
| Hide frames + show snapshots during camera motion | **use** |
| Design Studio `liveViews.ts` | **lift** (MIT) |
| Onlook `activity.ts` | port the state-machine idea; not the Electron calls |
| Electron shell | not needed for v1 |
