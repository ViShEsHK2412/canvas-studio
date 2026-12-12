import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ASSET_MAX_BYTES, AssetRef } from '@canvas/schema'

/**
 * Image assets (PLAN 2f insert tools): stored once per content hash in `<project>/assets`, named
 * `<sha256>.<ext>`, so the same picture pasted twice is one file and names can't collide or escape
 * the folder. Only raster formats are accepted, checked by their magic bytes, never by the
 * client's claim: SVG can carry script, so it is not an asset type here.
 */

const SIGNATURES: { ext: string; type: string; test: (b: Uint8Array) => boolean }[] = [
  {
    ext: 'png',
    type: 'image/png',
    test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  { ext: 'jpg', type: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', type: 'image/gif', test: (b) => ascii(b, 0, 'GIF8') },
  { ext: 'webp', type: 'image/webp', test: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
  {
    ext: 'avif',
    type: 'image/avif',
    test: (b) => ascii(b, 4, 'ftypavif') || ascii(b, 4, 'ftypavis'),
  },
]

function ascii(b: Uint8Array, at: number, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false
  return true
}

export function sniff(bytes: Uint8Array): { ext: string; type: string } | null {
  const match = SIGNATURES.find((s) => s.test(bytes))
  return match ? { ext: match.ext, type: match.type } : null
}

export const contentTypeOf = (name: string) =>
  SIGNATURES.find((s) => name.endsWith(`.${s.ext}`))?.type ?? 'application/octet-stream'

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

export class AssetStore {
  private readonly dir: string

  constructor(projectRoot: string) {
    this.dir = join(projectRoot, 'assets')
  }

  /**
   * Store bytes; returns the asset name. Throws 'empty' for no bytes, 'size' over the limit and
   * 'format' for anything that isn't a supported raster image.
   */
  async put(bytes: Uint8Array): Promise<string> {
    if (bytes.byteLength === 0) throw new Error('empty')
    if (bytes.byteLength > ASSET_MAX_BYTES) throw new Error('size')
    const kind = sniff(bytes)
    if (!kind) throw new Error('format')
    const name = `${createHash('sha256').update(bytes).digest('hex')}.${kind.ext}`
    const path = join(this.dir, name)
    if (await exists(path)) return name // already stored
    await mkdir(this.dir, { recursive: true })
    // Write then rename, so a crash never leaves half a file under the final name. Each write
    // gets its own temp file: the same picture uploaded twice at once must not share one.
    const temp = `${path}.${randomUUID()}.tmp`
    await writeFile(temp, bytes)
    try {
      await rename(temp, path)
    } catch (error) {
      // Lost a race with an identical upload (Windows refuses to rename over a file another
      // write just created). The name is the content hash, so the file there is this picture.
      await rm(temp, { force: true })
      if (!(await exists(path))) throw error
    }
    return name
  }

  /** The bytes of a stored asset, or null for an invalid or missing name. */
  async get(name: string): Promise<Uint8Array | null> {
    if (!AssetRef.safeParse(name).success) return null
    try {
      return await readFile(join(this.dir, name))
    } catch {
      return null
    }
  }
}
