// The protocol between the canvas app and the runtime stub injected into every object
// (planning/02 §4, planning/08 §3). The stub itself is plain JS in ./stub.js.

/** Messages the stub sends to the app over the object's MessagePort. */
export type FromObject =
  | { type: 'ready'; href: string }
  | {
      type: 'error'
      message: string
      file?: string
      line?: number
      column?: number
      stack?: string
      kind: 'error' | 'rejection' | 'resource'
    }
  | { type: 'console'; level: 'log' | 'info' | 'warn' | 'error'; text: string }
  | { type: 'wheel'; dx: number; dy: number; x: number; y: number; ctrl: boolean; mode: number }
  | { type: 'escape' }
  | { type: 'paused' }
  | { type: 'resumed' }
  | { type: 'css-applied'; file: string }

/** Messages the app sends to the stub. */
export type ToObject =
  | { type: 'css'; file: string; text: string }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'reload' }

/** First message, sent with window.postMessage(…, objectOrigin, [port]). */
export const CONNECT = 'canvas:connect'

/** The `<script>` the server puts first in every served HTML document. */
export function stubTag(stubSource: string, appOrigin: string): string {
  const config = JSON.stringify({ appOrigin }).replace(/</g, '\\u003c')
  return `<script>window.__canvasConfig=${config};\n${stubSource}\n</script>`
}

/** Insert the stub as early as possible: after `<head…>`, else after `<html…>`, else at the start. */
export function injectStub(html: string, tag: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html)
  if (head)
    return (
      html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length)
    )
  const root = /<html(\s[^>]*)?>/i.exec(html)
  if (root)
    return (
      html.slice(0, root.index + root[0].length) + tag + html.slice(root.index + root[0].length)
    )
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype) return doctype[0] + tag + html.slice(doctype[0].length)
  return tag + html
}
