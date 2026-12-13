// Crash safety (roadmap Phase 7, A17/A18 under fault injection): a writer process changes a workspace
// as fast as it can and is killed at a random moment, again and again on the same folder. After every
// kill the workspace must open and be whole.
import { fork } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { Store } from './store.ts'

const RUNS = 40
const repo = resolve(import.meta.dirname, '../../../..')
const repoNode = join(repo, 'node_modules/node/bin/node.exe')
const node = existsSync(repoNode) ? repoNode : process.execPath
const dir = mkdtempSync(join(tmpdir(), 'canvas-crash-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function runAndKill(seed: number, ms: number) {
  return new Promise<void>((done, fail) => {
    const child = fork(join(import.meta.dirname, 'fault-writer.ts'), [dir, String(seed)], {
      execPath: node,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    let err = ''
    child.stderr?.on('data', (d) => {
      err += d
    })
    child.on('message', () => setTimeout(() => child.kill('SIGKILL'), ms))
    child.on('exit', (code, signal) =>
      signal === 'SIGKILL' || code === null
        ? done()
        : fail(new Error(`writer exited ${code}: ${err}`)),
    )
  })
}

/** Everything a reopened workspace must satisfy, as a list of problems (empty = whole). */
function problems(store: Store): string[] {
  const out: string[] = []
  const view = store.view()
  for (const w of store.warnings) if (/workspace\.json/.test(w)) out.push(`warning: ${w}`)
  const leftovers = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n)
      if (statSync(p).isDirectory()) return leftovers(p)
      return n.endsWith('.tmp') ? [p] : []
    })
  out.push(...leftovers(dir).map((p) => `temp file left: ${p}`))
  if (
    existsSync(join(dir, '.canvas', 'staging')) &&
    readdirSync(join(dir, '.canvas', 'staging')).length
  )
    out.push('staging folder left')
  const folders = readdirSync(store.objectsDir)
  for (const id of folders)
    if (!view.objects.some((o) => o.id === id)) out.push(`${id}: folder not on the canvas`)
  for (const o of view.objects) {
    if (!existsSync(join(store.objectsDir, o.id, 'index.html'))) out.push(`${o.id}: no index.html`)
    const m = store.manifest(o.id)
    if (m.contentHash !== store.computeHash(o.id)) out.push(`${o.id}: manifest hash is stale`)
    if (!view.rounds.some((r) => r.id === o.round)) out.push(`${o.id}: round ${o.round} missing`)
    const n = store.history.latest(o.id)
    if (!n) out.push(`${o.id}: no history`)
    else {
      const saved = store.history.read(o.id, n)
      const now = store.readObject(o.id)
      const same =
        Object.keys(saved).sort().join() ===
          [...Object.keys(now.files), ...now.assets].sort().join() &&
        Object.entries(now.files).every(([p, t]) => saved[p]?.toString('utf8') === t)
      if (!same) out.push(`${o.id}: latest version is not what is on disk`)
    }
  }
  const log = join(dir, '.canvas', 'events.jsonl')
  if (existsSync(log))
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .forEach((line, i) => {
        try {
          JSON.parse(line)
        } catch {
          out.push(`events.jsonl line ${i + 1} is broken`)
        }
      })
  return out
}

describe('crash safety', () => {
  it(`opens whole after ${RUNS} kills mid-write`, { timeout: 240_000 }, async () => {
    const found = new Set<string>()
    for (let i = 0; i < RUNS; i++) {
      await runAndKill(i + 1, 20 + ((i * 37) % 300))
      const store = new Store(dir)
      for (const p of problems(store)) found.add(p.replace(/object-\d+/, 'object-N'))
    }
    expect([...found]).toEqual([])
  })
})
