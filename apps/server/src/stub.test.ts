import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { expect, test } from 'vitest'

type Cb = (t: number) => void

/** The stub in a bare window whose animation frames are fired by hand. */
function page(more: Record<string, unknown> = {}) {
  let native: Cb[] = []
  let clock = 0
  const timers: ({ cb: () => void; at: number } | null)[] = []
  const errors: unknown[] = []
  const win: Record<string, unknown> = {
    requestAnimationFrame: (cb: Cb) => native.push(cb),
    cancelAnimationFrame: () => {},
    setTimeout: (cb: () => void, ms: number) => timers.push({ cb, at: clock + ms }),
    clearTimeout: (id: number) => {
      if (timers[id - 1]) timers[id - 1] = null
    },
    clearInterval: () => {},
    performance: { now: () => clock },
    setInterval: () => 0,
    addEventListener: () => {},
    reportError: (e: unknown) => errors.push(e),
    document: { getAnimations: () => [], querySelectorAll: () => [] },
    console: { log() {}, info() {}, warn() {}, error() {} },
    ...more,
  }
  win.window = win
  vm.runInNewContext(
    readFileSync(join(import.meta.dirname, '../../../packages/runtime/src/stub.js'), 'utf8'),
    win,
  )
  return {
    win,
    raf: win.requestAnimationFrame as (cb: Cb) => number,
    cancel: win.cancelAnimationFrame as (id: number) => void,
    stub: win.__canvasStub as { pause(): void; resume(): void; pace(hz: number): void },
    errors,
    /** What the browser does: run everything asked for so far with this frame time. */
    fire(t: number) {
      clock = t
      for (const [i, x] of timers.entries())
        if (x && x.at <= t) {
          timers[i] = null
          x.cb()
        }
      const now = native
      native = []
      for (const cb of now) cb(t)
    },
  }
}

test('a page that starts before it has a size stops, and starts again once it has one', () => {
  const did: string[] = []
  const p = page({
    innerWidth: 0,
    stop: () => did.push('stop'),
    location: { reload: () => did.push('reload') },
  })
  p.fire(10)
  p.fire(20)
  expect(did).toEqual(['stop'])
  expect(p.stub).toBeUndefined()
  p.win.innerWidth = 1440
  p.fire(30)
  p.fire(40)
  expect(did).toEqual(['stop', 'reload'])
})

test('a loop runs once for each frame time, however often the browser calls back', () => {
  const p = page()
  const seen: number[] = []
  const loop: Cb = (t) => {
    seen.push(t)
    p.raf(loop)
  }
  p.raf(loop)
  for (const t of [1, 1, 1, 2, 2, 3]) p.fire(t)
  expect(seen).toEqual([1, 2, 3])
})

test('callbacks keep their order, and one can cancel a later one', () => {
  const p = page()
  const seen: string[] = []
  p.raf(() => {
    seen.push('a')
    p.cancel(b)
  })
  const b = p.raf(() => seen.push('b'))
  p.raf(() => seen.push('c'))
  p.fire(1)
  expect(seen).toEqual(['a', 'c'])
})

test('an error in one callback is reported and the others still run', () => {
  const p = page()
  const seen: string[] = []
  p.raf(() => {
    throw new Error('broken')
  })
  p.raf(() => seen.push('after'))
  p.fire(1)
  expect(seen).toEqual(['after'])
  expect(p.errors.map(String)).toEqual(['Error: broken'])
})

test('nothing runs while paused, and the loop goes on after resume', () => {
  const p = page()
  const seen: number[] = []
  const loop: Cb = (t) => {
    seen.push(t)
    p.raf(loop)
  }
  p.raf(loop)
  p.fire(1)
  p.stub.pause()
  p.fire(2)
  p.fire(3)
  expect(seen).toEqual([1])
  p.stub.resume()
  p.fire(4)
  p.fire(5)
  expect(seen).toEqual([1, 4, 5])
})

test('a slowed page keeps to its rate, and goes back to full speed at once', () => {
  const p = page()
  const seen: number[] = []
  const loop: Cb = (t) => {
    seen.push(t)
    p.raf(loop)
  }
  p.fire(1000)
  p.raf(loop)
  p.stub.pace(10)
  for (let t = 1010; t <= 2000; t += 10) p.fire(t)
  expect(seen.length).toBeGreaterThanOrEqual(9)
  expect(seen.length).toBeLessThanOrEqual(11)
  p.stub.pace(0)
  seen.length = 0
  for (let t = 2010; t <= 2100; t += 10) p.fire(t)
  expect(seen).toHaveLength(10)
})

/** A page connected to the canvas, with a keyboard; `onKey` is the page's own handler. */
function keyboard(
  onKey: (e: { prevented: () => void; change: (to?: string) => void }) => void = () => {},
) {
  const on: Record<string, ((e: unknown) => void)[]> = {}
  const sent: Record<string, unknown>[] = []
  let changed: unknown[] = []
  const p = page({
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      on[type] = [...(on[type] ?? []), fn]
    },
    MutationObserver: class {
      observe() {
        changed = []
      }
      disconnect() {}
      takeRecords() {
        return changed
      }
    },
    document: { getAnimations: () => [], querySelectorAll: () => [], querySelector: () => null },
    location: { href: 'http://x/' },
    __canvasConfig: { appOrigin: 'app' },
  })
  const port = { postMessage: (m: Record<string, unknown>) => sent.push(m), onmessage: null }
  for (const fn of on.message ?? [])
    fn({ origin: 'app', data: { type: 'canvas:connect' }, ports: [port] })
  sent.length = 0
  let now = 0
  return {
    sent,
    tell: (data: unknown) =>
      (port.onmessage as unknown as (m: { data: unknown }) => void)({ data }),
    press(key: string, more: Record<string, unknown> = {}, after = 1) {
      now += after
      p.fire(now)
      const target = more.target ?? { closest: () => null }
      const e = { key, defaultPrevented: false, target, composedPath: () => [target], ...more }
      for (const fn of on.keydown ?? []) fn(e)
      if (!e.defaultPrevented)
        onKey({
          prevented: () => {
            e.defaultPrevented = true
          },
          change: (to = 'b') =>
            changed.push({
              type: 'attributes',
              attributeName: 'class',
              oldValue: 'a',
              target: { getAttribute: () => to },
            }),
        })
      p.fire(++now)
    },
  }
}

test('Esc reaches the canvas after the page, saying whether the page used it', () => {
  const plain = keyboard()
  plain.press('Escape')
  expect(plain.sent).toEqual([{ type: 'escape', used: false }])
  const menu = keyboard((e) => e.change())
  menu.press('Escape')
  expect(menu.sent).toEqual([{ type: 'escape', used: true }])
  const closed = keyboard((e) => e.change('a'))
  closed.press('Escape')
  expect(closed.sent).toEqual([{ type: 'escape', used: false }])
})

test('holding Esc says so once, on a page that blocks every key', () => {
  const k = keyboard((e) => e.prevented())
  k.press('Escape')
  for (let i = 0; i < 40; i++) k.press('Escape', { repeat: true }, 30)
  expect(k.sent).toEqual([
    { type: 'escape', used: true },
    { type: 'escape', held: true },
  ])
})

test('F asks for full screen, unless the page is taking text or uses F itself', () => {
  const k = keyboard()
  k.press('f')
  k.press('f', { ctrlKey: true })
  k.press('f', { target: { closest: () => ({}) } })
  k.press('Enter', { ctrlKey: true, altKey: true })
  expect(k.sent).toEqual([{ type: 'full-screen' }, { type: 'full-screen' }])
  const own = keyboard((e) => e.prevented())
  own.press('f')
  expect(own.sent).toEqual([])
})

test('a scroll position Chrome drops while resizing a moved page is put back; a real one is left', () => {
  const on: Record<string, ((e: unknown) => void)[]> = {}
  const document = { getAnimations: () => [], querySelectorAll: () => [] }
  const p = page({
    document,
    scrollY: 0,
    scrollTo: (o: { top: number }) => {
      p.win.scrollY = o.top
    },
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      on[type] = [...(on[type] ?? []), fn]
    },
  })
  const emit = (type: string) => {
    for (const fn of on[type] ?? []) fn({ target: document })
  }
  p.win.scrollY = 700
  emit('scroll')
  p.win.scrollY = 0
  emit('resize')
  expect(p.win.scrollY).toBe(700)
  // The reader goes to the top, then the page is resized.
  p.win.scrollY = 0
  emit('scroll')
  emit('resize')
  expect(p.win.scrollY).toBe(0)
})

test('full-screen keys are passed on only while full screen, and only when the page leaves them', () => {
  const k = keyboard()
  k.press('ArrowRight')
  expect(k.sent).toEqual([])
  k.tell({ type: 'presenting', on: true })
  k.press('ArrowRight')
  k.press('ArrowLeft', { altKey: true, preventDefault: () => {} })
  k.press('z')
  k.press('ArrowRight', { target: { closest: () => ({}) } })
  expect(k.sent.map((m) => m.key)).toEqual(['next', 'previous', 'width'])
  const own = keyboard((e) => e.prevented())
  own.tell({ type: 'presenting', on: true })
  own.press('ArrowRight')
  expect(own.sent).toEqual([])
})

test('the same place in a variant: section and share of it, else the share of the page', () => {
  /** A page of sections, scrolled to `top`. */
  const variant = (heights: number[], top: number) => {
    const sent: Record<string, unknown>[] = []
    const on: ((e: unknown) => void)[] = []
    const height = heights.reduce((a, b) => a + b, 0)
    const body = {
      children: heights.map((h, i) => ({
        getBoundingClientRect: () => ({
          top: heights.slice(0, i).reduce((a, b) => a + b, 0) - box.scrollTop,
          height: h,
        }),
      })),
    }
    const box = {
      scrollTop: top,
      scrollHeight: height,
      clientHeight: 500,
      contains: () => true,
      querySelector: () => null,
      scrollTo: (to: { top: number }) => {
        box.scrollTop = to.top
      },
    }
    const p = page({
      document: {
        getAnimations: () => [],
        querySelectorAll: () => [],
        body,
        scrollingElement: box,
      },
      location: { href: 'http://x/' },
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (type === 'message') on.push(fn)
      },
      __canvasConfig: { appOrigin: 'app' },
    })
    const port = { postMessage: (m: Record<string, unknown>) => sent.push(m), onmessage: null }
    for (const fn of on) fn({ origin: 'app', data: { type: 'canvas:connect' }, ports: [port] })
    const tell = port.onmessage as unknown as (m: { data: unknown }) => void
    return {
      box,
      where: () => {
        tell({ data: { type: 'where' } })
        return sent.at(-1)?.place
      },
      goTo: (place: unknown) => {
        tell({ data: { type: 'go-to', place } })
        p.fire(1)
        p.fire(2)
        expect(sent.at(-1)).toEqual({ type: 'placed' })
        return box.scrollTop
      },
    }
  }
  const from = variant([600, 1000, 800], 1100)
  expect(variant([400, 2000, 800], 0).goTo(from.where())).toBe(1400)
  // 1100 of 1900 px, in a page of other sections.
  expect(variant([1000, 1400], 0).goTo(from.where())).toBe(1100)
  from.box.scrollTop = 1900
  expect(variant([400, 2000, 800], 0).goTo(from.where())).toBe(2700)
  from.box.scrollTop = 0
  expect(variant([400, 2000, 800], 900).goTo(from.where())).toBe(0)
})

test('C asks for commenting only while full screen, and only when the page leaves it', () => {
  const k = keyboard()
  k.press('c')
  k.press('x')
  expect(k.sent.filter((m) => m.type === 'comment-key')).toEqual([])
  k.tell({ type: 'presenting', on: true })
  k.press('c')
  k.press('c', { repeat: true })
  k.press('c', { ctrlKey: true })
  k.press('c', { target: { closest: () => ({}) } })
  k.press('x')
  expect(k.sent.filter((m) => m.type === 'comment-key')).toEqual([{ type: 'comment-key' }])

  const own = keyboard((e) => e.prevented())
  own.tell({ type: 'presenting', on: true })
  own.press('c')
  own.press('x')
  expect(own.sent.filter((m) => m.type === 'comment-key')).toEqual([])
})

test('followed elements are reported when they move, and not while they stay', () => {
  const sent: Record<string, unknown>[] = []
  const on: ((e: unknown) => void)[] = []
  let y = 10
  const el = {
    isConnected: true,
    getBoundingClientRect: () => ({ left: 5, top: y, width: 40, height: 20 }),
  }
  const p = page({
    addEventListener: (type: string, fn: (e: unknown) => void) => type === 'message' && on.push(fn),
    IntersectionObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    document: {
      getAnimations: () => [],
      querySelectorAll: () => [],
      querySelector: (path: string) => (path === '.a' ? el : null),
    },
    location: { href: 'http://x/' },
    __canvasConfig: { appOrigin: 'app' },
  })
  const port = { postMessage: (m: Record<string, unknown>) => sent.push(m), onmessage: null }
  for (const fn of on) fn({ origin: 'app', data: { type: 'canvas:connect' }, ports: [port] })
  const tell = port.onmessage as unknown as (m: { data: unknown }) => void
  const boxes = () => sent.filter((m) => m.type === 'followed').map((m) => m.boxes)
  tell({ data: { type: 'follow', paths: ['.a', '.gone'] } })
  for (const t of [1, 2, 3]) p.fire(t)
  expect(boxes()).toEqual([{ '.a': { x: 5, y: 10, width: 40, height: 20 }, '.gone': null }])
  y = -30
  p.fire(4)
  p.fire(5)
  expect(boxes()).toHaveLength(2)
  expect(boxes()[1]).toMatchObject({ '.a': { y: -30 } })
  tell({ data: { type: 'follow', paths: [] } })
  y = 0
  p.fire(6)
  p.fire(7)
  expect(boxes()).toHaveLength(2)
})

/** A page with one `data-go` button, and a way to click it. */
function linked(onPage: (e: { defaultPrevented: boolean }) => void = () => {}) {
  const on: Record<string, ((e: unknown) => void)[]> = {}
  const sent: Record<string, unknown>[] = []
  const button = {
    getAttribute: (name: string) => (name === 'data-go' ? ' Dashboard ' : null),
    matches: (s: string) => s.includes('button') || s.startsWith('[data-go]'),
  }
  const p = page({
    addEventListener: (type: string, fn: (e: unknown) => void, capture?: unknown) => {
      const list = on[type] ?? []
      on[type] = capture === true ? [fn, ...list] : [...list, fn]
    },
    document: {
      getAnimations: () => [],
      querySelectorAll: (s: string) => (s === '[data-go]' ? [button] : []),
      querySelector: () => null,
    },
    location: { href: 'http://x/' },
    __canvasConfig: { appOrigin: 'app' },
  })
  const port = { postMessage: (m: Record<string, unknown>) => sent.push(m), onmessage: null }
  for (const fn of on.message ?? [])
    fn({ origin: 'app', data: { type: 'canvas:connect' }, ports: [port] })
  let now = 0
  return {
    sent: (type: string) => sent.filter((m) => m.type === type),
    tell: (data: unknown) =>
      (port.onmessage as unknown as (m: { data: unknown }) => void)({ data }),
    /** `stopped`: the page stops the click before it reaches the window. */
    click(more: Record<string, unknown> = {}, stopped = false) {
      const e = {
        isTrusted: true,
        defaultPrevented: false,
        composedPath: () => [button],
        preventDefault() {
          e.defaultPrevented = true
        },
        ...more,
      }
      const [first, ...rest] = on.click ?? []
      first?.(e)
      onPage(e)
      if (!stopped) for (const fn of rest) fn(e)
      p.fire(++now)
    },
  }
}

test('a link between screens goes once, only full screen, and after the page', () => {
  const l = linked()
  l.click()
  expect(l.sent('go')).toEqual([])
  l.tell({ type: 'presenting', on: true })
  expect(l.sent('links')).toEqual([{ type: 'links', to: ['Dashboard'] }])
  l.click()
  expect(l.sent('go')).toEqual([{ type: 'go', to: 'Dashboard' }])
  l.click({}, true)
  expect(l.sent('go')).toHaveLength(2)
  // The page's own script, and a click meant for a new tab.
  l.click({ isTrusted: false })
  l.click({ ctrlKey: true })
  l.tell({ type: 'presenting', on: false })
  l.click()
  expect(l.sent('go')).toHaveLength(2)

  const own = linked((e) => {
    e.defaultPrevented = true
  })
  own.tell({ type: 'presenting', on: true })
  own.click()
  own.click({}, true)
  expect(own.sent('go')).toEqual([])
})
