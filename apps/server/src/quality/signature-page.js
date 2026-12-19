// Runs inside an object's page: what it looks like in a few numbers, so two variants can be compared
// axis by axis (planning 19 step 10). Facts only; signature.ts decides what counts as alike.
// Wrapped by signature.ts as `(<this function>)()`; keep it plain browser JS.
;() => {
  const N = 24
  const MAX_ELEMENTS = 4000
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const colors = new Map()
  const rgba = (c) => {
    let v = colors.get(c)
    if (!v) {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = c
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      v = [d[0], d[1], d[2], d[3] / 255]
      colors.set(c, v)
    }
    return v
  }
  const W = Math.max(1, innerWidth)
  const H = Math.max(1, innerHeight)
  // What is drawn where: t text, c control, m picture, b a filled or outlined box.
  const grid = new Array(N * N).fill('.')
  const fill = (r, k) => {
    const x0 = Math.max(0, Math.round((r.left / W) * N))
    const x1 = Math.min(N, Math.max(x0 + 1, Math.round((r.right / W) * N)))
    const y0 = Math.max(0, Math.round((r.top / H) * N))
    const y1 = Math.min(N, Math.max(y0 + 1, Math.round((r.bottom / H) * N)))
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) grid[y * N + x] = k
  }
  const paint = new Map()
  const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n)
  const fonts = new Map()
  const radii = new Map()
  const gaps = []
  const paths = new Set()
  const sizes = new Map()
  let heading = null
  const all = [...document.body.querySelectorAll('*')].slice(0, MAX_ELEMENTS)
  for (const el of [document.body, ...all]) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || r.top >= H || r.left >= W || r.bottom <= 0 || r.right <= 0)
      continue
    const cs = getComputedStyle(el)
    const tag = el.tagName.toLowerCase()
    const inSvg = el instanceof SVGElement && tag !== 'svg'
    const area = Math.min(r.right, W) - Math.max(r.left, 0)
    const size = area * (Math.min(r.bottom, H) - Math.max(r.top, 0))
    const up = el.parentElement
    if (!inSvg && el !== document.body)
      paths.add(
        `${up?.parentElement?.tagName.toLowerCase() ?? ''}>${up?.tagName.toLowerCase() ?? ''}>${tag}`,
      )
    const bg = rgba(cs.backgroundColor)
    if (bg[3] > 0.5 && !inSvg) {
      add(paint, bg.slice(0, 3).join(), size)
      if (el !== document.body && size < W * H * 0.9) fill(r, 'b')
    }
    if (/^(?:img|svg|canvas|video|picture)$/.test(tag) || /url\(/.test(cs.backgroundImage))
      fill(r, 'm')
    if (el.matches('button, [role=button], input, select, textarea')) fill(r, 'c')
    if (/flex|grid/.test(cs.display))
      for (const g of [cs.rowGap, cs.columnGap])
        if (Number.parseFloat(g) > 0) gaps.push(Number.parseFloat(g))
    for (const p of [cs.paddingTop, cs.paddingLeft])
      if (Number.parseFloat(p) > 0) gaps.push(Number.parseFloat(p))
    if (!inSvg && (bg[3] > 0.5 || Number.parseFloat(cs.borderTopWidth) > 0) && el !== document.body)
      add(radii, Math.min(Number.parseFloat(cs.borderTopLeftRadius) || 0, 999), 1)
    let chars = 0
    for (const n of el.childNodes)
      if (n.nodeType === 3 && n.data.trim()) {
        chars += n.data.trim().length
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const q of range.getClientRects()) if (q.width > 1) fill(q, 't')
      }
    if (chars) {
      const fs = Number.parseFloat(cs.fontSize)
      add(fonts, cs.fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase(), chars)
      add(sizes, fs, chars)
      const c = rgba(cs.color)
      add(paint, c.slice(0, 3).join(), chars * fs * 4)
      if (!heading || fs > heading.fs)
        heading = { fs, ff: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase() }
    }
  }
  const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n)
  gaps.sort((a, b) => a - b)
  return {
    grid: grid.join(''),
    paths: [...paths].sort(),
    colors: top(paint, 24).map(([c, n]) => [c.split(',').map(Number), Math.round(n)]),
    font: top(fonts, 1)[0]?.[0] ?? '',
    display: heading?.ff ?? '',
    text: top(sizes, 1)[0]?.[0] ?? 0,
    radius: top(radii, 1)[0]?.[0] ?? 0,
    gap: gaps[gaps.length >> 1] ?? 0,
  }
}
