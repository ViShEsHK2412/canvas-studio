// Screenshots the user attaches to a comment (paste, drop or pick): any image becomes a JPEG the
// server accepts (apps/server/src/comments.ts checkJpeg: JPEG, under 3 MB, at most 4 per comment).

export const MAX_SHOTS = 4
/** Long edge: what Claude reads at full detail without the server shrinking it again. */
const MAX_EDGE = 1568
const MAX_BYTES = 3 * 1024 * 1024

export interface Shot {
  /** Stable key for React and removal. */
  key: string
  /** What the composer shows: an object URL (new) or the server's copy (saved). */
  url: string
  name: string
  /** New screenshots: base64 JPEG, sent with the comment. */
  data?: string
  width: number
  height: number
  /** Saved screenshots: the server's file name (detach by it). */
  file?: string
}

/** Image files from a paste, drop or file picker. */
export const imageFiles = (list: FileList | File[] | null | undefined) =>
  [...(list ?? [])].filter((f) => f.type.startsWith('image/'))

const base64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

const nameOf = (f: File) =>
  f.name && f.name !== 'image.png' ? f.name.replace(/\.[^.]+$/, '') : 'Pasted screenshot'

/** Null when the file can't be read as an image or won't fit under the server's limit. */
export async function toShot(f: File): Promise<Shot | null> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(f)
  } catch {
    return null
  }
  const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height, 1))
  const width = Math.max(1, Math.round(bmp.width * k))
  const height = Math.max(1, Math.round(bmp.height * k))
  const c = new OffscreenCanvas(width, height)
  const g = c.getContext('2d')
  if (!g) return null
  // A transparent PNG would turn black in a JPEG.
  g.fillStyle = '#fff'
  g.fillRect(0, 0, width, height)
  g.drawImage(bmp, 0, 0, width, height)
  bmp.close()
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality })
    if (blob.size <= MAX_BYTES)
      return {
        key: crypto.randomUUID(),
        url: URL.createObjectURL(blob),
        name: nameOf(f),
        data: await base64(blob),
        width,
        height,
      }
  }
  return null
}

export const releaseShot = (s: Shot) => {
  if (s.url.startsWith('blob:')) URL.revokeObjectURL(s.url)
}
