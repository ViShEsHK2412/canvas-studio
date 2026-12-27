// Runs inside an object's page: is each thing the brief names there, and can the user see it?
// Wrapped by brief.ts as `(<this function>)(checks)`; keep it plain browser JS.
;(checks) => {
  const norm = (s) =>
    (s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()
  const ROLES = {
    // A link styled as a button ("Start free trial" going to a signup page) is a button to the user.
    button:
      'button, [role=button], input[type=button], input[type=submit], input[type=reset], summary, a[href]',
    link: 'a[href], [role=link]',
    field:
      'input:not([type=button], [type=submit], [type=reset], [type=checkbox], [type=radio], [type=hidden]), textarea, select, [contenteditable=true], [role=textbox], [role=searchbox], [role=combobox], [role=spinbutton]',
    checkbox: 'input[type=checkbox], [role=checkbox]',
    switch: '[role=switch], input[type=checkbox]',
    tab: '[role=tab]',
    heading: 'h1, h2, h3, h4, h5, h6, [role=heading]',
  }
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    return el.checkVisibility({ visibilityProperty: true }) && r.width > 0 && r.height > 0
  }
  /** Everything a control could be called by: wider than the spec, so a fine control never fails. */
  const names = (el) => [
    ...(el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent),
    el.getAttribute('aria-label'),
    ...[...(el.labels ?? [])].map((l) => l.textContent),
    el.textContent,
    el.title,
    el.placeholder,
    /^(button|submit|reset)$/.test(el.type) ? el.value : '',
    ...[...el.querySelectorAll('img[alt], [aria-label]')].map(
      (x) => x.getAttribute('alt') ?? x.getAttribute('aria-label'),
    ),
  ]
  const attrs = [...document.querySelectorAll('[aria-label], [placeholder], [alt], input')].map(
    (el) => ({
      el,
      text: [el.getAttribute('aria-label'), el.placeholder, el.alt, el.value].map(norm),
    }),
  )
  // biome-ignore lint/performance/useDomNodeTextContent: only innerText leaves out what is hidden
  const shown = norm(document.body.innerText)
  const copy = document.body.cloneNode(true)
  for (const x of copy.querySelectorAll('script, style, template, noscript')) x.remove()
  const all = norm(copy.textContent)

  return checks.map(({ label, role }) => {
    const want = norm(label)
    const inAttrs = attrs.filter((a) => a.text.some((t) => t.includes(want)))
    const onPage = shown.includes(want) || inAttrs.some((a) => visible(a.el))
    if (!role) {
      if (onPage) return 'ok'
      return all.includes(want) || inAttrs.length ? 'hidden' : 'missing'
    }
    const found = [...document.querySelectorAll(ROLES[role])].filter((el) =>
      names(el).some((n) => norm(n).includes(want)),
    )
    // A styled switch or checkbox often hides its input: its label is what the user sees.
    if (found.some((el) => visible(el) || [...(el.labels ?? [])].some(visible))) return 'ok'
    if (found.length) return 'hidden'
    return onPage ? 'not_control' : 'missing'
  })
}
