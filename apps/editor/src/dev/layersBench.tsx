import type { CanvasNode } from '@canvas/schema'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createServices, ServicesContext, useUi } from '../state/app.ts'
import { LayersPanel, NavigatorColumn } from '../ui/layers/index.ts'

/**
 * Dev-only Layers panel benchmark on a local 10,000-layer document (never touches the server).
 * From the browser console on /#/playground:
 *   const m = await import('/src/dev/layersBench.tsx'); await m.runLayersBench()
 */
export async function runLayersBench(frames = 100, perFrame = 99) {
  const services = createServices()
  const nodes: CanvasNode[] = []
  const page: CanvasNode = { id: 'page', type: 'page', name: 'Bench', parentId: null, children: [] }
  nodes.push(page)
  for (let f = 0; f < frames; f++) {
    const frame: CanvasNode = {
      id: `f${f}`,
      type: 'frame',
      name: `Frame ${f}`,
      parentId: 'page',
      children: [],
    }
    nodes.push(frame)
    page.children.push(frame.id)
    for (let c = 0; c < perFrame; c++) {
      const id = `f${f}-${c}`
      frame.children.push(id)
      nodes.push({ id, type: 'rect', name: `Rect ${f}.${c}`, parentId: frame.id, children: [] })
    }
  }
  services.store.reset({
    t: 'welcome',
    v: 1,
    sessionId: 'bench',
    project: { name: 'bench', path: '' },
    rev: 0,
    rootIds: ['page'],
    nodes,
    history: { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null },
  })

  // The same x/y preview with no panel mounted: the store's own cost, for comparison below.
  const moves = Array.from({ length: 1000 }, (_, i) => ({
    op: 'update' as const,
    id: `f${i % frames}-${i % perFrame}`,
    set: { x: i },
  }))
  let t = performance.now()
  services.store.setPreview(moves)
  const xyBaselineMs = performance.now() - t
  services.store.clearPreview()

  const host = document.createElement('div')
  host.style.cssText =
    'position:fixed;left:0;top:0;width:240px;height:600px;display:flex;flex-direction:column;z-index:999;background:var(--surface-1)'
  document.body.append(host)
  const root = createRoot(host)
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const tree = () => host.querySelector<HTMLElement>('[role="tree"]') as HTMLElement
  const content = () => tree().firstElementChild as HTMLElement

  t = performance.now()
  flushSync(() =>
    root.render(
      <ServicesContext value={services}>
        <NavigatorColumn>
          <LayersPanel pageId="page" />
        </NavigatorColumn>
      </ServicesContext>,
    ),
  )
  const mountMs = performance.now() - t

  // Expand all 100 frames at once (select a child in each → ancestors open): 10,000 rows.
  t = performance.now()
  useUi.getState().setSelection(Array.from({ length: frames }, (_, f) => `f${f}-0`))
  while (content().style.height !== `${(frames + frames * perFrame) * 28}px`) await settle()
  const expandAllMs = performance.now() - t

  // Scroll to the middle: one re-render of the window.
  t = performance.now()
  flushSync(() => {
    tree().scrollTop = 5000 * 28
    tree().dispatchEvent(new Event('scroll'))
  })
  const scrollMs = performance.now() - t

  // A canvas drag frame that only moves x/y on 1,000 layers: flatten + compare, no list re-render.
  const xyRuns: number[] = []
  for (let run = 0; run < 5; run++) {
    await settle()
    const shifted = moves.map((m) => ({ ...m, set: { x: m.set.x + run } }))
    t = performance.now()
    flushSync(() => services.store.setPreview(shifted))
    xyRuns.push(performance.now() - t)
  }
  services.store.clearPreview()
  const xyUpdateMs = Math.min(...xyRuns)

  const result = {
    layers: nodes.length - 1,
    renderedRows: host.querySelectorAll('[role="treeitem"]').length,
    mountMs: +mountMs.toFixed(1),
    expandAllMs: +expandAllMs.toFixed(1),
    scrollMs: +scrollMs.toFixed(1),
    xyUpdateMs: +xyUpdateMs.toFixed(1),
    xyBaselineMs: +xyBaselineMs.toFixed(1),
    xyRuns: xyRuns.map((v) => +v.toFixed(1)),
  }
  root.unmount()
  host.remove()
  useUi.getState().setSelection([])
  return result
}
