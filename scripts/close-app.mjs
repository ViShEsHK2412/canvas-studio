// Closes the Chrome app window of a running workspace (the server stops with it). The desktop app
// is closed like any window; check-app --electron closes the one it launched.
//   node scripts/close-app.mjs [workspaceDir]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const ws = process.argv[2] ?? 'workspace'
const [port] = readFileSync(join(ws, '.canvas/chrome-profile/DevToolsActivePort'), 'utf8').split(
  /\r?\n/,
)
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
const session = await browser.newBrowserCDPSession()
await session.send('Browser.close').catch(() => {})
