// Host and Origin checks (planning/08 §4). Ported from legacy/apps/server/src/security.ts and
// extended for per-object origins on *.h<n>.localhost.

import { objectHost } from '@canvas/runtime'

const APP_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])
const ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export type HostKind = { kind: 'app' } | { kind: 'object'; id: string } | { kind: 'reject' }

function split(host: string): { name: string; port: string | undefined } | null {
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(host.trim().toLowerCase())
  return m ? { name: m[1] as string, port: m[2] } : null
}

/**
 * Classify a request by its Host header. App routes need a loopback name; object routes need
 * `<id>.h<n>.localhost`. Anything else is refused (DNS rebinding: attacker.com → 127.0.0.1).
 * When `port` is given, the Host port must match it.
 */
export function classifyHost(host: string | undefined | null, port?: number): HostKind {
  if (!host) return { kind: 'reject' }
  const parts = split(host)
  if (!parts) return { kind: 'reject' }
  if (port !== undefined && parts.port !== undefined && Number(parts.port) !== port)
    return { kind: 'reject' }
  if (APP_HOSTNAMES.has(parts.name)) return { kind: 'app' }
  // `<id>.h<n>.localhost` is what objectHost gives out: n is the process the page shares. Links made
  // before that used `<id>.obj.localhost`, and `<id>.localhost` gives a page a process of its own.
  const m = /^([a-z0-9-]+)\.(?:(?:obj|h[1-4])\.)?localhost$/.exec(parts.name)
  if (m && m[1] !== 'obj' && ID.test(m[1] as string)) return { kind: 'object', id: m[1] as string }
  return { kind: 'reject' }
}

/**
 * For /api, /ws and /mcp. No Origin (a non-browser client such as Claude Code) is allowed; a present
 * Origin must be exactly the app's own origin, so objects and websites are refused.
 */
export function isAppOrigin(
  origin: string | undefined | null,
  appOrigins: ReadonlySet<string>,
): boolean {
  if (origin === undefined || origin === null) return true
  return appOrigins.has(origin)
}

export function objectOrigin(id: string, port: number): string {
  return `http://${objectHost(id)}:${port}`
}

export function isValidObjectId(id: string): boolean {
  return ID.test(id)
}
