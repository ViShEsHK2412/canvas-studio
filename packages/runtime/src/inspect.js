// Inspector: loaded into an object page only while the canvas is picking an element in it
// (planning/11 §3.1–3.4). Served at /__canvas/inspect.js on every object origin; the stub loads it
// on `inspect` and hands it `send`. It never draws: the canvas draws every outline in its own layer.
// Plain JS, no dependencies. Protocol types: ./index.ts.
;(() => {
  if (window.__canvasInspect) return

  let send = () => {}
  let picking = false
  let using = false
  let picked = null
  /** Elements clicked with the Measure tool after the first: the canvas measures the gaps between them all. */
  let marked = []
  /** The Measure tool: every click adds to the set, and the pointer is always measured to. */
  let measure = false
  /** Picking for a comment in the full-screen view. */
  let commenting = false
  let hoverEl = null
  const last = { x: -1, y: -1, deep: false, alt: false }
  /** Where the pointer was when Alt went down: a lone Alt tap toggles using; Alt held to measure doesn't. */
  let altFrom = null
  let frame = 0
  let watch = 0
  let lastBox = ''
  let lone = false
  // The elements an Up came from, so Down walks back the same way (DevTools).
  let trail = []
  let stepping = false

  // --- naming ------------------------------------------------------------------------------
  const WRAPPERS = new Set([
    'div',
    'span',
    'section',
    'article',
    'main',
    'aside',
    'header',
    'footer',
    'nav',
  ])
  // Class names that only say "layout" or are generated: never a meaningful name.
  const NOISE =
    /^(css-|sc-|jsx-|_|svelte-|astro-|ng-|v-)|^[a-z]{1,2}\d|^(flex|grid|block|row|col|w-|h-|p-|m-|mt-|mb-|ml-|mr-|px-|py-|gap-|text-|bg-|items-|justify-)/
  const meaningful = (el) => [...el.classList].find((c) => !NOISE.test(c) && c.length < 40)
  const clip = (t, n = 30) => {
    const s = t.replace(/\s+/g, ' ').trim()
    return s.length > n ? `${s.slice(0, n - 1)}…` : s
  }
  const ownText = (el) =>
    [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join(' ')
      .trim()

  /** Reads like a person would say it: h1 "Pro plan", button "Upgrade", image "hero.png". */
  // Where React made this element (planning 17 C4). React 19 dev builds keep the stack of each
  // element's creation (`_debugStack`); React 18 kept `_debugSource`. Frames inside packages are
  // skipped, walking up to the component that used them. Production builds have neither.
  function reactOf(el) {
    let node = el
    let key
    for (; node && node !== document.documentElement; node = node.parentElement) {
      key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'))
      if (key) break
    }
    if (!key) return null
    const nameOfType = (t) =>
      t && typeof t !== 'string' ? t.displayName || t.name || t.render?.name || null : null
    const own = (u) =>
      !/\/node_modules\/|\/@vite\/|\/@react-refresh|react-dom|jsx-dev-runtime/.test(u)
    let component = null
    let frame = null
    for (let f = node[key], hops = 0; f && hops < 40; hops++) {
      const owner = f._debugOwner
      // Owners exist only in dev builds, where names aren't minified.
      component ??= nameOfType(owner?.type)
      const ds = f._debugSource
      if (ds?.fileName && !/node_modules/.test(ds.fileName)) {
        frame = { file: String(ds.fileName), line: ds.lineNumber, column: ds.columnNumber ?? 1 }
        break
      }
      const stack = typeof f._debugStack === 'string' ? f._debugStack : f._debugStack?.stack
      if (stack) {
        const hit = String(stack)
          .split('\n')
          .slice(1)
          .map((l) => /(https?:\/\/[^\s()]+?):(\d+):(\d+)\)?\s*$/.exec(l))
          .find((m) => m && own(m[1]))
        if (hit) {
          frame = { url: hit[1], line: Number(hit[2]), column: Number(hit[3]) }
          component = nameOfType(owner?.type) ?? component
          break
        }
      }
      f = owner ?? f.return
    }
    if (!component && !frame) return null
    // Without a frame, the component name and the text are what to search the repo for.
    const text = frame
      ? ''
      : (el.textContent || el.getAttribute('aria-label') || '').trim().split('\n')[0].slice(0, 80)
    return {
      ...(component ? { component } : {}),
      ...(frame ? { frame } : {}),
      ...(text ? { text } : {}),
    }
  }

  function nameOf(el) {
    const tag = el.tagName.toLowerCase()
    const label = el.getAttribute('aria-label')
    const text = clip(label || el.textContent || '')
    if (tag === 'img') {
      const src = (el.getAttribute('src') || '').split('/').pop()
      return `image "${clip(el.getAttribute('alt') || src || '')}"`
    }
    if (tag === 'svg' || el.closest('svg')) {
      const host = el.closest('button, a')
      return host
        ? `icon in "${clip(host.getAttribute('aria-label') || host.textContent || '')}"`
        : 'icon'
    }
    if (tag === 'button' || el.getAttribute('role') === 'button') return `button "${text}"`
    if (tag === 'a') return `link "${text}"`
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const id = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
      return `${tag === 'input' ? 'input' : tag} "${clip(label || id?.textContent || el.getAttribute('placeholder') || el.name || '')}"`
    }
    if (/^h[1-6]$/.test(tag) || tag === 'p' || tag === 'li' || tag === 'label') {
      if (text) return `${tag} "${text}"`
    }
    const c = meaningful(el)
    return c ? `${tag}.${c}` : tag
  }

  /** Up to 4 levels from ids and meaningful classes: `.hero › .card › h1`. */
  function crumbs(el) {
    const out = []
    for (
      let n = el;
      n && n !== document.body && n !== document.documentElement;
      n = n.parentElement
    ) {
      const tag = n.tagName.toLowerCase()
      const c = meaningful(n)
      out.unshift(n.id ? `#${n.id}` : c ? `${tag}.${c}` : tag)
      if (n.id || out.length >= 4) break
    }
    return out
  }

  /** A CSS path that finds the element again after a reload: ids, else nth-of-type steps. */
  function pathOf(el) {
    const steps = []
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      if (n.id && document.querySelectorAll(`#${CSS.escape(n.id)}`).length === 1) {
        steps.unshift(`#${CSS.escape(n.id)}`)
        break
      }
      const tag = n.tagName.toLowerCase()
      const same = n.parentElement
        ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName)
        : []
      steps.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(n) + 1})` : tag)
    }
    return steps.join(' > ')
  }

  /**
   * The shortest unique selector built from the element up: each step is the id, else the classes
   * (the tag when there are none), with :nth-of-type when a sibling shares it; steps joined by " > ",
   * stopping as soon as the selector finds only this element (".field:nth-of-type(1)" before
   * "fieldset:nth-of-type(1) > .field:nth-of-type(1)", never the whole path from body).
   */
  function shortPath(el, unique) {
    const steps = []
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      if (n.id) steps.unshift(`#${CSS.escape(n.id)}`)
      else {
        const tag = n.tagName.toLowerCase()
        const cls = [...n.classList].map((c) => `.${CSS.escape(c)}`).join('')
        const same = n.parentElement
          ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName)
          : []
        const nth = same.length > 1 ? `:nth-of-type(${same.indexOf(n) + 1})` : ''
        steps.unshift(`${cls || tag}${nth}`)
      }
      const sel = steps.join(' > ')
      if (unique(sel)) return sel
      if (n.id) break
    }
    return pathOf(el)
  }

  const box = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, width: r.width, height: r.height }
  }

  // --- scale and labels, for measuring (align-ui measure.ts) --------------------------------
  /** Scale out of a computed `transform` matrix; hypot, so a rotation doesn't read as a squash. */
  function scaleFromTransform(t) {
    const m = /matrix(3d)?\(([^)]+)\)/.exec(t || '')
    if (!m) return { x: 1, y: 1 }
    const v = m[2].split(',').map((n) => Number.parseFloat(n))
    const [a, b, c, d] = m[1] ? [v[0], v[1], v[4], v[5]] : [v[0], v[1], v[2], v[3]]
    return { x: Math.hypot(a ?? 1, b ?? 0) || 1, y: Math.hypot(c ?? 0, d ?? 1) || 1 }
  }
  /** The standalone `scale` property: `none`, `1.5`, `1.5 2`, `150%`. */
  function scaleFromScaleProperty(v) {
    const parts = (v || '').trim().split(/\s+/).filter(Boolean)
    if (!parts.length || parts[0] === 'none') return { x: 1, y: 1 }
    const num = (p) => {
      const n = Number.parseFloat(p)
      if (!Number.isFinite(n)) return 1
      return p.endsWith('%') ? n / 100 : n
    }
    const x = Math.abs(num(parts[0])) || 1
    return { x, y: parts[1] !== undefined ? Math.abs(num(parts[1])) || 1 : x }
  }
  function zoomFactor(v) {
    const t = (v || '').trim()
    const n = Number.parseFloat(t)
    if (!Number.isFinite(n) || n <= 0) return 1
    return t.endsWith('%') ? n / 100 : n
  }
  /** Every scale between an element and the document, multiplied together (align-ui `scaleOf`). */
  function scaleOf(el) {
    let x = 1
    let y = 1
    for (
      let n = el;
      n;
      n = n.parentElement || (n.getRootNode() instanceof ShadowRoot ? n.getRootNode().host : null)
    ) {
      const cs = getComputedStyle(n)
      const t = scaleFromTransform(cs.transform)
      const p = scaleFromScaleProperty(cs.scale)
      const z = zoomFactor(cs.zoom)
      x *= t.x * p.x * z
      y *= t.y * p.y * z
    }
    return { x, y }
  }
  /** `tag#id.class`, cut at 32 (align-ui `label`). */
  function labelOf(el) {
    let s = el.tagName.toLowerCase()
    if (el.id) s += `#${el.id}`
    const cls = el.classList[0]
    if (cls) s += `.${cls}`
    return s.length > 32 ? `${s.slice(0, 31)}…` : s
  }
  /** A box to measure: in the element's own units too, with a name for what a guide catches. */
  const measured = (el) => {
    const b = box(el)
    const s = scaleOf(el)
    if (Math.abs(s.x - 1) > 0.001 || Math.abs(s.y - 1) > 0.001) b.scale = s
    b.label = labelOf(el)
    return b
  }

  // --- hit-testing -------------------------------------------------------------------------
  const visible = (el) =>
    el.checkVisibility
      ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      : getComputedStyle(el).visibility !== 'hidden'

  function deepest(x, y) {
    let el = document.elementFromPoint(x, y)
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y)
      if (!inner || inner === el) break
      el = inner
    }
    return el
  }

  /** Normal: the element under the point. Deep (Ctrl): the smallest meaningful element there. */
  function elementAt(x, y, deep) {
    const top = deepest(x, y)
    // Empty page background picks body, as DevTools does; never <html>.
    if (!deep) return top === document.documentElement ? document.body : top
    const stack = document
      .elementsFromPoint(x, y)
      .filter((e) => e !== document.documentElement && e !== document.body && visible(e))
    const first = stack.find((e) => !WRAPPERS.has(e.tagName.toLowerCase()) || ownText(e))
    if (first) return first
    let best = null
    let area = Infinity
    for (const e of stack) {
      const r = e.getBoundingClientRect()
      if (r.width * r.height < area) {
        area = r.width * r.height
        best = e
      }
    }
    return best
  }

  let altSent = false
  let measureChanged = false
  function hover(deep) {
    frame = 0
    const under = last.x < 0 ? null : elementAt(last.x, last.y, deep)
    const el = commenting && bare(under) ? null : under
    if (el === hoverEl && deep === last.deep && last.alt === altSent && !measureChanged) return
    measureChanged = false
    point(el, deep)
  }
  function point(el, deep) {
    hoverEl = el
    last.deep = deep
    altSent = last.alt
    // `alt`: Alt is held, so the canvas measures from the picked element to this one (Figma).
    send(
      el
        ? {
            type: 'hover',
            name: nameOf(el),
            crumbs: crumbs(el),
            box: measured(el),
            deep,
            alt: last.alt || (measure && el !== document.body),
          }
        : { type: 'hover', name: null },
    )
  }
  const queue = (deep) => {
    if (!frame) frame = requestAnimationFrame(() => hover(deep))
  }

  // --- specificity and selectors -----------------------------------------------------------
  /** Splits on a separator at depth 0 (outside (), [] and quotes). */
  function splitTop(s, sep) {
    const out = []
    let depth = 0
    let q = ''
    let start = 0
    for (let i = 0; i < s.length; i++) {
      const c = s[i]
      if (q) {
        if (c === '\\') i++
        else if (c === q) q = ''
        continue
      }
      if (c === '"' || c === "'") q = c
      else if (c === '(' || c === '[') depth++
      else if (c === ')' || c === ']') depth--
      else if (c === sep && depth === 0) {
        out.push(s.slice(start, i))
        start = i + 1
      }
    }
    out.push(s.slice(start))
    return out.map((p) => p.trim()).filter(Boolean)
  }

  const STATES = ['hover', 'focus-visible', 'focus-within', 'focus', 'active', 'visited', 'target']
  const STATE_RE = new RegExp(`:(${STATES.join('|')})(?![\\w-])`, 'g')

  /** [ids, classes/attributes/pseudo-classes, types] for one complex selector. */
  function specificity(sel) {
    let a = 0
    let b = 0
    let c = 0
    let s = sel
    // Functional pseudo-classes: :where() adds nothing; :is/:not/:has take their most specific argument.
    s = s.replace(/:(where|is|not|has|matches|-webkit-any)\(/g, (m) => m.replace('(', '\u0001('))
    let out = ''
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\u0001') {
        const name = /:(\w[\w-]*)$/.exec(out)?.[1]
        out = out.slice(0, out.length - (name?.length ?? 0) - 1)
        let depth = 0
        let j = i + 1
        for (; j < s.length; j++) {
          if (s[j] === '(') depth++
          else if (s[j] === ')' && --depth === 0) break
        }
        const inner = s.slice(i + 2, j)
        if (name !== 'where') {
          let best = [0, 0, 0]
          for (const part of splitTop(inner, ',')) {
            const sp = specificity(part)
            if (
              sp[0] > best[0] ||
              (sp[0] === best[0] && (sp[1] > best[1] || (sp[1] === best[1] && sp[2] > best[2])))
            )
              best = sp
          }
          a += best[0]
          b += best[1]
          c += best[2]
        }
        i = j
        continue
      }
      out += s[i]
    }
    s = out.replace(/"[^"]*"|'[^']*'/g, '""')
    a += (s.match(/#[\w-]+/g) || []).length
    b += (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+(\([^)]*\))?/g) || []).length
    c += (s.match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) || []).length + (s.match(/::[\w-]+/g) || []).length
    return [a, b, c]
  }
  const cmp = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]

  const safeMatches = (el, sel) => {
    try {
      return el.matches(sel)
    } catch {
      return false
    }
  }
  const safeCount = (sel) => {
    try {
      return document.querySelectorAll(sel).length
    } catch {
      return 0
    }
  }

  // --- matching ----------------------------------------------------------------------------
  const relUrl = (href) => {
    try {
      const u = new URL(href, location.href)
      return u.origin === location.origin ? u.pathname.replace(/^\//, '') : null
    } catch {
      return null
    }
  }
  /** The file a stylesheet came from: the live-swapped <style data-canvas-file>, a same-origin
   * <link>, or index.html for an inline <style>. Null for anything we can't map. */
  function fileOf(sheet) {
    const node = sheet.ownerNode
    // The picker's own cursor style is the canvas's, not the object's.
    if (node?.dataset?.canvasInspector !== undefined) return null
    if (node?.dataset?.canvasFile) return node.dataset.canvasFile
    if (sheet.href) return relUrl(sheet.href)
    if (node?.tagName === 'STYLE') return 'index.html'
    return null
  }

  /**
   * Every style rule that matches `el`, with what the app needs to find it in the file:
   * the file, the rule's index among that sheet's style rules (depth-first, the order PostCSS walks),
   * its selector, the at-rule conditions around it, the part that matched and its specificity,
   * the state it needs (`hover`…), and how many other elements it styles.
   */
  function match(el) {
    const out = []
    let order = 0
    for (const sheet of document.styleSheets) {
      const file = fileOf(sheet)
      if (!file) continue
      let rules
      try {
        rules = sheet.cssRules
      } catch {
        continue
      }
      let index = 0
      const walk = (list, at, parentSel, layer) => {
        for (const r of list) {
          if (r instanceof CSSStyleRule) {
            const myIndex = index++
            const pos = order++
            let sel = r.selectorText
            // Nesting: & stands for the parent; a relative selector gets the parent as ancestor.
            if (parentSel)
              sel = splitTop(sel, ',')
                .map((p) =>
                  p.includes('&') ? p.replace(/&/g, `:is(${parentSel})`) : `:is(${parentSel}) ${p}`,
                )
                .join(', ')
            const live = at.every((a) => a.applies)
            let best = null
            for (const part of splitTop(sel, ',')) {
              if (
                /::?(before|after|placeholder|marker|selection|first-line|first-letter|backdrop)\b/.test(
                  part,
                )
              )
                continue
              const states = [...new Set((part.match(STATE_RE) || []).map((s) => s.slice(1)))]
              // The selector with its states made always-true: :is(*) keeps the structure, so
              // "a :hover" still means a descendant of a and "body > form" is left as it is.
              const plain = part.replace(STATE_RE, ':is(*)')
              if (!safeMatches(el, plain)) continue
              const spec = specificity(part)
              if (!best || cmp(spec, best.spec) > 0) best = { part, spec, states, plain }
            }
            if (best && live) {
              const count = safeCount(best.states.length ? best.plain : sel)
              out.push({
                file,
                index: myIndex,
                selector: r.selectorText,
                at: at.map((a) => a.text),
                matched: best.part,
                specificity: best.spec,
                state: best.states[0] || null,
                others: Math.max(0, count - 1),
                layer,
                order: pos,
                important: [...r.style].filter(
                  (p) => r.style.getPropertyPriority(p) === 'important',
                ),
              })
            }
            if (r.cssRules?.length) walk(r.cssRules, at, sel, layer)
          } else if (r.cssRules) {
            let text = ''
            let applies = true
            let nextLayer = layer
            if (r instanceof CSSMediaRule) {
              text = `@media ${r.media.mediaText}`
              applies = matchMedia(r.media.mediaText || 'all').matches
            } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
              text = `@supports ${r.conditionText}`
              applies = CSS.supports(r.conditionText)
            } else if (typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule) {
              text = `@layer ${r.name}`
              nextLayer = r.name || '(anonymous)'
            } else if (typeof CSSContainerRule !== 'undefined' && r instanceof CSSContainerRule) {
              text = `@container ${r.conditionText}`
            } else continue
            walk(r.cssRules, [...at, { text, applies }], parentSel, nextLayer)
          }
        }
      }
      walk(rules, [], '', null)
    }
    // Cascade order, least to most important: layered before unlayered, then specificity, then source.
    out.sort(
      (x, y) =>
        (x.layer === null) - (y.layer === null) ||
        cmp(x.specificity, y.specificity) ||
        x.order - y.order,
    )
    const inline = el.getAttribute('style')
    return { rules: out, inline: inline?.trim() ? inline : null }
  }

  // What decides whether a property can do anything on this element (the hints' "no effect" tag).
  const REPLACED = new Set([
    'img',
    'video',
    'canvas',
    'iframe',
    'embed',
    'object',
    'input',
    'select',
    'textarea',
    'audio',
  ])
  function factsOf(el) {
    const cs = getComputedStyle(el)
    const parent = el.parentElement ? getComputedStyle(el.parentElement) : null
    const svg = el.namespaceURI === 'http://www.w3.org/2000/svg'
    return {
      display: cs.display,
      position: cs.position,
      float: cs.float,
      overflowX: cs.overflowX,
      overflowY: cs.overflowY,
      parentDisplay: parent ? parent.display : 'block',
      columns: cs.columnCount !== 'auto' || cs.columnWidth !== 'auto',
      svg,
      hasSvg: svg || !!el.querySelector('svg'),
      replaced: REPLACED.has(el.tagName.toLowerCase()) || el.tagName.toLowerCase() === 'svg',
    }
  }

  // Selectors for a new rule (plan 11 step 6). `add` is DevTools' "New style rule" choice: the id,
  // else the tag with its classes, else the tag. `only` matches this element alone and is at least as
  // specific as every unlayered rule that styles it now, so a rule appended at the end of the file wins.
  function selectorsOf(el, rules) {
    const tag = el.tagName.toLowerCase()
    const classes = [...el.classList].map((c) => `.${CSS.escape(c)}`)
    const id = el.id ? `#${CSS.escape(el.id)}` : ''
    const add = id || `${tag}${classes.join('')}`
    const unique = (sel) => {
      try {
        const all = document.querySelectorAll(sel)
        return all.length === 1 && all[0] === el
      } catch {
        return false
      }
    }
    const parent = el.parentElement
    const parentSel =
      parent && parent !== document.body && parent !== document.documentElement
        ? parent.id
          ? `#${CSS.escape(parent.id)}`
          : `${parent.tagName.toLowerCase()}${[...parent.classList].map((c) => `.${CSS.escape(c)}`).join('')}`
        : null
    const base =
      [add, `${tag}${id}${classes.join('')}`, parentSel && `${parentSel} > ${add}`].find(
        (s) => s && unique(s),
      ) ?? shortPath(el, unique)
    // Raise `base` + `state` until it ties or beats every unlayered rule it competes with; a tie wins
    // because the new rule comes last. Repeating the id or a class raises it (#a#a:hover, .b.b); with
    // neither, :root in front (:root:root a). The plain rule competes with plain rules only (state
    // rules must keep winning on hover); a :hover rule competes with plain and :hover rules.
    const raise = (state) => {
      const need = rules
        .filter((r) => r.layer === null && (!r.state || r.state === state))
        .reduce((m, r) => (cmp(r.specificity, m) > 0 ? r.specificity : m), [0, 0, 0])
      const tail = state ? `:${state}` : ''
      let sel = `${base}${tail}`
      let head = base
      for (let i = 1; i <= 6 && cmp(specificity(sel), need) < 0; i++) {
        if (need[0] > specificity(sel)[0] && id) head = `${head}${id}`
        else if (classes[0]) head = `${head}${classes[0]}`
        else head = `${':root'.repeat(i)} ${base}`
        sel = `${head}${tail}`
      }
      return sel
    }
    const onlyIn = {}
    for (const r of rules) if (r.state && !(r.state in onlyIn)) onlyIn[r.state] = raise(r.state)
    return { add, only: raise(null), onlyIn }
  }

  function pickEl(el, at) {
    // The hover box would sit on the old layout once the element changes: the picked outline takes over.
    if (picking && hoverEl === el) send({ type: 'hover', name: null })
    if (!stepping) trail = []
    picked = el
    lastBox = ''
    const m = match(el)
    send({
      type: 'picked',
      name: nameOf(el),
      crumbs: crumbs(el),
      path: pathOf(el),
      href: location.pathname + location.search,
      react: reactOf(el),
      box: measured(el),
      ...(at ? { at } : {}),
      tag: el.tagName.toLowerCase(),
      rules: m.rules,
      inline: m.inline,
      facts: factsOf(el),
      selectors: selectorsOf(el, m.rules),
    })
    startWatch()
  }

  // Fresh boxes for the picked element after scroll, resize, layout change or animation: one read per
  // frame, sent only when something moved.
  function startWatch() {
    cancelAnimationFrame(watch)
    const tick = () => {
      if (!picked) return
      if (!picked.isConnected) {
        picked = null
        send({ type: 'lost' })
        return
      }
      const b = box(picked)
      marked = marked.filter((m) => m.isConnected)
      const more = marked.map(box)
      const key = [b, ...more].map((r) => `${r.x},${r.y},${r.width},${r.height}`).join('|')
      if (key !== lastBox) {
        lastBox = key
        // Scale and label only when something moved: reading them walks up the tree.
        send({ type: 'boxes', picked: measured(picked), marked: marked.map(measured) })
      }
      watch = requestAnimationFrame(tick)
    }
    watch = requestAnimationFrame(tick)
  }

  // --- input while picking -----------------------------------------------------------------
  // A press, click or tap is a pick, never the page's: these stop before the page sees them.
  const swallow = (e) => {
    if (!picking || using) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  let relayFrame = 0
  let relayAt = null
  const onMove = (e) => {
    // The canvas finds ruler guides over the page from where the pointer is. The stub reports it;
    // a page served an older stub (a server started before it learned to) gets it from here.
    if (!window.__canvasPointerRelay) {
      relayAt = { x: e.clientX, y: e.clientY, shift: e.shiftKey }
      if (!relayFrame)
        relayFrame = requestAnimationFrame(() => {
          relayFrame = 0
          if (relayAt) send({ type: 'pointer', ...relayAt })
        })
    }
    if (!picking || using) return
    last.x = e.clientX
    last.y = e.clientY
    last.alt = e.altKey
    if (lone && e.altKey && altFrom && Math.hypot(e.clientX - altFrom.x, e.clientY - altFrom.y) > 4)
      lone = false
    queue(e.ctrlKey || e.metaKey)
  }
  // Commenting in the full-screen view: the bare page is nothing to comment on.
  const bare = (el) => !el || el === document.body || el === document.documentElement
  const comment = (el, at) => {
    if (bare(el)) return send({ type: 'pick-empty' })
    pickEl(el, at)
  }
  const onFocus = (e) => {
    if (!picking || !commenting || bare(e.target) || !e.target.matches?.(':focus-visible')) return
    last.x = -1
    point(e.target, false)
  }
  // The page moved under a still pointer, or the focused element moved.
  const onScroll = () => {
    if (!picking || !commenting) return
    if (last.x >= 0) {
      hoverEl = undefined
      queue(last.deep)
    } else if (hoverEl) point(hoverEl, false)
  }
  const onClick = (e) => {
    if (!picking || using) return
    swallow(e)
    if (commenting) {
      // A click the page makes itself is not a comment; one from the keyboard has no place.
      if (!e.isTrusted) return
      if (!e.detail) return comment(e.composedPath()[0])
      const at = { x: e.clientX, y: e.clientY }
      return comment(elementAt(at.x, at.y, e.ctrlKey || e.metaKey), at)
    }
    const el = elementAt(e.clientX, e.clientY, e.ctrlKey || e.metaKey)
    if (!el) return
    // With the Measure tool, a click adds an element to the measured set or takes it out; the first
    // one stays.
    if (measure && picked && el !== picked) {
      marked = marked.includes(el) ? marked.filter((m) => m !== el) : [...marked, el]
      lastBox = ''
      return
    }
    marked = []
    pickEl(el)
  }
  const onLeave = (e) => {
    if (!picking || e.relatedTarget) return
    last.x = -1
    hoverEl = null
    send({ type: 'hover', name: null })
  }
  // Arrow keys move the pick: Up to the parent (never past body), Down back to the child it came from
  // or else the first, Left and Right to the previous and next sibling. Only elements that render.
  const renders = (n) =>
    !/^(script|style|template|link|meta|noscript)$/i.test(n.tagName) &&
    n.getClientRects().length > 0
  function stepFrom(el, key) {
    if (key === 'ArrowUp') return el === document.body ? null : el.parentElement
    if (key === 'ArrowDown') {
      const back = trail.at(-1)
      return back?.parentElement === el ? back : ([...el.children].find(renders) ?? null)
    }
    const next = key === 'ArrowRight' ? 'nextElementSibling' : 'previousElementSibling'
    for (let n = el[next]; n; n = n[next]) if (renders(n)) return n
    return null
  }
  const STEPS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  function step(e) {
    if (
      e.type !== 'keydown' ||
      using ||
      measure ||
      !STEPS.includes(e.key) ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.shiftKey ||
      !picked?.isConnected ||
      e.target.closest?.('input, textarea, select, [contenteditable]')
    )
      return false
    e.preventDefault()
    e.stopImmediatePropagation()
    const to = stepFrom(picked, e.key)
    if (!to) return true
    if (e.key === 'ArrowUp') trail.push(picked)
    else if (e.key === 'ArrowDown' && trail.at(-1) === to) trail.pop()
    else trail = []
    stepping = true
    pickEl(to)
    stepping = false
    return true
  }
  // Ctrl pressed or let go re-checks the same point; a lone Alt toggles using the card.
  const onKey = (e) => {
    if (!picking) return
    if (commenting) {
      if (
        e.type === 'keydown' &&
        e.key === 'Enter' &&
        !e.isComposing &&
        !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) &&
        !bare(e.target)
      ) {
        swallow(e)
        if (!e.repeat) comment(e.composedPath()[0])
      } else if ((e.key === 'Control' || e.key === 'Meta') && last.x >= 0) {
        hoverEl = undefined
        queue(e.type === 'keydown')
      }
      return
    }
    if (step(e)) return
    // Shift over the page lets a Shift-drag through to select guides; an older stub won't say so.
    if (e.key === 'Shift' && !e.repeat && relayAt && !window.__canvasPointerRelay) {
      relayAt = { ...relayAt, shift: e.type === 'keydown' }
      send({ type: 'pointer', ...relayAt })
    }
    if (e.type === 'keydown') {
      if (e.key === 'Alt') {
        if (e.repeat) return
        lone = !e.target.closest?.('input, textarea, select, [contenteditable]')
        if (lone) e.preventDefault()
        altFrom = { x: last.x, y: last.y }
        last.alt = true
        if (last.x >= 0 && !using) queue(last.deep)
        return
      }
      lone = false
      // Measure tool: V / H put a guide where the pointer is, Shift+V / Shift+H clear that axis, Ctrl
      // places it without snapping (align-ui).
      if (
        !using &&
        measure &&
        !e.altKey &&
        (e.code === 'KeyV' || e.code === 'KeyH') &&
        last.x >= 0 &&
        !(e.shiftKey && (e.ctrlKey || e.metaKey))
      ) {
        e.preventDefault()
        if (e.repeat) return
        const under = elementAt(last.x, last.y, false)
        send({
          type: 'guide-key',
          axis: e.code === 'KeyV' ? 'x' : 'y',
          clear: e.shiftKey,
          free: e.ctrlKey || e.metaKey,
          at: { x: last.x, y: last.y },
          box: under && under !== document.body ? measured(under) : null,
        })
        return
      }
      // The canvas's overlay keys, while picking keeps focus in here: X x-ray, S spacing, Shift+R rulers.
      if (!using && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // By physical key, so a layout or a synthetic event that reports `r` with Shift still counts.
        const key =
          e.code === 'KeyR' && e.shiftKey
            ? 'R'
            : !e.shiftKey && (e.code === 'KeyX' || e.code === 'KeyS')
              ? e.code.slice(3).toLowerCase()
              : ''
        if (key === 'x' || key === 's' || key === 'R') {
          e.preventDefault()
          send({ type: 'key', key })
          return
        }
      }
    } else if (e.key === 'Alt') {
      last.alt = false
      altFrom = null
      if (lone) {
        e.preventDefault()
        lone = false
        setUsing(!using)
        return
      }
      if (last.x >= 0 && !using) queue(last.deep)
      return
    }
    if (e.key === 'Control' || e.key === 'Meta') {
      hoverEl = undefined
      if (last.x >= 0 && !using) queue(e.type === 'keydown')
    }
  }
  function setUsing(on) {
    using = on
    document.documentElement.style.cursor = ''
    if (on) {
      hoverEl = null
      send({ type: 'hover', name: null })
    }
    document.documentElement.toggleAttribute('data-canvas-picking', picking && !using)
    send({ type: 'using', on })
  }

  const style = document.createElement('style')
  style.dataset.canvasInspector = ''
  style.textContent =
    '[data-canvas-picking], [data-canvas-picking] * { cursor: crosshair !important; }'

  const opts = { capture: true, passive: false }
  const DOWN = [
    'pointerdown',
    'mousedown',
    'pointerup',
    'mouseup',
    'dblclick',
    'auxclick',
    'contextmenu',
    'touchstart',
    'touchend',
  ]
  function start(fn, m = false, forComment = false) {
    send = fn
    commenting = forComment
    if (measure !== m) {
      measure = m
      measureChanged = true
      marked = []
      lastBox = ''
    }
    if (picking) return
    picking = true
    using = false
    document.head.append(style)
    document.documentElement.setAttribute('data-canvas-picking', '')
    addEventListener('pointermove', onMove, opts)
    addEventListener('click', onClick, opts)
    for (const t of DOWN) addEventListener(t, swallow, opts)
    document.addEventListener('pointerleave', onLeave, opts)
    document.documentElement.addEventListener('pointerleave', onLeave)
    addEventListener('keydown', onKey, true)
    addEventListener('keyup', onKey, true)
    addEventListener('focusin', onFocus, true)
    addEventListener('scroll', onScroll, { capture: true, passive: true })
  }
  function stop() {
    picking = false
    commenting = false
    marked = []
    trail = []
    lastBox = ''
    using = false
    cancelAnimationFrame(frame)
    frame = 0
    hoverEl = null
    style.remove()
    document.documentElement.removeAttribute('data-canvas-picking')
    removeEventListener('pointermove', onMove, opts)
    removeEventListener('click', onClick, opts)
    for (const t of DOWN) removeEventListener(t, swallow, opts)
    document.documentElement.removeEventListener('pointerleave', onLeave)
    removeEventListener('keydown', onKey, true)
    removeEventListener('keyup', onKey, true)
    removeEventListener('focusin', onFocus, true)
    removeEventListener('scroll', onScroll, { capture: true })
  }

  // --- x-ray and spacing lint (the canvas overlay draws both) --------------------------------
  // The lint is align-ui's (align/lint.ts and lint-dom.ts, MIT, Copyright (c) 2026 Vishesh Kathuria):
  // every padding and every gap between in-flow children on screen, checked against the spacing
  // tokens the page defines (names decide: --space-4 counts, --radius-md doesn't), else multiples of 4.
  const LINT_MAX_VISITS = 50000
  const LINT_MAX_ELEMENTS = 3000
  const XRAY_MAX = 3000
  const MIN = 0.5
  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'LINK',
    'META',
    'NOSCRIPT',
    'TEMPLATE',
    'BR',
    'WBR',
    'HEAD',
    'IFRAME',
    'OPTION',
  ])
  const SPACING_SEG = new Set([
    'space',
    'spacing',
    'gap',
    'gutter',
    'inset',
    'pad',
    'padding',
    'margin',
    'stack',
    'offset',
  ])
  const NOT_SEG = new Set([
    'radius',
    'rounded',
    'font',
    'text',
    'leading',
    'line',
    'tracking',
    'letter',
    'border',
    'stroke',
    'shadow',
    'blur',
    'z',
    'zindex',
    'opacity',
    'duration',
    'delay',
    'ease',
    'breakpoint',
    'screen',
    'container',
    'width',
    'height',
    'icon',
    'avatar',
    'max',
    'min',
    'w',
    'h',
  ])
  const num = (v) => Number.parseFloat(v) || 0
  const inView = (r) => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
  const skipped = (el) =>
    SKIP_TAGS.has(el.tagName) ||
    (el.namespaceURI === 'http://www.w3.org/2000/svg' && el.tagName.toLowerCase() !== 'svg')

  function isSpacingName(name) {
    const segs = name.replace(/^--/, '').toLowerCase().split(/[-_]/)
    if (segs.some((s) => NOT_SEG.has(s))) return false
    if (segs.some((s) => SPACING_SEG.has(s))) return true
    return /^--(size|s)-?\d/i.test(name)
  }

  /** The page's spacing scale (align-ui `scaleFrom`): tokens when it defines 3+, else multiples of 4. */
  /** The scale when the page defines no spacing tokens: base multiples to max, plus allow (align-ui). */
  const LINT_DEFAULTS = { base: 4, allow: [], max: 128 }
  function spacingScale() {
    const root = document.documentElement
    const cs = getComputedStyle(root)
    const rootPx = num(cs.fontSize) || 16
    const toPx = (v) => {
      const s = v.trim()
      if (/^-?\d*\.?\d+px$/.test(s)) return Number.parseFloat(s)
      if (/^-?\d*\.?\d+rem$/.test(s)) return Number.parseFloat(s) * rootPx
      return null
    }
    const tokens = []
    for (const name of Array.from(cs))
      if (name.startsWith('--')) tokens.push({ name, value: cs.getPropertyValue(name) })
    let base = LINT_DEFAULTS.base
    const unit = tokens.find((t) => t.name === '--spacing')
    const unitPx = unit ? toPx(unit.value) : null
    if (unitPx && unitPx > 0 && unitPx <= 16) base = unitPx
    const candidates = new Map()
    for (const t of tokens) {
      if (t.name === '--spacing' || !isSpacingName(t.name)) continue
      let px = toPx(t.value)
      if (px === null || !(px > 0) || px > 512) continue
      px = Math.round(px * 100) / 100
      candidates.set(px, [...(candidates.get(px) ?? []), t.name])
    }
    // Two tokens for one value: the one from the biggest family (the scale) wins over an alias.
    const family = (n) => n.replace(/[-_][^-_]*$/, '')
    const size = new Map()
    for (const names of candidates.values())
      for (const n of names) size.set(family(n), (size.get(family(n)) ?? 0) + 1)
    const byValue = new Map()
    for (const [px, names] of candidates)
      byValue.set(
        px,
        [...names].sort(
          (a, b) =>
            size.get(family(b)) - size.get(family(a)) || a.length - b.length || (a < b ? -1 : 1),
        )[0],
      )
    if (byValue.size >= 3)
      return {
        values: [...byValue.keys()].sort((a, b) => a - b),
        tokens: byValue,
        source: 'tokens',
      }
    const values = new Set(LINT_DEFAULTS.allow.filter((v) => v > 0))
    for (let v = base; v <= Math.max(LINT_DEFAULTS.max, base); v += base)
      values.add(Math.round(v * 100) / 100)
    return { values: [...values].sort((a, b) => a - b), tokens: new Map(), source: 'base' }
  }

  /** On the scale, or the nearest step that is (align-ui `check`); fractions are never on it. */
  function verdict(value, scale) {
    const whole = Math.abs(value - Math.round(value)) < 0.25
    if (whole && scale.values.some((v) => Math.abs(v - value) < 0.25)) return { ok: true }
    let best = scale.values[0] ?? Math.round(value)
    for (const v of scale.values) {
      const d = Math.abs(v - value)
      const bd = Math.abs(best - value)
      if (d < bd || (d === bd && v > best)) best = v
    }
    return { ok: false, suggestion: best, token: scale.tokens.get(best) }
  }

  /** Children that take part in the container's layout (align-ui `inFlow`). */
  function inFlow(el) {
    const out = []
    for (const child of el.children) {
      if (skipped(child)) continue
      const cs = getComputedStyle(child)
      if (cs.position === 'absolute' || cs.position === 'fixed') continue
      if (cs.display === 'none' || cs.display === 'contents' || cs.display === 'inline') continue
      if (cs.visibility === 'hidden') continue
      const r = child.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) continue
      out.push(r)
    }
    return out
  }

  /** Every on-screen padding and gap, judged (align-ui `collectLintBoxes` + `analyze`). */
  function lint() {
    const scale = spacingScale()
    const bands = []
    const unique = (sel) => {
      try {
        return document.querySelectorAll(sel).length === 1
      } catch {
        return false
      }
    }
    const add = (el, rect, value, axis, kind, side) => {
      if (!(value >= MIN) || value > 128) return
      const v = verdict(value, scale)
      bands.push({
        x: rect.x,
        y: rect.y,
        width: rect.w,
        height: rect.h,
        value: Math.round(value * 10) / 10,
        axis,
        kind,
        side,
        ok: v.ok,
        ...(v.ok ? {} : { suggestion: v.suggestion, ...(v.token ? { token: v.token } : {}) }),
        el,
      })
    }
    const all = document.body ? document.body.querySelectorAll('*') : []
    let measured = 0
    for (
      let i = 0;
      i < Math.min(all.length, LINT_MAX_VISITS) && measured < LINT_MAX_ELEMENTS;
      i++
    ) {
      const el = all[i]
      if (skipped(el)) continue
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || !inView(r)) continue
      const cs = getComputedStyle(el)
      if (cs.display === 'inline' || cs.display === 'none' || cs.visibility === 'hidden') continue
      const [pt, pr, pb, pl] = [
        cs.paddingTop,
        cs.paddingRight,
        cs.paddingBottom,
        cs.paddingLeft,
      ].map(num)
      const [bt, br, bb, bl] = [
        cs.borderTopWidth,
        cs.borderRightWidth,
        cs.borderBottomWidth,
        cs.borderLeftWidth,
      ].map(num)
      // Table rows and cells sit apart by border-spacing nobody set: only a cell's own padding counts.
      const tabular =
        cs.display.startsWith('table') &&
        cs.display !== 'table-cell' &&
        cs.display !== 'table-caption'
      const kids = tabular ? [] : inFlow(el)
      // A bare leaf is not spacing someone chose; a padded one is.
      if (!kids.length && !pt && !pr && !pb && !pl) continue
      measured++
      const inner = { x: r.left + bl, y: r.top + bt, w: r.width - bl - br, h: r.height - bt - bb }
      if (inner.w > 0 && inner.h > 0) {
        add(el, { x: inner.x, y: inner.y, w: pl, h: inner.h }, pl, 'x', 'padding', 'left')
        add(
          el,
          { x: inner.x + inner.w - pr, y: inner.y, w: pr, h: inner.h },
          pr,
          'x',
          'padding',
          'right',
        )
        add(el, { x: inner.x, y: inner.y, w: inner.w, h: pt }, pt, 'y', 'padding', 'top')
        add(
          el,
          { x: inner.x, y: inner.y + inner.h - pb, w: inner.w, h: pb },
          pb,
          'y',
          'padding',
          'bottom',
        )
      }
      if (kids.length < 2 || /space-/.test(cs.justifyContent) || /space-/.test(cs.alignContent))
        continue
      for (let k = 1; k < kids.length; k++) {
        const a = kids[k - 1]
        const b = kids[k]
        const overlapY = a.top < b.bottom - MIN && b.top < a.bottom - MIN
        const overlapX = a.left < b.right - MIN && b.left < a.right - MIN
        if (b.left >= a.right - MIN && overlapY) {
          const top = Math.max(a.top, b.top)
          const h = Math.min(a.bottom, b.bottom) - top
          add(
            el,
            { x: a.right, y: top, w: b.left - a.right, h },
            b.left - a.right,
            'x',
            'gap',
            null,
          )
        } else if (b.top >= a.bottom - MIN && overlapX) {
          const left = Math.max(a.left, b.left)
          const w = Math.min(a.right, b.right) - left
          add(
            el,
            { x: left, y: a.bottom, w, h: b.top - a.bottom },
            b.top - a.bottom,
            'y',
            'gap',
            null,
          )
        }
      }
    }
    const where = new Map()
    const at = (el) => {
      if (!where.has(el)) where.set(el, shortPath(el, unique))
      return where.get(el)
    }
    return {
      scale: {
        source: scale.source,
        values: scale.values,
        tokens: Object.fromEntries([...scale.tokens].map(([v, n]) => [n, v])),
      },
      bands: bands.map(({ el, ...b }) => ({ ...b, selector: b.ok ? undefined : at(el) })),
    }
  }

  /** X-ray: the box of every element on screen. */
  function xray() {
    const out = []
    const all = document.body ? document.body.querySelectorAll('*') : []
    for (let i = 0; i < Math.min(all.length, LINT_MAX_VISITS) && out.length < XRAY_MAX; i++) {
      const el = all[i]
      if (skipped(el)) continue
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || !inView(r)) continue
      out.push({ x: r.left, y: r.top, width: r.width, height: r.height })
    }
    return out
  }

  // Both refresh while on: a few times a second and on scroll or resize, sent only when they changed.
  const layers = { xray: false, lint: false, send: () => {}, timer: 0, frame: 0, key: '' }
  function refreshLayers() {
    const msg = {
      type: 'layers',
      xray: layers.xray ? xray() : null,
      lint: layers.lint ? lint() : null,
    }
    const key = JSON.stringify(msg)
    if (key === layers.key) return
    layers.key = key
    layers.send(msg)
  }
  const refreshSoon = () => {
    if (!layers.frame)
      layers.frame = requestAnimationFrame(() => {
        layers.frame = 0
        refreshLayers()
      })
  }
  function setLayers(send, on) {
    layers.send = send
    layers.xray = !!on.xray
    layers.lint = !!on.lint
    layers.key = ''
    clearInterval(layers.timer)
    removeEventListener('scroll', refreshSoon, true)
    removeEventListener('resize', refreshSoon)
    if (!layers.xray && !layers.lint) return send({ type: 'layers', xray: null, lint: null })
    refreshLayers()
    layers.timer = setInterval(refreshLayers, 300)
    addEventListener('scroll', refreshSoon, true)
    addEventListener('resize', refreshSoon)
  }

  window.__canvasInspect = {
    start,
    stop,
    /** Pick by path (after a reload) or at a point (a double-click from the canvas). */
    pick(path) {
      let el = null
      try {
        el = path ? document.querySelector(path) : null
      } catch {}
      if (el) pickEl(el)
      else if (path) send({ type: 'lost' })
    },
    pickAt(x, y) {
      const el = elementAt(x, y, false)
      if (el) pickEl(el)
    },
    /** The element at a point, for snapping a guide dragged over the page (align-ui hitTest). */
    probe(x, y) {
      const el = elementAt(x, y, false)
      send({ type: 'probe', box: el && el !== document.body ? measured(el) : null })
    },
    /** Run the match again: after a CSS change, the picked element's rules may differ. */
    rematch() {
      if (picked?.isConnected) pickEl(picked)
    },
    clear() {
      picked = null
      marked = []
      cancelAnimationFrame(watch)
    },
    /** X-ray and spacing lint on or off; results arrive as `layers` messages. */
    layers: setLayers,
    /** The spacing lint once, for the agent's check_spacing tool. */
    lint,
    // For tests.
    _specificity: specificity,
    _splitTop: splitTop,
  }
})()
