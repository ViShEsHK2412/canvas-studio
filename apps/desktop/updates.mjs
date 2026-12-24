// App updates (planning 17 D3): electron-updater, only when the user turned them on. Downloads in the
// background and installs when the app quits (NSIS runs with --updated into the same folder, so
// canvas.exe keeps its path and the uninstall step leaves agents connected). Unsigned for now: no
// publisherName, so updates are not checked against a certificate (planning 17 decision 3).
import { readUpdateSettings, writeUpdateStatus } from '@canvas/projects'

/** How often a running app looks again. */
export const CHECK_EVERY_MS = 6 * 60 * 60_000

/**
 * @param {{
 *   updater: import('node:events').EventEmitter & {
 *     autoDownload: boolean, autoInstallOnAppQuit: boolean,
 *     setFeedURL(o: { provider: 'generic', url: string }): void,
 *     checkForUpdates(): Promise<unknown>,
 *     quitAndInstall(silent?: boolean, forceRunAfter?: boolean): void,
 *   },
 *   version: string,
 *   home?: string,
 *   log?: (m: string) => void,
 *   everyMs?: number,
 * }} o
 * @returns {{ on: boolean, ready(): boolean, install(): void, stop(): void }}
 */
export function startUpdates({ updater, version, home, log = () => {}, everyMs = CHECK_EVERY_MS }) {
  const settings = readUpdateSettings(home)
  const status = (state, more = {}) => writeUpdateStatus({ state, current: version, ...more }, home)
  if (!settings.auto) {
    status('off')
    return { on: false, ready: () => false, install() {}, stop() {} }
  }
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  if (settings.feed) updater.setFeedURL({ provider: 'generic', url: settings.feed })
  updater.on('checking-for-update', () => status('checking'))
  updater.on('update-not-available', () => status('none'))
  updater.on('update-available', (i) => {
    log(`update: ${i?.version} found, downloading`)
    status('downloading', { available: i?.version })
  })
  let ready = false
  updater.on('update-downloaded', (i) => {
    ready = true
    log(`update: ${i?.version} installs when the app quits`)
    status('ready', { available: i?.version })
  })
  updater.on('error', (e) => {
    log(`update: ${e?.message ?? e}`)
    status('failed', {
      error: String(e?.message ?? e)
        .split('\n')[0]
        .slice(0, 300),
    })
  })
  const check = () => updater.checkForUpdates().catch(() => {})
  check()
  const timer = setInterval(check, everyMs)
  timer.unref?.()
  return {
    on: true,
    ready: () => ready,
    // The app quits with app.exit, which skips the quit event electron-updater installs on.
    install: () => updater.quitAndInstall(true, false),
    stop: () => clearInterval(timer),
  }
}
