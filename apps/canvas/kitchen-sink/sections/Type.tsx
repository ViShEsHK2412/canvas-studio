import { design, jobs } from '../design.ts'
import { Section, useComputed } from '../kit.tsx'

const SAMPLES: Record<string, string> = {
  'text-title': 'Keep your changes to styles.css?',
  'text-body': 'Interacting with Pricing card variants · Esc to leave',
  'text-label': 'Spacing',
  'text-xs': '4 rules hidden · also styles 4 others',
  'text-code': 'font-size: clamp(32px, 4vw, 48px);',
  'text-tag': 'section.hero › h1.title  320 × 48',
}

function Row({ name }: { name: string }) {
  const [ref, info] = useComputed((el) => {
    const c = getComputedStyle(el)
    const family = c.fontFamily.split(',')[0]?.replace(/"/g, '').trim() ?? ''
    // An empty family or size (not laid out yet) is a FontFaceSet syntax error, not "not loaded".
    let loaded = true
    if (family && c.fontSize) {
      try {
        loaded = document.fonts.check(`${c.fontWeight} ${c.fontSize} "${family}"`)
      } catch {
        loaded = true
      }
    }
    return `${family}${loaded ? '' : ' (NOT LOADED, fallback)'} · ${c.fontSize} · ${c.fontWeight} · ${c.lineHeight}`
  })
  return (
    <div className="ks-type-row">
      <span className="ks-meta">{name}</span>
      <span ref={ref as React.Ref<HTMLSpanElement>} style={{ font: `var(--${name})` }}>
        {SAMPLES[name] ?? name}
      </span>
      <span className="ks-meta num">{info ?? '…'}</span>
      <span className="ks-meta">{jobs[name]}</span>
    </div>
  )
}

export function Type() {
  return (
    <Section id="type" title="2 · Type">
      {Object.keys(design.typography).map((n) => (
        <Row key={n} name={n} />
      ))}
      <h3 className="ks-h3">Wrapping</h3>
      <div className="ks-wrap">
        <p style={{ font: 'var(--text-title)', textWrap: 'balance' }}>
          Claude changed styles.css while you were typing in the CSS popup for the pricing card
        </p>
        <p
          style={{
            font: 'var(--text-body)',
            color: 'var(--content-secondary)',
            textWrap: 'pretty',
          }}
        >
          Your edit to font-size is kept. Use theirs replaces it with Claude's version; Keep mine
          saves yours on top, deliberately; Compare shows both side by side so you can take lines
          from each.
        </p>
      </div>
      <h3 className="ks-h3">Numbers in a column</h3>
      <div className="ks-nums num" style={{ font: 'var(--text-tag)' }}>
        <span>320 × 48</span>
        <span>1440 × 900</span>
        <span>88 × 1111</span>
        <span>100%</span>
        <span>25%</span>
      </div>
    </Section>
  )
}
