import {
  cssFor,
  cssText,
  listMarks,
  paragraphAttrs,
  runCss,
  strokeOverlayCss,
  TEXT_RULES,
} from '@canvas/codec'
import type { CanvasNode } from '@canvas/schema'
import type { DocStore } from '../state/docStore.ts'
import { toLines } from '../text/runs.ts'

/**
 * The frame's own page: no scripts ever run inside (the iframe sandbox omits allow-scripts and the
 * CSP forbids them). The editor builds and patches this DOM from outside (research 01).
 */
export const FRAME_SRCDOC = `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:">
<style>
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
body { font: 16px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; -webkit-font-smoothing: antialiased; color: #000; }
*, *::before, *::after { box-sizing: border-box; }
[data-editing] { outline: none; }
${TEXT_RULES}
</style></head><body></body></html>`

/**
 * Builds a frame's DOM from the document and keeps it in sync by patching only the nodes a change
 * touched (no virtual DOM, no re-render of the whole frame). DOM writes are batched by the caller.
 */
export class FrameRenderer {
  private readonly elements = new Map<string, HTMLElement>()
  /** The text each text element shows, so a style-only patch doesn't rebuild its paragraphs. */
  private readonly textKeys = new WeakMap<HTMLElement, string>()
  private root: HTMLElement | null = null
  private readonly store: DocStore
  private readonly frameId: string
  private readonly document: Document

  constructor(store: DocStore, frameId: string, document: Document) {
    this.store = store
    this.frameId = frameId
    this.document = document
  }

  /** The element showing node `id`, if it is in this frame. */
  element(id: string): HTMLElement | null {
    return this.elements.get(id) ?? null
  }

  get frameDocument(): Document {
    return this.document
  }

  /** Build the whole frame. */
  mount(): void {
    const body = this.document.body
    body.replaceChildren()
    this.elements.clear()
    const node = this.store.get(this.frameId)
    if (!node) return
    this.root = this.ensure(node.id)
    if (this.root) body.append(this.root)
  }

  /** Apply a change. `touched === null` means the whole document was replaced. */
  update(touched: Set<string> | null): void {
    if (touched === null) {
      this.mount()
      return
    }
    const doc = this.store.doc
    const affected = new Set<string>()
    for (const id of touched) {
      const node = doc.get(id)
      if (!node) {
        // Deleted: drop it (and anything under it we still hold).
        const el = this.elements.get(id)
        if (el) {
          el.remove()
          this.forget(id)
        }
        continue
      }
      if (this.elements.has(id) || doc.frameOf(id) === this.frameId) affected.add(id)
    }
    if (affected.size === 0) return
    if (affected.has(this.frameId) && !this.root) {
      this.mount()
      return
    }
    for (const id of affected) this.patch(id)
  }

  /** Re-apply one node's styles and content now (text editing hands the element back). */
  refresh(id: string): void {
    if (this.elements.has(id)) this.patch(id)
  }

  private forget(id: string): void {
    const el = this.elements.get(id)
    this.elements.delete(id)
    if (!el) return
    for (const child of el.querySelectorAll<HTMLElement>('[data-id]')) {
      this.elements.delete(child.dataset.id as string)
    }
  }

  private patch(id: string): void {
    const node = this.store.get(id)
    if (!node) return
    const el = this.ensure(id)
    if (!el) return
    this.applyNode(el, node)
    this.syncChildren(el, node)
  }

  private ensure(id: string): HTMLElement | null {
    const existing = this.elements.get(id)
    if (existing) return existing
    const node = this.store.get(id)
    if (!node) return null
    const el = this.document.createElement('div')
    el.dataset.id = id
    this.elements.set(id, el)
    this.applyNode(el, node)
    this.syncChildren(el, node)
    return el
  }

  private applyNode(el: HTMLElement, node: CanvasNode): void {
    const parent = node.parentId ? this.store.get(node.parentId) : undefined
    const css = cssFor(node, parent, node.id === this.frameId)
    el.removeAttribute('style')
    for (const [key, value] of Object.entries(css)) el.style.setProperty(key, value)
    if (node.type === 'text') {
      el.setAttribute('data-text', '')
      // While typing, Lexical owns the element's children (text/textEdit.ts); styles still apply.
      if (el.hasAttribute('data-editing')) {
        this.textKeys.delete(el) // Lexical's DOM: rebuilt from the document once typing ends
        return
      }
      this.applyText(el, node)
      return
    }
    if (node.type === 'image') this.applyPicture(el, node)
    this.applyStrokeLayer(el, node)
  }

  /**
   * A text layer's content in the DOM Lexical edits (research 02 §6.1): a `<p>` per paragraph, a
   * `<span>` per styled run (codec runCss), `<p><br></p>` for an empty paragraph. Entering and
   * leaving typing then moves nothing, and mixed styles show outside editing too.
   */
  private applyText(el: HTMLElement, node: CanvasNode): void {
    // Runs with OpenType features merge them over the node's (codec runCss), so those count too.
    const key = JSON.stringify([node.text ?? null, node.font?.features ?? null])
    if (this.textKeys.get(el) === key && el.firstChild) return
    this.textKeys.set(el, key)
    const doc = this.document
    const marks = listMarks(node.text)
    const paragraphs = toLines(node.text).map((line, i) => {
      const p = doc.createElement('p')
      // List items (research 21 §1.4): flat <p>s, the DOM Lexical edits too.
      const { attrs, css: pcss } = paragraphAttrs(marks[i] ?? null)
      for (const [name, value] of Object.entries(attrs)) p.setAttribute(name, value)
      const pstyle = cssText(pcss)
      if (pstyle) p.setAttribute('style', pstyle)
      for (const seg of line) {
        const span = doc.createElement('span')
        const css = cssText(runCss(seg.style ?? undefined, node.font))
        if (css) span.setAttribute('style', css)
        // A link stays a span: frames are iframes, so a click must never navigate (research 21
        // §2.3). Only export renders an <a>.
        if (seg.style?.link) span.setAttribute('data-link', '')
        span.textContent = seg.text
        p.append(span)
      }
      if (!p.firstChild) p.append(doc.createElement('br'))
      return p
    })
    el.replaceChildren(...paragraphs)
  }

  /**
   * An image layer's picture: an <img> child marked data-picture, always the first child, filling
   * the box (object-fit from the layer's fit). Served by the server's asset store at /assets/.
   */
  private applyPicture(el: HTMLElement, node: CanvasNode): void {
    let img = el.querySelector<HTMLImageElement>(':scope > img[data-picture]')
    const src = node.image?.src
    if (!src) {
      img?.remove()
      return
    }
    if (!img) {
      img = this.document.createElement('img')
      img.setAttribute('data-picture', '')
      img.draggable = false
      img.decoding = 'async'
      el.prepend(img)
    }
    const url = `/assets/${src}`
    if (img.getAttribute('src') !== url) img.setAttribute('src', url)
    img.alt = node.image?.alt ?? ''
    const fit = node.image?.fit ?? 'fill'
    img.style.cssText = `display:block;width:100%;height:100%;pointer-events:none;object-fit:${
      fit === 'fit' ? 'contain' : fit === 'stretch' ? 'fill' : 'cover'
    }`
  }

  /**
   * Stroke layers (strokeOverlayCss): child elements marked data-stroke (never data-id), kept as
   * the last children, in order, above the node's content. Existing layers are reused in place;
   * extras are removed and missing ones appended.
   */
  private applyStrokeLayer(el: HTMLElement, node: CanvasNode): void {
    const styles = strokeOverlayCss(node)
    const layers = strokeLayers(el)
    for (const extra of layers.splice(styles.length)) extra.remove()
    styles.forEach((css, i) => {
      let layer = layers[i]
      if (!layer) {
        layer = this.document.createElement('div')
        layer.setAttribute('data-stroke', '')
        layer.setAttribute('aria-hidden', 'true')
        el.append(layer)
      }
      layer.removeAttribute('style')
      for (const [key, value] of Object.entries(css)) layer.style.setProperty(key, value)
    })
  }

  /** Make the element's children match node.children, in order, moving or removing as needed. */
  private syncChildren(el: HTMLElement, node: CanvasNode): void {
    if (node.type === 'text') return
    const wanted = new Set(node.children)
    for (const child of [...el.children] as HTMLElement[]) {
      if (child.hasAttribute('data-stroke') || child.hasAttribute('data-picture')) continue
      const childId = child.dataset.id
      if (!childId || !wanted.has(childId)) child.remove()
    }
    node.children.forEach((childId, index) => {
      const child = this.ensure(childId)
      if (!child) return
      if (el.children[index] !== child) el.insertBefore(child, el.children[index] ?? null)
    })
    // Stroke layers always stay on top, in their own order (moved only when out of place).
    const layers = strokeLayers(el)
    const tail = [...el.children].slice(el.children.length - layers.length)
    if (layers.some((layer, i) => tail[i] !== layer)) for (const layer of layers) el.append(layer)
  }

  dispose(): void {
    this.elements.clear()
    this.root = null
  }
}

/** The element's own stroke layers (direct children only), in DOM order. */
function strokeLayers(el: HTMLElement): HTMLElement[] {
  return ([...el.children] as HTMLElement[]).filter((c) => c.hasAttribute('data-stroke'))
}
