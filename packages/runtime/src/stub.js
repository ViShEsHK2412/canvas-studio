// Runtime stub: injected by the server as the first script of every object page; never on disk.
// Talks to the canvas app only over a MessagePort it receives from the app's origin.
// Protocol types: ./index.ts. Keep it small and dependency-free.
;(() => {
  // A page can start before the browser has told its process how big it is, and its scripts would
  // lay out for a window 0 wide. Stop here, and start again once the size is known.
  if (window.innerWidth === 0) {
    stop()
    const again = () => (window.innerWidth === 0 ? setTimeout(again, 4) : location.reload())
    return again()
  }
  const cfg = window.__canvasConfig || {}
  const APP = cfg.appOrigin
  let port = null
  const queue = []
  const send = (msg) => (port ? port.postMessage(msg) : queue.length < 50 && queue.push(msg))

  // --- errors and console ------------------------------------------------------------------
  const rel = (url) => {
    try {
      const u = new URL(url, location.href)
      return u.origin === location.origin ? u.pathname.replace(/^\//, '') : url
    } catch {
      return url
    }
  }
  addEventListener(
    'error',
    (e) => {
      const t = e.target
      if (t && t !== window && (t.src || t.href)) {
        send({
          type: 'error',
          kind: 'resource',
          message: `Failed to load ${t.src || t.href}`,
          file: rel(t.src || t.href),
        })
        return
      }
      send({
        type: 'error',
        kind: 'error',
        message: String(e.message || e.error || 'Error'),
        file: e.filename ? rel(e.filename) : undefined,
        line: e.lineno,
        column: e.colno,
        stack: e.error?.stack ? String(e.error.stack).slice(0, 4000) : undefined,
      })
    },
    true,
  )
  addEventListener('unhandledrejection', (e) => {
    const r = e.reason
    send({
      type: 'error',
      kind: 'rejection',
      message: String(r?.message || r),
      stack: r?.stack ? String(r.stack).slice(0, 4000) : undefined,
    })
  })
  let budget = 100
  setInterval(() => (budget = 100), 1000)
  for (const level of ['log', 'info', 'warn', 'error']) {
    const orig = console[level]
    console[level] = (...args) => {
      if (budget-- > 0) {
        let text
        try {
          text = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
        } catch {
          text = args.map(String).join(' ')
        }
        send({ type: 'console', level, text: text.slice(0, 2000) })
      }
      return orig.apply(console, args)
    }
  }

  // --- cooperative pause (fallback when the app cannot freeze the frame itself) -------------
  let paused = false
  // Callbacks that fired while paused, keyed by function so a ticking interval is held once.
  const held = new Map()
  const raf = window.requestAnimationFrame.bind(window)
  // Object pages share one renderer, and it runs every page's animation callbacks whenever any of
  // them draws: with 3 pages, about 3 times per screen frame with the same time (planning 21).
  // So the page's callbacks wait here and run once for each new frame time.
  const frames = new Map()
  let frameId = 0
  let asked = false
  let lastFrame = -1
  // Set while the canvas has too much to draw and this page is not the one looked at: the page's
  // callbacks and its endless CSS animations then run once per `gap` ms. 0 is full speed.
  let gap = 0
  const later = window.setTimeout.bind(window)
  const ask = () => {
    if (asked || paused || gap || !frames.size) return
    asked = true
    raf(onFrame)
  }
  const onFrame = (t) => {
    asked = false
    if (!paused && !gap) runFrames(t)
    ask()
  }
  const runFrames = (t) => {
    if (t === lastFrame) return
    lastFrame = t
    // Only what was waiting when the frame began; one callback may cancel a later one.
    for (const id of [...frames.keys()]) {
      const cb = frames.get(id)
      if (!frames.delete(id)) continue
      try {
        cb(t)
      } catch (e) {
        reportError(e)
      }
    }
  }
  window.requestAnimationFrame = (cb) => {
    // Let the browser throw its own error for a bad argument.
    if (typeof cb !== 'function') return raf(cb)
    frames.set(++frameId, cb)
    ask()
    return frameId
  }
  window.cancelAnimationFrame = (id) => {
    frames.delete(Number(id))
  }
  const wrapTimer =
    (orig) =>
    (fn, ms, ...rest) => {
      if (typeof fn !== 'function') return orig.call(window, fn, ms, ...rest)
      return orig.call(
        window,
        (...a) => {
          if (paused) held.set(fn, a)
          else fn(...a)
        },
        ms,
        ...rest,
      )
    }
  window.setTimeout = wrapTimer(window.setTimeout)
  window.setInterval = wrapTimer(window.setInterval)
  let pausedAnims = []
  let pausedMedia = []
  // Endless animations moved by hand while slowed. One that ends is left alone: the page may wait
  // for its end.
  const stepped = new Set()
  let steppedAt = 0
  const step = () => {
    const now = performance.now()
    const by = Math.min(now - steppedAt, gap * 2)
    steppedAt = now
    if (paused) return
    const all = document.getAnimations()
    for (const a of stepped) if (!all.includes(a)) stepped.delete(a)
    for (const a of all) {
      if (a.playState === 'running' && a.effect?.getComputedTiming().endTime === Infinity) {
        a.pause()
        stepped.add(a)
      }
      if (stepped.has(a) && a.currentTime !== null)
        a.currentTime = Number(a.currentTime) + by * a.playbackRate
    }
  }
  // The slowed page's one clock: its animations and callbacks move in the same frame, so it is drawn
  // once per beat.
  let beatTimer = 0
  let beatId = 0
  const beat = () => {
    const id = beatId
    const from = performance.now()
    const next = () => {
      beatTimer = later(beat, Math.max(0, gap - 4 - (performance.now() - from)))
    }
    if (paused) return next()
    raf((t) => {
      if (id !== beatId) return
      step()
      if (!paused) runFrames(t)
      next()
    })
  }
  const pace = (hz) => {
    const next = hz > 0 ? 1000 / hz : 0
    if (next === gap) return
    gap = next
    beatId++
    clearTimeout(beatTimer)
    if (gap) {
      steppedAt = performance.now()
      beat()
      return
    }
    if (paused) pausedAnims.push(...stepped)
    else for (const a of stepped) a.play()
    stepped.clear()
    ask()
  }
  // How many frames a second the shared renderer manages, from a few frames at full speed.
  let measuring = false
  const measure = () => {
    if (measuring || paused || gap) return
    measuring = true
    let first = 0
    let last = 0
    let n = 0
    const look = (t) => {
      if (paused || gap) {
        measuring = false
        return
      }
      if (!first) first = t
      else if (t !== last) n++
      last = t
      if (n < 10) return raf(look)
      measuring = false
      send({ type: 'rate', fps: Math.round((n * 1000) / (last - first)) })
    }
    raf(look)
  }
  const pause = () => {
    if (paused) return
    paused = true
    pausedAnims = document.getAnimations().filter((a) => a.playState === 'running')
    for (const a of pausedAnims) a.pause()
    pausedMedia = [...document.querySelectorAll('video,audio')].filter((m) => !m.paused)
    for (const m of pausedMedia) m.pause()
    send({ type: 'paused' })
  }
  const resume = () => {
    if (!paused) return
    paused = false
    for (const a of pausedAnims) a.play()
    for (const m of pausedMedia) m.play().catch(() => {})
    pausedAnims = []
    pausedMedia = []
    ask()
    // Run each held timer once, on the next frame.
    const run = [...held]
    held.clear()
    raf(() => {
      for (const [cb, args] of run) cb(...args)
    })
    send({ type: 'resumed' })
  }

  // --- CSS hot swap ------------------------------------------------------------------------
  const applyCss = (file, text) => {
    let style = document.querySelector(`style[data-canvas-file="${CSS.escape(file)}"]`)
    if (!style) {
      style = document.createElement('style')
      style.dataset.canvasFile = file
      const link = [...document.querySelectorAll('link[rel~="stylesheet"]')].find(
        (l) => rel(l.href) === file,
      )
      // A stylesheet this page doesn't link (one used by a nested frame, say picker/styles.css)
      // must not land here, where its rules would hit this page's elements: reload instead.
      if (!link) return send({ type: 'css-unlinked', file })
      link.replaceWith(style)
    }
    style.textContent = text
    send({ type: 'css-applied', file })
    // The picked element's rules may have changed: the inspector sends them again.
    window.__canvasInspect?.rematch()
  }

  // --- inspector (planning/11 §3.1): loaded from this origin the first time the canvas picks -----
  let inspector = null
  const withInspector = (fn) => {
    if (window.__canvasInspect) return fn(window.__canvasInspect)
    if (!inspector)
      inspector = new Promise((ok, fail) => {
        const s = document.createElement('script')
        s.src = '/__canvas/inspect.js'
        s.onload = ok
        s.onerror = fail
        document.head.appendChild(s)
      })
    inspector
      .then(() => window.__canvasInspect && fn(window.__canvasInspect))
      .catch(() => {
        inspector = null
        send({ type: 'error', kind: 'resource', message: 'Could not load the canvas inspector' })
      })
  }

  // --- input relay -------------------------------------------------------------------------
  addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      send({
        type: 'wheel',
        dx: e.deltaX,
        dy: e.deltaY,
        x: e.clientX,
        y: e.clientY,
        ctrl: true,
        mode: e.deltaMode,
      })
    },
    { passive: false, capture: true },
  )
  // Where the pointer is, once a frame: the canvas finds the ruler guides drawn over this page, so
  // they can be pointed at, clicked and dragged while the page is live (align-ui).
  let pointerFrame = 0
  let pointerAt = null
  window.__canvasPointerRelay = true
  addEventListener(
    'pointermove',
    (e) => {
      pointerAt = { x: e.clientX, y: e.clientY, shift: e.shiftKey }
      if (pointerFrame) return
      pointerFrame = raf(() => {
        pointerFrame = 0
        if (pointerAt) send({ type: 'pointer', ...pointerAt })
      })
    },
    { passive: true, capture: true },
  )
  addEventListener(
    'keyup',
    (e) => {
      if (e.key === 'Shift' && pointerAt) send({ type: 'pointer', ...pointerAt, shift: false })
    },
    true,
  )
  const typing = (t) =>
    !!t?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
  // Whether the page does something with this key: it says so, or its elements change (a menu
  // closing). Known once its own handlers have run.
  const afterPage = (e, done) => {
    let used = !!document.querySelector(':popover-open')
    // Setting an attribute to what it already was is recorded too: closing a closed menu.
    const look = (changes) => {
      used ||= changes.some(
        (c) => c.type === 'childList' || c.target.getAttribute(c.attributeName) !== c.oldValue,
      )
    }
    const seen = new MutationObserver(look)
    seen.observe(document, { subtree: true, childList: true, attributeOldValue: true })
    later(() => {
      look(seen.takeRecords())
      seen.disconnect()
      done(used || e.defaultPrevented)
    }, 0)
  }
  // Full-screen view: keys the canvas acts on when the page doesn't use them itself.
  let presenting = false
  const ARROWS = { ArrowRight: 'next', ArrowLeft: 'previous' }
  const OWN_ARROWS =
    '[role="slider"], [role="tablist"], [role="listbox"], [role="menu"], [role="menubar"], [role="radiogroup"], [role="grid"], [role="tree"], audio, video'
  const presentKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return null
    if (e.key === 'F6') return e.altKey || e.repeat ? null : 'bar'
    const step = ARROWS[e.key]
    if (step && e.altKey) return step
    const t = e.composedPath()[0]
    if (e.altKey || typing(t)) return null
    if (step) return t?.closest?.(OWN_ARROWS) || scrollsSideways(t) ? null : step
    if (e.repeat) return null
    return e.code === 'Backquote' ? 'last' : e.key === 'z' ? 'width' : null
  }
  const scrollsSideways = (t) => {
    for (
      let el = t;
      el && el !== document.body && el !== document.documentElement;
      el = el.parentElement
    )
      if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX))
        return true
    return false
  }
  // Links between screens (`data-go`), only in the full-screen view. The page goes first: a click or a
  // submit that it cancels goes nowhere. While commenting the page gets no clicks, so neither do we.
  let picking = false
  const linking = () => presenting && !picking
  const goes = (el) => (el?.getAttribute?.('data-go') || '').trim().slice(0, 200)
  const back = (to) => to.toLowerCase() === 'back'
  // A submit button waits for its form to be valid, except to go back.
  const submits = (el) => el.type === 'submit' && !!el.form && !back(goes(el))
  const CONTROL =
    'a, button, input, select, textarea, label, summary, audio, video, iframe, [contenteditable]:not([contenteditable="false"])'
  const go = (to) => send({ type: 'go', to })
  const clicks = new WeakMap()
  const takeClick = (e) => {
    const to = clicks.get(e)
    if (!to || !clicks.delete(e) || e.defaultPrevented) return
    e.preventDefault()
    go(to)
  }
  addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || !linking() || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const path = e.composedPath().filter((el) => el.matches)
      const at = path.findIndex((el) => el.matches('[data-go]:not(form)'))
      const link = path[at]
      const own = path.findIndex((el) => el.matches(CONTROL))
      // A control of its own inside a linked card keeps its click.
      if (link && (own < 0 || own >= at || link.matches('a, button'))) {
        if (submits(link) || link.ariaDisabled === 'true' || !goes(link)) return
        clicks.set(e, goes(link))
        // For a page that stops the click on its way up.
        return later(() => takeClick(e), 0)
      }
      if (own >= 0 || !path[0] || getComputedStyle(path[0]).cursor === 'pointer') return
      if (getSelection()?.isCollapsed === false) return
      afterPage(e, (used) => used || showLinks())
    },
    true,
  )
  addEventListener('click', takeClick)
  addEventListener('submit', (e) => {
    if (!linking() || e.defaultPrevented || !navigator.userActivation?.isActive) return
    const to = goes(e.submitter) || goes(e.target)
    if (!to) return
    e.preventDefault()
    go(to)
  })
  // The mouse's own Back button.
  addEventListener('mouseup', (e) => {
    if (e.button !== 3 || !e.isTrusted || !linking()) return
    e.preventDefault()
    go('back')
  })
  /** Where each goes, for the canvas to load ahead. */
  let listed = ''
  const listLinks = () => {
    const to = [...new Set([...document.querySelectorAll('[data-go]')].map(goes))]
      .filter((x) => x && !back(x))
      .slice(0, 20)
    if (to.join('\n') === listed) return
    listed = to.join('\n')
    send({ type: 'links', to })
  }
  /** The part of it on screen, inside everything that clips it. One box per line of wrapped text. */
  const linkBoxes = (el) => {
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return []
    let [left, top, right, bottom] = [0, 0, window.innerWidth, window.innerHeight]
    for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
      if (getComputedStyle(up).overflow === 'visible') continue
      const r = up.getBoundingClientRect()
      left = Math.max(left, r.left)
      top = Math.max(top, r.top)
      right = Math.min(right, r.right)
      bottom = Math.min(bottom, r.bottom)
    }
    return [...el.getClientRects()].flatMap((r) => {
      const x = Math.max(r.left, left)
      const y = Math.max(r.top, top)
      const width = Math.min(r.right, right) - x
      const height = Math.min(r.bottom, bottom) - y
      if (width < 4 || height < 4) return []
      // Something is over it: a menu or a dialog of the page's own.
      const hit = document.elementFromPoint(x + width / 2, y + height / 2)
      return hit && (el.contains(hit) || hit.contains(el)) ? [{ x, y, width, height }] : []
    })
  }
  let shown = false
  const showLinks = () => {
    if (!linking()) return
    const all = [...document.querySelectorAll('[data-go]')].filter(goes).slice(0, 100)
    if (!all.length) return
    const links = all.flatMap((el) => {
      const button = el.matches('form') && [...el.elements].find((x) => x.type === 'submit')
      // That button has a link of its own, or the form has none to press.
      if (el.matches('form') && (!button || goes(button))) return []
      const boxes = linkBoxes(button || el)
      return boxes.length ? [{ to: goes(el), boxes }] : []
    })
    shown = true
    send({ type: 'links-seen', links })
  }
  const linksMoved = () => {
    if (!shown) return
    shown = false
    send({ type: 'links-moved' })
  }
  addEventListener('scroll', linksMoved, { capture: true, passive: true })
  addEventListener('resize', linksMoved)

  // When the press of Esc began; -1 once it was sent as held. A press can begin in the canvas, which
  // then gives the keyboard back to this page: its repeats start the count here.
  let escAt = 0
  const escUp = () => {
    escAt = 0
  }
  addEventListener('keyup', (e) => e.key === 'Escape' && escUp(), true)
  addEventListener('blur', escUp)
  addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        if (!e.repeat) {
          escAt = performance.now()
          return afterPage(e, (used) => send({ type: 'escape', used }))
        }
        escAt ||= performance.now()
        if (escAt < 0 || performance.now() - escAt < 600) return
        escAt = -1
        return send({ type: 'escape', held: true })
      }
      // Full-screen view. Only a page that cancels F keeps it: many pages change all the time.
      const plainF =
        e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
      if (
        !e.repeat &&
        ((plainF && !typing(e.composedPath()[0])) ||
          (e.key === 'Enter' && e.ctrlKey && e.altKey && !e.shiftKey))
      )
        return later(() => e.defaultPrevented || send({ type: 'full-screen' }), 0)
      if (presenting) {
        const key = presentKey(e)
        // Alt with an arrow is the browser's Back, and F6 leaves the page: never both.
        if (key && (e.altKey || key === 'bar')) {
          e.preventDefault()
          return send({ type: 'present-key', key })
        }
        if (key) return later(() => e.defaultPrevented || send({ type: 'present-key', key }), 0)
        // Its own message: a canvas from before comments here takes an unknown key for a flip.
        if (
          e.key.toLowerCase() === 'c' &&
          !e.repeat &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !e.shiftKey &&
          !typing(e.composedPath()[0])
        )
          return later(() => e.defaultPrevented || send({ type: 'comment-key' }), 0)
        const plain =
          !e.repeat &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !e.shiftKey &&
          !typing(e.composedPath()[0])
        // A page that did anything with R keeps it: starting over would lose what it did.
        if (plain && e.key.toLowerCase() === 'r')
          return afterPage(e, (used) => used || send({ type: 'restart-key' }))
        if (plain && e.key.toLowerCase() === 'l')
          return later(() => e.defaultPrevented || showLinks(), 0)
      }
      // Shift down over the page: the canvas lets a Shift-drag through to select guides.
      if (e.key === 'Shift' && pointerAt && !e.repeat)
        return send({ type: 'pointer', ...pointerAt, shift: true })
      // Delete and Shift+Delete for the ruler guides, unless the page is taking text.
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !typing(e.target)
      )
        return send({ type: 'guide-delete', all: e.shiftKey })
      // The canvas's pick shortcut (DevTools' Ctrl+Shift+C) works while focus is in the object.
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
        e.preventDefault()
        return send({ type: 'pick-toggle' })
      }
      // Canvas zoom keys: focus is inside this frame once the object is entered, so the canvas
      // never sees them. Nothing in an object types with Ctrl/Cmd held on these keys.
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const zoom = { '=': 'in', '+': 'in', '-': 'out', 0: 'reset' }[e.key]
      if (!zoom) return
      e.preventDefault()
      send({ type: 'zoom', zoom })
    },
    true,
  )

  // --- connect -----------------------------------------------------------------------------
  // Moved between the canvas and the full screen, Chrome now and then drops the page's scroll to the
  // top while it resizes. Put it back before that frame is drawn: resize runs before scroll does.
  let scrolled = 0
  addEventListener(
    'scroll',
    (e) => {
      if (e.target === document) scrolled = window.scrollY
    },
    { capture: true, passive: true },
  )
  addEventListener('resize', () => {
    if (scrolled && !window.scrollY) window.scrollTo({ top: scrolled, behavior: 'instant' })
  })

  // Full-screen view: where this page is scrolled to, and the same place in another variant of it.
  const scroller = () => {
    const root = document.scrollingElement || document.documentElement
    if (root.scrollHeight > root.clientHeight + 1) return root
    const half = (window.innerWidth * window.innerHeight) / 2
    for (const el of document.querySelectorAll('body *'))
      if (
        el.scrollHeight > el.clientHeight + 1 &&
        el.clientWidth * el.clientHeight >= half &&
        /auto|scroll/.test(getComputedStyle(el).overflowY)
      )
        return el
    return root
  }
  /** Top and height of each main section, from the top of what scrolls. */
  const sections = (box) => {
    const whole = box.contains(document.body)
    let at = box.querySelector('main') || (whole ? document.body : box)
    // A wrapper around everything is not a section.
    while (at.children.length === 1 && at.firstElementChild.offsetHeight > box.scrollHeight * 0.8)
      at = at.firstElementChild
    const from = (whole ? 0 : box.getBoundingClientRect().top) - box.scrollTop
    return [...at.children]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.height >= 120)
      .map((r) => ({ top: r.top - from, height: r.height }))
  }
  const place = () => {
    const box = scroller()
    const top = box.scrollTop
    const max = box.scrollHeight - box.clientHeight
    const all = sections(box)
    const k = all.findLastIndex((s) => s.top <= top + 1)
    return {
      top,
      share: max > 0 ? top / max : 0,
      count: all.length,
      section: k,
      within: k < 0 ? 0 : Math.min(1, (top - all[k].top) / all[k].height),
    }
  }
  const goTo = (p, exact) => {
    const box = scroller()
    const max = box.scrollHeight - box.clientHeight
    const all = sections(box)
    const s = all.length > 1 && all.length === p.count ? all[p.section] : null
    const top =
      p.top < 1
        ? 0
        : exact
          ? Math.min(p.top, max)
          : p.share > 0.999
            ? max
            : s
              ? s.top + p.within * s.height
              : p.share * max
    // Within a pixel is there already: rounding would creep on every flip back and forth.
    if (Math.abs(box.scrollTop - top) >= 1) box.scrollTo({ top, behavior: 'instant' })
    // Answered once the page has drawn there, so it never shows its old place first.
    raf(() => later(() => send({ type: 'placed' }), 0))
  }

  // Full-screen view: the boxes of commented elements, sent when one moves. One read a frame, and only
  // while there are any. `out`: scrolled out of sight, by the page or by something inside it.
  const followed = new Map()
  let followFrame = 0
  let followKey = ''
  let outside = new Set()
  let sight = null
  const find = (path) => {
    try {
      return document.querySelector(path)
    } catch {
      return null
    }
  }
  const followTick = () => {
    followFrame = followed.size ? raf(followTick) : 0
    if (!followed.size) return
    const boxes = {}
    for (const [path, was] of followed) {
      const el = was?.isConnected ? was : find(path)
      if (el !== was) {
        followed.set(path, el)
        if (was) sight.unobserve(was)
        if (el) sight.observe(el)
      }
      const r = el?.getBoundingClientRect()
      boxes[path] =
        r?.width && r.height
          ? {
              x: r.left,
              y: r.top,
              width: r.width,
              height: r.height,
              ...(outside.has(el) ? { out: true } : {}),
            }
          : null
    }
    // A live screen's app can move to another route without a reload: pins belong to theirs.
    const href = location.pathname + location.search
    const key = JSON.stringify([href, boxes])
    if (key === followKey) return
    followKey = key
    send({ type: 'followed', boxes, href })
  }
  const follow = (paths) => {
    sight?.disconnect()
    outside = new Set()
    sight = new IntersectionObserver((seen) => {
      for (const s of seen) outside[s.isIntersecting ? 'delete' : 'add'](s.target)
    })
    followed.clear()
    followKey = ''
    for (const p of paths.slice(0, 50)) if (typeof p === 'string') followed.set(p, null)
    if (!followFrame) followTick()
  }

  addEventListener('message', (e) => {
    if (e.origin !== APP || !e.data || e.data.type !== 'canvas:connect' || !e.ports[0]) return
    port = e.ports[0]
    port.onmessage = (m) => {
      const d = m.data || {}
      if (d.type === 'css' && typeof d.file === 'string' && typeof d.text === 'string')
        applyCss(d.file, d.text)
      else if (d.type === 'ping') send({ type: 'pong' })
      else if (d.type === 'pace') pace(d.hz)
      else if (d.type === 'measure') measure()
      else if (d.type === 'pause') pause()
      else if (d.type === 'resume') resume()
      else if (d.type === 'reload') location.reload()
      else if (d.type === 'presenting') {
        presenting = !!d.on
        if (presenting) listLinks()
      } else if (d.type === 'show-links') showLinks()
      else if (d.type === 'where') send({ type: 'place', place: place() })
      else if (d.type === 'go-to') goTo(d.place, !!d.exact)
      else if (d.type === 'follow') follow(Array.isArray(d.paths) ? d.paths : [])
      else if (d.type === 'reveal')
        find(d.path)?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      else if (d.type === 'inspect') {
        picking = !!d.on
        withInspector((i) => {
          if (!d.on) return i.stop()
          i.start(send, !!d.measure, !!d.comment)
          if (typeof d.path === 'string') i.pick(d.path)
        })
      } else if (d.type === 'pick-at') withInspector((i) => i.pickAt(d.x, d.y))
      else if (d.type === 'probe') window.__canvasInspect?.probe(d.x, d.y)
      else if (d.type === 'rematch') window.__canvasInspect?.rematch()
      else if (d.type === 'unpick') window.__canvasInspect?.clear()
      else if (d.type === 'layers') withInspector((i) => i.layers(send, d))
    }
    for (const msg of queue.splice(0)) port.postMessage(msg)
    send({ type: 'ready', href: location.href })
  })
  window.__canvasStub = {
    pause,
    resume,
    pace,
    get paused() {
      return paused
    },
  }
})()
