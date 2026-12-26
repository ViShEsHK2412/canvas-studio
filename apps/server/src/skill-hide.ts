// Hide the descriptions of skills outside the flow (planning 20 C11). Every description sits in
// Claude Code's context and pulls it toward the wrong skill; listing the others by name only largely
// restores correct loading (research 22). It changes Claude Code settings, so the user turns it on.
// Only this project's settings.local.json is written, only entries the canvas added are ever
// removed, and an entry the user set themselves is never touched.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const HIDDEN = 'name-only'

const readJson = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return {}
  try {
    const v = JSON.parse(readFileSync(path, 'utf8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}
const writeJson = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(tmp, path)
}

export class SkillHide {
  private readonly settings: string
  /** The names the canvas hid, so turning it off takes back exactly those. */
  private readonly record: string

  constructor(root: string, workspaceDir: string) {
    this.settings = join(root, '.claude', 'settings.local.json')
    this.record = join(workspaceDir, 'hidden-skills.json')
  }

  hidden(): string[] {
    const r = readJson(this.record)
    return Array.isArray(r?.names) ? r.names.filter((n): n is string => typeof n === 'string') : []
  }

  /**
   * `keep`: the flow's skills. `all`: every skill on disk. Empty `keep` (no flow) or `on` false
   * restores. Returns how many the canvas has hidden now.
   */
  sync(on: boolean, keep: readonly string[], all: readonly string[]): number {
    const settings = readJson(this.settings)
    // A settings file the user broke by hand is theirs to fix; writing over it would lose it.
    if (!settings)
      throw new Error(
        ".claude/settings.local.json can't be read, so every skill keeps its description. Fix the file and this applies again.",
      )
    const was = new Set(this.hidden())
    const overrides = { ...((settings.skillOverrides as Record<string, string>) ?? {}) }
    const want = new Set(on && keep.length ? all.filter((n) => !keep.includes(n)) : [])
    const mine = new Set<string>()
    for (const name of was)
      if (!want.has(name) && overrides[name] === HIDDEN) delete overrides[name]
      else if (want.has(name) && overrides[name] === HIDDEN) mine.add(name)
    // One the user took out themselves stays out.
    for (const name of want)
      if (!(name in overrides) && !was.has(name)) {
        overrides[name] = HIDDEN
        mine.add(name)
      }
    const before = (settings.skillOverrides as Record<string, string>) ?? {}
    if (JSON.stringify(overrides) !== JSON.stringify(before)) {
      const { skillOverrides: _, ...rest } = settings
      // In place when it was there, so the user's file only changes where it has to.
      writeJson(
        this.settings,
        Object.keys(overrides).length ? { ...settings, skillOverrides: overrides } : rest,
      )
    }
    const names = [...mine].sort()
    if (names.join() !== [...was].sort().join()) writeJson(this.record, { names })
    return mine.size
  }
}
