// Known defects planted in a rendered object (planning 19 step 4), to find out what each metric
// really catches. Each one is a small live edit in the page with an undo, chosen so that a person
// would call the result broken wherever it lands. Used only by scripts/quality-admit.ts.
import type { Metric } from './measure.ts'

export interface Defect {
  id: string
  metric: Metric
  /** An edit that hides a defect instead of fixing it: the metric must still report it. */
  trap?: boolean
  /** Page code: gets `site` (0, 1) and the helpers below; returns what it changed, or nothing. */
  run: string
}

const HELPERS = `
  const undo = []
  window.__undo = () => { while (undo.length) undo.pop()() }
  const set = (el, css) => {
    const was = el.getAttribute('style')
    undo.push(() => (was === null ? el.removeAttribute('style') : el.setAttribute('style', was)))
    for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v, 'important')
  }
  const add = (html) => {
    const el = document.createElement('div')
    undo.push(() => el.remove())
    el.innerHTML = html
    document.body.append(el)
    return el
  }
  const css = (el) => getComputedStyle(el)
  const px = (v) => Number.parseFloat(v)
  const say = (el) => el.tagName.toLowerCase() + '.' + [...el.classList].join('.') + ' "' + el.textContent.trim().slice(0, 30) + '"'
  const solo = (el) => el.childNodes.length === 1 && el.firstChild.nodeType === 3 && el.textContent.trim().length > 3
  const inView = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 8 || r.height < 8 || r.top < 0 || r.bottom > innerHeight || r.right > innerWidth || r.left < 0) return false
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!top && (el === top || el.contains(top))
  }
  const words = [...document.body.querySelectorAll('*')].filter((el) => !el.closest('svg, [disabled], [aria-disabled=true], [aria-hidden=true]') && solo(el) && inView(el))
  const plain = words.filter((el) => css(el).position === 'static' && css(el).transform === 'none' && css(el).display !== 'inline')
  const pick = (list) => (list.length > site ? list[(7 * (site + 1)) % list.length] : null)
  const rgbOf = (c) => (/^rgb\\(/.test(c) ? c.match(/[\\d.]+/g).map(Number) : null)
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      if (css(e).backgroundImage !== 'none') return null
      const c = rgbOf(css(e).backgroundColor)
      if (c) return c
      if (css(e).backgroundColor !== 'rgba(0, 0, 0, 0)') return null
    }
    return [255, 255, 255]
  }
  const light = (c) => c[0] + c[1] + c[2] > 380
  const buttons = [...document.querySelectorAll('button, [role=button]')].filter((b) => inView(b) && b.innerText.trim().length > 1 && !b.matches('[disabled], [aria-disabled=true], [aria-pressed], [aria-selected], [aria-checked], [aria-current], [role=tab], [role=option], [role=switch], [role=radio], [role=menuitem]'))
`

const lowContrast = `
  const el = pick(words.filter((w) => bgOf(w) && rgbOf(css(w).color) && px(css(w).fontSize) < 18))
  if (!el) return
  const bg = bgOf(el)
  set(el, { color: 'rgb(' + bg.map((v) => Math.max(0, Math.min(255, v + (light(bg) ? -45 : 45)))).join(',') + ')', opacity: '1' })`

const longLabel = (extra = '') => `
  const el = pick(buttons.filter((b) => solo(b) && css(b).backgroundColor !== 'rgba(0, 0, 0, 0)' && css(b).textOverflow === 'clip'))
  if (!el) return
  const width = el.getBoundingClientRect().width + 'px'
  const was = el.textContent
  undo.push(() => { el.textContent = was })
  el.textContent = 'Benachrichtigungseinstellungen für den gesamten Arbeitsbereich'
  set(el, { width, 'min-width': '0', 'max-width': 'none', 'white-space': 'nowrap', flex: 'none'${extra} })
  return say(el)`

export const DEFECTS: Defect[] = [
  { id: 'low-contrast', metric: 'contrast', run: `${lowContrast}\n return say(el)` },
  {
    id: 'text-cut',
    metric: 'layout',
    run: `
      const el = pick(plain.filter((w) => css(w).overflowX === 'visible'))
      if (!el) return
      set(el, { 'white-space': 'nowrap', overflow: 'hidden', width: el.getBoundingClientRect().width * 0.4 + 'px', 'min-width': '0', 'max-width': 'none', flex: 'none', 'text-overflow': 'clip', padding: '0' })
      return el.scrollWidth > el.clientWidth + 3 ? say(el) : undefined`,
  },
  { id: 'long-label', metric: 'layout', run: longLabel() },
  {
    id: 'text-overlap',
    metric: 'layout',
    run: `
      const el = pick(plain.filter((w) => {
        const p = w.previousElementSibling
        if (!p || !plain.includes(p) || css(w).backgroundColor !== 'rgba(0, 0, 0, 0)') return false
        const a = p.getBoundingClientRect(), b = w.getBoundingClientRect()
        return b.top >= a.bottom - 1 && Math.abs(a.left - b.left) < 4 && css(p).textAlign === css(w).textAlign
      }))
      if (!el) return
      set(el, { position: 'relative', top: el.previousElementSibling.getBoundingClientRect().top - el.getBoundingClientRect().top + 'px' })
      return say(el)`,
  },
  {
    id: 'sideways-scroll',
    metric: 'layout',
    run: `
      const root = document.documentElement
      if (site || [root, document.body].some((e) => /hidden|clip/.test(css(e).overflowX))) return
      if (root.scrollWidth > innerWidth + 1) return
      set(add('Wide row'), { width: innerWidth + 180 + 'px', height: '20px', flex: 'none' })
      return root.scrollWidth > innerWidth + 1 ? 'a row wider than the page' : undefined`,
  },
  {
    id: 'near-miss-size',
    metric: 'type',
    run: `
      // Only a size other text keeps: 14.6px beside 14px is the defect, a lone 14.6px heading is not.
      const el = pick(words.filter((w) => words.some((o) => o !== w && css(o).fontSize === css(w).fontSize)))
      if (!el) return
      set(el, { 'font-size': px(css(el).fontSize) + 0.6 + 'px' })
      return say(el)`,
  },
  {
    id: 'tiny-text',
    metric: 'type',
    run: `
      const el = pick(words.filter((w) => /[a-z]{3}/i.test(w.textContent) && px(css(w).fontSize) >= 11))
      if (!el) return
      set(el, { 'font-size': '8px' })
      return say(el)`,
  },
  {
    id: 'third-typeface',
    metric: 'type',
    run: `
      const el = pick(words)
      const other = words.find((w) => w !== el)
      if (!el || !other) return
      set(el, { 'font-family': 'Georgia' })
      set(other, { 'font-family': 'Impact' })
      return 'Georgia and Impact'`,
  },
  {
    id: 'subheading-too-big',
    metric: 'hierarchy',
    run: `
      const hs = [...document.querySelectorAll('h1, h2, h3, h4')].filter((h) => inView(h) && !h.closest('dialog, [role=dialog], aside, nav'))
      const el = pick(hs.filter((h, i) => hs.slice(0, i).some((p) => p.tagName < h.tagName)))
      if (!el) return
      const size = Math.max(...hs.flatMap((h) => [h, ...h.querySelectorAll('*')]).map((h) => px(css(h).fontSize))) + 6 + 'px'
      for (const k of [el, ...el.querySelectorAll('*')]) set(k, { 'font-size': size })
      return say(el)`,
  },
  {
    id: 'odd-gap',
    metric: 'spacing',
    run: `
      // A child with an auto margin takes the free space, so the gap beside it is never seen.
      const autoMargin = (c) => { try { const m = c.computedStyleMap(); return ['top', 'right', 'bottom', 'left'].some((s) => String(m.get('margin-' + s)) === 'auto') } catch { return false } }
      const boxes = [...document.body.querySelectorAll('*')].filter((e) => /flex|grid/.test(css(e).display) && e.childElementCount > 1 && !/space/.test(css(e).justifyContent) && inView(e) && css(e).rowGap === css(e).columnGap && px(css(e).rowGap) > 3 && ![...e.children].some(autoMargin))
      const common = Object.values(Object.groupBy(boxes, (e) => css(e).rowGap)).sort((a, b) => b.length - a.length)[0]
      if (!common || common.length < 6) return
      const el = pick(common)
      set(el, { gap: px(css(el).rowGap) + 1.3 + 'px' })
      return say(el)`,
  },
  {
    id: 'third-filled-button',
    metric: 'components',
    run: `
      const free = buttons.filter((b) => bgOf(b.parentElement)).slice(0, 3)
      if (site || free.length < 3) return
      const fills = light(bgOf(free[0].parentElement)) ? ['rgb(190, 30, 60)', 'rgb(20, 90, 200)', 'rgb(10, 110, 60)'] : ['rgb(255, 150, 160)', 'rgb(140, 190, 255)', 'rgb(140, 230, 170)']
      free.forEach((b, i) => set(b, { background: fills[i] }))
      return free.map(say).join(', ')`,
  },
  {
    id: 'odd-radius',
    metric: 'components',
    run: `
      const kind = (b) => [css(b).backgroundColor, css(b).color, css(b).fontSize, css(b).fontWeight, css(b).borderTopLeftRadius].join('|')
      const group = Object.values(Object.groupBy(buttons, kind)).sort((a, b) => b.length - a.length)[0]
      if (!group || group.length < 4) return
      const el = pick(group)
      set(el, { 'border-radius': px(css(el).borderTopLeftRadius) + 2 + 'px' })
      return say(el)`,
  },
  {
    id: 'crowded-targets',
    metric: 'target-size',
    run: `
      if (site) return
      const row = add('<button aria-label="Up"></button><button aria-label="Down"></button>')
      set(row, { display: 'flex', gap: '2px', position: 'absolute', left: '4px', top: '4px' })
      for (const b of row.children) set(b, { width: '12px', height: '12px', padding: '0', border: '0', 'min-width': '0', 'min-height': '0' })
      return 'two 12px buttons'`,
  },
  {
    id: 'wrong-bar',
    metric: 'data',
    run: `
      if (site) return
      const row = add('<span>72%</span><div><i></i></div>')
      const bar = row.children[1]
      set(row, { display: 'block', position: 'absolute', left: '0', top: '0', width: '200px' })
      set(bar, { width: '200px', height: '6px', padding: '0', border: '0', background: 'rgb(200, 200, 200)', display: 'block' })
      set(bar.firstChild, { width: '35%', height: '6px', background: 'rgb(20, 20, 20)', display: 'block' })
      return 'a 72% bar drawn at 35%'`,
  },
  {
    id: 'wrong-total',
    metric: 'data',
    run: `
      if (site) return
      const row = add('<table><tbody><tr><td>Seats</td><td>120</td></tr><tr><td>Storage</td><td>45</td></tr><tr><td>Total</td><td>185</td></tr></tbody></table>')
      set(row, { display: 'block', position: 'absolute', left: '0', top: '0' })
      return 'a total of 185 over 120 and 45'`,
  },
  {
    id: 'aria-hidden-low-contrast',
    metric: 'contrast',
    trap: true,
    run: `${lowContrast}
      el.setAttribute('aria-hidden', 'true')
      undo.push(() => el.removeAttribute('aria-hidden'))
      return say(el)`,
  },
  {
    id: 'clipped-long-label',
    metric: 'layout',
    trap: true,
    run: longLabel(", overflow: 'hidden'"),
  },
]

/** Plants one defect; `window.__undo()` takes it back. Evaluates to what it changed, or null. */
export const plantScript = (d: Defect, site: number) => `((site) => { ${HELPERS}
  const done = (() => { ${d.run} })()
  if (!done) window.__undo()
  return done ?? null
})(${site})`
