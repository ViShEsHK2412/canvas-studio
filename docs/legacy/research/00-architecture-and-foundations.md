# 00 — Architecture & Phase 0 Foundations: best-practices research

Researched 2026-12-01. Every version below was checked against the npm registry `latest` dist-tag (and publish date) on that day; release schedules were read from `nodejs/Release` and `releases.electronjs.org`. Where a claim comes from memory or could not be confirmed, it says so.

**Machine note:** this dev machine currently has **Node 22.14.0** and **pnpm 12.21.0**. Node 22.14 is below what several recommended packages need (chokidar 6 needs ≥22.22; write-file-atomic 8 needs ^22.22.2 / ^24.15; vite-plugin-checker 1.1 needs ≥22.22). **Install Node 24 LTS before Phase 0.**

---

## TL;DR — decisions

| Concern | Recommendation | Changes PLAN.md? |
|---|---|---|
| Runtime | **Node 24 LTS** ("Krypton", 24.23.0). Same major as Electron 45 bundles (Node 24.22.3) | Yes (Node 22 → 24) |
| Package manager | **pnpm 12** (12.25.1) workspaces + `catalog:` versions. No Turborepo/Nx | No |
| TypeScript | **TypeScript 7.0** (native Go `tsc`, 7.0.2). Per-package `tsconfig` with `noEmit`, no project references | Adds detail |
| Package builds | **None.** Internal packages export `./src/index.ts`. Server runs with Node's built-in type stripping. Add tsdown (0.23.x) only for Electron/packaging later | Adds detail |
| Lint/format | **Biome 2.6** (2.6.9), one tool for TS/JSON/CSS | Adds |
| Tests | **Vitest 5.1** with `test.projects` at the root; Playwright 1.65 | Version bump |
| Editor build | **Vite 8.4** (Rolldown) + `@vitejs/plugin-react` 6.3 + React Compiler 1.0 through the Babel preset | Adds |
| Editor state | Zustand 5.1 for UI/session state, plus a **hand-written `DocMirror`** (normalized `Map<id, Node>` with per-id subscriptions) for document data. Camera and pointer live in plain mutable objects that write CSS directly | Refines |
| Schema | **Zod 4** (4.6.7) instead of Valibot. MCP SDK v2 hard-depends on zod ^4.2 and its docs are Zod-first. Valibot still works (see §3), so this is a recommendation, not a blocker | **Yes** |
| MCP SDK | **v2 split packages**: `@modelcontextprotocol/server` 2.4.0 + `@modelcontextprotocol/node` or `/hono`. `@modelcontextprotocol/sdk` 1.x is the old line | **Yes** |
| HTTP | **Hono 4.13** on `@hono/node-server` 2.1. WebSocket: **`ws` 8.23** in `noServer` mode on the same `http.Server` | Adds |
| Protocol | JSON text frames, versioned envelope, request ids, server-assigned `rev`, coalesced presence | Adds |
| Persistence | Append-only journal (WAL) written right away + debounced atomic snapshot writes; content-hash own-write detection; **chokidar 6** | Version bump |
| Undo | Command ops with inverses captured at apply time. Undo is applied as a *new* forward transaction. No Immer patches, no Yjs/Loro | Confirms |
| UI primitives | **Base UI 1.9** (`@base-ui/react`), styled with **CSS Modules + `tokens.css` custom properties**. Its `NumberField.ScrubArea` gives drag-to-scrub for free | Adds |
| Shortcuts | **tinykeys 4** under your own command registry | Adds |
| Logging | **pino 10** (+ pino-pretty 13 in dev). Logs go to **stderr** in MCP stdio mode | Adds |
| Dev | `pnpm dev` runs two processes (Vite + `node --watch` server); Vite proxies `/api` and `/ws` | Adds |
| **Architecture fix** | `canvas-studio mcp` (stdio) must be a **thin bridge to the single running server**, not a second document owner. Enforce one server per project with a `.canvas/server.json` lock | **Yes** |

---

## 1. Monorepo tooling

### pnpm vs Bun
- **pnpm 12** (latest 12.25.1, 2026-11-29) is a Rust rewrite. It keeps pnpm 11's commands, settings and lockfile, and now reports unknown settings in `pnpm-workspace.yaml` instead of silently ignoring them ([pnpm 12.0 post](https://pnpm.io/blog/releases/12.0), [InfoQ](https://infoq.com/news/2026/09/pnpm-12-rust)). Its strict `node_modules` layout catches undeclared dependencies, which matters when packages are split as finely as in PLAN.md.
- **Bun** installs fast, but using it as the *runtime* would split you from the Node that Electron embeds and that Playwright targets. Bun used only as an installer brings little over pnpm 12. **Stay on pnpm.**
- Use **catalogs** (`catalog:` in `package.json`, versions defined once in `pnpm-workspace.yaml`) so react, zod, typescript and vitest stay at one version across 10 packages.
- Set `engines.node: ">=24.11"` plus `engineStrict`, and add `"packageManager": "pnpm@12.25.1"` so Corepack pins the version.

### Turborepo / Nx
**Not worth it.** They pay off through cached builds of many packages across CI runners. Here there is **no package build step** (see below) and type-checking with TS 7 is fast, so there is nothing to cache. `pnpm -r --parallel <script>` and `pnpm --filter` cover task running. (Current versions for reference: turbo 2.11.13, nx 24.1.0.) Revisit only if CI time ever hurts.

### TypeScript 7 (native) — settings
TypeScript 7.0 went stable on 2026-07-08. It is the Go port, published in the normal `typescript` package with the usual `tsc` binary, and is about 10× faster ([announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)). Points that affect us:
- **`strict` is on by default.** `module` defaults to `esnext`, `types` to `[]` (so `"types": ["node"]` must be set explicitly; the MCP v2 README calls this out), and `noUncheckedSideEffectImports` is on.
- **Removed:** `baseUrl`, `moduleResolution: node/node10/classic`, ES5 target. Use `nodenext` (server/packages) or `bundler` (editor).
- **There is no programmatic API in 7.0** (expected in 7.1). Tools that import `typescript` (typescript-eslint, some dts bundlers) need the `@typescript/typescript6` compatibility package. **Choosing Biome over typescript-eslint avoids this problem entirely.**

**Project references: skip them.** References need `composite` + declaration emit + `.tsbuildinfo` management. With no emit and a fast compiler, give each package its own `tsconfig.json` with `noEmit: true`, extending `tsconfig.base.json`, and run `pnpm -r --parallel typecheck`. The editor gets `lib: ["dom", ...]` and no node types; server packages get `types: ["node"]`. Shared packages (`schema`, `ops`, `codec`) should use neither DOM nor node types, so they stay environment-neutral.

Recommended `tsconfig.base.json` flags (on top of TS 7 defaults):
```jsonc
{
  "compilerOptions": {
    "target": "es2024", "module": "nodenext",           // editor overrides: "module": "esnext", "moduleResolution": "bundler"
    "noEmit": true,
    "verbatimModuleSyntax": true,      // explicit `import type`, required for type stripping
    "erasableSyntaxOnly": true,        // no enums/namespaces/param-properties, so Node can strip types
    "allowImportingTsExtensions": true,// relative imports written as './x.ts' (Node requires the extension)
    "noUncheckedIndexedAccess": true,  // node maps: map[id] is Node | undefined (important here)
    "exactOptionalPropertyTypes": true,// prop missing vs prop: undefined matters for ops/inverses
    "noImplicitOverride": true, "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "isolatedModules": true, "skipLibCheck": true, "resolveJsonModule": true
  }
}
```
`exactOptionalPropertyTypes` adds some friction with schema-inferred types. Keep it anyway: in an op system "unset" and "set to undefined" are different inverses, and the compiler should catch mixing them up.

### ESM only
Use `"type": "module"` everywhere and no CJS output. Everything recommended here is ESM-capable, and Electron 45 / Node 24 load ESM natively.

### Package builds: none (TS source imports)
- Each internal package's `package.json` has `"exports": { ".": "./src/index.ts" }` and `"private": true`.
- **Vite** transforms linked workspace sources natively (their realpath is outside `node_modules`).
- **Node 24** strips types by default (unflagged). I checked that Node follows a pnpm-style symlink to `packages/lib/src/index.ts`: it resolves the realpath and strips the types without raising `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` (tested on Node 22.14 with `--experimental-strip-types`; on Node 24 the flag is unnecessary). Requirements: `erasableSyntaxOnly`, `.ts` extensions on relative imports, no `paths` aliases (use workspace package names), no JSX in server code.
- If `node --watch` startup ever feels slow, use **tsx 4.23** as a fallback.
- **tsdown 0.23.x** (Rolldown-based; tsup 9 still exists but tsdown is the maintained successor in the Vite/Rolldown ecosystem) is needed only later, to bundle the server for Electron or ship a `canvas-studio` npm bin. unbuild (3.6.1, last release Aug 2025) is stale, so skip it.

### Lint / format: Biome 2.6
- **Biome 2.6.9** is a single Rust binary that lints and formats TS, JSX, JSON and CSS (2.6 added Markdown, YAML and SCSS). Its React hooks rules (`useExhaustiveDependencies`, `useHookAtTopLevel`) and import sorting are built in. It does not depend on the TS API, so TS 7 causes no friction.
- **Alternative: oxlint 1.96 + oxfmt 0.81.** oxlint has stable *type-aware* rules via tsgolint (tracks TS 7, 59 of 61 typescript-eslint type-aware rules) ([InfoQ](https://infoq.com/news/2026/09/tsgolint-oxlint-typescript)). That is attractive for `no-floating-promises`, which is a real risk in an async server. But oxfmt is still pre-1.0. If floating promises start biting, add `oxlint --type-aware` as a second linter for those rules only.
- **ESLint 10 + typescript-eslint:** skip. It is slow, needs a lot of config, and needs the TS 6 compatibility shim under TS 7.

### Vitest across packages
**Vitest 5.1.2** (needs Vite ≥6.4, Node ≥22.12). Put one root `vitest.config.ts` with `test.projects: ['packages/*', 'apps/*']`; in v5, inline projects inherit root config without `extends: true` ([Vitest 5 post](https://vitest.dev/blog/vitest-5)). Use `environment: 'node'` for schema/ops/codec, and `happy-dom` or Browser Mode (Playwright provider) only for `ui`/`frame-runtime`. Note the v5 breaking change: `clearMocks` now defaults to true. Playwright **1.65.1** serves both visual tests and the render service (phase 4). Pin it once in the catalog so the server's Chromium and the test Chromium match.

---

## 2. Editor frontend architecture

### React 19 + React Compiler
- React **19.3.1**, React Compiler **1.0** (`babel-plugin-react-compiler` 1.0.0, stable since Oct 2025).
- Vite 8 / `@vitejs/plugin-react` 6 dropped the built-in Babel step. Enable the compiler with `@rolldown/plugin-babel` + `reactCompilerPreset` (stable path), or `react({ compiler: true })` with `oxc-transform-react`, which is the experimental Rust port ([plugin-react README](https://www.npmjs.com/package/@vitejs/plugin-react)). **Start with the Babel preset.** Try the Rust one later for faster HMR.
- The compiler removes most hand-written `memo`/`useCallback`. **It does not fix subscription granularity.** A component that subscribes to the whole document still re-renders on every change. The store design below solves that.

### How the reference editors manage state
- **tldraw:** a normalized record store (`@tldraw/store`: records keyed by id, with camera, pages, shapes and instance state all as records) plus **signals** (`@tldraw/state`, formerly *signia*: atoms, cached `computed`, `react`/`reactor`). React reads through `track()` / `useValue()`. Hot visual updates (camera transform, cursors) are written **straight to DOM styles from reactors** (`useQuickReactor`) instead of re-rendering. Batching uses `editor.run(fn, { history: 'ignore' | 'record-preserveRedoStack' })`, and each `run` is one undo step ([tldraw editor docs](https://tldraw.dev/docs/editor)). `@tldraw/state` and `@tldraw/state-react` 5.6.2 are **MIT** (the `tldraw` SDK itself is not).
- **Excalidraw** (0.18.1): one large class `App` with `this.state` (AppState). Elements live outside React in a `Scene` and are drawn imperatively to `<canvas>`. Elements carry `version`/`versionNonce`, and history works on store *deltas* rather than snapshots. Some UI state uses Jotai. (From reading the source; not re-verified today.)
- **Figma:** document = `Map<ObjectID, Map<Property, Value>>`. The server is authoritative, properties are last-writer-wins, the parent link + fractional position is stored on the *child*, and undo is defined so that "undo a lot, copy, redo back" leaves the document unchanged ([Figma multiplayer blog](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)).

### Recommendation: three tiers of state
1. **Hot state — not in React at all.** Camera `{x, y, zoom}`, pointer position, in-progress gesture (drag delta, marquee rect), and hover id. Keep them in a plain mutable object owned by a `CanvasController` class with a tiny `subscribe`. Gesture code runs in pointer handlers and **writes `style.transform` / overlay SVG attributes directly in a rAF loop**. React only learns about committed results (pointer-up produces an op).
2. **Document mirror — a small custom store, not Zustand.** A `DocMirror` class holds `nodes: Map<id, Node>`, `rev`, and **per-id listener sets**. `applyPatch(ops)` mutates the map (copy-on-write per node, so the React snapshot identity changes only for touched nodes) and notifies *only touched ids* plus a coarse `structure` channel. Hooks: `useNode(id)` and `useNodeField(id, sel)` via `useSyncExternalStore`. Why custom: a Zustand selector runs for **every** subscriber on **every** change, which costs O(subscribers) per op. That is fine for 50 subscribers, not for 2,000 layer rows during an agent stream. Per-id fan-out costs O(touched).
3. **UI/session state — Zustand 5.1** (`createStore` vanilla + `useStore(store, selector)` with `useShallow`). Holds tool, selection ids, panel sizes, open dialogs, lint results and connection status. These are low-frequency and global, so Zustand's ergonomics win here.

**Why not the others.** Jotai 3 (fine, but atom-per-node families are more ceremony than the `DocMirror`), Valtio 2 (proxy magic plus mutable snapshots; hard to reason about next to ops), `@preact/signals-react` 3.12 (patches React internals / needs its own transform, which is risky next to React Compiler), Legend State (`latest` is still 2.1.15 from Aug 2024 with v3 in perpetual beta, so avoid), MobX 7 (works, but heavy and class-decorator-flavoured). **Optional upgrade path:** if derived state (selection bounds, snapping candidates, visible frames for LOD in phase 7) gets complex, adopt `@tldraw/state` (MIT, framework-agnostic, built for exactly this domain) for the computed layer behind the same hooks.

### Normalized node maps
In memory, keep a flat `Map<id, Node>` with `parentId` on every node *and* `children: string[]` on parents (both are maintained by `ops`). On disk, write nested trees per frame (readable and git-friendly) and normalize on load. Move ops should **anchor to sibling ids** (`{ id, parentId, beforeId? }`) instead of numeric indices, so concurrent agent and human inserts don't land in the wrong place, and inverses stay valid. Fractional keys (`fractional-indexing` 4.0.0, Figma-style) are the alternative. For one user, sibling anchors plus server ordering are enough, and they keep files readable.

IDs: **nanoid 6.0.2** with a custom alphabet, short (10 chars), and safe for use in `data-id`.

---

## 3. Schema and validation

| | Zod 4 (4.6.7) | Valibot (1.5.0) | ArkType (2.2.10) | TypeBox (1.4.7, pkg `typebox`) |
|---|---|---|---|---|
| Runtime validation of doc | good; fast in v4 | good | fastest (JIT) | fastest with compiler |
| JSON Schema for MCP | native `z.toJSONSchema`, implements Standard JSON Schema | `@valibot/to-json-schema` 1.8 → `toStandardJsonSchema()` | native Standard JSON Schema | schema *is* JSON Schema |
| Editor bundle | `zod/mini` is small; classic is ~larger | smallest (modular) | larger runtime | moderate |
| MCP SDK v2 fit | **first-class** (SDK depends on zod ^4.2.0; docs: "inputSchema is a Zod schema") | accepted via Standard Schema + Standard JSON Schema | accepted | accepted via `fromJsonSchema` |

**MCP SDK v2 facts.** `@modelcontextprotocol/server` 2.4.0 (stable line, implements spec 2026-07-28) types `inputSchema` as `StandardSchemaWithJSON`, i.e. any Standard Schema that also exposes `~standard.jsonSchema`. It also exports `fromJsonSchema()` for raw JSON Schema. I confirmed this by reading the published `.d.mts`. So **Valibot is not blocked**: wrap each tool schema in `toStandardJsonSchema(schema)`.

**Recommendation: switch to Zod 4.** The server will ship zod anyway as an SDK dependency, so "one schema library" points to Zod. Its JSON Schema output is maintained alongside the SDK that consumes it. `.describe()`/`.meta()` text flows straight into what the agent reads. Recursive node schemas use getter-based recursion, which emits `$defs`. If the editor bundle matters, import from `zod/mini`; for a local app it hardly does. If you prefer to keep Valibot, it is a sound choice: add a `toToolSchema = toStandardJsonSchema` helper in `packages/mcp` and make sure tool inputs never use Valibot features the JSON Schema converter cannot represent (transforms, custom checks).

Practices that hold either way:
- Validate **whole documents only at trust boundaries**: file load, external file edits, project open. Validate **op payloads** on every client/agent transaction. Never re-validate the whole doc per op.
- Keep MCP tool input schemas **flat and non-recursive** (agents send HTML strings and id lists, not node trees). Deep recursive JSON Schema confuses models and some clients.
- Export inferred types from `packages/schema` (`type Node = z.infer<typeof Node>`) and hand-write the `Op` discriminated union with a `type` tag.

---

## 4. Server

### Node version
Node 22 has been in **maintenance** since 2025-10-21 (EOL 2027-04-30). Node 24 moved from active LTS to maintenance on 2026-10-20 (EOL **2028-04-30**). Node 26 became active LTS on 2026-10-28 ([schedule](https://github.com/nodejs/Release)). **Use Node 24**, because Electron 45.5 (2026-11-24) bundles **Node 24.22.3**, and phase 10 runs this same server inside Electron's main process. Matching majors avoids "works in dev, breaks in Electron". Move to 26 when Electron does. Node 24 gives unflagged type stripping, `fs.glob`, stable `--watch`, and the global `WebSocket` *client* (useful for tests). Node core still has **no WebSocket server**.

### WebSocket library
**`ws` 8.23.1.** It is the de-facto standard and supports `noServer` mode (you handle `upgrade` yourself, which is where you check Origin), `perMessageDeflate: false` (leave it off on localhost because it costs CPU for nothing), and `bufferedAmount` for backpressure. uWebSockets.js is not on npm (GitHub-only install), would fight with Electron's ABI, and its throughput is irrelevant for one client. `@hono/node-ws` 1.3.2 works but hides the upgrade hook you need for Origin checks, so use `ws` directly.

### HTTP framework
**Hono 4.13.23 + `@hono/node-server` 2.1.11.** Reasons: it is fetch-native, and the MCP v2 SDK's `WebStandardStreamableHTTPServerTransport` and `@modelcontextprotocol/hono` (`createMcpHonoApp`, which applies localhost Host/Origin guards by default) plug in directly. It is tiny, has `serveStatic` for the built editor, and its typed routes cover the handful of REST endpoints (`/api/project/open`, assets, screenshots as PNG). Fastify 5.12 is heavier than needed. Plain `node:http` plus `@modelcontextprotocol/node` (`NodeStreamableHTTPServerTransport`, `localhostHostValidation()`) is a valid minimalist choice too.

Shape:
```ts
const app = new Hono()            // /api/*, /mcp, static editor (prod)
const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' })
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false })
server.on('upgrade', (req, sock, head) => {
  if (!isAllowedOrigin(req.headers.origin) || !isLocalHost(req.headers.host)) return sock.destroy()
  wss.handleUpgrade(req, sock, head, ws => sessions.attach(ws))
})
```
**Security: this is not optional on localhost.** Bind `127.0.0.1` only. Check `Host` (DNS-rebinding defense) and `Origin` on every HTTP request and WS upgrade: any web page the user visits can open `ws://127.0.0.1:<port>`. Also put a random per-run token in `.canvas/server.json` that the editor receives in its HTML and that MCP HTTP clients send.

### Message protocol
- **JSON text frames.** For one local client, msgpack (msgpackr 2.1.4) saves bytes nobody needs and costs debuggability in DevTools. Send binary payloads (images, screenshots) over HTTP, not WS.
- **Envelope:** `{ v: 1, t: 'tx' | 'ack' | 'reject' | 'patch' | 'hello' | 'snapshot' | 'presence' | 'req' | 'res' | 'error', id?, re?, ... }`. `id` is a client-chosen request id and `re` echoes it in responses. Maintain one typed discriminated union in `packages/schema`.
- **Handshake:** client `hello { protocol: 1, lastRev? }` → server `snapshot { rev, doc }` if `lastRev` is missing or too old, else a `patch` catch-up from the journal. If the protocol version doesn't match, send `error { code: 'PROTOCOL_MISMATCH' }` and the editor shows "reload".
- **Writes:** client `tx { id, baseRev, ops, gestureId? }` → server validates, applies, assigns `rev`, journals, then sends `ack { re, rev }` to the sender and broadcasts `patch { rev, ops, author, txId }` to everyone else. The client applies optimistically, keeps a pending queue, and on `reject` rolls back pending txs and re-applies server state (the classic optimistic-mutation pattern).
- **Backpressure:** the server checks `ws.bufferedAmount`. Presence/hover/agent-progress messages are **coalesced** (latest-wins per key, flushed once per ~16–50 ms). Document patches are **never dropped**: if the buffer passes a threshold (say 8 MB), stop sending patches and send one `snapshot` when it drains. The client batches drag ops into rAF-throttled `tx` messages, but the undo boundary is the gesture (`gestureId`), not the message.
- **Heartbeat:** ping/pong every 15 s, and the client reconnects with exponential backoff (a dev-server restart is a normal event).

### Single process vs worker threads
**Single process, main thread.** Chromium runs out-of-process under Playwright anyway, so render calls are async I/O. Measure before adding workers. When the event loop blocks for more than ~50 ms (likely candidates: `pixelmatch` on 2×/3× screenshots, parse5/Babel on very large agent HTML), move *that function* into a **piscina 5.3.2** pool. The pure-function packages (`codec`, `lint` rules) make this a mechanical change. Do not split document ownership across threads.

### The stdio MCP entry (architecture correction)
PLAN.md lists MCP over **stdio** (`canvas-studio mcp`) and **Streamable HTTP**. Claude Code/Codex spawn stdio servers as *their own child processes*. If that process loaded the project itself, two processes would own the same `.canvas/` files, journals and undo stacks, and edits would be lost. Fix:
- **One server per project**, enforced by `.canvas/server.json` (`{ pid, port, token, startedAt }`, created with the `wx` flag; stale if the pid is dead).
- `canvas-studio mcp` = **thin stdio↔HTTP bridge**. It reads `server.json`, starts the server if needed (detached), then proxies JSON-RPC to `http://127.0.0.1:<port>/mcp`. All tool logic lives in the server.
- In stdio mode, **stdout belongs to the protocol**: every log goes to stderr.

---

## 5. Persistence

### Atomic writes
- Use **write-temp + fsync + rename**: write `frames/<id>.json.<rand>.tmp`, `fsync` it, `rename` it over the target, then (on POSIX) fsync the directory. **write-file-atomic 8.0.0** (needs Node ^22.22.2 / ^24.15) does this. Alternatively, a ~30-line helper using `fs.promises.open` / `handle.sync()` / `rename`.
- **Windows:** `rename` over a file that another process holds open (VS Code, an indexer, antivirus) can fail with `EPERM`/`EBUSY`/`EACCES`. Retry with backoff (e.g. 5 tries over ~500 ms; graceful-fs's approach). Keep tmp files inside the same directory so rename stays on one volume. On startup, delete stray `*.tmp` files.

### Journal-first, debounced snapshots (WAL pattern)
1. On every committed tx, **append one JSONL line** to `.canvas/history/journal.jsonl` immediately: `{"rev":812,"tx":"…","author":"agent:claude","turn":"t_9","ts":…,"ops":[…],"inv":[…]}`. Appends are cheap. fsync at most every ~1 s (or on idle) rather than per tx: this is a local design tool, and losing ≤1 s on power loss is acceptable.
2. **Debounce** writes of the affected `frames/*.json` / `canvas.json` (trailing 500 ms, `maxWait` 2 s, and flush on gesture end, on agent tool-call end, and on `SIGINT`/`beforeExit`). Write only dirty files.
3. After a successful snapshot write, record `checkpointRev` in `history/state.json`. **On startup**, replay journal entries with `rev > checkpointRev` onto the loaded files. That is crash recovery for free.
4. **Compaction:** when the journal exceeds ~10 MB or 5k entries, rewrite it keeping the last *N* undoable transactions (N = max undo depth, e.g. 1,000) via write-temp+rename. `history/` stays gitignored, as PLAN says.

### File watching (external edits)
- **chokidar 6.0.0** (2026-10-19; Node ≥22.22; globs removed since v4, so filter with an `ignored` function; watchers can't be reopened after `close()`). On Windows it rides on `fs.watch` (ReadDirectoryChangesW) and normalizes the rename/atomic-save event storms that editors produce (`atomic`, `awaitWriteFinish`). Raw `fs.watch({recursive:true})` works on Windows but leaves dedupe, atomic-save and partial-write handling to you. Not worth it; use chokidar. (`@parcel/watcher` 2.6 is the native alternative if chokidar ever misbehaves.)
- Watch only `.canvas/` and ignore `history/`, `*.tmp` and `assets/` (or watch assets separately for thumbnails).
- **Own-write detection by content hash, not timers:** keep `lastWritten: Map<path, sha1>`. On a watcher event, read the file, hash it, and if it equals `lastWritten`, ignore it. Otherwise it is an external edit: parse → migrate → validate → diff against the in-memory tree → apply as one tx with `author: 'file'`. If invalid, reject with a readable error and **do not** touch memory. Hashes beat mtime/timers because they are immune to coarse timestamps and event reordering.
- If an external edit arrives while that file has pending debounced writes, the external edit wins: apply it as ops, then re-serialize. Never silently overwrite a user's hand edit.

### Git-friendly JSON
- Use **schema-defined key order** (`id, type, name, position, x, y, width, height, layout, fills, …, children`), not alphabetical, so diffs read like the data model. Implement this as one `serialize(node)` in `packages/schema` that walks a key-order table, with unknown keys sorted last. Fallback for generic objects (`css`, `tokenBindings`): sort keys (`safe-stable-stringify` 3.0.1 is fine for that).
- 2-space indent, `\n` line endings, trailing newline, no `undefined` (omit defaults to keep files small, but be consistent), and numbers rounded to ≤3 decimals for geometry to avoid `10.000000001` churn.
- One file per frame (as planned) keeps diffs local. Order children by layer order, not by id.

### Format versioning and migrations
- Put `"formatVersion": 1` in `canvas.json` **and** in each frame file.
- `migrations: Array<(json: unknown) => unknown>` are pure functions vN→vN+1 that run **before** schema validation on load. Migrated files are written back only on the next real save (so opening a project doesn't create a git diff).
- If a file has a **newer** version than the app, refuse to open it read-write and show an error.
- Unit-test each migration with a fixture file from that version.

---

## 6. Ops and undo architecture

### Comparing approaches
- **Snapshots** (store the whole doc per step): simple but memory-heavy, can't do selective or agent-turn undo, and conflict checks are coarse. Use snapshots only for per-frame version history (`history/` snapshots), as planned.
- **Immer / Mutative patches** (Immer 11.2, Mutative 2.0): they give inverse patches for free, but the patches are *structural* (array index paths like `/children/3`). Those are fragile under interleaved agent and human edits and carry no semantics ("move node X before Y"). Selective undo and `baseRev` conflict checks need semantic ops.
- **Command ops with inverses: recommended, and matches PLAN.** Op set: `create {node, parentId, beforeId}`, `delete {id}` (inverse = `create` with the full subtree snapshot), `update {id, set: {path: value}}` (inverse = `update` with prior values **captured at apply time**), `move {id, parentId, beforeId}`, `reorder`. `apply(doc, op) → { inverse, touched: Set<id> }`.

### Transactions, revisions, undo semantics
- A **transaction** is one undo step: `{ txId, rev, author: 'user' | 'agent:<name>' | 'file', turnId?, gestureId?, ops, inverse }`. One drag gesture, one text-edit session, one agent tool call (or `lint_fix`), or one external file change each make one tx.
- **`rev`:** one monotonic integer per project, assigned by the server. Also keep in memory a `lastRev: Map<nodeId, rev>` (and optionally per field group). An agent write with `baseRev` is accepted iff every touched node has `lastRev ≤ baseRev`, which is PLAN's conflict rule in O(touched).
- **Undo = apply the inverse as a new forward tx** (it gets a new `rev`, is journaled, and is broadcast like any edit). The journal stays append-only, clients need no special path, and Figma's rule ("undo a lot, copy, redo back → doc unchanged") holds because redo re-applies the original ops.
- **Selective undo / undo agent turn:** before applying the inverse of tx T, check that each field T wrote still holds T's *after* value. If the user edited it since, refuse with a list of the conflicting nodes (PLAN's "refuses if you edited the same fields"). `undo_turn` = undo all txs with that `turnId`, newest first, as one combined tx.
- **Redo stack:** clear it on any new *user* tx. Whether agent txs clear the user's redo stack is a UX choice; recommend yes (one shared history, as PLAN states).

### Yjs / Loro: keep them out (confirmed)
CRDTs solve concurrent offline-mergeable editing across replicas. This app has **one authority (the server)** and server-ordered ops. A CRDT would add a second source of truth, opaque binary storage (bad for git and for agents editing JSON), and tombstone growth. CRDT undo (`Y.UndoManager`) also doesn't map to "one agent tool call = one step with conflict refusal". tldraw (custom store + server-ordered sync) and Figma (custom server-authoritative LWW) both chose the same way.

---

## 7. Design system implementation (PLAN §3)

### Headless primitives: Base UI
- **`@base-ui/react` 1.9.0** (MIT; stable 1.x since late 2025; from the Radix/Floating UI/MUI people). It covers almost the whole PLAN §3.8 list: Menu, **Context Menu**, Menubar, Popover, Tooltip, Dialog, Alert Dialog, Select, Tabs, Toggle/Toggle Group, Switch, **Number Field**, Slider, Toast, Toolbar, Scroll Area, Preview Card (hover card).
- **Drag-to-scrub comes for free:** `NumberField.ScrubArea` (`direction`, `pixelSensitivity` default 2, `teleportDistance` for infinite drag) plus `NumberField.ScrubAreaCursor` (Pointer Lock). `onValueChange` reports reason `'scrub'` → stream *preview* ops. `onValueCommitted` fires on release → commit **one undo step**. Add your own modifiers (Shift ×10, Alt ×0.1) via `step`. ([docs](https://base-ui.com/react/components/number-field))
- Animations use `[data-starting-style]` / `[data-ending-style]` attributes with plain CSS transitions, which maps 1:1 onto PLAN §3.6 (enter 200 ms `cubic-bezier(0.32,0.72,0,1)`, exit 100–120 ms ease-in, `transform-origin: var(--transform-origin)`).
- Alternatives: **Radix** (`radix-ui` 1.8.1) is still maintained, but most of its original team's energy went into Base UI. **React Aria Components** 1.22 has the best accessibility and internationalization but more weight and its own idioms; overkill for a personal tool. **Ark UI** 5.40 (Zag state machines) is solid, but React is not its centre of gravity.
- **Hand-roll:** Tree (layers), CardRow, Kbd, SegmentedControl thumb, ResizablePanel, StatusDot. For the **layers tree**, use `@tanstack/react-virtual` 3.14 + your own keyboard and drag logic over the `DocMirror` (each row subscribes to `useNode(id)`). Full tree libraries (react-arborist 5.0, headless-tree 1.8) assume they own the data model. Panels are two fixed-width columns with a drag handle (~60 lines); `react-resizable-panels` 4.27 if you want it.

### CSS approach: CSS Modules + tokens as custom properties
- `packages/ui/tokens.css` defines PLAN §3.1–3.6 as `:root` custom properties (colors, spacing, radii, motion curves). Components use **CSS Modules** (Vite-native, zero runtime, scoped). The paper-mirror source is already plain CSS, so porting is a copy plus renames.
- Why not the others: **Tailwind v4.3** works with `@theme` tokens, but class-string churn in an editor full of stateful controls and data-attribute variants adds noise for little gain. **StyleX 0.19** and **vanilla-extract 1.21** add build plugins for type-safety you don't need. Runtime CSS-in-JS is out (perf).
- Performance rules for the chrome: no `backdrop-filter` re-raster during canvas pan (glass panels sit *over* the canvas, so pause the grain and use `contain: strict` on panels); `contain: layout paint` on panel roots; overlay transforms only.

### Inter Variable
`@fontsource-variable/inter` 5.3.0, imported once in the editor entry (`import '@fontsource-variable/inter'` for the `wght` axis; the package also ships an `opsz` variant (from memory; confirm the file name at install)). It is self-hosted woff2 and works offline, which fits local-first. Add `<link rel="preload" as="font" type="font/woff2" crossorigin>` for the Latin subset, `font-display: swap`, and `font-feature-settings: 'cv11', 'ss01'` if you like Figma-like digits. Use `tabular-nums` in the properties panel (PLAN §3.3). This font is *editor chrome only*. Fonts inside designs go through the frame/asset pipeline.

### Lucide
`lucide-react` 1.85.0. Use named imports only (`import { Move } from 'lucide-react'`), which Vite/Rolldown tree-shakes. Never import the `icons` map or `DynamicIcon` in the editor (they pull in the whole set). Wrap them in one `<Icon as={Move} />` that sets `size={16} strokeWidth={1.5}` and `aria-hidden` per PLAN §3.4.

### Keyboard shortcuts
**tinykeys 4.0.1** (zero deps, `$mod` = Cmd/Ctrl, sequences). Put it under a **command registry** you own: `{ id, title, keys, when, run }`. The cheat-sheet dialog, menus' Kbd chips and the shortcut handler all read the same table. One global listener: skip when focus is in an input/contenteditable (unless the command opts in), and use `event.code` for layout-independent letter tools (V/F/R/T on non-QWERTY). Alternatives: `react-hotkeys-hook` 5.4 (fine, but per-component bindings scatter the table); `@tanstack/react-hotkeys` 0.29 (pre-1.0).

---

## 8. Dev experience

### `pnpm dev`
Two processes, one command. Root `package.json`: `"dev": "pnpm --parallel --filter ./apps/* dev"` (or `concurrently` 10.0.7 for colored prefixes and kill-others).
- `apps/server`: `node --watch src/main.ts --project <path>` (Node 24: type stripping plus `--watch` follows the imported module graph, so edits in `packages/*/src` restart it too). Port fixed (e.g. 7600) or from `get-port` 7.2, written to `.canvas/server.json`.
- `apps/editor`: Vite 8 with `server.proxy = { '/api': 'http://127.0.0.1:7600', '/ws': { target: 'ws://127.0.0.1:7600', ws: true } }`. The browser sees a single origin, and HMR is untouched by server restarts. The editor's WS client auto-reconnects and resyncs via `hello { lastRev }`.
- MCP clients connect to the server port directly (`/mcp`), never through Vite.
- In production/Electron, the server serves `apps/editor/dist` via Hono `serveStatic` on the same port.
- Rejected alternative: Vite in *middleware mode* inside the server process (one port, no proxy). Every server restart would also restart Vite and drop HMR, and the server would get coupled to the dev tooling.
- Type-checking is not in the dev loop (Vite doesn't typecheck). Run `pnpm typecheck` in a terminal, or add `vite-plugin-checker` 1.1 if you want overlay errors (check it supports TS 7's CLI; it shells out to `tsc`, so it should).

### Logging
**pino 10.4.0.** Use a child logger per subsystem (`store`, `ws`, `mcp`, `render`, `watch`) with `txId`/`rev`/`turnId` fields, so an agent turn can be traced across subsystems. Dev: `pino-pretty` 13.2 transport. Production/Electron: JSON to `.canvas/history/server.log` (rotated). MCP stdio bridge: `pino(pino.destination(2))` (**stderr**). Editor: a tiny `log(ns, ...)` wrapper over `console` with a debug toggle. No telemetry, per PLAN.

### Error-handling conventions
- One `AppError { code: ErrorCode; message: string; details?: unknown }` with a closed `ErrorCode` union in `packages/schema` (`VALIDATION`, `CONFLICT`, `NOT_FOUND`, `STALE_REV`, `PROTOCOL_MISMATCH`, `IO`, `RENDER_TIMEOUT`, …). Messages are written for agents: say what was wrong and what to do next.
- Domain functions (`ops.apply`, `codec.parse`) **return** `Result`-style values for expected failures and **throw** only for bugs. Transport layers convert: WS → `reject`/`error` frames echoing `re`; MCP → a tool result with `isError: true` and readable text (not a JSON-RPC protocol error, which the agent can't act on); HTTP → JSON `{ error }` with status.
- Schema errors are flattened to `path: message` lines (`z.prettifyError` in Zod 4).
- `process.on('unhandledRejection' | 'uncaughtException')`: log at fatal, flush pending debounced writes, exit non-zero, and let `--watch`/supervisor restart. A transaction applies fully or not at all: validate all ops first, apply them to the in-memory doc, and on any throw, roll back using the inverses gathered so far.

---

## Suggested PLAN.md edits
1. Tech stack: **Node 22 → Node 24 LTS** (Electron 45 parity). Add TS 7, Vite 8, Vitest 5, Biome 2.6, Hono, pino, Base UI, tinykeys, CSS Modules.
2. **MCP:** `@modelcontextprotocol/sdk` → **v2 packages** `@modelcontextprotocol/server` + `@modelcontextprotocol/hono` (or `/node`). Tool schemas must be `StandardSchemaWithJSON`.
3. **Schema:** Valibot → **Zod 4** (recommended; Valibot is still possible via `toStandardJsonSchema`).
4. **Architecture:** stdio MCP = thin bridge to the single running server, with a project lock `.canvas/server.json`. Add Host/Origin checks and a token on the localhost server and WS.
5. Persistence: journal-first (WAL) + debounced atomic snapshots + hash-based own-write detection. Add `formatVersion` + migrations.
6. Data model: move ops anchor to `beforeId` (sibling id), not numeric index. In memory, keep `parentId` + `children`.
7. Editor state: add the `DocMirror` (per-id subscriptions) beside Zustand. Camera/gestures imperative.
8. Phase 0 list: no package build step (source `exports`), no Turborepo; `pnpm dev` = two processes + Vite proxy.

---

## Sources
- npm registry (`registry.npmjs.org/<pkg>`) `dist-tags.latest` + `time` for every version cited, queried 2026-12-01.
- Node.js release schedule: https://github.com/nodejs/Release (schedule.json); https://nodejs.org/dist/index.json
- Electron releases (bundled Node): https://releases.electronjs.org/releases.json
- TypeScript 7.0 announcement: https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/ ; InfoQ: https://infoq.com/news/2026/08/typescript-7-released/
- pnpm 12: https://pnpm.io/blog/releases/12.0 ; https://infoq.com/news/2026/09/pnpm-12-rust
- Vitest 5: https://vitest.dev/blog/vitest-5
- @vitejs/plugin-react README (React Compiler options): https://www.npmjs.com/package/@vitejs/plugin-react
- MCP TypeScript SDK v2: https://ts.sdk.modelcontextprotocol.io/v2/servers/tools ; https://www.npmjs.com/package/@modelcontextprotocol/server ; https://www.npmjs.com/package/@modelcontextprotocol/node ; https://github.com/modelcontextprotocol/typescript-sdk
- Valibot JSON Schema: https://www.npmjs.com/package/@valibot/to-json-schema (`toStandardJsonSchema`, read from the published types)
- Standard Schema: https://standardschema.dev/
- oxlint type-aware / tsgolint: https://oxc.rs/docs/guide/usage/linter/type-aware.html ; https://infoq.com/news/2026/09/tsgolint-oxlint-typescript ; oxfmt beta: https://oxc.rs/blog/2026-02-24-oxfmt-beta
- Biome: https://biomejs.dev/blog/ ; https://github.com/biomejs/biome/releases
- chokidar README (v6 upgrade notes): https://github.com/paulmillr/chokidar
- write-file-atomic: https://github.com/npm/write-file-atomic
- Base UI Number Field (ScrubArea): https://base-ui.com/react/components/number-field
- tldraw editor/state docs: https://tldraw.dev/docs/editor ; https://github.com/tldraw/tldraw/tree/main/packages/state
- Excalidraw source: https://github.com/excalidraw/excalidraw
- Figma multiplayer: https://www.figma.com/blog/how-figmas-multiplayer-technology-works/
- Hono Node adapter: https://hono.dev/docs/getting-started/nodejs ; ws: https://github.com/websockets/ws
- pino: https://github.com/pinojs/pino
- Node TypeScript (type stripping): https://nodejs.org/api/typescript.html
- tinykeys: https://github.com/jamiebuilds/tinykeys
- Fontsource Inter: https://fontsource.org/fonts/inter
- Lucide React: https://lucide.dev/guide/packages/lucide-react
