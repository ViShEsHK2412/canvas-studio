// Runs inside a live screen to copy it into a normal object (planning 17 C5): the DOM as it is now,
// the CSS that matches it, and every image and font it uses, so the copy never asks the dev server
// for anything. Wrapped by freeze.ts as `(<this function>)(opts)`; keep it plain browser JS.
;async (opts) => {
  try {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))])
  } catch {}
  await Promise.all([...document.images].map((i) => (i.complete ? 0 : i.decode().catch(() => 0))))

  const assets = {}
  const byUrl = new Map()
  const names = new Set()
  const left = []
  let total = 0

  const b64 = (buf) => {
    const bytes = new Uint8Array(buf)
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000)
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return btoa(s)
  }
  const nameFor = (u, type) => {
    const base = decodeURIComponent(u.pathname.split('/').pop() || 'file')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^[-.]+/, '')
      .slice(-60)
    const ext = /\.[a-z0-9]{1,5}$/i.test(base)
      ? ''
      : {
          'image/svg+xml': '.svg',
          'image/png': '.png',
          'image/jpeg': '.jpg',
          'image/webp': '.webp',
          'image/gif': '.gif',
          'font/woff2': '.woff2',
          'font/woff': '.woff',
        }[type] || ''
    let name = (base || 'file') + ext
    for (let n = 2; names.has(name.toLowerCase()); n++)
      name = name.replace(/(\.[^.]*)?$/, `-${n}$1`)
    names.add(name.toLowerCase())
    return name
  }

  /** The copy's path for a URL the page uses; '' when it can't be kept. */
  const asset = async (raw, base) => {
    const value = raw.trim()
    if (!value || /^(data|blob|about|javascript):/i.test(value) || value.startsWith('#'))
      return value
    // Already one of the copy's files (rules nested in an import are rewritten twice).
    if (assets[value.replace(/#.*$/, '')]) return value
    let u
    try {
      u = new URL(value, base)
    } catch {
      return value
    }
    if (!/^https?:$/.test(u.protocol)) return value
    const key = u.href.replace(/#.*$/, '')
    if (!byUrl.has(key))
      byUrl.set(
        key,
        (async () => {
          if (Object.keys(assets).length >= opts.maxAssets) throw new Error('too many files')
          const r = await fetch(key, { credentials: 'same-origin' })
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          const blob = await r.blob()
          if (blob.size > opts.maxAsset) throw new Error('too large')
          if (total + blob.size > opts.maxTotal) throw new Error('over the size limit')
          total += blob.size
          const path = `assets/${nameFor(u, blob.type)}`
          assets[path] = b64(await blob.arrayBuffer())
          return path
        })().catch((e) => {
          left.push(`${key} (${e.message})`)
          return ''
        }),
      )
    const path = await byUrl.get(key)
    return path ? path + u.hash : ''
  }

  const rewriteCss = async (text, base) => {
    const found = [...text.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)]
    const paths = await Promise.all(found.map((m) => asset(m[2], base)))
    let i = 0
    return text.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, () => {
      const p = paths[i++]
      return p ? `url("${p}")` : 'none'
    })
  }

  // States and pseudo-elements never match in querySelector; drop them to ask whether the rest does.
  const STATE =
    /::?(hover|focus(-visible|-within)?|active|visited|link|any-link|checked|disabled|enabled|indeterminate|default|invalid|valid|required|optional|read-only|read-write|placeholder-shown|autofill|target|open|popover-open|before|after|marker|selection|placeholder|backdrop|first-letter|first-line|file-selector-button|-webkit-[\w-]+|-moz-[\w-]+)(\([^)]*\))?/g
  const used = (sel) => {
    try {
      return sel.split(',').some((part) => {
        const s = part.replace(STATE, '').trim()
        return !s || !!document.querySelector(s)
      })
    } catch {
      return true
    }
  }
  const ruleText = async (rules, base) => {
    let out = ''
    for (const r of rules) {
      if (r instanceof CSSStyleRule) {
        if (used(r.selectorText)) out += `${r.cssText}\n`
      } else if (r instanceof CSSImportRule) {
        if (!r.styleSheet) continue
        let inner
        try {
          inner = await ruleText(r.styleSheet.cssRules, r.styleSheet.href || base)
        } catch {
          left.push(`${r.href} (cross-origin stylesheet)`)
          continue
        }
        const m = r.media.mediaText
        out += m && m !== 'all' ? `@media ${m} {\n${inner}}\n` : inner
      } else if (r.cssRules && !(r instanceof CSSKeyframesRule)) {
        // @media, @supports, @layer, @container: keep the group, prune inside it.
        const inner = await ruleText(r.cssRules, base)
        const layer = typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule
        if (inner || layer) out += `${r.cssText.slice(0, r.cssText.indexOf('{'))}{\n${inner}}\n`
      } else out += `${r.cssText}\n`
    }
    if (out) out = await rewriteCss(out, base)
    return out
  }

  const sheets = [...document.styleSheets, ...(document.adoptedStyleSheets || [])]
  let css = ''
  for (const sheet of sheets) {
    const node = sheet.ownerNode
    if (sheet.disabled || (node && node.dataset && 'canvasInspector' in node.dataset)) continue
    let rules
    try {
      rules = sheet.cssRules
    } catch {
      left.push(`${sheet.href} (cross-origin stylesheet)`)
      continue
    }
    const text = await ruleText(rules, sheet.href || location.href)
    const m = sheet.media && sheet.media.mediaText
    css += m && m !== 'all' ? `@media ${m} {\n${text}}\n` : text
  }

  // The DOM as it is now: clone it, then carry over what the clone can't see (form state, canvases).
  const root = document.documentElement
  const copy = root.cloneNode(true)
  const was = [root, ...root.querySelectorAll('*')]
  const now = [copy, ...copy.querySelectorAll('*')]
  const jobs = []
  for (let i = 0; i < now.length; i++) {
    const a = was[i]
    const b = now[i]
    const tag = b.localName
    for (const attr of [...b.attributes]) if (/^on/i.test(attr.name)) b.removeAttribute(attr.name)
    if (tag === 'input') {
      if (a.type === 'checkbox' || a.type === 'radio') b.toggleAttribute('checked', a.checked)
      else if (a.type !== 'password' && a.type !== 'file') b.setAttribute('value', a.value)
      if (a.type === 'image' && a.src)
        jobs.push(asset(a.src, location.href).then((p) => b.setAttribute('src', p)))
    } else if (tag === 'textarea') b.textContent = a.value
    else if (tag === 'option') b.toggleAttribute('selected', a.selected)
    else if (tag === 'canvas') {
      try {
        const img = document.createElement('img')
        img.src = a.toDataURL()
        img.width = a.width
        img.height = a.height
        for (const k of ['class', 'style', 'id'])
          if (a.hasAttribute(k)) img.setAttribute(k, a.getAttribute(k))
        b.replaceWith(img)
      } catch {}
    } else if (tag === 'img') {
      b.removeAttribute('srcset')
      b.removeAttribute('sizes')
      b.removeAttribute('loading')
      const src = a.currentSrc || a.src
      if (src) jobs.push(asset(src, location.href).then((p) => b.setAttribute('src', p)))
    } else if (tag === 'video') {
      b.removeAttribute('src')
      b.removeAttribute('autoplay')
      for (const s of b.querySelectorAll('source')) s.remove()
      if (a.poster)
        jobs.push(asset(a.poster, location.href).then((p) => b.setAttribute('poster', p)))
    } else if (tag === 'iframe' || tag === 'audio' || tag === 'embed' || tag === 'object') {
      b.removeAttribute('src')
      b.removeAttribute('data')
      b.removeAttribute('srcdoc')
    } else if (tag === 'image' || tag === 'use') {
      const href = b.getAttribute('href') || b.getAttribute('xlink:href')
      if (href && !href.startsWith('#'))
        jobs.push(
          asset(href, location.href).then((p) => {
            b.removeAttribute('xlink:href')
            b.setAttribute('href', p)
          }),
        )
    }
    const style = b.getAttribute('style')
    if (style && style.includes('url('))
      jobs.push(rewriteCss(style, location.href).then((s) => b.setAttribute('style', s)))
  }
  await Promise.all(jobs)
  for (const el of copy.querySelectorAll(
    'script, noscript, style, link, base, meta[http-equiv], source[srcset], picture > source',
  ))
    el.remove()
  copy.removeAttribute('data-canvas-picking')

  let head = copy.querySelector('head')
  if (!head) {
    head = document.createElement('head')
    copy.prepend(head)
  }
  if (!head.querySelector('meta[charset]'))
    head.insertAdjacentHTML('afterbegin', '<meta charset="utf-8">')
  head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="styles.css">')

  return { html: `<!doctype html>\n${copy.outerHTML}\n`, css, assets, left }
}
