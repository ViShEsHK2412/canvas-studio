import { z } from 'zod'
import { CanvasNode, NodeId } from './node.ts'

/** Bump when the on-disk shape changes, and add a migration below. */
export const FORMAT_VERSION = 1

export const CanvasFile = z.strictObject({
  formatVersion: z.literal(FORMAT_VERSION),
  /** Page nodes in order; each page's `children` lists its frame ids in order. */
  pages: z.array(CanvasNode).min(1),
})
export type CanvasFile = z.infer<typeof CanvasFile>

export const FrameFile = z.strictObject({
  formatVersion: z.literal(FORMAT_VERSION),
  frameId: NodeId,
  /** The frame node first, then its descendants. */
  nodes: z.array(CanvasNode).min(1),
})
export type FrameFile = z.infer<typeof FrameFile>

type Migration = (data: Record<string, unknown>) => Record<string, unknown>

/** migrations[n] upgrades a file from version n to n + 1. */
const migrations: Record<number, Migration> = {}

export class FormatError extends Error {
  override name = 'FormatError'
}

/** Upgrade a parsed file object to FORMAT_VERSION. Refuses files from a newer app. */
export function migrate(data: unknown): Record<string, unknown> {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new FormatError('file is not a JSON object')
  }
  let current = data as Record<string, unknown>
  let version = current.formatVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new FormatError('missing or invalid formatVersion')
  }
  if (version > FORMAT_VERSION) {
    throw new FormatError(
      `file uses formatVersion ${version}, this app supports up to ${FORMAT_VERSION}; update the app`,
    )
  }
  while (version < FORMAT_VERSION) {
    const step = migrations[version]
    if (!step) throw new FormatError(`no migration from formatVersion ${version}`)
    current = { ...step(current), formatVersion: version + 1 }
    version += 1
  }
  return current
}

/** JSON with sorted object keys and 2-space indent, so files diff cleanly in git. */
export function stableStringify(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key]
      if (v !== undefined) out[key] = sortKeys(v)
    }
    return out
  }
  return value
}
