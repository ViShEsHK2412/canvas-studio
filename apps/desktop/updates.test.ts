// Planning 17 D3: updates are off until turned on; when on, the app checks, downloads, says so in
// update.json, and installs on quit into the same folder, leaving agents connected.
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readUpdateStatus, writeUpdateSettings } from '@canvas/projects'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { startUpdates } from './updates.mjs'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'canvas-updates-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

function fakeUpdater() {
  const u = Object.assign(new EventEmitter(), {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    feeds: [] as unknown[],
    checks: 0,
    installs: [] as unknown[][],
    setFeedURL(o: unknown) {
      u.feeds.push(o)
    },
    async checkForUpdates() {
      u.checks++
      return null
    },
    quitAndInstall(...a: unknown[]) {
      u.installs.push(a)
    },
  })
  return u
}

it('off by default: never checks, and says so', () => {
  const u = fakeUpdater()
  const r = startUpdates({ updater: u, version: '0.1.0', home })
  expect(r.on).toBe(false)
  expect(u.checks).toBe(0)
  expect(readUpdateStatus(home)).toMatchObject({ state: 'off', current: '0.1.0' })
})

it('on: checks the chosen feed, downloads, and installs silently when the app quits', () => {
  writeUpdateSettings({ auto: true, feed: 'http://127.0.0.1:9/releases' }, home)
  const u = fakeUpdater()
  const r = startUpdates({ updater: u, version: '0.1.0', home })
  try {
    expect(r.on).toBe(true)
    expect(u.autoDownload && u.autoInstallOnAppQuit).toBe(true)
    expect(u.feeds).toEqual([{ provider: 'generic', url: 'http://127.0.0.1:9/releases' }])
    expect(u.checks).toBe(1)

    u.emit('update-available', { version: '0.2.0' })
    expect(readUpdateStatus(home)).toMatchObject({ state: 'downloading', available: '0.2.0' })
    expect(r.ready()).toBe(false)
    u.emit('update-downloaded', { version: '0.2.0' })
    expect(readUpdateStatus(home)).toMatchObject({ state: 'ready', available: '0.2.0' })
    expect(r.ready()).toBe(true)
    r.install()
    // Silent, no relaunch: the installer replaces the same folder (--updated).
    expect(u.installs).toEqual([[true, false]])

    u.emit('error', new Error('net::ERR_CONNECTION_REFUSED\nstack'))
    expect(readUpdateStatus(home)).toMatchObject({
      state: 'failed',
      error: 'net::ERR_CONNECTION_REFUSED',
    })
  } finally {
    r.stop()
  }
})

it('on with no feed of its own: uses the one built into the app', () => {
  writeUpdateSettings({ auto: true }, home)
  const u = fakeUpdater()
  const r = startUpdates({ updater: u, version: '0.1.0', home })
  r.stop()
  expect(u.feeds).toEqual([])
  expect(u.checks).toBe(1)
})

it('an update leaves agents connected: the uninstall step only disconnects on a real uninstall', () => {
  const nsh = readFileSync(resolve(import.meta.dirname, 'installer/installer.nsh'), 'utf8')
  const un = nsh.slice(nsh.indexOf('!macro customUnInstall'))
  expect(un).toMatch(/\$\{ifNot\} \$\{isUpdated\}[\s\S]*canvas\.exe" disconnect/)
  // canvas.exe sits at the install folder's top, outside the versioned app files.
  const build = readFileSync(
    resolve(import.meta.dirname, '../../scripts/desktop-build.mjs'),
    'utf8',
  )
  expect(build).toContain("extraFiles: [{ from: launcher, to: 'canvas.exe' }]")
  expect(build).toContain("publish: { provider: 'generic', url: feed }")
})
