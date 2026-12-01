// Runs the server and the editor together. Ctrl+C stops both.
import { spawn } from 'node:child_process'

const procs = [
  ['server', 'npm run dev -w @canvas/server'],
  ['editor', 'npm run dev -w @canvas/editor'],
].map(([name, command]) => {
  // A single fixed command string (no user input), so running it through the shell is safe.
  const child = spawn(command, { stdio: ['ignore', 'pipe', 'pipe'], shell: true })
  const prefix = `[${name}] `
  const pipe = (stream, out) =>
    stream.on('data', (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) if (line) out.write(`${prefix}${line}\n`)
    })
  pipe(child.stdout, process.stdout)
  pipe(child.stderr, process.stderr)
  child.on('exit', (code) => {
    process.stdout.write(`${prefix}exited with code ${code}\n`)
    stopAll()
  })
  return child
})

let stopping = false
function stopAll() {
  if (stopping) return
  stopping = true
  for (const child of procs) if (child.exitCode === null) child.kill('SIGINT')
  setTimeout(() => process.exit(0), 1500).unref()
}
process.on('SIGINT', stopAll)
process.on('SIGTERM', stopAll)
