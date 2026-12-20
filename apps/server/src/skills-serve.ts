// The flow's skills over MCP (planning 20 C7, SEP-2640), for agents without a Skill tool: they read
// `skill://<name>/SKILL.md` here, and that read is the proof the step ran.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { type Skill, SkillsExtension, skillEntry } from '@modelcontextprotocol/server/ext/skills'
import type { Flow } from './flow.ts'

const BASE = 'skill://'
const TEXT = new Set([
  '.md',
  '.txt',
  '.json',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.html',
])
const MAX_FILES = 200
const MAX_SIZE = 500_000

/** A skill's text files. Links are not followed: a skill serves what is in its own folder. */
export function filesOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (at: string) => {
    // Files before folders: a big examples/ must not use up the count before SKILL.md is read.
    const here = readdirSync(join(dir, at), { withFileTypes: true })
    here.sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()))
    for (const e of here) {
      const path = at ? `${at}/${e.name}` : e.name
      if (Object.keys(out).length >= MAX_FILES || e.name.startsWith('.')) continue
      if (e.isDirectory() && e.name !== 'node_modules') walk(path)
      else if (
        e.isFile() &&
        TEXT.has(extname(e.name)) &&
        statSync(join(dir, path)).size <= MAX_SIZE
      )
        out[path] = readFileSync(join(dir, path), 'utf8')
    }
  }
  walk('')
  return out
}

/** Built per request from the flow as it is now, so a saved flow or skill needs no restart. */
export function serveSkills(flow: Flow, log: (line: string) => void) {
  const entry = async (name: string, dir: string): Promise<Skill | undefined> => {
    try {
      return await skillEntry(name, filesOf(dir))
    } catch (e) {
      log(`skill ${name} can't be served: ${(e as Error).message}`)
      return undefined
    }
  }
  /** `skill://name/path`, only for a skill in the flow. */
  const find = (uri: string) => {
    const [name = '', ...path] = uri.startsWith(BASE) ? uri.slice(BASE.length).split('/') : []
    const skill = flow.served().find((s) => s.name === name)
    return skill && path.length ? { ...skill, path: path.join('/') } : undefined
  }
  return new SkillsExtension({
    onWarning: (w) => log(`skill ${w.path}: ${w.message}`),
    source: {
      list: async () => ({
        skills: (await Promise.all(flow.served().map((s) => entry(s.name, s.dir)))).filter(
          (s) => s !== undefined,
        ),
      }),
      get: async (uri) => {
        const at = find(uri)
        return at?.path === 'SKILL.md' ? entry(at.name, at.dir) : undefined
      },
      read: async (uri) => {
        const at = find(uri)
        // Looked up in the list of files, never joined from the address.
        const content = at && filesOf(at.dir)[at.path]
        if (content === undefined) return undefined
        if (at?.path === 'SKILL.md') flow.servedTo(at.name)
        return { text: content }
      },
    },
  })
}
