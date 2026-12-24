// App updates (planning 17 D3). Off until the user turns them on (`canvas update on`). The app
// checks its feed, downloads in the background and installs when it quits, into the same folder,
// so the canvas.exe path every agent was given stays valid. Settings and the last result live in
// ~/.canvas-studio, so the CLI can show them without the app.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { canvasHome } from './registry.ts'

export interface UpdateSettings {
  auto: boolean
  /** Where releases are published; empty means the feed built into the app. */
  feed?: string
}

export interface UpdateStatus {
  state: 'off' | 'checking' | 'none' | 'downloading' | 'ready' | 'failed'
  /** The running version. */
  current: string
  /** The version found, when there is one. */
  available?: string
  error?: string
  at: string
}

const settingsFile = (home: string) => join(home, 'settings.json')
const statusFile = (home: string) => join(home, 'update.json')

const readJson = (file: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}
const writeJson = (file: string, v: unknown) => {
  mkdirSync(join(file, '..'), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, `${JSON.stringify(v, null, 2)}\n`)
  renameSync(tmp, file)
}

export function readUpdateSettings(home = canvasHome()): UpdateSettings {
  const u = readJson(settingsFile(home)).updates as Record<string, unknown> | undefined
  const feed = typeof u?.feed === 'string' && /^https?:\/\//.test(u.feed) ? u.feed : undefined
  return { auto: u?.auto === true, ...(feed ? { feed } : {}) }
}

/** Changes only the updates key; anything else in settings.json is kept. */
export function writeUpdateSettings(change: Partial<UpdateSettings>, home = canvasHome()) {
  const all = readJson(settingsFile(home))
  const next = { ...readUpdateSettings(home), ...change }
  if (!next.feed) delete next.feed
  writeJson(settingsFile(home), { ...all, updates: next })
  return next
}

export function readUpdateStatus(home = canvasHome()): UpdateStatus | null {
  if (!existsSync(statusFile(home))) return null
  const s = readJson(statusFile(home))
  return typeof s.state === 'string' ? (s as unknown as UpdateStatus) : null
}

export function writeUpdateStatus(s: Omit<UpdateStatus, 'at'>, home = canvasHome()) {
  writeJson(statusFile(home), { ...s, at: new Date().toISOString() })
}
