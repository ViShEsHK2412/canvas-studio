// Runs inside an object's page for the agent's `inspect` tool (planning 18b step 4). Returns a compact
// layout tree: selector, box, the styles that differ from the default or the parent, a text excerpt
// and problem flags. Wrapped by outline.ts as `(<this function>)(opts)`; keep it plain browser JS.
;(opts) => {
  const depthWanted = Math.max(1, Math.min(8, opts.depth ?? 3))
  const maxBytes = opts.maxBytes ?? 24000
  const vw = innerWidth
  const vh = innerHeight
  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'HEAD', 'TITLE', 'NOSCRIPT', 'TEMPLATE'])
  const px = (v) => Math.round(v)

  const selectorOf = (el) => {
    let s = el.tagName.toLowerCase()
    if (el.id) s += `#${el.id}`
    const cls = [...el.classList].slice(0, 2)
    if (cls.length) s += `.${cls.join('.')}`
    return s
  }

  /** Only what tells the agent something: non-default values, and inherited ones only where they change. */
  const stylesOf = (cs, parentCs) => {
    const out = {}
    const add = (k, v, skip) => {
      if (v && !skip.includes(v)) out[k] = v
    }
    add('display', cs.display, ['block', 'inline'])
    add('position', cs.position, ['static'])
    if (cs.display.includes('flex')) {
      add('flex-direction', cs.flexDirection, ['row'])
      add('align-items', cs.alignItems, ['normal', 'stretch'])
      add('justify-content', cs.justifyContent, ['normal', 'flex-start'])
    }
    if (cs.display.includes('grid')) add('grid-template-columns', cs.gridTemplateColumns, ['none'])
    add('gap', cs.gap, ['normal', '0px', 'normal normal'])
    add('padding', cs.padding, ['0px'])
    add('margin', cs.margin, ['0px'])
    add('border-radius', cs.borderRadius, ['0px'])
    add('background', cs.backgroundColor, ['rgba(0, 0, 0, 0)', 'transparent'])
    if (cs.backgroundImage !== 'none') out['background-image'] = cs.backgroundImage.slice(0, 80)
    if (cs.borderTopStyle !== 'none' && cs.borderTopWidth !== '0px')
      out.border = `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`
    add('box-shadow', cs.boxShadow === 'none' ? '' : cs.boxShadow.slice(0, 80), [])
    add('overflow', cs.overflow, ['visible'])
    add('opacity', cs.opacity, ['1'])
    add('z-index', cs.zIndex, ['auto'])
    const font = `${cs.fontSize}/${cs.lineHeight} ${cs.fontWeight}`
    const parentFont = parentCs
      ? `${parentCs.fontSize}/${parentCs.lineHeight} ${parentCs.fontWeight}`
      : ''
    if (font !== parentFont) out.font = font
    const family = cs.fontFamily.split(',')[0].trim()
    if (!parentCs || family !== parentCs.fontFamily.split(',')[0].trim())
      out['font-family'] = family
    if (!parentCs || cs.color !== parentCs.color) out.color = cs.color
    return out
  }

  const ownText = (el) => {
    let t = ''
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent
    t = t.replace(/\s+/g, ' ').trim()
    return t.length > 60 ? `${t.slice(0, 57)}…` : t
  }

  const issues = []
  const flagsOf = (el, cs, r, parentClip) => {
    const f = []
    if (r.width === 0 || r.height === 0) {
      if (el.childNodes.length) f.push('zero-size')
      return f
    }
    const spillsX = el.scrollWidth > el.clientWidth + 1
    const spillsY = el.scrollHeight > el.clientHeight + 1
    if ((spillsX || spillsY) && el.clientWidth > 0) {
      if (cs.overflow === 'visible') f.push(spillsX ? 'overflows-x' : 'overflows-y')
      else if (cs.overflow.includes('hidden') || cs.overflow.includes('clip'))
        f.push('content-clipped')
    }
    if (cs.textOverflow === 'ellipsis' && spillsX) f.push('text-truncated')
    if (r.right < 0 || r.bottom < 0 || r.left > vw || r.top > vh) f.push('offscreen')
    else if (r.right > vw + 1 || r.left < -1) f.push('past-viewport-x')
    if (
      parentClip &&
      (r.left < parentClip.left - 1 ||
        r.right > parentClip.right + 1 ||
        r.top < parentClip.top - 1 ||
        r.bottom > parentClip.bottom + 1)
    )
      f.push('clipped-by-parent')
    return f
  }

  /** In-flow siblings whose boxes overlap: usually a layout bug. */
  const markOverlaps = (kids) => {
    const flow = kids.filter((k) => k.inFlow && k.node.b[2] > 0 && k.node.b[3] > 0)
    for (let i = 0; i < flow.length; i++)
      for (let j = i + 1; j < flow.length; j++) {
        const [ax, ay, aw, ah] = flow[i].node.b
        const [bx, by, bw, bh] = flow[j].node.b
        const ix = Math.min(ax + aw, bx + bw) - Math.max(ax, bx)
        const iy = Math.min(ay + ah, by + bh) - Math.max(ay, by)
        if (ix > 2 && iy > 2) {
          for (const k of [flow[i], flow[j]]) {
            if (!k.node.f?.includes('overlaps-sibling')) {
              k.node.f = [...(k.node.f ?? []), 'overlaps-sibling']
              remember(k.node)
            }
          }
        }
      }
  }

  /** Elements walked per call: flags are found below the shown depth too, up to this many. */
  const MAX_WALK = 4000
  let walked = 0
  const SPILL = ['overflows-x', 'overflows-y']

  /**
   * One element and everything under it. The whole subtree is walked for flags; children are
   * attached to the tree only while `depth` lasts, deeper ones become a count.
   */
  const build = (el, depth, parentCs, parentClip) => {
    walked++
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const node = { s: selectorOf(el), b: [px(r.left), px(r.top), px(r.width), px(r.height)] }
    if (cs.display === 'none') {
      node.hidden = true
      return { node, inFlow: false }
    }
    const st = stylesOf(cs, parentCs)
    if (Object.keys(st).length) node.st = st
    const t = ownText(el)
    if (t) node.t = t
    let f = flagsOf(el, cs, r, parentClip)
    let childSpillsOut = false
    const clip = cs.overflow === 'visible' ? parentClip : r
    const kids = [...el.children].filter((c) => !SKIP.has(c.tagName))
    if (el.tagName.toLowerCase() !== 'svg' && kids.length && walked < MAX_WALK) {
      const built = kids.map((c) => build(c, depth - 1, cs, clip))
      markOverlaps(built)
      // A box spills because a child does: flag only the child that causes it.
      const childSpills = built.some((k) => k.spills)
      childSpillsOut = childSpills
      if (childSpills && cs.overflow === 'visible') f = f.filter((x) => !SPILL.includes(x))
      if (depth > 1) node.c = built.map((k) => k.node)
      else node.n = el.querySelectorAll('*').length
    } else if (kids.length) node.n = el.querySelectorAll('*').length
    if (f.length) node.f = f
    remember(node)
    // Whether this box or anything in it spills: an ancestor's spill is then already explained.
    const spills = childSpillsOut || f.some((x) => SPILL.includes(x) || x === 'past-viewport-x')
    return { node, inFlow: cs.position !== 'absolute' && cs.position !== 'fixed', spills }
  }

  /** Every flagged element in a built subtree, including the ones below the shown depth. */
  const flagged = new Map()
  const remember = (node) => {
    if (node.f) flagged.set(node, node.f)
  }

  const roots = opts.selectors?.length
    ? opts.selectors.flatMap((q) => {
        try {
          const found = [...document.querySelectorAll(q)].slice(0, 20)
          return found.length ? found : [{ missing: q }]
        } catch {
          return [{ missing: q, invalid: true }]
        }
      })
    : [document.body]

  let depth = depthWanted
  for (;;) {
    issues.length = 0
    flagged.clear()
    walked = 0
    const tree = roots.slice(0, 50).map((el) => {
      if (el.missing)
        return { s: el.missing, missing: true, ...(el.invalid ? { invalid: true } : {}) }
      const parent = el.parentElement
      return build(el, depth, parent ? getComputedStyle(parent) : null, null).node
    })
    // Overlap flags land after a node is remembered, so read the final flags off each node.
    for (const n of flagged.keys()) if (n.f) issues.push({ s: n.s, f: n.f })
    const out = {
      viewport: [vw, vh],
      depth,
      ...(depth < depthWanted ? { note: `depth lowered from ${depthWanted} to fit` } : {}),
      issues: issues.slice(0, 30),
      ...(issues.length > 30 ? { more_issues: issues.length - 30 } : {}),
      tree,
    }
    const size = JSON.stringify(out).length
    if (size <= maxBytes) return out
    if (depth > 1) {
      depth--
      continue
    }
    // Even one level is too big: say where to look instead of sending half a tree.
    return {
      viewport: [vw, vh],
      too_big: size,
      narrow: [...(roots[0]?.children ?? [])].slice(0, 30).map(selectorOf),
      issues: issues.slice(0, 30),
    }
  }
}
