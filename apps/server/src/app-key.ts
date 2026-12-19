// The app's key (planning 22 L4a). Any local process can reach the server, and one without an Origin
// header looks just like Claude Code's hooks, so "came from this machine" proves nothing. Every API
// write needs a key made at launch and held only in memory: here, and in the app window as an
// HttpOnly cookie. The window gets it by opening a launch address that works once.
import { randomBytes, timingSafeEqual } from 'node:crypto'

/** A launch address is opened right after it is made; past this it is dead. */
const LAUNCH_MS = 60_000

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export class AppKey {
  /** Cookies ignore the port, so two canvases in one browser need two names. */
  readonly cookie: string
  readonly value = randomBytes(32).toString('base64url')
  private readonly launches = new Map<string, number>()

  constructor(port: number) {
    this.cookie = `canvas-key-${port}`
  }

  /** The path that signs one window in, once. */
  launchPath(now = Date.now()): string {
    const token = randomBytes(32).toString('base64url')
    this.launches.set(token, now + LAUNCH_MS)
    return `/?launch=${token}`
  }

  /** The Set-Cookie value for a launch token, or null when it was used, expired or made up. */
  redeem(token: string, now = Date.now()): string | null {
    const until = this.launches.get(token)
    this.launches.delete(token)
    if (until === undefined || until < now) return null
    return `${this.cookie}=${this.value}; Path=/; HttpOnly; SameSite=Strict`
  }

  /** Does this Cookie header carry the key? */
  matches(header: string | undefined): boolean {
    return (header ?? '').split(';').some((part) => {
      const i = part.indexOf('=')
      return part.slice(0, i).trim() === this.cookie && same(part.slice(i + 1).trim(), this.value)
    })
  }
}
