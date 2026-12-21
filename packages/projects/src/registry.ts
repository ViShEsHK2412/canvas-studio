// The list of projects on this machine (planning 17 A1): ~/.canvas-studio/projects.json. Each
// project keeps one port for good, because an object's origin includes the port and its saved data
// (localStorage, IndexedDB) belongs to that origin.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { normalizePath } from './find.ts'

export const FIRST_PORT = 4400
export const LAST_PORT = 4499

export interface Project {
  id: string
  root: string
  name: string
  port: number
  /** Repo code may run (Tailwind plugins, the dev server) only once the user said so. */
  trusted: boolean
  /** The user answered the trust question (in the app or with `canvas trust`), so it isn't asked again. */
  asked?: boolean
  lastOpened: number
}

interface File {
  version: 1
  projects: Project[]
}

/** Where Canvas Studio keeps its own files. CANVAS_HOME moves it (tests, a second install). */
export function canvasHome(): string {
  return process.env.CANVAS_HOME ?? join(homedir(), '.canvas-studio')
}

/** A short id that is the same for the same folder on every run. */
export function projectId(root: string): string {
  return createHash('sha256').update(normalizePath(root)).digest('hex').slice(0, 10)
}

/** Writes through a temp file, so a crash mid-write never leaves half a file. */
export function writeAtomic(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, file)
}

export class Registry {
  readonly file: string

  constructor(home = canvasHome()) {
    this.file = join(home, 'projects.json')
  }

  private read(): File {
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<File>
      if (Array.isArray(data.projects)) return { version: 1, projects: data.projects }
    } catch {
      // Missing or unreadable: start empty. A broken file is replaced on the next write.
    }
    return { version: 1, projects: [] }
  }

  private write(data: File) {
    mkdirSync(join(this.file, '..'), { recursive: true })
    writeAtomic(this.file, `${JSON.stringify(data, null, 2)}\n`)
  }

  list(): Project[] {
    return this.read().projects
  }

  get(id: string): Project | undefined {
    return this.list().find((p) => p.id === id)
  }

  byRoot(root: string): Project | undefined {
    const id = projectId(root)
    return this.list().find((p) => p.id === id)
  }

  /** Adds the project (or finds it) and returns it. Its port never changes once given. */
  ensure(root: string, now = Date.now()): Project {
    const data = this.read()
    const norm = normalizePath(root)
    const id = projectId(norm)
    const found = data.projects.find((p) => p.id === id)
    if (found) return found
    const used = new Set(data.projects.map((p) => p.port))
    let port = FIRST_PORT
    while (used.has(port)) port++
    if (port > LAST_PORT) throw new Error(`No free canvas port left in ${FIRST_PORT}-${LAST_PORT}.`)
    const project: Project = {
      id,
      root: norm,
      name: basename(norm) || norm,
      port,
      trusted: false,
      lastOpened: now,
    }
    data.projects.push(project)
    this.write(data)
    return project
  }

  update(id: string, change: Partial<Omit<Project, 'id' | 'root' | 'port'>>): Project | undefined {
    const data = this.read()
    const p = data.projects.find((x) => x.id === id)
    if (!p) return undefined
    Object.assign(p, change)
    this.write(data)
    return p
  }

  remove(id: string) {
    const data = this.read()
    data.projects = data.projects.filter((p) => p.id !== id)
    this.write(data)
  }
}
