import type { CanvasNode, NodeProps, Sizing } from '@canvas/schema'
import type { Handle } from './interaction.ts'

/**
 * Double-clicking a selection edge handle (FEEL.md §5, Figma):
 *  - text: the right / left edge → back to auto width; the bottom / top edge → auto height;
 *  - an auto-layout frame: that axis → Hug;
 *  - Alt + double-click, for a layer inside auto layout: that axis → Fill.
 * Corners do nothing. Pure: returns what to set, or null when nothing applies or changes.
 */
export function edgeSizing(
  node: CanvasNode,
  handle: Handle,
  opts: { alt: boolean; autoLayout: boolean; inFlow: boolean },
): Partial<NodeProps> | null {
  const horizontal = handle === 'e' || handle === 'w'
  const vertical = handle === 'n' || handle === 's'
  if (!horizontal && !vertical) return null
  const axis = horizontal ? 'width' : 'height'
  const to = (size: Sizing | undefined, mode: Sizing['mode']): Sizing => {
    const { value: _value, ...rest } = size ?? { mode }
    return { ...rest, mode }
  }
  const same = (set: Partial<NodeProps>) =>
    Object.entries(set).every(([k, v]) => {
      const was = node[k as 'width' | 'height']
      return (was?.mode ?? 'hug') === (v as Sizing).mode && was?.value === undefined
    })
  let set: Partial<NodeProps> | null = null
  if (opts.alt) {
    if (opts.inFlow) set = { [axis]: to(node[axis], 'fill') }
  } else if (node.type === 'text') {
    set = horizontal
      ? { width: to(node.width, 'hug'), height: to(node.height, 'hug') }
      : { height: to(node.height, 'hug') }
  } else if (opts.autoLayout) {
    set = { [axis]: to(node[axis], 'hug') }
  }
  return set && !same(set) ? set : null
}
