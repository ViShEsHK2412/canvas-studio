// Crash-safe file writes (planning/03 §6): temp file + fsync + rename, per file. On Windows a rename
// can fail while another program briefly holds the target (antivirus, the indexer, an editor), so it
// retries with backoff before giving up.
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

const RETRY_MS = [20, 40, 80, 160, 320]

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export function renameWithRetry(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (i >= RETRY_MS.length || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES'))
        throw error
      sleepSync(RETRY_MS[i] as number)
    }
  }
}

let counter = 0

export function writeFileAtomic(path: string, data: string | Uint8Array) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${++counter}.tmp`
  const fd = openSync(tmp, 'w')
  try {
    const buf = typeof data === 'string' ? Buffer.from(data) : data
    let off = 0
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameWithRetry(tmp, path)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

/** JSON with a trailing newline, 2-space indent (readable diffs). */
export function writeJsonAtomic(path: string, value: unknown) {
  writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`)
}
