// Shared by the app benchmarks (bench-scale.mjs, bench-heavy.mjs).

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Never hang: a step that takes longer than `ms` fails with its name. */
/** "a=b c" as Chromium switches: --a=b --c. */
export const switchArgs = (s) =>
  s
    .split(' ')
    .filter(Boolean)
    .map((x) => `--${x}`)

export const limit = (name, p, ms = 90_000) => {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} timed out after ${ms / 1000} s`)), ms)
  })
  // Cleared, or the timer would keep a finished bench running until it ends.
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

// Pan then zoom with wheel events in the app page; frame times from its own rAF (check-app.mjs fps).
export const motion = () =>
  new Promise((done) => {
    const st = document.querySelector('.stage')
    const b = st.getBoundingClientRect()
    const frames = []
    const loaf = []
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        loaf.push({
          d: Math.round(e.duration),
          block: Math.round(e.blockingDuration),
          scripts: e.scripts
            ?.slice(0, 2)
            .map(
              (s) =>
                `${s.invoker} ${s.sourceFunctionName}@${s.sourceURL?.split('/').pop()}:${Math.round(s.duration)}`,
            ),
        })
    }).observe({ type: 'long-animation-frame' })
    let last = performance.now()
    let on = true
    const loop = (t) => {
      frames.push(t - last)
      last = t
      if (on) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
    const fire = (o) =>
      st.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: b.width / 2,
          clientY: b.height / 2,
          ...o,
        }),
      )
    const run = async (kind) => {
      frames.length = 0
      const t0 = performance.now()
      while (performance.now() - t0 < 2000) {
        const k = Math.floor((performance.now() - t0) / 500) % 2 ? -1 : 1
        fire(
          kind === 'zoom' ? { deltaY: 8 * k, ctrlKey: true } : { deltaX: 30 * k, deltaY: 10 * k },
        )
        await new Promise((r) => requestAnimationFrame(r))
      }
      const f = frames.slice(2).sort((x, y) => x - y)
      const avg = f.reduce((a, x) => a + x, 0) / f.length
      return {
        vis: document.visibilityState,
        loaf: loaf
          .splice(0)
          .filter((x) => x.d > 100)
          .slice(0, 4),
        focus: document.hasFocus(),
        worst: f.slice(-3).map(Math.round),
        fps: Math.round(1000 / avg),
        p95: Math.round(f[Math.floor(f.length * 0.95)] * 10) / 10,
        slow: f.filter((x) => x > 33).length,
      }
    }
    ;(async () => {
      const pan = await run('pan')
      await new Promise((r) => setTimeout(r, 400))
      const zoom = await run('zoom')
      on = false
      done({ pan, zoom })
    })()
  })

/** How many frames a second the window shows now. ~1 means covered or the display is asleep. */
export const presenting = async (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let n = 0
        const t0 = performance.now()
        const loop = () => {
          if (performance.now() - t0 >= 500) return done(n * 2)
          n++
          requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
      }),
  )
