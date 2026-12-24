import { describe, expect, it } from 'vitest'
import { pageText } from './page-text.ts'

describe('pageText', () => {
  it('keeps visible words and labels, drops code', () => {
    const html = `<!doctype html><html><head><title>Pricing</title><style>.a{color:red}</style></head>
      <body><!-- note --><h1>Pro&nbsp;plan</h1><button aria-label="Close dialog"><svg><text>x</text></svg></button>
      <input placeholder='name@example.com'><script>const s = "secret"</script><p>Tom &amp; Jerry &#8217;s</p></body></html>`
    const t = pageText(html)
    expect(t).toContain('Pricing')
    expect(t).toContain('Pro plan')
    expect(t).toContain('Tom & Jerry ’s')
    expect(t).toContain('Close dialog')
    expect(t).toContain('name@example.com')
    expect(t).not.toContain('secret')
    expect(t).not.toContain('color')
    expect(t).not.toContain('note')
  })

  it('caps long pages', () => {
    expect(pageText(`<p>${'word '.repeat(2000)}</p>`).length).toBe(4000)
  })
})
