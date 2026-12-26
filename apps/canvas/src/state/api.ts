// Client for apps/server's REST + WebSocket API (same origin). Types mirror apps/server/src/store/types.ts.

import type { ReactSource } from '@canvas/runtime'
import type { CanvasGuide } from '../canvas/guides.ts'

export interface Viewport {
  width: number
  height: number
}
export interface Camera {
  x: number
  y: number
  zoom: number
}
export interface Round {
  id: string
  name: string
  prompt?: string
  createdAt: string
  origin: { x: number; y: number }
  collapsed: boolean
  /** Where the agent was when it made the round: its git branch, and its worktree when it ran in one. */
  branch?: string
  worktree?: string
}
export interface ObjectView {
  id: string
  x: number
  y: number
  width: number
  height: number
  z: number
  hidden: boolean
  name: string
  round: string
  revision: number
  contentHash: string
  viewport: Viewport
  updatedAt: string
  lastEditBy: 'agent' | 'user' | 'external'
  /** Content hash of the stored snapshot, or null when there is none yet. */
  snapshot: string | null
  /** A live screen: this route of the repo's dev server (planning 17 C2/C3). */
  live?: { route: string }
}
export interface WorkspaceView {
  camera: Camera
  guides: CanvasGuide[]
  rounds: Round[]
  objects: ObjectView[]
  warnings: string[]
}

export type StoreEvent =
  | { type: 'objects.created'; ids: string[]; round: string }
  | { type: 'object.changed'; id: string; revision: number; files: string[]; by: string }
  | { type: 'object.renamed'; id: string }
  | { type: 'objects.deleted'; ids: string[] }
  | { type: 'layout.changed'; ids: string[] }
  | { type: 'rounds.changed' }

/** Live pictures the app cropped out of a window grab (apps/canvas/src/comments/capture.ts). */
export interface CommentCaptures {
  images: {
    /** attached: a screenshot the user added (paste, drop or pick). */
    role: 'crop' | 'context' | 'attached'
    data: string
    width: number
    height: number
    object?: string
  }[]
  /** Roles the app could not take live (off screen): the server re-renders them. */
  missing: ('crop' | 'context')[]
  /** The element is tiny on screen: the server adds a sharper re-rendered crop. */
  detail: boolean
}

/** A canvas comment (apps/server/src/comments.ts). */
export type CommentTarget =
  | {
      kind: 'element'
      object: string
      path: string
      label: string
      /** The page width it was seen at, in the full-screen view. */
      width?: number
      /** A live screen: the app's route it was made on. */
      route?: string
      rect?: { x: number; y: number; width: number; height: number }
      rules?: { file: string; line: number; selector: string; state?: string }[]
    }
  | { kind: 'object'; object: string; width?: number; route?: string }
  | { kind: 'objects'; objects: string[] }
/** An open Claude Code session that Send can reach. */
export interface ClaudeSession {
  id: string
  /** Its folder's name; empty from an older hook. */
  name: string
  busy: boolean
  startedAt: number
}

export interface Comment {
  id: string
  n: number
  target: CommentTarget
  text: string
  status: 'draft' | 'sent' | 'working' | 'done'
  batch?: string
  /** While it is sent: how far its batch got (apps/server/src/delivery.ts). */
  delivery?: 'sent' | 'queued' | 'delivered' | 'seen' | 'missed'
  /** Claude's note when resolved; with couldNotDo it stays in the batch until dismissed. */
  note?: string
  couldNotDo?: boolean
  dismissed?: boolean
  /** Its pictures, in the order Claude sees them; `attached` ones the user added. */
  captures?: { file: string; role: 'crop' | 'context' | 'detail' | 'attached' }[]
  /** "Use this one" (apps/server/src/handoff.ts): shown as the note under its object, not a pin. */
  handoff?: {
    file: string
    route?: string
    check?: { at: string; built: string; differences: Difference[] } | { at: string; error: string }
  }
}

/** Where the built page differs from the design. */
export interface Difference {
  name: string
  design: string
  built: string
  where: string
}

/** Skill flows (planning 14). Mirrors apps/server/src/flow.ts. */
/** The kinds of work the server reads from a build (apps/server/src/kinds.ts). */
export type TaskKind =
  | 'new-design'
  | 'variants'
  | 'edit-style'
  | 'edit-copy'
  | 'motion'
  | 'layout'
  | 'fix-comments'
export interface FlowStep {
  id: string
  /** The kinds of work it runs on, when the user picked them (FlowView.runsOn has what counts). */
  triggers?: TaskKind[]
  /** `prompt`: no skill, `text` Claude is given on every turn. */
  kind?: 'prompt'
  /** Empty for a prompt. */
  skill: string
  text?: string
  when?: string
  phase: 'build' | 'after'
  note?: string
  next?: string[]
  /** A top-level step drawn beside this one: same level. */
  beside?: string
}
export interface SkillInfo {
  name: string
  description: string
  userOnly: boolean
}
export type StepStatus = 'ran' | 'skipped' | 'user_only'
/** A saved flow, kept in the user's folder so every workspace can use it. */
export interface FlowTemplate {
  name: string
  steps: FlowStep[]
  savedAt: string
}
export interface FlowTemplates {
  templates: FlowTemplate[]
  /** Set when the templates file can't be read: nothing is saved over it then. */
  broken?: string
}

export interface FlowRun {
  at: string
  live: boolean
  reports: Record<string, { status: StepStatus; reason: string }>
  /** The steps this build needed. */
  matched: string[]
  /** Set when the build ended with work open: the steps ("s1 color") and findings not done. */
  incomplete?: string[]
  /** What was done to the flow itself during the build. */
  tampered?: string[]
}
/** A skip Claude asked for; only the user can allow it. */
export interface SkipAsk {
  turn: string
  step: string
  reason: string
}
/** One rule read from a skill's text (apps/server/src/rules.ts). */
export interface SkillRule {
  id: string
  kind: 'never' | 'must' | 'end-check'
  text: string
  line: number
  /** The canvas checks it on every build. */
  check?: string
}
/** What a step did in the last seven days. */
export interface StepWeek {
  ran: number
  skipped: number
  fixed: number
  waived: number
  made: number
  kept: number
}
export interface FlowView {
  steps: FlowStep[]
  problems: string[]
  run: FlowRun | null
  asks: SkipAsk[]
  /** Per step: the kinds of work it runs on, null = every build. */
  runsOn: Record<string, TaskKind[] | null>
  /**
   * Rules waived so often that they only warn now, with the reasons given. This and `score` are
   * missing while `npm run dev` hot-reloads a newer app onto a server that was not restarted.
   */
  softened?: { rule: string; reasons: string[] }[]
  /** Builds in the log, and those that did every step; `edited` names log lines changed by hand. */
  score?: { turns: number; clean: number; edited?: string[] }
  /** Set when .canvas/flow.json can't be read: the parse error. The app doesn't edit it then. */
  broken?: string
  /** What the skill lint found (planning 20 C10). Missing from a server older than the app. */
  lint?: { kind: 'alike' | 'unchecked' | 'big' | 'vague'; steps: string[]; text: string }[]
  /** Skills outside the flow are listed to Claude Code by name only (C11); off unless turned on. */
  hideOthers?: boolean
  /** How many skills that hides right now. */
  hidden?: number
  /** Why the name-only switch couldn't apply (C11). */
  hideError?: string
}

export type ServerMessage =
  | { type: 'store'; event: StoreEvent }
  | { type: 'flow' }
  | { type: 'comments'; comments: Comment[] }
  | { type: 'snapshot'; id: string; contentHash: string; at: number }

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly detail: unknown
  constructor(status: number, code: string, message: string, detail?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.detail = detail
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
  })
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null
  if (!res.ok)
    throw new ApiError(
      res.status,
      data?.error ?? 'error',
      data?.message ?? res.statusText,
      data?.detail,
    )
  return data as T
}

/** One agent on the "Connect your agents" screen (apps/cli/src/connect/view.ts). */
export interface AgentRow {
  id: string
  name: string
  state: 'connected' | 'ready' | 'replace' | 'blocked' | 'missing'
  detail: string
}

/** The open repo and the facts its trust question shows (planning 17 B1, apps/server project route). */
export interface ProjectInfo {
  name: string
  root: string
  trusted: boolean
  asked: boolean
  facts: {
    styles: string[]
    tailwind: string | null
    designMd: boolean
    tokens: string | null
    dev: string | null
    runs: string[]
  }
  agents: string[]
}

/** The repo's dev server (planning 17 C1), as GET /api/project/dev-server reports it. */
export interface DevStatus {
  state: 'none' | 'static' | 'stopped' | 'starting' | 'running' | 'failed'
  kind?: string
  command?: string
  url?: string
  reused?: boolean
  error?: string
  log?: string[]
  /** Each worktree with a live screen: its own server (planning 17 C8b). */
  worktrees?: Record<string, DevStatus>
}

export const api = {
  devServer: () => call<DevStatus>('GET', '/api/project/dev-server'),
  /** Resolves once it answers or fails (up to 90 s); poll devServer meanwhile for the log. */
  startDevServer: (worktree?: string) =>
    call<DevStatus>('POST', '/api/project/dev-server', {
      action: 'start',
      ...(worktree ? { worktree } : {}),
    }),
  /** Fails outside projects mode (one workspace folder): there is no repo to trust. */
  project: () => call<ProjectInfo>('GET', '/api/project'),
  setTrust: (trusted: boolean) =>
    call<{ trusted: boolean; asked: boolean }>('POST', '/api/project/trust', { trusted }),
  workspace: () => call<WorkspaceView>('GET', '/api/workspace'),
  agents: () => call<{ agents: AgentRow[]; show: boolean }>('GET', '/api/agents'),
  connectAgents: (ids: string[]) =>
    call<{ agents: AgentRow[] }>('POST', '/api/agents/connect', { ids }),
  agentsSeen: () => call('POST', '/api/agents/seen'),
  object: (id: string) =>
    call<{
      files: Record<string, string>
      assets: string[]
      manifest: { revision: number; contentHash: string }
    }>('GET', `/api/objects/${id}`),
  /** Write whole files, starting from `baseRevision`; 409 `conflict` when someone else wrote first. */
  updateObject: (id: string, baseRevision: number, files: Record<string, string>) =>
    call<{ revision: number; changed: string[] }>('PUT', `/api/objects/${id}`, {
      baseRevision,
      files,
    }),
  createObjects: (body: unknown) =>
    call<{ round: string; ids: string[] }>('POST', '/api/objects', body),
  /** An object's versions, newest first. */
  versions: (id: string) =>
    call<{
      versions: {
        n: number
        revision: number
        time: string
        by: string
        msg?: string
        current: boolean
      }[]
    }>('GET', `/api/objects/${id}/versions`),
  version: (id: string, n: number) =>
    call<{ n: number; files: Record<string, string>; assets: string[] }>(
      'GET',
      `/api/objects/${id}/versions/${n}`,
    ),
  /** Bring version `n` back as a new revision; 409 `conflict` when the object moved on. */
  restoreVersion: (id: string, n: number, baseRevision: number) =>
    call<{ revision: number; changed: string[]; version: number }>(
      'POST',
      `/api/objects/${id}/versions/${n}/restore`,
      { baseRevision },
    ),
  restoreObjects: (ids: string[]) =>
    call<{ restored: string[] }>('POST', '/api/objects/restore', { ids }),
  deleteObjects: (ids: string[]) => call('POST', '/api/objects/delete', { ids }),
  layout: (moves: { id: string; x?: number; y?: number; width?: number; height?: number }[]) =>
    call('POST', '/api/layout', { moves }),
  camera: (c: Camera) => call('POST', '/api/camera', c),
  guides: (guides: CanvasGuide[]) => call('POST', '/api/guides', { guides }),
  session: (
    selection: string[],
    visible: string[],
    full: { id: string; width: number; height: number } | null,
  ) => call('POST', '/api/session', { selection, visible, full }),
  /** The element picked in an object, or null: Claude reads it from get_workspace. */
  picked: (
    p: {
      object: string
      name: string
      path: string
      /** Where React made it (live screens in a React dev build). */
      react?: ReactSource
      rules: { file: string; line: number; selector: string; state?: string }[]
    } | null,
  ) => call('POST', '/api/picked', p ?? {}),
  reflow: (round: string) => call('POST', `/api/rounds/${round}/reflow`),
  patchRound: (round: string, patch: { name?: string; collapsed?: boolean }) =>
    call('PATCH', `/api/rounds/${round}`, patch),
  /** Whole visible app page as a JPEG (no clip: see apps/server/src/frames/window.ts). */
  /** Whether the server has an app window to grab (the desktop app; not a plain browser tab). */
  hasWindow: async (): Promise<boolean> => {
    const r = await fetch('/api/health')
    return r.ok && ((await r.json()) as { window?: boolean }).window === true
  },
  captureWindow: async (): Promise<Blob> => {
    const r = await fetch('/api/window/capture', { method: 'POST' })
    if (!r.ok) throw new Error(`capture failed (${r.status})`)
    return r.blob()
  },
  /** Save a picture the app cropped out of a window capture. */
  putSnapshot: (id: string, data: string, contentHash: string) =>
    call<{ ok: boolean }>('PUT', `/api/objects/${id}/snapshot`, { data, contentHash }),
  comments: () => call<{ comments: Comment[] }>('GET', '/api/comments'),
  /** Each object's page text, for search (Ctrl+K). */
  searchText: () => call<{ texts: Record<string, string> }>('GET', '/api/search-text'),
  /** `captures`: the live pictures the app took; null leaves every picture to the server. */
  addComment: (target: CommentTarget, text: string, captures?: CommentCaptures | null) =>
    call<Comment>('POST', '/api/comments', { target, text, ...(captures ?? {}) }),
  /** Empty text removes the comment. */
  editComment: (id: string, text: string) => call('PATCH', `/api/comments/${id}`, { text }),
  /** Draft or sent: gone. A "could not do" result: dismissed. */
  removeComment: (id: string) => call('DELETE', `/api/comments/${id}`),
  /** Add a screenshot (JPEG, base64) to a draft; 409 once it is sent. */
  attachShot: (id: string, shot: { data: string; width: number; height: number }) =>
    call<{ comment: Comment }>('POST', `/api/comments/${id}/attach`, shot),
  detachShot: (id: string, file: string) =>
    call<{ comment: Comment }>(
      'DELETE',
      `/api/comments/${id}/attach?file=${encodeURIComponent(file)}`,
    ),
  shotUrl: (id: string, file: string) =>
    `/api/comments/${id}/capture?file=${encodeURIComponent(file)}`,
  /** to: one session's id; copy: the batch's text comes back to paste, and nothing hands it over. */
  sendComments: (opts: { to?: string; copy?: boolean } = {}) =>
    call<{ batch: string; count: number; text?: string }>('POST', '/api/comments/send', opts),
  claudeSessions: () => call<{ sessions: ClaudeSession[] }>('GET', '/api/comments/sessions'),
  /** A terminal in the project folder running `claude`. */
  openClaude: () => call<{ ok: true }>('POST', '/api/project/claude'),
  handOff: (object: string) => call<Comment>('POST', '/api/handoffs', { object }),
  handoffPrompt: (id: string) => call<{ text: string }>('GET', `/api/handoffs/${id}/prompt`),
  handoffFixes: (id: string) => call<Comment>('POST', `/api/handoffs/${id}/fixes`),
  flow: () => call<FlowView>('GET', '/api/flow'),
  /** Save the whole flow; 400 `bad_flow` when the server can't read it. */
  saveFlow: (steps: FlowStep[], extra?: { hideOthers?: boolean }) =>
    call<FlowView>('PUT', '/api/flow', { steps, ...extra }),
  /** The user's answer to a skip; 409 when it is no longer waiting. */
  answerSkip: (ask: SkipAsk, allow: boolean) =>
    call<FlowView>('POST', '/api/flow/skip', { turn: ask.turn, step: ask.step, allow }),
  holdRule: (rule: string) => call<FlowView>('POST', '/api/flow/hold', { rule }),
  flowRules: (step: string) =>
    call<{ file: string; rules: SkillRule[]; week: StepWeek }>(
      'GET',
      `/api/flow/rules/${encodeURIComponent(step)}`,
    ),
  skills: () => call<{ skills: SkillInfo[] }>('GET', '/api/skills'),
  flowTemplates: () => call<FlowTemplates>('GET', '/api/flow/templates'),
  /** Saves `steps` as `name`, replacing a template of that name. */
  saveFlowTemplate: (name: string, steps: FlowStep[]) =>
    call<FlowTemplates>('PUT', `/api/flow/templates/${encodeURIComponent(name)}`, { steps }),
  removeFlowTemplate: (name: string) =>
    call<FlowTemplates>('DELETE', `/api/flow/templates/${encodeURIComponent(name)}`),
  reportError: (id: string, error: unknown) => call('POST', `/api/objects/${id}/errors`, error),
  /** Ends the renderer one pool of objects shares, after one hung it (desktop app only). */
  stopObjects: (pool: number) =>
    call<{ stopped: boolean }>('POST', '/api/objects/stop-renderer', { pool }).then(
      (r) => r.stopped,
    ),
  /** The app window over the whole monitor, and back (desktop app only). */
  fullScreen: (on: boolean) => call<{ done: boolean }>('POST', '/api/window/full-screen', { on }),
}

/** WebSocket with automatic reconnect. */
export function connectEvents(
  onMessage: (m: ServerMessage) => void,
  onState: (open: boolean) => void,
) {
  let ws: WebSocket | null = null
  let closed = false
  let retry = 250
  const open = () => {
    ws = new WebSocket(`ws://${location.host}/ws`)
    ws.onopen = () => {
      retry = 250
      onState(true)
    }
    ws.onmessage = (e) => onMessage(JSON.parse(e.data))
    ws.onclose = () => {
      onState(false)
      if (closed) return
      retry = Math.min(retry * 2, 4000)
      setTimeout(open, retry)
    }
  }
  open()
  return () => {
    closed = true
    ws?.close()
  }
}
