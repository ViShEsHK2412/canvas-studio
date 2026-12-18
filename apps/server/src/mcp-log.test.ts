import { describe, expect, it } from 'vitest'
import { describeResult, jpegSize, logged } from './mcp-log.ts'

// The smallest JPEG header the parser reads: SOI, an APP0 segment, then SOF0 with 640×360.
const jpeg = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x68, 0x02,
  0x80, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
])

describe('mcp call log', () => {
  it('reads a JPEG size from its frame header', () => {
    expect(jpegSize(jpeg)).toEqual({ width: 640, height: 360 })
    expect(jpegSize(Buffer.from('not a jpeg'))).toBeNull()
  })

  it('sizes text, estimates image tokens and names the error', () => {
    const r = describeResult({
      content: [
        { type: 'text', text: JSON.stringify({ error: 'conflict', message: 'x' }) },
        { type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' },
      ],
      isError: true,
    })
    expect(r.err).toBe('conflict')
    expect(r.img).toBe(1)
    expect(r.imgTok).toBe(Math.ceil(640 / 28) * Math.ceil(360 / 28))
    expect(r.out).toBeGreaterThan(10)
  })

  it('records a thrown handler and rethrows', async () => {
    const recs: { err?: string; in: number }[] = []
    const h = logged(
      'boom',
      () => {
        throw new Error('no')
      },
      (r) => recs.push(r),
    )
    await expect(h({ a: 1 }, {})).rejects.toThrow('no')
    expect(recs[0]).toMatchObject({ err: 'thrown', in: 7 })
  })
})
