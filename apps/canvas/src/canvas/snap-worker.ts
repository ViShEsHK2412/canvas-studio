/// <reference lib="webworker" />
// Shrinks snapshots off the main thread. Decoding a full-size picture and encoding two smaller
// copies on the page itself held panning at 8 fps while a 1,000-object canvas loaded its pictures.

export type SnapRequest = { id: number; url: string; widths: number[] }
/** `shrunk[i]` is null when the picture is already no wider than `widths[i]`. */
export type SnapReply = { id: number; full: Blob | null; shrunk: (Blob | null)[] }

self.onmessage = async (e: MessageEvent<SnapRequest>) => {
  const { id, url, widths } = e.data
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`snapshot ${res.status}`)
    const full = await res.blob()
    const bitmap = await createImageBitmap(full)
    const shrunk: (Blob | null)[] = []
    for (const width of widths) {
      if (bitmap.width <= width) {
        shrunk.push(null)
        continue
      }
      const small = await createImageBitmap(bitmap, { resizeWidth: width, resizeQuality: 'medium' })
      const canvas = new OffscreenCanvas(small.width, small.height)
      canvas.getContext('2d')?.drawImage(small, 0, 0)
      small.close()
      shrunk.push(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }))
    }
    bitmap.close()
    postMessage({ id, full, shrunk } satisfies SnapReply)
  } catch {
    postMessage({ id, full: null, shrunk: [] } satisfies SnapReply)
  }
}
