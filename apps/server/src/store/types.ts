// Workspace data model (planning/03). Plain types + small validators; files on disk are the truth.

export interface Viewport {
  width: number
  height: number
}

export type Author = 'agent' | 'user' | 'external'

export interface Manifest {
  schema: 1
  id: string
  name: string
  round: string
  revision: number
  contentHash: string
  viewport: Viewport
  entry: 'index.html'
  createdAt: string
  updatedAt: string
  createdBy: Author
  lastEditBy: Author
  /** A live screen (planning 17 C2/C3): the page is this route of the repo's dev server. */
  live?: Live
}

export interface Live {
  /** Path on the dev server, starting with "/", e.g. "/settings?tab=billing". */
  route: string
}

/** A route as a live screen keeps it: one leading slash, no scheme, host or backslashes. */
export function checkRoute(route: unknown): string {
  if (
    typeof route !== 'string' ||
    !route.startsWith('/') ||
    route.startsWith('//') ||
    route.length > 500 ||
    /[\\\s\0]/.test(route)
  )
    throw new StoreError(
      'invalid',
      `live.route must be a path like "/settings", got ${JSON.stringify(route)}`,
    )
  return route
}

export interface Round {
  id: string
  name: string
  prompt?: string
  /** What the designs in it must have (planning 19 step 2). */
  brief?: { must: string[] }
  createdAt: string
  origin: { x: number; y: number }
  collapsed: boolean
  /** The branch the agent's session had checked out when it started the round (planning 17 C8). */
  branch?: string
  /** Started from a Claude Code worktree: its folder, relative to the project. */
  worktree?: string
}

export interface Layout {
  x: number
  y: number
  width: number
  height: number
  z: number
  hidden: boolean
}

export interface Camera {
  x: number
  y: number
  zoom: number
}

/** A ruler guide on the canvas: vertical at x = pos for axis 'x', horizontal at y = pos for 'y'. */
export interface Guide {
  id: string
  axis: 'x' | 'y'
  pos: number
  pinned?: boolean
  /** Clicked: keeps measuring after the pointer leaves it (align-ui). */
  locked?: boolean
}

export interface WorkspaceFile {
  schema: 1
  nextObject: number
  nextRound: number
  camera: Camera
  guides?: Guide[]
  rounds: Round[]
  objects: Record<string, Layout>
}

/** What the app and `get_workspace` see for one object. */
export interface ObjectView extends Layout {
  id: string
  name: string
  round: string
  revision: number
  contentHash: string
  viewport: Viewport
  updatedAt: string
  lastEditBy: Author
  live?: Live
}

export interface WorkspaceView {
  camera: Camera
  guides: Guide[]
  rounds: Round[]
  objects: ObjectView[]
}

/** Source files an object may have; anything else lives under assets/. */
export const SOURCE_FILES = ['index.html', 'styles.css', 'script.js'] as const

export const LIMITS = {
  fileBytes: 2 * 1024 * 1024,
  guides: 500,
  files: 200,
  nameLength: 120,
  viewportMin: 120,
  viewportMax: 4096,
}

export class StoreError extends Error {
  readonly code: 'not_found' | 'conflict' | 'invalid' | 'edit_not_found' | 'edit_ambiguous'
  readonly detail?: unknown
  constructor(code: StoreError['code'], message: string, detail?: unknown) {
    super(message)
    this.code = code
    this.detail = detail
    this.name = 'StoreError'
  }
}

/** A relative path inside an object folder: forward slashes, no "..", no leading slash, no manifest. */
export function checkObjectPath(path: string): string {
  if (
    typeof path !== 'string' ||
    path.length === 0 ||
    path.length > 200 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    /^[a-z]:/i.test(path) ||
    path.split('/').some((p) => p === '' || p === '.' || p === '..') ||
    path === 'manifest.json'
  ) {
    throw new StoreError('invalid', `Invalid file path: ${JSON.stringify(path)}`)
  }
  return path
}

export function clampViewport(v: Partial<Viewport> | undefined, fallback: Viewport): Viewport {
  const c = (n: unknown, d: number) =>
    typeof n === 'number' && Number.isFinite(n)
      ? Math.round(Math.min(LIMITS.viewportMax, Math.max(LIMITS.viewportMin, n)))
      : d
  return { width: c(v?.width, fallback.width), height: c(v?.height, fallback.height) }
}

export const DEFAULT_VIEWPORT: Viewport = { width: 1280, height: 800 }
