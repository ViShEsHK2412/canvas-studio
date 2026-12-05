import { type CanvasNode, NodeId } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { gestureLabel, LABEL_MAX } from '../canvas/gestures.ts'
import { newNodeId } from '../canvas/insert.ts'
import { chordKeys, parseChord } from '../ui/keys.ts'
import { COMMANDS, matchShortcut } from '../ui/shortcuts.ts'
import {
  asImageFile,
  CLIP_MIME,
  type ClipData,
  clipFromHtml,
  clipToHtml,
  cloneOps,
  PASTE_OFFSET,
  parseClip,
  planPaste,
  routePaste,
  serializeClip,
  textLayerName,
} from './format.ts'

const doc: CanvasNode[] = [
  { id: 'page', type: 'page', name: 'Page', parentId: null, children: ['card', 'other'] },
  {
    id: 'card',
    type: 'frame',
    name: 'Card',
    parentId: 'page',
    children: ['title', 'box'],
    x: 100,
    y: 50,
    width: { mode: 'fixed', value: 300 },
    height: { mode: 'fixed', value: 200 },
  },
  {
    id: 'title',
    type: 'text',
    name: 'Title 😀',
    parentId: 'card',
    children: [],
    x: 10,
    y: 20,
    text: { characters: 'Hello <b>&"world"</b>', runs: [] },
  },
  {
    id: 'box',
    type: 'frame',
    name: 'Box',
    parentId: 'card',
    children: ['dot'],
    x: 40,
    y: 60,
    width: { mode: 'fill' },
    height: { mode: 'fixed', value: 50 },
  },
  { id: 'dot', type: 'rect', name: 'Dot', parentId: 'box', children: [], x: 1, y: 2 },
  {
    id: 'other',
    type: 'frame',
    name: 'Other',
    parentId: 'page',
    children: [],
    x: 600,
    y: 0,
    width: { mode: 'fixed', value: 100 },
    height: { mode: 'fixed', value: 100 },
  },
]
const byId = new Map(doc.map((n) => [n.id, n]))
const get = (id: string) => byId.get(id)

describe('command registry', () => {
  const key = (code: string, over: Partial<KeyboardEvent> = {}) =>
    matchShortcut({
      code,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      repeat: false,
      target: null,
      ...over,
    })

  it('every chord parses and no two commands share one', () => {
    const seen = new Map<string, string>()
    for (const command of COMMANDS) {
      expect(command.keys.length).toBeGreaterThan(0)
      for (const k of command.keys) {
        const c = parseChord(k)
        const norm = `${c.mod}${c.shift}${c.alt}${c.code}`
        if (!command.external) {
          expect(seen.get(norm), `${k} in ${command.id}`).toBeUndefined()
          seen.set(norm, command.id)
        }
      }
    }
  })

  it('tools, clipboard, duplicate, place image and help', () => {
    expect(key('KeyV')).toBe('tool.select')
    expect(key('KeyF')).toBe('tool.frame')
    expect(key('KeyR')).toBe('tool.rect')
    expect(key('KeyT')).toBe('tool.text')
    expect(key('KeyH')).toBe('tool.hand')
    expect(key('KeyO')).toBe('tool.ellipse')
    expect(key('KeyT', { repeat: true })).toBeNull()
    expect(key('KeyT', { shiftKey: true })).toBeNull()
    expect(key('KeyC', { ctrlKey: true })).toBe('copy')
    expect(key('KeyX', { ctrlKey: true })).toBe('cut')
    expect(key('KeyV', { ctrlKey: true })).toBe('paste')
    expect(key('KeyV', { metaKey: true })).toBe('paste')
    expect(key('KeyD', { ctrlKey: true })).toBe('duplicate')
    expect(key('KeyK', { ctrlKey: true, shiftKey: true })).toBe('placeImage')
    expect(key('KeyK', { ctrlKey: true })).toBe('palette')
    expect(key('Slash', { ctrlKey: true })).toBe('palette')
    expect(key('Slash', { shiftKey: true })).toBe('shortcuts')
    expect(key('Slash', { ctrlKey: true, shiftKey: true })).toBe('shortcuts')
  })

  it('modifiers match exactly and typing wins', () => {
    expect(key('KeyZ', { ctrlKey: true, shiftKey: true })).toBe('redo')
    expect(key('KeyC', { ctrlKey: true, altKey: true })).toBe('copyProperties')
    expect(key('KeyX', { ctrlKey: true, altKey: true })).toBeNull()
    expect(key('KeyR', { ctrlKey: true })).toBe('rename') // Figma; reload only with nothing selected
    const input = { tagName: 'INPUT', type: 'text' } as unknown as EventTarget
    expect(key('KeyV', { ctrlKey: true, target: input })).toBeNull()
    expect(key('KeyT', { target: input })).toBeNull()
    const panel = { tagName: 'BUTTON', closest: () => null } as unknown as EventTarget
    // Bare tool keys only on the page or canvas; Ctrl chords from anywhere.
    expect(key('KeyR', { target: panel })).toBeNull()
    expect(key('KeyC', { ctrlKey: true, target: panel })).toBe('copy')
    // Camera keys are the canvas's own listener, listed for the cheat sheet only.
    expect(key('Digit1', { shiftKey: true })).toBeNull()
  })

  it('formats key caps', () => {
    expect(chordKeys('Mod+Shift+KeyZ')).toEqual(['Ctrl', 'Shift', 'Z'])
    expect(chordKeys('Shift+Slash')).toEqual(['?'])
    expect(chordKeys('Mod+Shift+Slash')).toEqual(['Ctrl', '?'])
    expect(chordKeys('Shift+Digit1')).toEqual(['Shift', '1'])
    expect(chordKeys('Escape')).toEqual(['Esc'])
  })
})

describe('clipboard serialization', () => {
  it('copies the topmost layers with their subtrees, pre-order', () => {
    const clip = serializeClip(get, ['dot', 'box', 'title', 'page']) as ClipData
    expect(clip.roots.map((r) => r.id)).toEqual(['box', 'title'])
    expect(clip.nodes.map((n) => n.id)).toEqual(['box', 'dot', 'title'])
    expect(clip.roots[0]).toMatchObject({
      parentId: 'card',
      x: 40,
      y: 60,
      worldX: 140,
      worldY: 110,
    })
    expect(serializeClip(get, ['page'])).toBeNull()
  })

  it('round-trips through HTML and JSON (unicode, quotes and markup intact)', () => {
    const clip = serializeClip(get, ['card']) as ClipData
    const html = clipToHtml(clip)
    // The rendered snippet escapes text; the JSON rides along as base64.
    expect(html).toContain('Hello &lt;b&gt;&amp;&quot;world&quot;&lt;/b&gt;')
    expect(html).not.toContain('<b>')
    expect(clipFromHtml(html)).toEqual(clip)
    // Survives a browser wrapping it in a full document.
    expect(clipFromHtml(`<html><body><!--StartFragment-->${html}<!--EndFragment-->`)).toEqual(clip)
    expect(parseClip(JSON.stringify(clip))).toEqual(clip)
  })

  it('rejects foreign or broken data and drops invalid nodes', () => {
    expect(parseClip('not json')).toBeNull()
    expect(parseClip('{"app":"figma"}')).toBeNull()
    expect(clipFromHtml('<p>hello</p>')).toBeNull()
    const clip = serializeClip(get, ['box']) as ClipData
    const bad = { ...clip, nodes: clip.nodes.map((n) => (n.id === 'dot' ? { ...n, x: 'x' } : n)) }
    expect(parseClip(JSON.stringify(bad))?.nodes.map((n) => n.id)).toEqual(['box'])
  })
})

describe('paste', () => {
  it('remaps every id to a fresh valid one and keeps the tree', () => {
    const clip = serializeClip(get, ['card']) as ClipData
    const { ops, rootIds } = cloneOps(
      clip,
      [{ parentId: 'page', beforeId: null, x: 5, y: 6 }],
      newNodeId,
    )
    expect(ops).toHaveLength(4)
    const ids = ops.map((o) => o.node.id)
    expect(new Set(ids).size).toBe(4)
    for (const id of ids) {
      expect(NodeId.safeParse(id).success).toBe(true)
      expect(byId.has(id)).toBe(false)
    }
    expect(rootIds).toEqual([ids[0]])
    expect(ops[0]).toMatchObject({ parentId: 'page', node: { x: 5, y: 6, name: 'Card' } })
    // Children follow their (new) parents, in order, with no child lists of their own.
    expect(ops[1]?.parentId).toBe(ids[0])
    expect(ops[2]?.parentId).toBe(ids[0])
    expect(ops[3]?.parentId).toBe(ids[2])
    expect(ops.every((o) => o.node.children.length === 0 && o.node.parentId === o.parentId)).toBe(
      true,
    )
  })

  it('goes into the selected frame, else back next to the original (+10 px)', () => {
    const clip = serializeClip(get, ['dot']) as ClipData
    expect(planPaste(get, clip, ['other'], 'page')).toEqual([
      { parentId: 'other', beforeId: null, x: 1, y: 2 },
    ])
    // Nothing selected: pages only hold frames, so the rectangle goes back to its frame.
    expect(planPaste(get, clip, [], 'page')).toEqual([
      { parentId: 'box', beforeId: null, x: 1 + PASTE_OFFSET, y: 2 + PASTE_OFFSET },
    ])
    // A selected layer: into its parent, right after it.
    expect(planPaste(get, clip, ['title'], 'page')[0]).toMatchObject({
      parentId: 'card',
      beforeId: 'box',
    })
  })

  it('a frame pasted over itself lands next to it; Fill becomes Fixed outside a flow', () => {
    const clip = serializeClip(get, ['box']) as ClipData
    const [place] = planPaste(get, clip, ['box'], 'page')
    expect(place).toMatchObject({ parentId: 'card', beforeId: null, x: 50, y: 70 })
    expect(place?.width).toEqual({ mode: 'fixed', value: 100 })
  })

  it('skips locked targets and layers nothing can hold', () => {
    const locked = new Map(byId)
    locked.set('other', { ...(byId.get('other') as CanvasNode), locked: true })
    const clip = serializeClip(get, ['dot']) as ClipData
    // The locked frame is skipped for its parent, the page, which can't hold a rectangle.
    expect(planPaste((id) => locked.get(id), clip, ['other'], 'page')[0]?.parentId).toBe('box')
    const orphan = { ...clip, roots: clip.roots.map((r) => ({ ...r, parentId: 'gone' })) }
    expect(planPaste(get, orphan, [], 'page')).toEqual([null])
  })

  it('skips hidden targets like locked ones, so a paste is never invisible (break 2f L4)', () => {
    const hidden = new Map(byId)
    hidden.set('other', { ...(byId.get('other') as CanvasNode), hidden: true })
    const clip = serializeClip(get, ['dot']) as ClipData
    expect(planPaste((id) => hidden.get(id), clip, ['other'], 'page')[0]?.parentId).toBe('box')
  })

  it('refuses our layers when there are too many, instead of pasting their names (break 2f M1)', () => {
    const clip = serializeClip(get, ['dot']) as ClipData
    const big = { ...clip, nodes: Array.from({ length: 5101 }, () => clip.nodes[0]) }
    const json = JSON.stringify(big)
    expect(routePaste({ json, files: [], text: 'Big' })).toEqual({ kind: 'too-big', count: 5101 })
    expect(
      routePaste({
        html: clipToHtml(clip).replace(/v1:[^"]+/, `v1:${btoa(json)}`),
        files: [],
        text: 'Big',
      }),
    ).toEqual({ kind: 'too-big', count: 5101 })
  })

  it('takes image files with no type by their extension (break 2f L3)', () => {
    const typed = new File(['x'], 'a.png', { type: 'image/png' })
    expect(asImageFile(typed)).toBe(typed)
    expect(asImageFile(new File(['x'], 'Photo.JPG'))?.type).toBe('image/jpeg')
    expect(asImageFile(new File(['x'], 'shot.webp'))?.name).toBe('shot.webp')
    expect(asImageFile(new File(['x'], 'IMG_1.heic'))).toBeNull()
    expect(asImageFile(new File(['x'], 'notes.txt', { type: 'text/plain' }))).toBeNull()
    expect(routePaste({ files: [new File(['x'], 'drop.png')] })?.kind).toBe('images')
  })

  it('routes our JSON → images → SVG → text', () => {
    const clip = serializeClip(get, ['dot']) as ClipData
    const png = new File(['x'], 'a.png', { type: 'image/png' })
    const svg = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    expect(routePaste({ json: JSON.stringify(clip), files: [png], text: 'hi' })?.kind).toBe('nodes')
    expect(routePaste({ html: clipToHtml(clip), files: [png], text: 'hi' })?.kind).toBe('nodes')
    expect(routePaste({ html: '<img src="x">', files: [png], text: svg })?.kind).toBe('images')
    expect(routePaste({ files: [], text: svg })).toEqual({ kind: 'svg', svg })
    expect(routePaste({ files: [], text: 'hello\r\nthere' })).toEqual({
      kind: 'text',
      text: 'hello\nthere',
    })
    expect(routePaste({ files: [], text: '   ' })).toBeNull()
    expect(routePaste({ json: '{bad', files: [], text: 'x' })?.kind).toBe('text')
    expect(CLIP_MIME).toBe('application/x-canvas-studio+json')
  })

  it('labels and text layer names stay within limits', () => {
    const long = 'N'.repeat(500)
    for (const verb of ['Paste', 'Cut', 'Duplicate'])
      expect(gestureLabel(verb, [long]).length).toBeLessThanOrEqual(LABEL_MAX)
    expect(gestureLabel('Paste', ['a', 'b'])).toBe('Paste 2 layers')
    expect(textLayerName('  Hello\tthere\nsecond line')).toBe('Hello there')
    expect(textLayerName('\n\n')).toBe('Text')
    expect(textLayerName('x'.repeat(100)).length).toBeLessThanOrEqual(60)
    expect(textLayerName('‮evil')).toBe('evil')
  })
})
