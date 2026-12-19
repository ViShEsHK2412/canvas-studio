// Runs inside an object's page before it is measured: the content real use brings (planning 19 step
// 11). Data grows a lot, labels as much as a translation makes them. Wrapped by stress.ts as
// `(<this function>)(kind)`; keep it plain browser JS.
;(kind) => {
  const shown = (el) =>
    el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1
  if (kind === 'items') {
    // A run of three or more siblings of one kind is a list: show twice as many, at most 24 more.
    for (const list of [...document.body.querySelectorAll('*')]) {
      if (list instanceof SVGElement || !shown(list) || list.closest('[data-stress]')) continue
      const kids = [...list.children]
      const [first] = kids
      if (kids.length < 3 || !first) continue
      const alike = (k) => k.tagName === first.tagName && k.classList[0] === first.classList[0]
      if (!kids.every(alike) || /^(?:BR|OPTION|COL|TH|TD|PATH|SPAN|I|B)$/.test(first.tagName))
        continue
      if (list.closest('nav, [role=tablist], [role=radiogroup], [role=toolbar]')) continue
      for (const k of kids.slice(0, 24)) {
        const c = k.cloneNode(true)
        c.setAttribute('data-stress', '')
        c.removeAttribute('id')
        list.append(c)
      }
    }
    return
  }
  const LABEL =
    'button, a, label, th, nav, summary, legend, h1, h2, h3, h4, [role=button], [role=tab], [role=menuitem], [class*=badge], [class*=tag]'
  const MORE = ' including the Wiśniewska-Kowalczyk account and everything it was shared with since'
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const nodes = []
  while (texts.nextNode()) nodes.push(texts.currentNode)
  let n = 0
  for (const t of nodes) {
    const el = t.parentElement
    const s = t.data.trim()
    if (!el || el.closest('svg, script, style, code, pre, textarea') || !shown(el)) continue
    // An icon, a number or one letter doesn't grow into a sentence.
    if ((s.match(/\p{L}/gu) ?? []).length < 3) continue
    // Long copy is already long; a label grows by a third, as it does in German.
    if (s.length > 80) continue
    const want = Math.ceil(s.length * (el.closest(LABEL) ? 1.35 : 2.5))
    const grown = (s + MORE).slice(0, want).trim()
    // Every fourth value is one long word: an email address, a file name, a link.
    // A count or a short caption never becomes one.
    const word = !el.closest(LABEL) && s.length >= 8 && !/\d/.test(s) && n++ % 4 === 3
    t.data = t.data.replace(s, word ? 'bartholomew.fitzgerald@northwind-holdings.example' : grown)
  }
}
