// Runs inside an object's page before and after an agent edit (planning 18b step 5). Records every
// element's box, text and key computed styles, plus which stylesheet rules match it, so the server
// can say what an edit changed and which rule (file:line) did it. Wrapped by diff.ts as
// `(<this function>)(opts)`; keep it plain browser JS.
;(opts) => {
  const MAX = opts.max ?? 1500
  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'HEAD', 'TITLE', 'NOSCRIPT', 'TEMPLATE'])
  const PROPS = opts.props
  const camel = (p) => p.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
  const read = (cs) =>
    PROPS.map((p) => {
      const v = cs[camel(p)] ?? ''
      return v.length > 80 ? `${v.slice(0, 77)}…` : v
    })

  /** Stylesheet rules that apply now, in document order, with the properties each declares. */
  const rules = []
  const fileOf = (sheet) => {
    if (!sheet.href) return 'index.html'
    try {
      return decodeURIComponent(new URL(sheet.href).pathname.replace(/^\//, ''))
    } catch {
      return sheet.href
    }
  }
  const walkRules = (list, file, at) => {
    for (const r of list) {
      if (r instanceof CSSStyleRule) {
        const decl = []
        for (let i = 0; i < r.style.length; i++) decl.push(r.style[i])
        rules.push({ file, sel: r.selectorText, at, decl })
      } else if (r instanceof CSSMediaRule) {
        const q = r.conditionText ?? r.media.mediaText
        if (matchMedia(q).matches) walkRules(r.cssRules, file, `${at}@media ${q} `)
      } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
        if (CSS.supports(r.conditionText))
          walkRules(r.cssRules, file, `${at}@supports ${r.conditionText} `)
      } else if (r.cssRules) walkRules(r.cssRules, file, at)
    }
  }
  for (const sheet of document.styleSheets) {
    try {
      walkRules(sheet.cssRules, fileOf(sheet), '')
    } catch {
      // A cross-origin sheet: its rules can't be read.
    }
  }

  /** Specificity of the most specific part of a selector list that matches el, as one number. */
  const parts = rules.map((r) => splitList(r.sel))
  function splitList(sel) {
    const out = []
    let depth = 0
    let start = 0
    for (let i = 0; i < sel.length; i++) {
      const c = sel[i]
      if (c === '(' || c === '[') depth++
      else if (c === ')' || c === ']') depth--
      else if (c === ',' && depth === 0) {
        out.push(sel.slice(start, i).trim())
        start = i + 1
      }
    }
    out.push(sel.slice(start).trim())
    return out
  }
  const specificity = (s) => {
    const bare = s.replace(
      /::?(before|after|first-line|first-letter|marker|placeholder|selection)\b/g,
      '',
    )
    const ids = (bare.match(/#[\w-]+/g) ?? []).length
    const cls = (bare.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length
    const types = (
      bare.replace(/\[[^\]]*\]|\([^)]*\)/g, '').match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []
    ).length
    return ids * 10000 + cls * 100 + types
  }
  const matched = (el) => {
    const m = []
    for (let i = 0; i < rules.length; i++) {
      let best = -1
      for (const p of parts[i]) {
        try {
          if (el.matches(p)) best = Math.max(best, specificity(p))
        } catch {
          // Pseudo-elements and unsupported selectors never match an element.
        }
      }
      if (best >= 0) m.push([i, best])
    }
    return m
  }

  const seg = (el) => {
    let s = el.tagName.toLowerCase()
    if (el.id) s += `#${el.id}`
    const cls = [...el.classList].slice(0, 3)
    if (cls.length) s += `.${cls.join('.')}`
    return s
  }
  const ownText = (el) => {
    let t = ''
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent
    t = t.replace(/\s+/g, ' ').trim()
    return t.length > 80 ? `${t.slice(0, 77)}…` : t
  }

  // Matching every rule against every element is the slow part: skip it on huge pages.
  const bind = rules.length * Math.min(MAX, document.querySelectorAll('*').length) <= 600_000
  const els = []
  let truncated = false
  const walk = (el, path) => {
    if (els.length >= MAX) {
      truncated = true
      return
    }
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const e = {
      k: path,
      b: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      p: read(cs),
    }
    const t = ownText(el)
    if (t) e.t = t
    if (bind) e.m = matched(el)
    if (el.getAttribute('style')) {
      const own = []
      for (let i = 0; i < el.style.length; i++) own.push(el.style[i])
      e.own = own
    }
    els.push(e)
    if (cs.display === 'none' || el.tagName === 'svg') return
    const seen = new Map()
    for (const c of el.children) {
      if (SKIP.has(c.tagName)) continue
      const s = seg(c)
      const n = seen.get(s) ?? 0
      seen.set(s, n + 1)
      walk(c, `${path}>${s}${n ? `:${n}` : ''}`)
    }
  }
  walk(document.body, 'body')

  /** set_style's selector: its elements' values for the properties it set, and which rule wins each. */
  let probe
  if (opts.probe) {
    let found = []
    try {
      found = [...document.querySelectorAll(opts.probe.selector)]
    } catch {
      found = []
    }
    probe = {
      count: found.length,
      ...(opts.probe.media ? { mediaMatches: matchMedia(opts.probe.media).matches } : {}),
      values: found.slice(0, 5).map((el) => {
        const cs = getComputedStyle(el)
        return Object.fromEntries(opts.probe.props.map((p) => [p, cs.getPropertyValue(p)]))
      }),
      m: found[0] ? matched(found[0]) : [],
    }
  }

  return {
    vw: innerWidth,
    vh: innerHeight,
    rules: rules.map((r) => ({ file: r.file, sel: r.sel, at: r.at, decl: r.decl })),
    els,
    ...(truncated ? { truncated: true } : {}),
    ...(bind ? {} : { unbound: true }),
    ...(probe ? { probe } : {}),
  }
}
