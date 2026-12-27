import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Registry, repoFacts } from '@canvas/projects'
import { POOLS, stubTag } from '@canvas/runtime'
import { type WebSocket, WebSocketServer } from 'ws'
import { cliCommand } from '../../cli/src/connect/connect.ts'
import { agentRows, agentsSeen, connectAgents, markAgentsSeen } from '../../cli/src/connect/view.ts'
import { Activity } from './activity.ts'
import { AppKey } from './app-key.ts'
import {
  type CaptureRole,
  type Comment,
  Comments,
  checkCaptures,
  checkJpeg,
  checkTarget,
  pictureOf,
  targetObjects,
  type UploadedCaptures,
} from './comments.ts'
import { checkInbox, Delivery, SESSION_EVENTS } from './delivery.ts'
import { DevServer, type DevStatus } from './dev-server.ts'
import { callHash, Flow, Templates } from './flow.ts'
import { type Shooter, Snapshots, ThumbRenderer } from './frames/thumbs.ts'
import type { AppWindow } from './frames/window.ts'
import {
  compareFacts,
  type Difference,
  type Fact,
  factsScript,
  handoffMarkdown,
  handoffPrompt,
} from './handoff.ts'
import { createMcp } from './mcp.ts'
import { callLogger } from './mcp-log.ts'
import { proxyLive, proxyLiveUpgrade } from './objects/live.ts'
import { type ObjectVite, safeRelativePath, serveObject } from './objects/serve.ts'
import { fileSource, sourceOf } from './objects/source.ts'
import { pageText } from './page-text.ts'
import { ProjectComponents } from './project-components.ts'
import { ProjectDesign } from './project-design.ts'
import { PROJECT_PREFIX, serveProjectFile, serveSiteFile } from './project-files.ts'
import { ourTailwind, ProjectStyle } from './project-style.ts'
import { ProjectVite } from './project-vite.ts'
import { classifyHost, isAppOrigin } from './security.ts'
import { writeFileAtomic } from './store/atomic.ts'
import { Store } from './store/store.ts'
import { StoreError } from './store/types.ts'
import { Taste } from './taste.ts'
import { skillsInvoked, transcriptFile } from './transcript.ts'
import { watchObjects } from './watcher.ts'

export interface ServerOptions {
  workspaceDir: string
  port: number
  /** Serve the app through Vite (dev) from this root. */
  viteRoot?: string
  /** Serve a built app from this folder (when not using Vite). */
  appDist?: string
  /** Extra static folders served on the app origin, e.g. { '/spike/': 'scripts/spike' }. */
  staticDirs?: Record<string, string>
  log?: (msg: string) => void
  /** Render missing snapshots with a hidden page (default on). */
  thumbnails?: boolean
  /** The hidden page: headless Chrome unless given (the desktop app passes its offscreen window). */
  shooter?: Shooter
  /** Where skill flows look for skills (planning 14): the user's and this repo's skills by default. */
  skillDirs?: string[]
  /** The user's skill-flow templates, shared by every workspace. */
  templatesFile?: string
  /** Claude Code's transcripts: the proof that a skill really ran. */
  transcriptsDir?: string
  /** The repo this canvas belongs to (planning 17); none = a plain workspace folder. */
  project?: { id: string; name: string; root: string }
}

/** What the app tells the server about the user's view, for get_workspace (planning/04). */
/** The element picked in an object (planning/11 §1.8): what "this" means while the CSS block is open. */
export interface PickedElement {
  object: string
  name: string
  /** CSS path that finds it again. */
  path: string
  /** Its rules, most important last: file:line and selector. */
  rules: { file: string; line: number; selector: string; state?: string }[]
  /** On a live screen: where the repo made it (planning 17 C4). */
  source?: string
  component?: string
  text?: string
}

export interface Session {
  selection: string[]
  visible: string[]
  picked?: PickedElement | null
  /** The design open in full screen, at the size its page is laid out at (planning 24b 4d). */
  full?: FullScreen | null
  updatedAt: string
}

export interface FullScreen {
  id: string
  width: number
  height: number
}

/** The app's full-screen report, or null when it isn't one. */
export function fullScreenOf(v: unknown): FullScreen | null {
  if (!v || typeof v !== 'object') return null
  const { id, width, height } = v as Record<string, unknown>
  const px = (n: unknown) =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 100_000 ? Math.round(n) : 0
  if (typeof id !== 'string' || !id || id.length > 64 || !px(width) || !px(height)) return null
  return { id, width: px(width), height: px(height) }
}

const require = createRequire(import.meta.url)
const MAX_BODY = 20 * 1024 * 1024
/** Comment pictures: long edge Claude takes without resizing (research 11, Anthropic limits). */
const CAPTURE_EDGE = 1456
/** A group comment re-renders at most this many of its objects. */
const MAX_GROUP_CROPS = 4
/** Send waits this long for comment pictures still rendering. */
const SEND_WAIT_MS = 5000

export async function startServer({
  workspaceDir,
  port,
  viteRoot,
  appDist,
  staticDirs = {},
  log = () => {},
  thumbnails: thumbsEnabled = true,
  shooter,
  skillDirs = [
    join(homedir(), '.claude', 'skills'),
    resolve(import.meta.dirname, '../../../.claude/skills'),
  ],
  templatesFile = join(homedir(), '.canvas-studio', 'flow-templates.json'),
  transcriptsDir = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects'),
  project,
}: ServerOptions) {
  const store = new Store(workspaceDir)
  const flow = new Flow(workspaceDir, skillDirs, project?.root ?? workspaceDir)
  const templates = new Templates(templatesFile)
  for (const w of store.warnings) log(`workspace: ${w}`)
  const objectsDir = store.objectsDir
  // The repo's look for objects (planning 17 B3). Trust is read fresh, so `canvas trust` counts too.
  const style = project
    ? new ProjectStyle({
        root: project.root,
        objectsDir,
        trusted: () => new Registry().get(project.id)?.trusted === true,
        ourTailwind: ourTailwind(import.meta.dirname),
      })
    : null
  const styleInfo = async () => {
    if (!style) return undefined
    const r = await style.css()
    const p = style.current()
    if (r.mode === 'none') return undefined
    return {
      link: '<link rel="stylesheet" href="/__canvas/project.css">',
      kind: p.kind,
      files: p.files,
      mode: r.mode,
      ...(r.error ? { error: r.error } : {}),
    }
  }
  const design = new ProjectDesign({
    root: project?.root ?? workspaceDir,
    label: project?.name ?? 'workspace',
    stateFile: join(store.canvasDir, 'design-state.json'),
  })
  /** Per object revision: the retired token values it still uses. */
  const staleSeen = new Map<string, { key: string; tokens: string[] }>()
  const designInfo = () => {
    const d = design.current()
    if (!d) return undefined
    const changed = design.changes()
    const stale: { id: string; tokens: string[] }[] = []
    if (changed.length)
      for (const o of store.view().objects) {
        const key = `${o.revision}:${changed.length}:${changed[0]?.at}`
        let hit = staleSeen.get(o.id)
        if (hit?.key !== key) {
          let files: Record<string, string> = {}
          try {
            files = store.readObject(o.id).files
          } catch {}
          const tokens = design
            .stale(files)
            .map((c) => `${c.token} was ${c.was}${c.now ? `, now ${c.now}` : ', removed'}`)
          hit = { key, tokens }
          staleSeen.set(o.id, hit)
        }
        if (hit.tokens.length) stale.push({ id: o.id, tokens: hit.tokens })
      }
    return {
      source: d.source,
      ...(changed.length
        ? {
            changed: changed
              .slice(0, 10)
              .map((c) => ({ token: c.token, was: c.was, now: c.now ?? null, at: c.at })),
          }
        : {}),
      ...(stale.length ? { stale } : {}),
    }
  }
  // The repo's components (planning 17 B5): only for a project, never the canvas's own objects.
  const components = project ? new ProjectComponents({ root: project.root }) : null
  // Real components rendered by the repo's own Vite (planning 17 D2), for trusted repos only.
  const repoVite = project
    ? new ProjectVite({
        root: project.root,
        objectsDir,
        trusted: () => new Registry().get(project.id)?.trusted === true,
        log,
      })
    : null
  const objectVite = (id: string): ObjectVite | undefined =>
    repoVite && store.has(id) && repoVite.wants(id) && repoVite.readiness().ok
      ? {
          html: (h) => repoVite.html(id, h),
          handle: (rel, q, s) => repoVite.handle(id, rel, q, s),
        }
      : undefined
  const renderInfo = () => {
    const r = repoVite?.readiness()
    if (!r) return {}
    if (r.ok)
      return {
        render:
          'real: an object file main.tsx can import these (vite.config aliases work), loaded by <script type="module" src="./main.tsx"> in index.html',
      }
    return /no vite\.config/.test(r.reason) ? {} : { render: `copies only: ${r.reason}` }
  }
  const componentsInfo = (query?: string) => {
    const list = components?.current()
    if (!list) return undefined
    const q = query?.trim().toLowerCase()
    const hits = q
      ? list.components.filter((c) =>
          [c.name, c.path, c.title ?? ''].some((s) => s.toLowerCase().includes(q)),
        )
      : list.components
    const shown = hits.slice(0, 40)
    return {
      source: list.source,
      ...renderInfo(),
      count: list.components.length,
      items: shown,
      ...(hits.length > shown.length
        ? {
            not_listed: hits.length - shown.length,
            hint: 'Pass query to find one by name or path.',
          }
        : {}),
    }
  }
  // The repo's dev server (planning 17 C1): reused when running, started only by the app.
  const dev = project
    ? new DevServer({
        root: project.root,
        trusted: () => new Registry().get(project.id)?.trusted === true,
        logFile: join(store.canvasDir, 'dev-server.log'),
        log,
      })
    : null
  // A worktree round's live screens come from that worktree's own dev server (planning 17 C8b),
  // made when first asked for. A worktree that is gone (merged, removed) falls back to the main one.
  const worktreeDevs = new Map<string, DevServer>()
  const devAt = (worktree: string | undefined): DevServer | null => {
    if (!dev || !project || !worktree) return dev
    if (!/^\.claude\/worktrees\/[^/\\]+$/.test(worktree)) return dev
    const root = resolve(project.root, worktree)
    if (!existsSync(root)) return dev
    let d = worktreeDevs.get(worktree)
    if (!d) {
      d = new DevServer({
        root,
        own: true,
        trusted: () => new Registry().get(project.id)?.trusted === true,
        logFile: join(store.canvasDir, `dev-server-${basename(worktree)}.log`),
        log,
      })
      worktreeDevs.set(worktree, d)
    }
    return d
  }
  const worktreeOfObject = (id: string) => {
    const round = store.manifest(id).round
    return store.view().rounds.find((r) => r.id === round)?.worktree
  }
  const devOf = (id: string) => devAt(worktreeOfObject(id))
  /** Worktrees with a live screen on the canvas: the app shows each one's server on its cards. */
  const liveWorktrees = () => {
    const v = store.view()
    const rounds = new Set(v.objects.filter((o) => o.live).map((o) => o.round))
    return [
      ...new Set(
        v.rounds.filter((r) => r.worktree && rounds.has(r.id)).map((r) => r.worktree as string),
      ),
    ].filter((w) => devAt(w) !== dev)
  }
  const devStatuses = async () => {
    if (!dev) return null
    const main = await dev.status()
    const list = liveWorktrees()
    if (!list.length) return main
    const each = await Promise.all(list.map((w) => (devAt(w) as DevServer).status()))
    return { ...main, worktrees: Object.fromEntries(list.map((w, i) => [w, each[i]])) }
  }
  const devInfo = async () => {
    const all = await devStatuses()
    if (!all) return undefined
    const tell = (x: DevStatus) => {
      const { log: _lines, ...s } = x
      return s.state === 'stopped' || s.state === 'failed'
        ? { ...s, start: 'Only the user can start it, from the app. Ask them.' }
        : s
    }
    const { worktrees, ...main } = all as DevStatus & { worktrees?: Record<string, DevStatus> }
    if (main.state === 'none') return undefined
    return {
      ...tell(main),
      ...(worktrees
        ? { worktrees: Object.fromEntries(Object.entries(worktrees).map(([w, x]) => [w, tell(x)])) }
        : {}),
    }
  }
  const thumbsDir = join(store.canvasDir, 'thumbs')
  const appOrigin = `http://127.0.0.1:${port}`
  const appOrigins = new Set([appOrigin])
  const appKey = new AppKey(port)
  // The packaged desktop app ships these two files beside its server bundle (desktop-build.mjs).
  const runtimeFile = (f: string) =>
    process.env.CANVAS_RUNTIME_DIR
      ? join(process.env.CANVAS_RUNTIME_DIR, f)
      : require.resolve(`@canvas/runtime/${f}`)
  // Read per page, like the inspector, so an edit to the stub reaches pages without a restart.
  const tag = () => stubTag(readFileSync(runtimeFile('stub.js'), 'utf8'), appOrigin)
  const inspectPath = runtimeFile('inspect.js')
  // Read per request in dev so an edit to the inspector shows on the next pick without a restart.
  const inspectSource = () => readFileSync(inspectPath, 'utf8')
  const session: Session = { selection: [], visible: [], updatedAt: new Date().toISOString() }
  const activity = new Activity()
  const taste = new Taste(join(store.canvasDir, 'taste.jsonl'))
  const errors = new Map<string, unknown[]>()
  let appWindow: AppWindow | null = null

  // --- helpers -------------------------------------------------------------------------------
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }
  // biome-ignore lint/suspicious/noExplicitAny: request bodies are validated by the store
  const readBody = (req: IncomingMessage): Promise<any> =>
    new Promise((ok, fail) => {
      let size = 0
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_BODY) {
          fail(new StoreError('invalid', 'Request body too large'))
          req.destroy()
        } else chunks.push(c)
      })
      req.on('end', () => {
        try {
          ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
        } catch {
          fail(new StoreError('invalid', 'Body is not JSON'))
        }
      })
      req.on('error', fail)
    })
  const fail = (res: ServerResponse, error: unknown) => {
    if (error instanceof StoreError) {
      const status = {
        not_found: 404,
        conflict: 409,
        invalid: 400,
        edit_not_found: 422,
        edit_ambiguous: 422,
      }[error.code]
      return json(res, status, { error: error.code, message: error.message, detail: error.detail })
    }
    log(`error: ${(error as Error)?.stack ?? error}`)
    json(res, 500, { error: 'internal', message: String((error as Error)?.message ?? error) })
  }

  // --- snapshots -----------------------------------------------------------------------------
  const snapshots = new Snapshots(thumbsDir)
  const saveSnapshot = (id: string, hash: string, data: Buffer) => {
    snapshots.save(id, hash, data)
    broadcast({ type: 'snapshot', id, contentHash: hash, at: Date.now() })
  }
  const thumbs = new ThumbRenderer({
    port,
    target: (id) => {
      if (!store.has(id)) return null
      const m = store.manifest(id)
      return {
        hash: m.contentHash,
        width: m.viewport.width,
        height: m.viewport.height,
        ...(m.live ? { route: m.live.route } : {}),
      }
    },
    current: (id) => snapshots.latest(id)?.hash ?? null,
    save: saveSnapshot,
    log,
    shooter,
    priority: () => session.visible,
  })
  // Objects whose files changed get a fresh picture once edits settle.
  const thumbTimers = new Map<string, NodeJS.Timeout>()
  const queueThumb = (id: string, delay: number) => {
    clearTimeout(thumbTimers.get(id))
    thumbTimers.set(
      id,
      setTimeout(() => {
        thumbTimers.delete(id)
        thumbs.enqueue([id])
      }, delay),
    )
  }

  // --- comments (roadmap Phase 5) --------------------------------------------------------------
  const comments = new Comments(store.canvasDir)
  /** Renders of comment pictures still running; Send waits for them (planning 12). */
  const capturing = new Map<string, Promise<void>>()
  /**
   * Fills in the pictures the app could not take live (Chrome mode, a box off screen, a covered
   * window) by re-rendering the object, marked live: false so Claude knows it is not what the user saw.
   */
  const fillCaptures = async (c: Comment, up: UploadedCaptures) => {
    if (!thumbsEnabled) return
    const t = c.target
    const has = (role: string) => up.images.some((i) => i.role === role)
    const shoot = async (
      role: CaptureRole,
      id: string,
      part: ReturnType<typeof pictureOf> = {},
    ) => {
      if (!store.has(id)) return
      try {
        const shot = await thumbs.render(id, { ...part, maxEdge: CAPTURE_EDGE })
        comments.addCapture(
          c.id,
          {
            role,
            live: false,
            width: shot.width,
            height: shot.height,
            ...(t.kind === 'objects' ? { object: id } : {}),
          },
          shot.data,
        )
      } catch (e) {
        log(`comment capture ${c.id} ${role}: ${(e as Error).message}`)
      }
    }
    if (t.kind === 'element') {
      if (!has('crop')) await shoot('crop', t.object, pictureOf(t))
      // A tiny element in a zoomed-out grab: the same crop at the object's own size reads better.
      else if (up.detail) await shoot('detail', t.object, pictureOf(t))
      if (!has('context'))
        await shoot('context', t.object, {
          ...(t.width ? { width: t.width } : {}),
          ...(t.route ? { route: t.route } : {}),
        })
    } else if (t.kind === 'object') {
      if (!has('context')) await shoot('context', t.object, pictureOf(t))
    } else {
      const done = new Set(up.images.filter((i) => i.role === 'crop').map((i) => i.object))
      for (const id of t.objects.slice(0, MAX_GROUP_CROPS))
        if (!done.has(id)) await shoot('crop', id)
    }
  }
  const captureComment = (c: Comment, up: UploadedCaptures) => {
    for (const i of up.images)
      comments.addCapture(
        c.id,
        {
          role: i.role,
          live: true,
          width: i.width,
          height: i.height,
          ...(i.object ? { object: i.object } : {}),
        },
        i.data,
      )
    const run = fillCaptures(c, up).finally(() => capturing.delete(c.id))
    capturing.set(c.id, run)
  }
  /** Send waits this long for pictures still rendering, then goes; the comments tool says what's missing. */
  const awaitCaptures = (ms: number) => {
    const runs = [...capturing.values()]
    if (!runs.length) return Promise.resolve()
    return Promise.race([
      Promise.allSettled(runs).then(() => {}),
      new Promise<void>((ok) => setTimeout(ok, ms)),
    ])
  }
  /**
   * The text that wakes Claude Code: short; the comments tool carries the detail. Its first words are
   * how the prompt hook knows which batch arrived (scripts/comments-hook.mjs).
   */
  const wakeText = (batches: string[]) => {
    const list = comments.pending().filter((c) => batches.includes(c.batch as string))
    const lines = list.map((c) => {
      const t = c.target
      if (c.handoff && t.kind === 'object')
        return `${c.n}. [${t.object} → build it${c.handoff.route ? ` into ${c.handoff.route}` : ''}] ${c.handoff.fixes ? 'Fix what differs from the design' : 'Use this one'}: read ${join(store.canvasDir, c.handoff.file)}, then resolve ${c.id}`
      const where =
        t.kind === 'element'
          ? `${t.object} › ${t.label}`
          : t.kind === 'object'
            ? `${t.object} (whole object)`
            : `${t.objects.join(', ')} (group → new round)`
      const seen = t.kind !== 'objects' && t.width ? `, seen at ${t.width} px` : ''
      return `${c.n}. [${where}${seen}] ${c.text.replace(/\s+/g, ' ').slice(0, 200)}`
    })
    return `Canvas comment batch ${batches.join(', ')}: the user sent ${list.length} comment${list.length === 1 ? '' : 's'} from the canvas. Call the canvas comments tool now and work through them in order (each has a capture); resolve each one through comments after its change lands.\n${lines.join('\n')}`
  }
  const delivery = new Delivery(comments, wakeText)

  // --- "Use this one" (planning 17 C7) --------------------------------------------------------
  /** The route a variant builds into: the one live screen in its round, when there is one. */
  const routeOf = (object: string) => {
    const round = store.view().objects.find((o) => o.id === object)?.round
    const routes = new Set(
      store
        .view()
        .objects.filter((o) => o.round === round && o.live)
        .map((o) => o.live?.route as string),
    )
    return routes.size === 1 ? [...routes][0] : undefined
  }
  const handOff = (object: string, fixes?: Difference[]) => {
    if (!store.has(object)) throw new StoreError('not_found', `No object ${object}`)
    const m = store.manifest(object)
    if (m.live) throw new StoreError('invalid', `${object} is a live screen: it is built already`)
    const o = store.readObject(object)
    const round = store.view().rounds.find((r) => r.id === m.round)
    const route = routeOf(object)
    const d = design.current()
    mkdirSync(join(store.canvasDir, 'handoffs'), { recursive: true })
    const c = comments.handoff(
      object,
      fixes ? `Fix ${fixes.length} differences` : 'Use this one',
      (id) => {
        const file = `handoffs/${id}.md`
        writeFileAtomic(
          join(store.canvasDir, file),
          handoffMarkdown({
            id,
            object: { id: object, name: m.name, files: o.files },
            round: {
              name: round?.name ?? m.round,
              ...(round?.prompt ? { prompt: round.prompt } : {}),
              ...(round?.brief ? { must: round.brief.must } : {}),
              ...(round?.branch ? { branch: round.branch } : {}),
              ...(round?.worktree ? { worktree: round.worktree } : {}),
            },
            ...(route ? { route } : {}),
            open: comments
              .pending()
              .filter((x) => !x.handoff && targetObjects(x.target).includes(object))
              .map((x) => x.text),
            components: (components?.current()?.components ?? [])
              .slice(0, 60)
              .map((x) => ({ name: x.name, path: x.path })),
            tokens: d ? { source: d.source, names: [...d.tokens.keys()].slice(0, 200) } : undefined,
            ...(fixes ? { fixes } : {}),
          }),
        )
        return { file, ...(route ? { route } : {}), ...(fixes ? { fixes } : {}) }
      },
    )
    captureComment(c, { images: [], missing: [], detail: false })
    return c
  }
  /** Built: open the route next to the design, measure both and keep what differs. */
  const checkHandoff = async (c: Comment) => {
    const h = c.handoff
    if (!h || c.couldNotDo || c.target.kind !== 'object') return
    const object = c.target.object
    const at = () => new Date().toISOString()
    try {
      if (!h.route) throw new Error('No route to open: the agent did not name one')
      const d = devOf(object)
      const state = (await d?.status())?.state
      if (state !== 'running' && state !== 'static')
        throw new Error(`The dev server is ${state ?? 'not set up'}`)
      if (state === 'static' && !d?.trusted())
        throw new Error('Trust this repo first: its pages run its own scripts')
      const v = store.view()
      const variant = v.objects.find((o) => o.id === object)
      if (!variant) return
      let built = v.objects.find((o) => o.round === variant.round && o.live?.route === h.route)
      if (!built) {
        const res = store.createObjects(
          {
            round: { id: variant.round },
            objects: [
              {
                name: `Built · ${variant.name}`,
                live: { route: h.route },
                viewport: variant.viewport,
              },
            ],
          },
          'agent',
        )
        const id = res.ids[0] as string
        // Beside the design when that spot is free; otherwise where the store put it, at the end of
        // the round's row, never over another object.
        const spot = { x: variant.x + variant.width + 80, y: variant.y }
        const clear = !v.objects.some(
          (o) =>
            o.id !== id &&
            !o.hidden &&
            o.x < spot.x + variant.width &&
            spot.x < o.x + o.width &&
            o.y < spot.y + variant.height &&
            spot.y < o.y + o.height,
        )
        if (clear) store.setLayout([{ id, ...spot }], 'agent')
        built = store.view().objects.find((o) => o.id === id)
      }
      if (!built) return
      const [a, b] = await Promise.all([
        thumbs.evaluate(object, factsScript()),
        thumbs.evaluate(built.id, factsScript(), 1500),
      ])
      comments.setCheck(c.id, {
        at: at(),
        built: built.id,
        differences: compareFacts(a.result as Fact[], b.result as Fact[]),
      })
    } catch (e) {
      comments.setCheck(c.id, { at: at(), error: (e as Error).message })
    }
  }
  comments.on('resolved', (c) => void checkHandoff(c))

  // --- websocket events ----------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true })
  const clients = new Set<WebSocket>()
  const broadcast = (msg: unknown) => {
    const text = JSON.stringify(msg)
    for (const c of clients) if (c.readyState === c.OPEN) c.send(text)
  }
  comments.on('change', (list) => broadcast({ type: 'comments', comments: list }))
  flow.onChange = () => broadcast({ type: 'flow' })
  flow.exists = (id) => store.has(id)
  store.on('change', (e) => {
    broadcast({ type: 'store', event: e })
    if (e.type === 'object.changed' && e.by === 'external') flow.changedOutside(e.id)
    else if (e.type === 'objects.created' && e.by === 'external')
      flow.changedOutside(e.ids[0] ?? '')
    if (e.type === 'object.changed') style?.touch(e.id)
    else if (e.type === 'objects.created' || e.type === 'objects.deleted')
      for (const id of e.ids) style?.touch(id)
    if (!thumbsEnabled) return
    if (e.type === 'objects.created') for (const id of e.ids) queueThumb(id, 300)
    else if (e.type === 'object.changed') queueThumb(e.id, 2500)
    else if (e.type === 'objects.deleted') for (const id of e.ids) snapshots.remove(id)
  })

  // --- mcp (planning/04) ---------------------------------------------------------------------
  const mcp = createMcp({
    store,
    thumbs,
    comments,
    session: () => session,
    errors,
    appOpen: () => !!appWindow,
    port,
    log,
    flow,
    inspectSource,
    callLog: callLogger(join(store.canvasDir, 'mcp-calls.jsonl')),
    canRender: thumbsEnabled,
    activity,
    taste,
    ...(project ? { project: { name: project.name, root: project.root } } : {}),
    projectStyle: styleInfo,
    devServer: devInfo,
    // The project's DESIGN.md and token files are the lint's rules (planning 20, plan 17 B4): the
    // repo root's for a project, else the workspace folder's. Never the app's own DESIGN.md.
    lintOptions: () => ({ design: design.current() }),
    designInfo,
    componentsInfo,
  })

  // --- vite (dev) ----------------------------------------------------------------------------
  let vite: {
    middlewares: (req: IncomingMessage, res: ServerResponse, next: () => void) => void
    close: () => Promise<void>
  } | null = null

  const workspaceView = () => {
    const v = store.view()
    return {
      ...v,
      objects: v.objects.map((o) => ({ ...o, snapshot: snapshots.latest(o.id)?.hash ?? null })),
      warnings: store.warnings,
    }
  }

  // Each object's page text for search, read again only when its content changes.
  const texts = new Map<string, { hash: string; text: string }>()
  const searchTexts = () => {
    const out: Record<string, string> = {}
    const ids = new Set<string>()
    for (const o of store.view().objects) {
      ids.add(o.id)
      if (o.live) continue
      let t = texts.get(o.id)
      if (t?.hash !== o.contentHash) {
        const html = store.readObject(o.id).files['index.html'] ?? ''
        t = { hash: o.contentHash, text: pageText(html) }
        texts.set(o.id, t)
      }
      if (t.text) out[o.id] = t.text
    }
    for (const id of texts.keys()) if (!ids.has(id)) texts.delete(id)
    return out
  }

  // --- skill-flow hooks (scripts/flow-hook.mjs) ------------------------------------------------
  const isCodeEdit = (e: unknown): e is { path: string; before: string; after: string } =>
    ['path', 'before', 'after'].every(
      (k) => typeof (e as Record<string, unknown>)?.[k] === 'string',
    )
  /** Claude Code's hook input, as sent by the hook. Nothing here is taken as proof of a skill. */
  // biome-ignore lint/suspicious/noExplicitAny: checked field by field
  const flowHook = async (b: any) => {
    const str = (v: unknown) => (typeof v === 'string' && v.length <= 200 ? v : '')
    const session = str(b.session_id)
    const prompt = str(b.prompt_id)
    const event = str(b.hook_event_name)
    if (!session || !event)
      throw new StoreError('invalid', "Expected Claude Code's hook input (session_id, event)")
    const context = (key: string, again = false) => {
      const text = flow.within(key, () => (again ? flow.resend() : flow.context()))
      return text ? { context: text } : {}
    }
    const agent = str(b.agent_id)
    // After compaction or /clear: what is still to do, nothing reset.
    if (event === 'SessionStart')
      return context(
        prompt ? `${session}:${prompt}` : (flow.latest(session) ?? `${session}:`),
        true,
      )
    const main = `${session}:${prompt}`
    if (event === 'ConfigChange') {
      flow.hooksOff(session)
      return {}
    }
    if (event === 'Interrupt') {
      flow.interrupt(prompt ? main : (flow.latest(session) ?? ''))
      return {}
    }
    if (event === 'CodeStart') return { start: flow.within(main, () => flow.codeAtStart()) }
    if (event === 'UserPromptSubmit') {
      flow.next(main, typeof b.prompt === 'string' ? b.prompt : '')
      if (b.code) flow.within(main, () => flow.startCode(b.code))
      return context(main)
    }
    // A subagent has its own record: what its parent invoked isn't in its context (T11).
    const turn = agent ? `${main}:${agent}` : main
    if (event === 'SubagentStart') {
      flow.startAgent(main, turn)
      return context(turn)
    }
    if (event === 'Stop' || event === 'SubagentStop') {
      const reason = await flow.within(turn, async () => {
        if (Array.isArray(b.changed)) flow.codeChanged(b.changed.filter(isCodeEdit))
        await flow.settled(4000)
        return flow.hold((id) => store.has(id))
      })
      return reason ? { reason } : {}
    }
    if (event !== 'PreToolUse') return {}
    if (isCodeEdit(b.edit)) {
      const { path, before, after } = b.edit
      const reason = flow.within(turn, () => flow.gateCode(path, before, after))
      return reason ? { reason } : {}
    }
    delivery.used(session, !!agent)
    const tool = str(b.tool_name).replace(/^mcp__(?:plugin_canvas_)?canvas__/, '')
    const hash = str(b.call_hash)
    await flow.within(turn, async () => {
      const skill =
        tool === 'report_skill' && flow.needsProof(b.tool_input?.step, b.tool_input?.status)
      const file = skill && transcriptFile(transcriptsDir, session, b.transcript_path, agent)
      // Claude Code writes the transcript a moment behind, so look a few times before giving up.
      for (let i = 0; file && i < 8; i++) {
        if (i) await new Promise((ok) => setTimeout(ok, 200))
        for (const s of await skillsInvoked(file, prompt)) flow.invoked(s)
        if (!flow.needsProof(b.tool_input.step, b.tool_input.status)) break
      }
    })
    // Says whose call this is; whether it may build is the gate's to decide, in the tool itself.
    flow.ticket(turn, tool, hash)
    return {}
  }

  /** An MCP request, run on the turn it belongs to (planning 22 L3). */
  const mcpCall = async (req: IncomingMessage, res: ServerResponse) => {
    const node = req as Parameters<typeof mcp.node>[0]
    if (req.method !== 'POST') return mcp.node(node, res)
    const body = await readBody(req)
    const call = body?.method === 'tools/call' ? body.params : undefined
    // MCP no longer has sessions: the client names itself on each request, or stays unnamed.
    const client =
      body?.params?._meta?.['io.modelcontextprotocol/clientInfo']?.name ??
      req.headers['user-agent']?.split(/[\s/]/)[0] ??
      'unknown'
    return flow.receive(
      String(call?.name ?? ''),
      callHash(String(call?.name ?? ''), call?.arguments),
      String(client).slice(0, 60),
      () => mcp.node(node, res, body),
    )
  }

  // --- routes --------------------------------------------------------------------------------
  async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
    const parts = url.pathname.split('/').filter(Boolean) // ['api', …]
    const m = req.method
    if (parts[1] === 'health') return json(res, 200, { ok: true, window: !!appWindow })
    if (parts[1] === 'workspace' && m === 'GET') return json(res, 200, workspaceView())
    if (parts[1] === 'search-text' && m === 'GET') return json(res, 200, { texts: searchTexts() })
    if (parts[1] === 'window' && parts[2] === 'capture' && m === 'POST') {
      // Whole visible app page as JPEG; the app crops settled live frames out of it.
      if (!appWindow) return json(res, 503, { error: 'no_window' })
      const shot = await appWindow.capture()
      if (!shot) return json(res, 503, { error: 'capture_failed' })
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' })
      return void res.end(shot)
    }
    // The full-screen view: the window over the whole monitor (only the desktop app can).
    if (parts[1] === 'window' && parts[2] === 'full-screen' && m === 'POST') {
      const { on } = await readBody(req)
      return json(res, 200, { done: (await appWindow?.fullScreen?.(on === true)) ?? false })
    }
    if (parts[1] === 'handoffs') {
      if (!parts[2] && m === 'POST') {
        const b = await readBody(req)
        return json(res, 200, handOff(String(b?.object ?? '')))
      }
      const c = parts[2] ? comments.get(parts[2]) : null
      if (c?.handoff && parts[3] === 'prompt' && m === 'GET')
        return json(res, 200, {
          text: handoffPrompt(join(store.canvasDir, c.handoff.file), c.id),
        })
      if (c?.handoff && parts[3] === 'fixes' && m === 'POST') {
        const check = c.handoff.check
        if (!check || !('differences' in check) || !check.differences.length)
          return json(res, 400, { error: 'invalid', message: 'Nothing differs to fix' })
        return json(res, 200, handOff(targetObjects(c.target)[0] as string, check.differences))
      }
    }
    if (parts[1] === 'comments') {
      if (!parts[2] && m === 'GET') return json(res, 200, { comments: comments.list() })
      if (!parts[2] && m === 'POST') {
        const b = await readBody(req)
        const target = checkTarget(
          b.target,
          (id) => store.has(id),
          (id) => !!store.manifest(id).live,
        )
        const up = checkCaptures(b, targetObjects(target))
        const c = comments.add(target, b.text)
        captureComment(c, up)
        return json(res, 200, comments.get(c.id))
      }
      if (parts[2] === 'sessions' && m === 'GET')
        return json(res, 200, { sessions: delivery.list() })
      if (parts[2] === 'send' && m === 'POST') {
        // to: the session the user picked; copy: the user pastes it in, so nothing hands it over.
        const { to, copy } = (await readBody(req)) ?? {}
        if (to !== undefined && !delivery.list().some((x) => x.id === to))
          return json(res, 409, { error: 'gone', message: 'That Claude Code session has closed' })
        await awaitCaptures(SEND_WAIT_MS)
        const sent = comments.send()
        if (!sent.count) return json(res, 200, sent)
        activity.add('commented', [], [String(sent.count)])
        if (copy === true) return json(res, 200, { ...sent, text: delivery.copied(sent.batch) })
        if (typeof to === 'string') delivery.pin(sent.batch, to)
        return json(res, 200, sent)
      }
      const id = parts[2]
      if (id && parts[3] === 'capture' && m === 'GET') {
        const c = comments.get(id)
        // By file (attached screenshots: their index moves as others are added) or by index.
        const file = url.searchParams.get('file')
        const i = file
          ? (c.captures ?? []).findIndex((x) => x.file === file)
          : Number(url.searchParams.get('i')) || 0
        const p = i < 0 ? null : comments.capturePath(c, i)
        if (!p) return json(res, 404, { error: 'no_capture' })
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' })
        return void res.end(await readFile(p))
      }
      if (id && parts[3] === 'attach' && m === 'POST') {
        const jpeg = checkJpeg(await readBody(req))
        if (!jpeg) return json(res, 400, { error: 'invalid', message: 'Send a JPEG under 3 MB' })
        return json(res, 200, { comment: comments.attach(id, jpeg) })
      }
      if (id && parts[3] === 'attach' && m === 'DELETE')
        return json(res, 200, {
          comment: comments.detach(id, url.searchParams.get('file') ?? ''),
        })
      if (id && !parts[3] && m === 'PATCH')
        return json(res, 200, { comment: comments.edit(id, (await readBody(req)).text) })
      if (id && !parts[3] && m === 'DELETE') {
        comments.remove(id)
        return json(res, 200, { ok: true })
      }
    }
    if (parts[1] === 'hook') {
      // comments-hook.mjs (a Node process: no Origin header). session = it is here, with its inbox's
      // path; wait = Stop hook long-poll; check = the user typed something; inbox = the canvas bridge
      // inside that session waits for its batches (apps/cli/src/inbox.ts).
      if (parts[2] === 'session' && m === 'POST') {
        const b = await readBody(req)
        if (typeof b?.session_id !== 'string' || !/^[\w-]{1,100}$/.test(b.session_id))
          return json(res, 400, { error: 'invalid', message: 'Expected session_id' })
        if (!SESSION_EVENTS.includes(b.event))
          return json(res, 400, { error: 'invalid', message: 'Expected event' })
        const batches = Array.isArray(b.batches) ? b.batches.slice(0, 50).map(String) : []
        delivery.session(b.session_id, b.event, checkInbox(b.inbox), batches, b.cwd)
        return json(res, 200, { ok: true })
      }
      if (parts[2] === 'inbox' && m === 'GET') {
        const path = checkInbox(url.searchParams.get('path'))
        if (!path) return json(res, 400, { error: 'invalid', message: 'Expected an inbox path' })
        if (delivery.closed) return json(res, 503, { error: 'closing' })
        const ms = Math.min(
          280_000,
          Math.max(1000, Number(url.searchParams.get('timeout')) || 240_000),
        )
        await new Promise<void>((done) => {
          const finish = (body: object) => {
            leave()
            clearTimeout(timer)
            res.off('close', gone)
            if (!res.writableEnded) json(res, 200, body)
            done()
          }
          const gone = () => finish({})
          const leave = delivery.inbox(
            path,
            (text) => {
              if (res.writableEnded || res.destroyed) return false
              finish({ text })
              return true
            },
            (replaced) => finish(replaced ? { replaced } : {}),
            url.searchParams.get('cwd'),
          )
          const timer = setTimeout(() => finish({}), ms)
          res.on('close', gone)
        })
        return
      }
      const who = url.searchParams.get('session') ?? ''
      if (parts[2] === 'check' && m === 'GET') {
        const text = delivery.take(who, 'seen')
        return json(res, 200, text ? { text } : {})
      }
      if (parts[2] === 'wait' && m === 'GET') {
        if (delivery.closed) return json(res, 503, { error: 'closing' })
        if (delivery.bridged(who)) return json(res, 200, { skip: true })
        const ms = Math.min(
          3_500_000,
          Math.max(1000, Number(url.searchParams.get('timeout')) || 600_000),
        )
        const take = () => {
          const text = delivery.free(who) && delivery.take(who, 'delivered')
          if (text) json(res, 200, { text })
          return !!text
        }
        if (take()) return
        await new Promise<void>((done) => {
          const finish = (body?: object) => {
            leave()
            clearTimeout(timer)
            res.off('close', gone)
            if (body && !res.writableEnded) json(res, 200, body)
            done()
          }
          const gone = () => finish()
          // Each finished Claude turn starts a new Stop hook, so that session's older one steps aside.
          const leave = delivery.wait(
            who,
            () => {
              const took = !res.writableEnded && take()
              if (took) finish()
              return took
            },
            (replaced) => finish(replaced ? { replaced } : {}),
          )
          const timer = setTimeout(() => finish({}), ms)
          res.on('close', gone)
        })
        return
      }
    }
    // The installed app's first start: "Connect your agents" (planning 17 A9).
    if (parts[1] === 'agents') {
      const home = homedir()
      const canvasHome = process.env.CANVAS_HOME ?? join(home, '.canvas-studio')
      const cli = cliCommand()
      if (!parts[2] && m === 'GET')
        return json(res, 200, {
          agents: agentRows(home, cli),
          // Only the installed app asks; from this checkout it would rewrite the developer's setup.
          show: process.env.CANVAS_FIRST_RUN === '1' && !agentsSeen(canvasHome),
        })
      if (parts[2] === 'connect' && m === 'POST') {
        const { ids } = await readBody(req)
        if (!Array.isArray(ids))
          return json(res, 400, { error: 'invalid', message: 'ids: string[]' })
        const agents = connectAgents(ids.map(String), home, canvasHome, cli)
        markAgentsSeen(canvasHome)
        return json(res, 200, { agents })
      }
      if (parts[2] === 'seen' && m === 'POST') {
        markAgentsSeen(canvasHome)
        return json(res, 200, { ok: true })
      }
    }
    // The trust question (planning 17 B1, B2). Trust lives in the registry, so `canvas trust` and the
    // app always agree; read it fresh each time.
    if (parts[1] === 'project' && project) {
      const registry = new Registry()
      if (!parts[2] && m === 'GET') {
        const p = registry.get(project.id)
        return json(res, 200, {
          name: project.name,
          root: project.root,
          trusted: p?.trusted === true,
          asked: p?.asked === true,
          facts: repoFacts(project.root),
          style: (await styleInfo()) ?? null,
          agents: agentRows(homedir(), cliCommand())
            .filter((a) => a.state === 'connected')
            .map((a) => a.name),
        })
      }
      if (parts[2] === 'dev-server' && dev) {
        if (m === 'GET') return json(res, 200, await devStatuses())
        if (m === 'POST') {
          const { action, worktree } = await readBody(req)
          // Only a worktree that has a live screen: the folder name never reaches a spawn otherwise.
          const one =
            typeof worktree === 'string' && liveWorktrees().includes(worktree)
              ? devAt(worktree)
              : dev
          if (!one) return json(res, 404, { error: 'not_found' })
          if (action === 'start') return json(res, 200, await one.start())
          if (action === 'stop') return json(res, 200, await one.stop())
          return json(res, 400, { error: 'invalid', message: 'action: "start" | "stop"' })
        }
      }
      // Comments with no Claude Code open (planning 23): a terminal in the repo running `claude`.
      if (parts[2] === 'claude' && m === 'POST') {
        const root = project.root
        const sh = `'${root.replace(/'/g, `'\\''`)}'`
        const [cmd, args, opts]: [string, string[], object] =
          process.platform === 'win32'
            ? [
                'cmd.exe',
                ['/d', '/c', `start "Claude Code" /D "${root}" cmd /k claude`],
                { windowsVerbatimArguments: true },
              ]
            : process.platform === 'darwin'
              ? [
                  'osascript',
                  [
                    '-e',
                    `tell application "Terminal" to do script "cd ${sh.replace(/[\\"]/g, '\\$&')} && claude"`,
                    '-e',
                    'tell application "Terminal" to activate',
                  ],
                  {},
                ]
              : ['x-terminal-emulator', ['-e', 'claude'], { cwd: root }]
        const ok = await new Promise<boolean>((done) => {
          const child = spawn(cmd, args, { ...opts, detached: true, stdio: 'ignore' })
          child.once('error', () => done(false))
          child.once('spawn', () => {
            child.unref()
            done(true)
          })
        })
        return ok
          ? json(res, 200, { ok: true })
          : json(res, 501, { error: 'no_terminal', message: 'No terminal app was found' })
      }
      if (parts[2] === 'trust' && m === 'POST') {
        const { trusted } = await readBody(req)
        if (typeof trusted !== 'boolean')
          return json(res, 400, { error: 'invalid', message: 'trusted: boolean' })
        const p = registry.update(project.id, { trusted, asked: true })
        if (!p)
          return json(res, 404, { error: 'not_found', message: 'Project not in the registry' })
        log(`trust: ${project.name} ${trusted ? 'trusted' : 'safe mode'}`)
        style?.reset()
        json(res, 200, { trusted: p.trusted, asked: true })
        // The repo's code can't be unloaded from this process: the app starts a fresh one.
        if (!trusted && (style?.loadedRepoCode || repoVite?.loadedRepoCode) && process.send) {
          log('trust: restarting to unload the repo code')
          process.send({ t: 'restart' })
        }
        return
      }
    }
    if (parts[1] === 'skills' && m === 'GET') return json(res, 200, { skills: flow.skills() })
    if (parts[1] === 'flow') {
      if (!parts[2] && m === 'GET') return json(res, 200, flow.view())
      if (!parts[2] && m === 'PUT') {
        try {
          flow.save(await readBody(req))
          return json(res, 200, flow.view())
        } catch (e) {
          return json(res, 400, { error: 'bad_flow', message: (e as Error).message })
        }
      }
      if (parts[2] === 'templates') {
        if (!parts[3] && m === 'GET') return json(res, 200, templates.load())
        const name = parts[3] ? decodeURIComponent(parts[3]) : ''
        try {
          if (name && m === 'PUT')
            return json(res, 200, { templates: templates.save(name, await readBody(req)) })
          if (name && m === 'DELETE') return json(res, 200, { templates: templates.remove(name) })
        } catch (e) {
          return json(res, 400, { error: 'bad_template', message: (e as Error).message })
        }
      }
      if (parts[2] === 'rules' && parts[3] && m === 'GET') {
        try {
          const step = decodeURIComponent(parts[3])
          return json(res, 200, { ...flow.rules(step), week: flow.week(step) })
        } catch (e) {
          return json(res, 404, { error: 'no_step', message: (e as Error).message })
        }
      }
      if (parts[2] === 'hold' && m === 'POST') {
        try {
          flow.holdAgain((await readBody(req)).rule)
          return json(res, 200, flow.view())
        } catch (e) {
          return json(res, 409, { error: 'closed', message: (e as Error).message })
        }
      }
      // The user's answer to a skip the agent asked for. Behind the app's key, like every write.
      if (parts[2] === 'skip' && m === 'POST') {
        const b = await readBody(req)
        try {
          flow.answer(b.turn, b.step, b.allow)
          return json(res, 200, flow.view())
        } catch (e) {
          return json(res, 409, { error: 'closed', message: (e as Error).message })
        }
      }
      if (parts[2] === 'hook' && m === 'POST')
        return json(res, 200, await flowHook(await readBody(req)))
    }
    if (parts[1] === 'camera' && m === 'POST') {
      store.setCamera(await readBody(req))
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'guides' && m === 'POST') {
      store.setGuides((await readBody(req)).guides)
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'session' && m === 'POST') {
      const b = await readBody(req)
      const was = session.selection.join()
      session.selection = Array.isArray(b.selection)
        ? b.selection.filter((s: unknown) => typeof s === 'string').slice(0, 500)
        : []
      if (session.selection.join() !== was) activity.add('selected', session.selection)
      session.full = fullScreenOf(b.full)
      // Full screen covers the canvas: the one design open is all that's in view.
      session.visible = session.full
        ? [session.full.id]
        : Array.isArray(b.visible)
          ? b.visible.filter((s: unknown) => typeof s === 'string').slice(0, 2000)
          : []
      session.updatedAt = new Date().toISOString()
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'picked' && m === 'POST') {
      const b = await readBody(req)
      const str = (v: unknown, n = 400) => (typeof v === 'string' ? v.slice(0, n) : '')
      session.picked =
        b && typeof b.object === 'string'
          ? {
              object: str(b.object, 64),
              name: str(b.name, 120),
              path: str(b.path),
              rules: (Array.isArray(b.rules) ? b.rules : [])
                .slice(0, 50)
                .map((r: Record<string, unknown>) => ({
                  file: str(r.file, 200),
                  line: typeof r.line === 'number' ? r.line : 0,
                  selector: str(r.selector),
                  ...(typeof r.state === 'string' ? { state: str(r.state, 30) } : {}),
                })),
            }
          : null
      const picked = session.picked
      const pickedDev = picked && dev && project ? devOf(picked.object) : null
      if (picked && pickedDev && project && store.manifest(picked.object).live && b.react) {
        const r = b.react as Record<string, unknown>
        if (typeof r.component === 'string') picked.component = str(r.component, 120)
        if (typeof r.text === 'string' && r.text) picked.text = str(r.text, 80)
        const f = r.frame as Record<string, unknown> | undefined
        const num = (v: unknown) => (typeof v === 'number' && v > 0 ? Math.floor(v) : 0)
        if (f && num(f.line)) {
          const frame = { line: num(f.line), column: num(f.column) || 1 }
          // A worktree's page maps to that worktree's files.
          const wt = pickedDev === dev ? undefined : worktreeOfObject(picked.object)
          const srcRoot = wt ? resolve(project.root, wt) : project.root
          // Waits for the source map (a few ms on a local dev server) so get_workspace has it.
          const at =
            typeof f.url === 'string'
              ? await pickedDev
                  .base()
                  .then((base) =>
                    base ? sourceOf({ url: str(f.url, 2000), ...frame }, base, srcRoot) : null,
                  )
                  .catch(() => null)
              : typeof f.file === 'string'
                ? fileSource(str(f.file, 1000), frame, srcRoot)
                : null
          if (at) picked.source = at
        }
      }
      if (picked) activity.add('picked', [picked.object], [picked.name])
      session.updatedAt = new Date().toISOString()
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'layout' && m === 'POST') {
      const moves = (await readBody(req)).moves ?? []
      store.setLayout(moves, 'user')
      const moved = Array.isArray(moves)
        ? moves
            .map((v: { id?: unknown }) => v?.id)
            .filter((v): v is string => typeof v === 'string')
        : []
      if (moved.length) activity.add('moved', moved)
      return json(res, 200, { ok: true })
    }
    if (parts[1] === 'rounds' && parts[2]) {
      if (parts[3] === 'reflow' && m === 'POST') {
        store.reflowRound(parts[2], 'user')
        return json(res, 200, { ok: true })
      }
      if (!parts[3] && m === 'PATCH') {
        store.updateRound(parts[2], await readBody(req))
        return json(res, 200, { ok: true })
      }
    }
    if (parts[1] === 'objects') {
      if (!parts[2] && m === 'POST') {
        const made = store.createObjects(await readBody(req), 'user')
        activity.add('created', made.ids)
        return json(res, 200, made)
      }
      if ((parts[2] === 'restore' || parts[2] === 'delete') && m === 'POST') {
        const ids = (await readBody(req)).ids ?? []
        const names = Array.isArray(ids)
          ? ids.map((i) => (store.has(String(i)) ? store.manifest(String(i)).name : ''))
          : []
        // Deleting some variants of a round and keeping others is a choice: remember it.
        const rounds = new Map<string, string[]>()
        if (parts[2] === 'delete' && Array.isArray(ids))
          for (const i of ids.map(String))
            if (store.has(i)) {
              const r = store.manifest(i).round
              rounds.set(r, [...(rounds.get(r) ?? []), store.manifest(i).name])
            }
        const r =
          parts[2] === 'restore'
            ? store.restoreObjects(ids, 'user')
            : store.deleteObjects(ids, 'user')
        const view = store.view()
        for (const [r, deleted] of rounds) {
          const round = view.rounds.find((x) => x.id === r)
          const kept = view.objects.filter((o) => o.round === r).map((o) => o.name)
          if (round)
            taste.record({
              round: round.name,
              ...(round.prompt ? { prompt: round.prompt } : {}),
              kept,
              deleted,
            })
        }
        if (Array.isArray(ids) && ids.length)
          activity.add(
            parts[2] === 'restore' ? 'restored' : 'deleted',
            ids.map(String),
            undefined,
            names,
          )
        return json(res, 200, r)
      }
      // The canvas's hang guard: end the renderer a stuck page froze (only the desktop app can).
      if (parts[2] === 'stop-renderer' && m === 'POST') {
        const { pool } = await readBody(req)
        if (!Number.isInteger(pool) || pool < 1 || pool > POOLS)
          return json(res, 400, { error: `pool must be 1 to ${POOLS}` })
        return json(res, 200, { stopped: (await appWindow?.stopObjects?.(pool)) ?? false })
      }
      const id = parts[2]
      if (id && !parts[3]) {
        if (m === 'GET')
          return json(res, 200, { ...store.readObject(id), errors: errors.get(id) ?? [] })
        if (m === 'PUT') {
          const r = store.updateObject(id, await readBody(req), 'user')
          activity.add('edited', [id], r.changed)
          return json(res, 200, r)
        }
      }
      if (id && parts[3] === 'versions') {
        store.manifest(id)
        const n = Number(parts[4])
        if (!parts[4] && m === 'GET') {
          const list = store.history.list(id)
          const latest = list.at(-1)?.n ?? 0
          return json(res, 200, {
            versions: list.reverse().map((v) => ({
              n: v.n,
              revision: v.revision,
              time: v.time,
              by: v.by,
              ...(v.msg ? { msg: v.msg } : {}),
              current: v.n === latest,
            })),
          })
        }
        if (Number.isInteger(n) && n > 0 && !parts[5] && m === 'GET') {
          const files: Record<string, string> = {}
          const assets: string[] = []
          for (const [p, data] of Object.entries(store.history.read(id, n))) {
            if (/\.(html?|css|m?js|json|svg|txt|md)$/i.test(p)) files[p] = data.toString('utf8')
            else assets.push(p)
          }
          return json(res, 200, { n, files, assets })
        }
        if (Number.isInteger(n) && n > 0 && parts[5] === 'restore' && m === 'POST') {
          const b = await readBody(req)
          const r = store.restoreVersion(id, n, Number(b.baseRevision), 'user')
          activity.add('edited', [id], [`restored version ${n}`])
          return json(res, 200, r)
        }
      }
      if (id && parts[3] === 'errors' && m === 'POST') {
        const b = await readBody(req)
        const list = errors.get(id) ?? []
        list.push({ ...b, at: new Date().toISOString() })
        errors.set(id, list.slice(-20))
        return json(res, 200, { ok: true })
      }
      if (id && parts[3] === 'snapshot') {
        if (m === 'GET') {
          store.manifest(id)
          const file = snapshots.latest(id)?.file
          if (!file) return json(res, 404, { error: 'no_snapshot' })
          res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' })
          return void res.end(await readFile(file))
        }
        if (m === 'PUT') {
          // The app uploads a picture it cropped out of a whole-window capture (POST /api/window/capture).
          const b = await readBody(req)
          const mf = store.manifest(id)
          if (typeof b.data !== 'string' || typeof b.contentHash !== 'string')
            throw new StoreError('invalid', 'Expected { data: base64 JPEG, contentHash }')
          const shot = Buffer.from(b.data, 'base64')
          // JPEG magic bytes: anything else is not a picture we wrote.
          if (shot.length < 100 || shot[0] !== 0xff || shot[1] !== 0xd8)
            throw new StoreError('invalid', 'Not a JPEG')
          if (b.contentHash !== mf.contentHash) return json(res, 409, { error: 'stale' })
          saveSnapshot(id, mf.contentHash, shot)
          return json(res, 200, { ok: true, bytes: shot.length })
        }
      }
    }
    json(res, 404, { error: 'not_found' })
  }

  async function serveStatic(
    prefix: string,
    dir: string,
    req: IncomingMessage,
    res: ServerResponse,
    fallbackIndex = false,
  ) {
    const rel = safeRelativePath(
      new URL(req.url ?? '/', 'http://x').pathname.slice(prefix.length - 1),
    )
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json',
      '.svg': 'image/svg+xml',
      '.woff2': 'font/woff2',
    }
    const send = async (p: string) => {
      const body = await readFile(join(resolve(dir), ...p.split('/')))
      res.writeHead(200, {
        'content-type': types[extname(p)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      })
      res.end(body)
    }
    try {
      if (!rel) throw new Error('bad path')
      await send(rel)
    } catch {
      if (fallbackIndex)
        await send('index.html').catch(() => json(res, 404, { error: 'not_found' }))
      else json(res, 404, { error: 'not_found' })
    }
  }

  const server = createServer((req, res) => {
    const host = classifyHost(req.headers.host, port)
    if (host.kind === 'reject') {
      res.writeHead(421, { 'content-type': 'text/plain' })
      return void res.end('Misdirected request')
    }
    if (host.kind === 'object') {
      // The repo's stylesheets, fonts and images, read-only (planning 17 B2).
      const path = new URL(req.url ?? '/', 'http://x').pathname
      if (project && path.startsWith(PROJECT_PREFIX))
        return void serveProjectFile(project.root, path, req.method, res)
      const projectCss = style ? async () => (await style.css()).css : undefined
      // A live screen (planning 17 C2/C3): everything but the canvas's own files comes from the
      // repo's dev server; while it is down, the object's own page answers.
      if (
        dev &&
        !path.startsWith('/__canvas/') &&
        store.has(host.id) &&
        store.manifest(host.id).live
      ) {
        const d = devOf(host.id) as DevServer
        return void d
          .base()
          .then(async (base) => {
            if (base) return proxyLive(req, res, base, tag)
            // A plain HTML repo: its own files, once it is trusted (its scripts run).
            if (d.trusted() && (await d.status()).state === 'static')
              return serveSiteFile(d.root, path, req.method, res, tag)
            // Down: any route of the app is the object's own page.
            if (!/\.[a-z0-9]+$/i.test(path)) req.url = '/'
            return serveObject(host.id, req, res, {
              objectsDir,
              stubTag: tag,
              inspectSource,
              projectCss,
              vite: objectVite(host.id),
            })
          })
          .catch(() => {
            if (!res.headersSent) json(res, 502, { error: 'dev_server' })
          })
      }
      return void serveObject(host.id, req, res, {
        objectsDir,
        stubTag: tag,
        inspectSource,
        projectCss,
        vite: objectVite(host.id),
      }).catch(() => {
        if (!res.headersSent) json(res, 500, { error: 'internal' })
      })
    }
    const url = new URL(req.url ?? '/', 'http://x')
    // MCP answers on any loopback name (no redirect: a client may not re-POST after a 308).
    if (url.pathname === '/mcp') {
      if (!isAppOrigin(req.headers.origin, appOrigins))
        return json(res, 403, { error: 'forbidden_origin' })
      return void mcpCall(req, res).catch((e) => fail(res, e))
    }
    // One app origin (planning/08 §4): localhost / [::1] redirect to 127.0.0.1.
    if (!req.headers.host?.startsWith('127.0.0.1')) {
      res.writeHead(308, { location: `${appOrigin}${url.pathname}${url.search}` })
      return void res.end()
    }
    if (url.pathname.startsWith('/api/')) {
      if (!isAppOrigin(req.headers.origin, appOrigins))
        return json(res, 403, { error: 'forbidden_origin' })
      // Writes are the app's alone. The flow hook's route only reads the flow and the transcript; the
      // session one says where a batch can go, and only Claude Code's own inboxes are accepted.
      const reads = req.method === 'GET' || req.method === 'HEAD'
      const hook = ['/api/flow/hook', '/api/hook/session'].includes(url.pathname)
      if (!reads && !hook && !appKey.matches(req.headers.cookie))
        return json(res, 403, {
          error: 'app_only',
          message:
            'Only the Canvas Studio window can change things here. Agents use the canvas MCP tools.',
        })
      return void api(req, res, url).catch((e) => fail(res, e))
    }
    const launch = url.pathname === '/' ? url.searchParams.get('launch') : null
    if (launch !== null) {
      const cookie = appKey.redeem(launch)
      res.writeHead(302, {
        location: '/',
        'cache-control': 'no-store',
        ...(cookie ? { 'set-cookie': cookie } : {}),
      })
      return void res.end()
    }
    for (const [prefix, dir] of Object.entries(staticDirs)) {
      if (url.pathname.startsWith(prefix)) return void serveStatic(prefix, dir, req, res)
    }
    if (vite) return vite.middlewares(req, res, () => json(res, 404, { error: 'not_found' }))
    if (appDist && existsSync(appDist)) return void serveStatic('/', appDist, req, res, true)
    json(res, 404, { error: 'not_found' })
  })

  server.on('upgrade', (req, socket, head) => {
    const host = classifyHost(req.headers.host, port)
    const url = new URL(req.url ?? '/', 'http://x')
    if (host.kind === 'object' && dev && store.has(host.id) && store.manifest(host.id).live) {
      void (devOf(host.id) as DevServer).base().then((base) => {
        if (base) proxyLiveUpgrade(req, socket, head, base)
        else socket.destroy()
      })
      return
    }
    if (host.kind !== 'app' || url.pathname !== '/ws') return // Vite's HMR socket handles its own path
    if (!isAppOrigin(req.headers.origin, appOrigins)) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws)
      ws.on('close', () => clients.delete(ws))
    })
  })

  await new Promise<void>((ok, failListen) => {
    server.once('error', failListen)
    server.listen(port, '127.0.0.1', () => ok())
  })

  if (viteRoot) {
    const { createServer: createVite } = await import(
      pathToFileURL(require.resolve('vite', { paths: [viteRoot] })).href
    )
    vite = await createVite({
      root: viteRoot,
      configFile: join(viteRoot, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: { server, path: '/__vite_hmr' } },
      appType: 'spa',
    })
  }

  if (thumbsEnabled) thumbs.enqueue(store.view().objects.map((o) => o.id))
  const watcher = watchObjects(store, (e) => log(`watcher: ${(e as Error)?.message ?? e}`))

  return {
    server,
    store,
    comments,
    session,
    errors,
    appOrigin,
    /** The address that opens the app with its key: one window, once, within a minute. */
    launchUrl: () => `${appOrigin}${appKey.launchPath()}`,
    /** The Cookie header the app window sends, for tests. */
    appCookie: () => `${appKey.cookie}=${appKey.value}`,
    setWindow(w: AppWindow | null) {
      appWindow = w
    },
    async stop() {
      store.close()
      await watcher.close()
      for (const t of thumbTimers.values()) clearTimeout(t)
      delivery.close()
      await mcp.close()
      await thumbs.close()
      await repoVite?.close()
      for (const c of clients) c.terminate()
      await vite?.close()
      await dev?.stop()
      await Promise.all([...worktreeDevs.values()].map((d) => d.stop()))
      appWindow?.close()
      await new Promise<void>((ok) => server.close(() => ok()))
    },
  }
}
