// Runs the server and the editor together. Ctrl+C (or either one stopping) stops both.
//
// Nothing here can outlive this script, even if it is killed hard (Task Manager, low-memory reaping):
//  - Vite runs inside this process.
//  - The server is a direct child (no npm/shell wrappers) and stops itself when this process is gone
//    (CANVAS_PARENT_PID, checked by apps/server/src/main.ts).
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const server = spawn(
  process.execPath,
  [
    // Only what the server imports, so editor-only edits (ui, geometry, codec) never restart it.
    '--watch-path=apps/server/src',
    '--watch-path=packages/schema/src',
    '--watch-path=packages/ops/src',
    '--watch-path=packages/commands/src',
    'apps/server/src/main.ts',
  ],
  {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CANVAS_PARENT_PID: String(process.pid) },
  },
)
const prefix = (name, stream, out) =>
  stream.on('data', (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) if (line) out.write(`[${name}] ${line}\n`)
  })
prefix('server', server.stdout, process.stdout)
prefix('server', server.stderr, process.stderr)

const vite = await createServer({
  root: join(root, 'apps/editor'),
  configFile: join(root, 'apps/editor/vite.config.ts'),
})
await vite.listen()
vite.printUrls()

let stopping = false
async function stopAll(code = 0) {
  if (stopping) return
  stopping = true
  if (server.exitCode === null) server.kill()
  await vite.close().catch(() => {})
  process.exit(code)
}
server.on('exit', (code) => {
  process.stdout.write(`[server] exited with code ${code}\n`)
  void stopAll(code ?? 0)
})
process.on('SIGINT', () => void stopAll())
process.on('SIGTERM', () => void stopAll())
process.on('SIGHUP', () => void stopAll())

// On Windows, closing or killing the terminal (or npm) that started us does not stop us; stop
// ourselves when it is gone, so the server and Vite never outlive the session that launched them.
const launcher = process.ppid
setInterval(() => {
  try {
    process.kill(launcher, 0)
  } catch (error) {
    if (error.code !== 'EPERM') {
      process.stdout.write('[dev] launcher is gone; stopping\n')
      void stopAll()
    }
  }
}, 1000).unref()
