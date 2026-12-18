// The MCP call log (planning 18b step 0): one JSON line per tool call, so what the agent spends and
// where it fails is measured from real sessions instead of paid eval runs.
import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs'
import type { CallToolResult } from '@modelcontextprotocol/server'

/** Past this the log moves to `<file>.1` (one old file kept). */
const MAX_BYTES = 5 * 1024 * 1024

export interface CallRecord {
  t: string
  tool: string
  ms: number
  /** Bytes of the JSON arguments. */
  in: number
  /** Bytes of the text the agent reads back. */
  out: number
  /** Images returned, and their estimated tokens (one per 28×28 patch). */
  img: number
  imgTok: number
  /** The error code (`conflict`, `edit_not_found`, …), `error` for an unlabelled one, else absent. */
  err?: string
}

/** Width and height from a JPEG's start-of-frame marker, or null. */
export function jpegSize(b: Buffer): { width: number; height: number } | null {
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1] ?? 0
    const len = b.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
    i += 2 + len
  }
  return null
}

export function describeResult(r: CallToolResult): Omit<CallRecord, 't' | 'tool' | 'ms' | 'in'> {
  let out = 0
  let img = 0
  let imgTok = 0
  let firstText: string | undefined
  for (const c of r.content ?? []) {
    if (c.type === 'text') {
      out += Buffer.byteLength(c.text)
      firstText ??= c.text
    } else if (c.type === 'image') {
      img++
      const size = jpegSize(Buffer.from(c.data, 'base64'))
      // Unknown size: count it as the default 1280-edge capture.
      imgTok += size ? Math.ceil(size.width / 28) * Math.ceil(size.height / 28) : 1334
    }
  }
  const rec: Omit<CallRecord, 't' | 'tool' | 'ms' | 'in'> = { out, img, imgTok }
  if (r.isError) {
    let code = 'error'
    try {
      const body = JSON.parse(firstText ?? '')
      if (typeof body?.error === 'string') code = body.error
    } catch {}
    rec.err = code
  }
  return rec
}

export function callLogger(file: string) {
  return (rec: CallRecord) => {
    try {
      if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`)
      appendFileSync(file, `${JSON.stringify(rec)}\n`)
    } catch {
      // The log is for measuring; a failed write never fails the tool call.
    }
  }
}

type Handler = (...a: unknown[]) => CallToolResult | Promise<CallToolResult>

/** Wraps a tool handler so every call is timed, sized and written to the log. */
export function logged(tool: string, handler: Handler, write: (r: CallRecord) => void): Handler {
  return async (...a) => {
    const started = performance.now()
    const t = new Date().toISOString()
    const args = a.length > 1 ? a[0] : undefined
    const inBytes = args === undefined ? 0 : Buffer.byteLength(JSON.stringify(args))
    try {
      const r = await handler(...a)
      write({
        t,
        tool,
        ms: Math.round(performance.now() - started),
        in: inBytes,
        ...describeResult(r),
      })
      return r
    } catch (e) {
      write({
        t,
        tool,
        ms: Math.round(performance.now() - started),
        in: inBytes,
        out: 0,
        img: 0,
        imgTok: 0,
        err: 'thrown',
      })
      throw e
    }
  }
}
