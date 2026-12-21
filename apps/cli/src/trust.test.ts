// Planning 17 B2: `canvas trust` answers the same question the app asks, in the same registry.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectId, projectRoot, Registry } from '@canvas/projects'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trustCommand } from './trust.ts'

let dir: string
let out: string
const oldHome = process.env.CANVAS_HOME
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-trust-cli-'))
  process.env.CANVAS_HOME = join(dir, 'home')
  out = ''
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
    out += String(s)
    return true
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  if (oldHome === undefined) delete process.env.CANVAS_HOME
  else process.env.CANVAS_HOME = oldHome
  rmSync(dir, { recursive: true, force: true })
})

describe('canvas trust', () => {
  it('trusts the repo it is run in, from a subfolder, and says what runs', () => {
    const repo = join(dir, 'shop')
    mkdirSync(join(repo, '.git'), { recursive: true })
    mkdirSync(join(repo, 'src'))
    writeFileSync(join(repo, 'tailwind.config.js'), '')
    expect(trustCommand([], join(repo, 'src'))).toBe(0)
    const root = projectRoot(repo)
    expect(new Registry().get(projectId(root))).toMatchObject({ trusted: true, asked: true })
    expect(out).toContain('shop: trusted.')
    expect(out).toContain('Runs when needed: tailwind.config.js')
    expect(out).toContain('canvas trust --off')
  })

  it('--off goes back to safe mode', () => {
    const repo = join(dir, 'blog')
    mkdirSync(join(repo, '.git'), { recursive: true })
    trustCommand([repo], dir)
    expect(trustCommand([repo, '--off'], dir)).toBe(0)
    expect(new Registry().get(projectId(projectRoot(repo)))).toMatchObject({
      trusted: false,
      asked: true,
    })
    expect(out).toContain('blog: safe mode.')
  })
})
