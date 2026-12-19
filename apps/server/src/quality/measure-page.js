// Runs inside an object's page: the raw facts the design measurements need (planning 19 step 3).
// Facts only, no judgement: measure.ts turns them into findings, so the rules are testable without a
// browser. Wrapped by measure.ts as `(<this function>)(opts)`; keep it plain browser JS.
;(opts) => {
  const t0 = performance.now()
  const MAX_ELEMENTS = 6000
  for (const a of document.getAnimations()) {
    try {
      if (a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY) a.finish()
    } catch {}
  }
  // Hit tests skip pointer-events: none, which is often the very layer that matters.
  const hits = new CSSStyleSheet()
  hits.replaceSync('*{pointer-events:auto!important}')
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, hits]
  const startScroll = [scrollX, scrollY]
  scrollTo({ left: 0, top: 0, behavior: 'instant' })

  // --- reading styles ----------------------------------------------------------------------------
  const styles = new Map()
  const css = (el) => {
    let s = styles.get(el)
    if (!s) {
      s = getComputedStyle(el)
      styles.set(el, s)
    }
    return s
  }
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const colors = new Map()
  /** Any CSS colour as [r, g, b, a] in sRGB. */
  const rgba = (c) => {
    let v = colors.get(c)
    if (v) return v
    const m = /^rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:,? \/? ?([\d.]+))?\)$/.exec(c)
    if (m) v = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
    else {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = c
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      v = [d[0], d[1], d[2], d[3] / 255]
    }
    colors.set(c, v)
    return v
  }
  const over = (top, under) => {
    const a = top[3] + under[3] * (1 - top[3])
    if (!a) return [0, 0, 0, 0]
    const mix = (i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a
    return [mix(0), mix(1), mix(2), a]
  }
  const selectorOf = (el) => {
    let s = el.tagName.toLowerCase()
    if (el.id) s += `#${el.id}`
    for (const c of [...el.classList].slice(0, 2)) s += `.${c}`
    return s
  }
  const round = (n) => Math.round(n * 10) / 10
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
  const excerpt = (s) => (s.length > 40 ? `${s.slice(0, 39)}…` : s)

  const shown = new Map()
  const visible = (el) => {
    let v = shown.get(el)
    if (v === undefined) {
      v = el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      shown.set(el, v)
    }
    return v
  }
  const opacities = new Map()
  const opacity = (el) => {
    if (!el) return 1
    let o = opacities.get(el)
    if (o === undefined) {
      o = Number(css(el).opacity) * opacity(el.parentElement)
      opacities.set(el, o)
    }
    return o
  }

  const scales = new Map()
  /** How much the element is drawn bigger or smaller than its CSS size (a zoomed-out preview). */
  const transformed = (el) => {
    if (!el) return 1
    let k = scales.get(el)
    if (k === undefined) {
      const cs = css(el)
      const m = cs.transform === 'none' ? 1 : new DOMMatrix(cs.transform).a
      const own = cs.scale === 'none' ? 1 : Number.parseFloat(cs.scale)
      k = transformed(el.parentElement) * Math.abs(m * own) || 1
      scales.set(el, k)
    }
    return k
  }
  // currentCSSZoom already counts every ancestor's zoom.
  const scaleOf = (el) => transformed(el) * (el.currentCSSZoom ?? 1)

  const scaled = (el) => Math.abs(scaleOf(el) - 1) > 0.02

  // --- what cuts an element off ------------------------------------------------------------------
  const ALL = { l: -1e6, t: -1e6, r: 1e6, b: 1e6 }
  const meet = (a, b) => ({
    l: Math.max(a.l, b.l),
    t: Math.max(a.t, b.t),
    r: Math.min(a.r, b.r),
    b: Math.min(a.b, b.b),
  })
  const holder = (el) => {
    const p = css(el).position
    if (p === 'fixed') return null
    return p === 'absolute' ? el.offsetParent : el.parentElement
  }
  const rootClip = [document.documentElement, document.body].some((el) =>
    /hidden|clip/.test(getComputedStyle(el).overflowX),
  )
  // A faded edge, an ellipsis or a line clamp is a cut made on purpose.
  const meantCut = (cs) =>
    cs.maskImage !== 'none' || cs.textOverflow !== 'clip' || cs.webkitLineClamp !== 'none'
  const scroller = (cs) => /auto|scroll/.test(cs.overflowX + cs.overflowY)
  const clips = new Map()
  /** view: what is left of the page at this element; hard: the box that cuts it with no scrolling. */
  const clipOf = (el) => {
    const have = clips.get(el)
    if (have) return have
    const h = holder(el)
    let c
    if (!h || h === document.body || h === document.documentElement) {
      const hard = rootClip ? { l: 0, t: -1e6, r: innerWidth, b: 1e6 } : null
      c = { view: hard ?? ALL, hard }
    } else {
      c = clipOf(h)
      const cs = css(h)
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const r = h.getBoundingClientRect()
        const box = { l: r.left, t: r.top, r: r.right, b: r.bottom }
        c = {
          view: meet(c.view, box),
          hard: scroller(cs) || meantCut(cs) ? null : c.hard ? meet(c.hard, box) : box,
        }
      }
    }
    // A zoomed stage is panned by hand, so its edge cuts whatever is there. Cuts inside it still count.
    if (c.hard && Math.abs(scaleOf(el) - scaleOf(h ?? document.body)) > 0.02)
      c = { view: c.view, hard: null }
    clips.set(el, c)
    return c
  }

  // --- what is painted at a point ----------------------------------------------------------------
  const stackAt = (x, y) => {
    if (y >= 0 && y < innerHeight) return document.elementsFromPoint(x, y)
    // Below the fold: scroll there and back, since every box is read from the top of the page.
    scrollTo({ left: 0, top: Math.max(0, y - innerHeight / 2), behavior: 'instant' })
    const found = document.elementsFromPoint(x, y - scrollY)
    scrollTo({ left: 0, top: 0, behavior: 'instant' })
    return found
  }
  const pseudos = new Map()
  const pseudoPaints = (el) => {
    let v = pseudos.get(el)
    if (v === undefined) {
      v = ['::before', '::after'].some((p) => {
        const cs = getComputedStyle(el, p)
        return (
          cs.content !== 'none' &&
          cs.content !== 'normal' &&
          (cs.backgroundImage !== 'none' || rgba(cs.backgroundColor)[3] > 0)
        )
      })
      pseudos.set(el, v)
    }
    return v
  }
  const PICTURE = new Set(['IMG', 'VIDEO', 'CANVAS', 'PICTURE', 'IFRAME', 'OBJECT', 'EMBED'])
  const COLOR_FN = /(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\([^()]*\)/g
  /** The colours this element paints behind its content: one, or a gradient's stops; null = unknown. */
  const paintOf = (el) => {
    const cs = css(el)
    if (PICTURE.has(el.tagName) || el instanceof SVGElement) return null
    if (cs.filter !== 'none' || cs.mixBlendMode !== 'normal') return null
    if (pseudoPaints(el)) return null
    const base = rgba(cs.backgroundColor)
    const o = opacity(el)
    const fade = (c) => [c[0], c[1], c[2], c[3] * o]
    if (cs.backgroundImage === 'none' || cs.backgroundClip === 'text') return [fade(base)]
    if (cs.backgroundImage.includes('url(')) return null
    const stops = cs.backgroundImage.match(COLOR_FN)
    return stops ? stops.map((s) => fade(over(rgba(s), base))) : null
  }
  const PAGE = /dark/.test(css(document.documentElement).colorScheme)
    ? [18, 18, 18, 1]
    : [255, 255, 255, 1]
  /** Every colour the layers (top first) can add up to, or null when one can't be known. */
  const flatten = (layers) => {
    const stack = []
    for (const el of layers) {
      const p = paintOf(el)
      if (!p) return null
      if (p.every((c) => c[3] < 0.004)) continue
      stack.push(p)
      if (p.every((c) => c[3] > 0.996)) break
    }
    let out = [PAGE]
    for (const p of stack.reverse()) {
      if (out.length * p.length > 12) return null
      out = out.flatMap((u) => p.map((c) => over(c, u)))
    }
    return out.map((c) => c.slice(0, 3).map(Math.round))
  }
  const ancestors = (el) => {
    const a = []
    for (let e = el; e; e = e.parentElement) a.push(e)
    return a
  }
  const opaque = (el) => {
    if (PICTURE.has(el.tagName)) return true
    const cs = css(el)
    return (
      rgba(cs.backgroundColor)[3] * opacity(el) > 0.9 || /url\(|gradient/.test(cs.backgroundImage)
    )
  }

  // --- the walk ----------------------------------------------------------------------------------
  const all = [document.body, ...document.body.querySelectorAll('*')].slice(0, MAX_ELEMENTS)
  const texts = []
  const lines = []
  const layout = []
  const gaps = []
  const paddings = []
  const paints = new Map()
  const paint = (c, el) => {
    const v = rgba(c)
    if (v[3] < 0.99) return
    const rgb = v.slice(0, 3).map(Math.round)
    const p = paints.get(rgb.join())
    if (p) p.n++
    else paints.set(rgb.join(), { c: rgb, s: selectorOf(el), n: 1 })
  }
  let unknownBg = 0

  const textNodes = (el) => [...el.childNodes].filter((n) => n.nodeType === 3 && clean(n.data))
  const framed = (cs) =>
    rgba(cs.backgroundColor)[3] > 0.02 ||
    (cs.borderRightStyle !== 'none' &&
      cs.borderRightWidth !== '0px' &&
      cs.borderLeftWidth !== '0px')
  /** The nearest box the eye sees around this text, when the text flows inside it. */
  const frameOf = (el) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const cs = css(e)
      if (scroller(cs)) return null
      if (cs.display !== 'inline' && framed(cs)) return e
      if (cs.position === 'absolute' || cs.position === 'fixed' || cs.transform !== 'none')
        return null
    }
    return null
  }

  const readText = (el) => {
    const nodes = textNodes(el)
    if (!nodes.length) return
    const cs = css(el)
    const fs = Number.parseFloat(cs.fontSize)
    if (!fs) return
    const { view, hard } = clipOf(el)
    // The element's own overflow counts too: it cuts its own text.
    let limit = hard
    let inView = view
    if (cs.overflowX !== 'visible') {
      const b = el.getBoundingClientRect()
      const box = { l: b.left, t: b.top, r: b.right, b: b.bottom }
      inView = meet(view, box)
      limit = scroller(cs) || meantCut(cs) ? null : hard ? meet(hard, box) : box
    }
    const text = clean(nodes.map((n) => n.data).join(' '))
    const s = selectorOf(el)
    const rects = []
    const range = document.createRange()
    for (const n of nodes) {
      range.selectNodeContents(n)
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue
        // The glyphs, not the line box: leading makes neighbouring lines' boxes touch.
        rects.push({
          l: r.left,
          r: r.right,
          t: r.top + r.height * 0.2,
          b: r.bottom - r.height * 0.2,
        })
      }
    }
    const seen = rects.map((r) => meet(r, inView)).filter((r) => r.r - r.l > 1 && r.b - r.t > 1)
    if (!seen.length) return
    const item = {
      s,
      t: excerpt(text),
      n: text.length,
      fs: round(fs),
      fw: Number(cs.fontWeight) || 400,
      ff: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      ...(cs.textTransform === 'uppercase' ? { upper: true } : {}),
      ...(el.closest('[disabled], [aria-disabled=true], [inert]') ? { disabled: true } : {}),
      ...(el.closest('[aria-hidden=true]') ? { hidden: true } : {}),
    }
    texts.push(item)
    paint(cs.color, el)

    const cut = limit
      ? Math.max(
          0,
          ...rects
            .filter((r) => r.l < limit.r && r.r > limit.l && r.t < limit.b && r.b > limit.t)
            .flatMap((r) => [limit.l - r.l, r.r - limit.r, limit.t - r.t, r.b - limit.b]),
        )
      : 0
    if (cut > 2) layout.push({ k: 'cut', s, t: item.t, px: Math.round(cut) })
    else {
      const f = frameOf(el)
      const b = f?.getBoundingClientRect()
      const out = b
        ? Math.max(
            ...rects.flatMap((r) => [b.left - r.l, r.r - b.right, b.top - r.t, r.b - b.bottom]),
          )
        : 0
      if (out > 2) layout.push({ k: 'spill', s, t: item.t, px: Math.round(out), o: selectorOf(f) })
    }
    for (const r of seen.slice(0, 40)) lines.push({ el, item, r })

    // Contrast: what is really painted behind the middle of the first line.
    const r = seen[0]
    const stack = stackAt((r.l + r.r) / 2, (r.t + r.b) / 2)
    const at = stack.indexOf(el)
    if (at > 0 && stack.slice(0, at).some((e) => !el.contains(e) && opaque(e))) {
      item.covered = true
      return
    }
    const fill = rgba(cs.webkitTextFillColor || cs.color)
    const bgs = flatten(at >= 0 ? stack.slice(at) : ancestors(el))
    if (!bgs || cs.backgroundClip === 'text' || cs.mixBlendMode !== 'normal') {
      unknownBg++
      return
    }
    const ink = [fill[0], fill[1], fill[2], fill[3] * opacity(el)]
    item.pairs = bgs.map((b) => [
      over(ink, [...b, 1])
        .slice(0, 3)
        .map(Math.round),
      b,
    ])
  }

  const autoMargin = (el, side) => {
    try {
      return String(el.computedStyleMap().get(`margin-${side}`)) === 'auto'
    } catch {
      return false
    }
  }
  const readSpacing = (el) => {
    const cs = css(el)
    if (cs.display === 'contents' || cs.display.startsWith('table')) return
    const s = selectorOf(el)
    if (cs.display !== 'inline' && !/^(?:INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const sides = ['Top', 'Right', 'Bottom', 'Left'].map((x) =>
        round(Number.parseFloat(cs[`padding${x}`])),
      )
      for (const v of new Set(sides)) if (v > 3) paddings.push({ v, s })
    }
    if (cs.display.includes('grid')) {
      for (const g of new Set([cs.rowGap, cs.columnGap])) {
        const v = round(Number.parseFloat(g))
        if (v > 0 && el.childElementCount > 1) gaps.push({ v, s })
      }
      return
    }
    const flex = cs.display.includes('flex')
    // Space the layout hands out by itself is nobody's chosen value.
    if (flex && (/space|stretch/.test(cs.justifyContent) || cs.flexDirection.endsWith('reverse')))
      return
    const row = flex && cs.flexDirection.startsWith('row')
    if (flex && textNodes(el).length) {
      // Bare text is a flex item with no box to measure from: take the gap as computed.
      const v = round(Number.parseFloat(row ? cs.columnGap : cs.rowGap))
      if (v > 0 && el.childElementCount) gaps.push({ v, s })
      return
    }
    const scale = scaleOf(el)
    let prev = null
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && clean(n.data)) prev = null
      if (n.nodeType !== 1) continue
      const c = css(n)
      if (c.display === 'none' || c.position === 'absolute' || c.position === 'fixed') continue
      const r = n.getBoundingClientRect()
      const block = flex || /^(?:block|flex|grid|flow-root|list-item)$/.test(c.display)
      if (!block || !visible(n) || !r.height || !r.width || c.transform !== 'none') {
        prev = null
        continue
      }
      if (prev) {
        const gap = (row ? r.left - prev.r.right : r.top - prev.r.bottom) / scale
        const inLine = row
          ? r.top < prev.r.bottom && r.bottom > prev.r.top
          : r.left < prev.r.right && r.right > prev.r.left
        const free =
          flex &&
          (autoMargin(prev.n, row ? 'right' : 'bottom') || autoMargin(n, row ? 'left' : 'top'))
        if (inLine && !free && gap > 2) gaps.push({ v: round(gap), s })
      }
      prev = { n, r }
    }
  }

  // --- controls, headings, data ------------------------------------------------------------------
  const BUTTON =
    'button, [role=button], input[type=submit], input[type=button], a[class*=btn], a[class*=button]'
  const STATEFUL =
    '[aria-pressed], [aria-selected], [aria-checked], [aria-current], [role=tab], [role=option], [role=switch], [role=radio], [role=menuitem]'
  const CONTROL = `${BUTTON}, a[href], input:not([type=hidden]), select, textarea, summary, [role=tab], [role=checkbox], [role=switch], [role=radio]`
  const controls = []
  const readControl = (el) => {
    const cs = css(el)
    const r = el.getBoundingClientRect()
    const v = clipOf(el).view
    if (r.width < 2 || r.height < 2 || r.left >= v.r || r.right <= v.l) return
    const bg = rgba(cs.backgroundColor)
    const behind = flatten(ancestors(el.parentElement))
    controls.push({
      s: selectorOf(el),
      // biome-ignore lint/performance/useDomNodeTextContent: only innerText leaves out what is hidden
      t: excerpt(clean(el.innerText || el.value)),
      b: [r.left, r.top, r.width, r.height].map(round),
      button: el.matches(BUTTON),
      fs: round(Number.parseFloat(cs.fontSize)),
      fw: Number(cs.fontWeight) || 400,
      px: round(Number.parseFloat(cs.paddingLeft)),
      py: round(Number.parseFloat(cs.paddingTop)),
      r: round(Number.parseFloat(cs.borderTopLeftRadius)),
      fg: rgba(cs.color).slice(0, 3).map(Math.round),
      ...(bg[3] > 0.9 && cs.backgroundImage === 'none'
        ? { bg: bg.slice(0, 3).map(Math.round) }
        : {}),
      ...(behind?.length === 1 ? { behind: behind[0] } : {}),
      ...(cs.display === 'inline' ? { inline: true } : {}),
      ...(scaled(el) ? { scaled: true } : {}),
      ...(el.matches('[disabled], [aria-disabled=true]') ? { disabled: true } : {}),
      ...(el.matches(STATEFUL) ? { state: true } : {}),
    })
  }
  const headings = []
  const readHeading = (el) => {
    // biome-ignore lint/performance/useDomNodeTextContent: only innerText leaves out what is hidden
    const t = clean(el.innerText)
    const r = el.getBoundingClientRect()
    if (!t || r.width < 2 || r.height < 2) return
    // The size the reader sees: the biggest text in it, not the tag's own.
    const sizes = [el, ...el.querySelectorAll('*')]
      .filter((e) => textNodes(e).length)
      .map((e) => Number.parseFloat(css(e).fontSize))
    headings.push({
      s: selectorOf(el),
      t: excerpt(t),
      level: Number(el.getAttribute('aria-level') ?? el.tagName.slice(1)) || 2,
      fs: round(Math.max(...sizes, 0)),
      fw: Number(css(el).fontWeight) || 400,
      ...(el.closest('dialog, [role=dialog], aside, nav') ? { aside: true } : {}),
    })
  }

  const percent = (s) => {
    const m = /^(\d{1,3}(?:\.\d+)?)\s?%$/.exec(clean(s))
    return m && Number(m[1]) <= 100 ? Number(m[1]) : null
  }
  /** A thin track with one fill from its left edge: how full it is drawn, in %. */
  const drawnFill = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 40 || r.height < 2 || r.height > 28 || r.width < r.height * 4) return null
    if (!el.childElementCount || clean(el.textContent)) return null
    const fills = [...el.querySelectorAll('*')].filter(
      (k) =>
        visible(k) &&
        !k.childElementCount &&
        rgba(css(k).backgroundColor)[3] > 0.1 &&
        k.getBoundingClientRect().height >= r.height * 0.5,
    )
    if (fills.length !== 1) return null
    const q = fills[0].getBoundingClientRect()
    if (Math.abs(q.left - r.left) > 3) return null
    return (q.width / r.width) * 100
  }
  const bars = []
  const readBar = (el) => {
    const drawn = drawnFill(el)
    if (drawn === null) return
    let said = null
    let from = 'the text beside it'
    if (el.matches('[role=progressbar], [role=meter]') && el.hasAttribute('aria-valuenow')) {
      const value = (k, d) => Number(el.getAttribute(`aria-value${k}`) ?? d)
      const span = value('max', 100) - value('min', 0)
      if (span > 0) said = ((value('now', 0) - value('min', 0)) / span) * 100
      from = 'aria-valuenow'
    } else {
      // The one percentage written beside it, when this is the only bar there.
      for (let p = el.parentElement, up = 0; p && up < 3; p = p.parentElement, up++) {
        const inside = [...p.querySelectorAll('*')]
        const found = inside.filter(
          (e) => !e.childElementCount && percent(e.textContent) !== null && visible(e),
        )
        if (!found.length) continue
        const tracks = inside.filter((e) => drawnFill(e) !== null)
        if (found.length === 1 && tracks.length === 1) said = percent(found[0].textContent)
        break
      }
    }
    if (said !== null)
      bars.push({ s: selectorOf(el), said: round(said), drawn: round(drawn), from })
  }

  const number = (s) => {
    if (s.includes('%')) return null
    const m = /^[^\d\-−(]{0,4}([-−(]?)[^\d]{0,3}(\d[\d,]*(?:\.(\d+))?)\)?\s?([a-z]{0,3})$/i.exec(
      clean(s),
    )
    if (!m) return null
    const v = Number(m[2].replace(/,/g, ''))
    return { v: m[1] ? -v : v, d: m[3]?.length ?? 0, u: m[4].toLowerCase() }
  }
  const sums = []
  const readTable = (table) => {
    const rows = [...table.rows].filter((r) => visible(r))
    const totals = rows.filter((r) => /^(?:grand )?total\b/i.test(clean(r.cells[0]?.textContent)))
    if (totals.length !== 1) return
    const [total] = totals
    const body = rows
      .slice(0, rows.indexOf(total))
      .filter((r) => [...r.cells].some((c) => c.tagName === 'TD'))
    if (body.length < 2 || body.some((r) => r.cells.length !== total.cells.length)) return
    // Rows left out, or rows that aren't plain items: the sum can't be known.
    if (body.some((r) => /…|\bmore\b|subtotal|discount|\btax\b/i.test(r.textContent))) return
    for (let c = 1; c < total.cells.length; c++) {
      const said = number(total.cells[c].textContent)
      const cells = body.map((r) => number(r.cells[c].textContent))
      if (!said || cells.some((x) => !x || x.u !== said.u)) continue
      sums.push({
        s: selectorOf(table),
        t: clean(table.tHead?.rows[0]?.cells[c]?.textContent) || `column ${c + 1}`,
        said: said.v,
        sum: Math.round(cells.reduce((a, x) => a + x.v, 0) * 100) / 100,
        // Shown numbers are rounded, so each may hide half of its last digit.
        slack: (body.length + 1) * 0.5 * 10 ** -Math.min(said.d, ...cells.map((x) => x.d)) - 1e-6,
        whole: said.d === 0 && cells.every((x) => x.d === 0) && !said.u,
      })
    }
  }

  for (const el of all) {
    if (el instanceof SVGElement || !visible(el)) continue
    readSpacing(el)
    readText(el)
    if (el.getBoundingClientRect().width > 1) paint(css(el).backgroundColor, el)
    if (el.matches(CONTROL)) readControl(el)
    if (el.matches('h1, h2, h3, h4, h5, h6, [role=heading]')) readHeading(el)
    readBar(el)
    if (el.tagName === 'TABLE') readTable(el)
  }

  // --- text over text ----------------------------------------------------------------------------
  lines.sort((a, b) => a.r.t - b.r.t)
  const pairs = new Map()
  for (let i = 0; i < lines.length && pairs.size < 60; i++) {
    const a = lines[i]
    for (let j = i + 1; j < lines.length && lines[j].r.t < a.r.b - 2; j++) {
      const b = lines[j]
      if (a.el === b.el) continue
      const x = meet(a.r, b.r)
      if (x.r - x.l <= 2 || x.b - x.t <= 2) continue
      const stack = stackAt((x.l + x.r) / 2, (x.t + x.b) / 2)
      const ia = stack.indexOf(a.el)
      const ib = stack.indexOf(b.el)
      if (ia < 0 && ib < 0) continue
      // Text outside its own box is missing from the stack: count it as the lower one.
      const [upper, lower] = ib < 0 || (ia >= 0 && ia < ib) ? [a, b] : [b, a]
      // An opaque layer between the two (a menu, a popover) hides one on purpose.
      const between = stack
        .slice(0, ia < 0 || ib < 0 ? undefined : Math.max(ia, ib))
        .filter((e) => !e.contains(lower.el))
      if (between.some((e) => opaque(e))) continue
      pairs.set(`${a.item.s}|${b.item.s}|${a.item.t}`, {
        k: 'overlap',
        s: upper.item.s,
        t: upper.item.t,
        o: lower.item.s,
        ot: lower.item.t,
        px: Math.round(Math.min(x.r - x.l, x.b - x.t)),
      })
    }
  }
  layout.push(...pairs.values())

  const wide = document.documentElement.scrollWidth - innerWidth
  if (wide > 1 && !rootClip) {
    const past = (el) => el.getBoundingClientRect().right > innerWidth + 1
    const cause = all.find(
      (el) =>
        visible(el) &&
        past(el) &&
        clipOf(el).view.r > innerWidth + 1 &&
        ![...el.children].some(past),
    )
    layout.push({
      k: 'scroll',
      s: cause ? selectorOf(cause) : 'body',
      t: cause ? excerpt(clean(cause.textContent)) : '',
      px: wide,
    })
  }

  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== hits)
  scrollTo({ left: startScroll[0], top: startScroll[1], behavior: 'instant' })
  return {
    viewport: [innerWidth, innerHeight],
    ms: Math.round(performance.now() - t0),
    texts,
    unknownBg,
    layout,
    gaps,
    paddings,
    controls,
    headings,
    bars,
    sums,
    paints: [...paints.values()],
    palette: Object.entries(opts.palette ?? {}).map(([name, c]) => [name, rgba(c)]),
  }
}
