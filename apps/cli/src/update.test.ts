// Planning 17 D3: `canvas update` turns app updates on and off and picks a feed, keeping the rest of
// settings.json, and shows what the app last found.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readUpdateSettings, writeUpdateStatus } from '@canvas/projects'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { updateCommand } from './update.ts'

let home: string
let out: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'canvas-update-'))
  out = ''
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
    out += String(s)
    return true
  })
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => {
    out += String(s)
    return true
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(home, { recursive: true, force: true })
})

it('off until turned on, and back off again; other settings are kept', () => {
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ theme: 'dark' }))
  expect(updateCommand([], home)).toBe(0)
  expect(out).toContain('Updates: off')
  expect(out).toContain('canvas update on')

  expect(updateCommand(['on'], home)).toBe(0)
  expect(readUpdateSettings(home)).toEqual({ auto: true })
  expect(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')).theme).toBe('dark')
  expect(out).toContain('after a restart')

  expect(updateCommand(['off'], home)).toBe(0)
  expect(readUpdateSettings(home)).toEqual({ auto: false })
})

it('a feed of its own, then the default again; bad input changes nothing', () => {
  expect(updateCommand(['on', '--feed', 'http://127.0.0.1:8080/releases'], home)).toBe(0)
  expect(readUpdateSettings(home)).toEqual({ auto: true, feed: 'http://127.0.0.1:8080/releases' })
  expect(out).toContain('Feed: http://127.0.0.1:8080/releases')
  expect(updateCommand(['--feed', 'default'], home)).toBe(0)
  expect(readUpdateSettings(home)).toEqual({ auto: true })

  expect(updateCommand(['--feed', 'ftp://x'], home)).toBe(1)
  expect(updateCommand(['maybe'], home)).toBe(1)
  expect(readUpdateSettings(home)).toEqual({ auto: true })
})

it('shows what the app last found', () => {
  writeUpdateStatus({ state: 'ready', current: '0.1.0', available: '0.2.0' }, home)
  updateCommand([], home)
  expect(out).toContain('Version 0.2.0: installs when the app quits (now 0.1.0)')
})
