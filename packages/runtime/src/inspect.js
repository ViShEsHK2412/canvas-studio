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
  let hoverEl = null
  const last = { x: -1, y: -1, deep: false }
  let frame = 0
  let watch = 0
  let lastBox = ''
  let lone = false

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

  function hover(deep) {
    frame = 0
    const el = last.x < 0 ? null : elementAt(last.x, last.y, deep)
    if (el === hoverEl && deep === last.deep) return
    hoverEl = el
    last.deep = deep
    send(
      el
        ? { type: 'hover', name: nameOf(el), crumbs: crumbs(el), box: box(el), deep }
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

  function pickEl(el) {
    // The hover box would sit on the old layout once the element changes: the picked outline takes over.
    if (picking && hoverEl === el) send({ type: 'hover', name: null })
    picked = el
    lastBox = ''
    const m = match(el)
    send({
      type: 'picked',
      name: nameOf(el),
      crumbs: crumbs(el),
      path: pathOf(el),
      box: box(el),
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
      const key = `${b.x},${b.y},${b.width},${b.height}`
      if (key !== lastBox) {
        lastBox = key
        send({ type: 'boxes', picked: b })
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
  const onMove = (e) => {
    if (!picking || using) return
    last.x = e.clientX
    last.y = e.clientY
    queue(e.ctrlKey || e.metaKey)
  }
  const onClick = (e) => {
    if (!picking || using) return
    swallow(e)
    const el = elementAt(e.clientX, e.clientY, e.ctrlKey || e.metaKey)
    if (el) pickEl(el)
  }
  const onLeave = (e) => {
    if (!picking || e.relatedTarget) return
    last.x = -1
    hoverEl = null
    send({ type: 'hover', name: null })
  }
  // Ctrl pressed or let go re-checks the same point; a lone Alt toggles using the card.
  const onKey = (e) => {
    if (!picking) return
    if (e.type === 'keydown') {
      if (e.key === 'Alt') {
        lone = !e.repeat && !e.target.closest?.('input, textarea, select, [contenteditable]')
        if (lone) e.preventDefault()
        return
      }
      lone = false
    } else if (e.key === 'Alt' && lone) {
      e.preventDefault()
      lone = false
      setUsing(!using)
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
  function start(fn) {
    send = fn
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
  }
  function stop() {
    picking = false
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
    /** Run the match again: after a CSS change, the picked element's rules may differ. */
    rematch() {
      if (picked?.isConnected) pickEl(picked)
    },
    clear() {
      picked = null
      cancelAnimationFrame(watch)
    },
    // For tests.
    _specificity: specificity,
    _splitTop: splitTop,
  }
})()
