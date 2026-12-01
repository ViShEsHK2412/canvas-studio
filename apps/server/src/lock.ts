import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

/**
 * One server per project, enforced by `.canvas/server.json`.
 *
 *   free ──acquire──▶ held ──release──▶ free
 *     ▲                 │
 *     └─ stale lock (owner pid dead / unreadable) is reclaimed on acquire
 *
 * The lock file also tells other processes (the stdio MCP bridge) where to connect.
 */
export const LockInfo = z.strictObject({
  pid: z.number().int().positive(),
  port: z.number().int().min(1).max(65535),
  token: z.string().regex(/^[a-f0-9]{64}$/),
  startedAt: z.string(),
  version: z.number().int(),
})
export type LockInfo = z.infer<typeof LockInfo>

export class LockHeldError extends Error {
  override name = 'LockHeldError'
  readonly holder: LockInfo
  constructor(holder: LockInfo) {
    super(
      `another Canvas Studio server (pid ${holder.pid}, port ${holder.port}) already owns this project. If you are sure it is not running, delete .canvas/server.json`,
    )
    this.holder = holder
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function readLock(path: string): LockInfo | null {
  try {
    const parsed = LockInfo.safeParse(JSON.parse(readFileSync(path, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export interface Lock {
  readonly info: LockInfo
  /** Rewrite our own lock file (e.g. with the real port once listening). */
  update(next: Partial<Omit<LockInfo, 'token' | 'pid'>>): void
  release(): void
}

export function acquireLock(path: string, info: LockInfo): Lock {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, `${JSON.stringify(info, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
      let released = false
      let current = info
      return {
        get info() {
          return current
        },
        update(next: Partial<Omit<LockInfo, 'token' | 'pid'>>) {
          if (released || readLock(path)?.token !== current.token) return
          current = { ...current, ...next }
          writeFileSync(path, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 })
        },
        release() {
          if (released) return
          released = true
          // Only remove the file if it is still ours.
          if (readLock(path)?.token === current.token) {
            try {
              unlinkSync(path)
            } catch {}
          }
        },
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const holder = readLock(path)
      // Same token = our own lock being re-written; anything else alive is another server
      // (including a second server started inside this same process).
      if (holder && holder.token !== info.token && isProcessAlive(holder.pid)) {
        throw new LockHeldError(holder)
      }
      try {
        unlinkSync(path)
      } catch {}
    }
  }
  throw new Error(`could not acquire ${path}`)
}

/** Does a server answer on the holder's port with the holder's own token? */
export async function holderAnswers(holder: LockInfo, timeoutMs = 800): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${holder.port}/api/bootstrap`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return false
    const body = (await response.json()) as { token?: unknown }
    return body.token === holder.token
  } catch {
    return false
  }
}

/**
 * Like acquireLock, but a lock whose process id is alive is only trusted if a server actually
 * answers with that lock's token. Handles process ids reused by unrelated programs after a crash.
 */
export async function acquireVerifiedLock(path: string, info: LockInfo): Promise<Lock> {
  try {
    return acquireLock(path, info)
  } catch (error) {
    if (!(error instanceof LockHeldError)) throw error
    // A server that is still starting has not listened yet: trust a fresh lock.
    const age = Date.now() - Date.parse(error.holder.startedAt)
    if (!(age >= 0 && age > 60_000) || (await holderAnswers(error.holder))) throw error
    // Re-read: only reclaim if the file still names the same unresponsive holder.
    if (readLock(path)?.token === error.holder.token) {
      try {
        unlinkSync(path)
      } catch {}
    }
    return acquireLock(path, info)
  }
}
