import { timingSafeEqual } from 'node:crypto'

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

/** `Host` must name this machine. Blocks DNS-rebinding (attacker.com resolving to 127.0.0.1). */
export function isLocalHost(host: string | undefined | null): boolean {
  if (!host) return false
  const match = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(host.trim().toLowerCase())
  return !!match && LOCAL_HOSTNAMES.has(match[1] as string)
}

/** A missing Origin (non-browser client) is allowed; a present one must be a local http(s) origin. */
export function isAllowedOrigin(origin: string | undefined | null): boolean {
  if (origin === undefined || origin === null) return true
  try {
    const url = new URL(origin)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      LOCAL_HOSTNAMES.has(url.hostname === '::1' ? '[::1]' : url.hostname)
    )
  } catch {
    return false
  }
}

export function tokensMatch(expected: string, provided: string | undefined | null): boolean {
  if (!provided) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(provided)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Extract `auth.<token>` from a Sec-WebSocket-Protocol header. */
export function tokenFromProtocols(header: string | undefined): string | null {
  if (!header) return null
  for (const part of header.split(',')) {
    const value = part.trim()
    if (value.startsWith('auth.')) return value.slice(5)
  }
  return null
}
