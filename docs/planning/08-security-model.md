# Planning 08 · Security model

A personal, single-user, local tool. The threats that matter are not "attackers on the internet" but: **code inside one object** (agent-written, may pull CDN scripts) reaching the app, the files, or other objects; **web pages in the user's normal browser** reaching the local server; and **other local processes** reaching the debug port.

---

## 1. Trust boundaries

| Party | Trust | Can do |
|---|---|---|
| User (app UI) | full | everything |
| Claude Code via MCP | full (the user invited it) | everything the tools allow; no raw filesystem through us |
| Object code (in its iframe) | **untrusted** | run JS in its own origin, use its own storage, call the network, talk to the app only through its MessagePort's fixed message types |
| Other websites in the user's browser | none | nothing |
| Other local processes | out of scope | (same user can already read the files) |

## 2. Object isolation

- Each object is served from **its own origin** `http://<id>.obj.localhost:4317`, which is a **different site** from the app at `http://127.0.0.1:4317` → same-origin policy blocks DOM/JS access to the app and to sibling objects; site isolation puts objects in a separate renderer process from the app ([research 05](../research/05-html-runtime-research.md)).
- iframe `sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads"`: `allow-same-origin` keeps the object's *own* origin (so `localStorage` works); it is safe only because that origin differs from the app's. Top-level navigation of the app is blocked (no `allow-top-navigation`).
- Object server answers only for paths inside `objects/<id>/`: rejects `..`, absolute paths, backslashes, encoded separators, symlinks leaving the folder (port of Onlook `protocol.ts` rules).
- Object responses carry `Cache-Control: no-store` and `Cross-Origin-Resource-Policy: same-site`.
- No CSP restricting the network by default (objects may load Tailwind/GSAP from CDNs, interview Q5). A per-workspace option can add `connect-src 'self'` later.

## 3. App ↔ object messages

- One `MessageChannel` per frame, port transferred with `postMessage(…, objectOrigin, [port])`.
- App accepts only known message types (`error`, `console`, `wheel`, `escape`, `size`, `paused`, `resumed`) with schema checks; ignores everything else.
- Objects never receive file paths, tokens, or other objects' data.

## 4. Server endpoints

- Listens on `127.0.0.1` only.
- **Host check** on every request: app routes need `127.0.0.1:<port>` (`localhost:<port>` gets a redirect to it, so there is one app origin); object routes need `<valid-id>.obj.localhost:<port>`. Anything else → 421/403. Blocks DNS rebinding (legacy `security.ts`, tested).
- **Origin check** on `/api`, `/ws`, `/mcp`: a present `Origin` must equal the app origin. Objects (`*.obj.localhost`) and any website → 403. Claude Code sends no `Origin`.
- MCP runs without a token: the Host+Origin checks block browsers; any local process could already read the workspace files. Documented trade-off; a token can be added later without changing tools.
- Body limits: 2 MB per file, 20 MB per request, 200 files per object.

## 5. Chrome debugging port (only if the Phase 1 spike picks CDP frame control)

- The server launches the app window itself with a **dedicated profile** (`.canvas/chrome-profile`, never the user's normal profile — Chrome 136+ also refuses remote debugging on the default profile) and `--remote-debugging-port=0` (random port), read back from `DevToolsActivePort`.
- Port bound to loopback; `--remote-allow-origins` not set, so web pages cannot open the DevTools WebSocket.
- Only the server attaches; it only touches targets whose URL is on `*.obj.localhost:<port>`.
- Residual risk: another local process could find and use the port while the app runs. Accepted for a personal tool (same user can already do worse); noted in the README.

## 6. What we don't do

No auth, no accounts, no TLS, no remote access, no telemetry.
