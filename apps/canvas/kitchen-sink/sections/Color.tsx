import { hexOf } from '@canvas/ui'
import { CircleAlert, Info, TriangleAlert } from 'lucide-react'
import { design, jobs, primitives, usedPrimitives } from '../design.ts'
import { Cell, Contrast, Section, useComputed } from '../kit.tsx'

const SURFACES = ['surface-canvas', 'surface', 'surface-raised', 'fill-control'] as const
const TEXT: { role: string; sample: string; on: readonly string[] }[] = [
  { role: 'content-primary', sample: 'Interacting with Pricing card', on: SURFACES },
  { role: 'content-secondary', sample: 'Ask Claude Code to make something', on: SURFACES },
  { role: 'content-tertiary', sample: 'styles.css:14 · .hero h1.title', on: SURFACES },
  { role: 'content-disabled', sample: 'Only this one (no rule to override)', on: SURFACES },
  {
    role: 'accent',
    sample: 'Picked: h1.title',
    on: ['surface-canvas', 'surface', 'surface-raised'],
  },
  { role: 'danger', sample: 'Could not save styles.css', on: ['surface', 'surface-raised'] },
  { role: 'success', sample: 'Saved', on: ['surface', 'surface-raised'] },
  { role: 'warning', sample: 'Claude changed this file', on: ['surface', 'surface-raised'] },
]

function Swatch({ name }: { name: string }) {
  const [ref, hex] = useComputed((el) => hexOf(getComputedStyle(el).backgroundColor))
  const unused = !usedPrimitives.has(name)
  return (
    <div className="ks-swatch" data-unused={unused || undefined}>
      <span
        ref={ref as React.Ref<HTMLSpanElement>}
        className="ks-chip"
        style={{ background: `var(--${name})` }}
      />
      <span className="ks-meta">{name}</span>
      <span className="ks-meta num">{hex ?? '…'}</span>
      {unused ? <span className="ks-meta">unused</span> : null}
    </div>
  )
}

export function Color() {
  return (
    <Section id="color" title="1 · Colour, by job">
      <h3 className="ks-h3">Text on every surface it's allowed on</h3>
      <div className="ks-table-wrap">
        <table className="ks-table">
          <caption className="visually-hidden">
            Text roles on surfaces, with measured contrast
          </caption>
          <thead>
            <tr>
              <th scope="col">role</th>
              {SURFACES.map((s) => (
                <th key={s} scope="col">
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {TEXT.map((t) => (
              <tr key={t.role}>
                <th scope="row" title={jobs[t.role]}>
                  {t.role}
                </th>
                {SURFACES.map((s) => (
                  <td key={s} style={{ background: `var(--${s})`, color: `var(--${t.role})` }}>
                    {t.on.includes(s) ? (
                      <Contrast>{t.sample}</Contrast>
                    ) : (
                      <span className="ks-na">not used here</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row" title={jobs['content-on-accent']}>
                content-on-accent
              </th>
              <td style={{ background: 'var(--accent-solid)', color: 'var(--content-on-accent)' }}>
                <Contrast>h1.title 320 × 48</Contrast>
              </td>
              <td colSpan={3}>
                <span className="ks-na">only on accent-solid</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3 className="ks-h3">Surfaces, nested as in the product</h3>
      <div className="ks-nest" style={{ background: 'var(--surface-canvas)' }}>
        <span className="ks-meta">surface-canvas · the canvas</span>
        <div
          className="ks-nest"
          style={{ background: 'var(--surface)', boxShadow: 'var(--shadow-panel)' }}
        >
          <span className="ks-meta">surface · CSS popup</span>
          <div
            className="ks-nest"
            style={{ background: 'var(--surface-raised)', boxShadow: 'var(--shadow-popover)' }}
          >
            <span className="ks-meta">surface-raised · a menu over the popup</span>
            <div className="ks-nest" style={{ background: 'var(--fill-control)' }}>
              <span className="ks-meta">fill-control · a control in the menu</span>
            </div>
          </div>
        </div>
      </div>

      <h3 className="ks-h3">Edges on each surface</h3>
      <div className="ks-grid">
        {SURFACES.slice(0, 3).map((s) => (
          <Cell key={s} name={s}>
            <div className="ks-edges" style={{ background: `var(--${s})` }}>
              <span style={{ borderBottom: '1px solid var(--border)' }}>
                border · between sections
              </span>
              <span style={{ boxShadow: 'inset 0 0 0 1px var(--border-strong)' }}>
                border-strong · input outline
              </span>
              <span style={{ boxShadow: 'var(--shadow-ring)' }}>ring · raised edge</span>
              <span style={{ outline: '2px solid var(--focus)', outlineOffset: 2 }}>
                focus · keyboard
              </span>
            </div>
          </Cell>
        ))}
      </div>

      <h3 className="ks-h3">Accent and status, as the product uses them</h3>
      <div className="ks-grid">
        <Cell name="accent · picked element">
          <div className="ks-pick" style={{ outline: '1px solid var(--accent)' }}>
            Pro plan
          </div>
        </Cell>
        <Cell name="accent-faint · hover while picking">
          <div className="ks-pick" style={{ outline: '1px dashed var(--accent-faint)' }}>
            Pro plan
          </div>
        </Cell>
        <Cell name="danger / warning / success">
          <div className="ks-stack">
            <span className="ks-status" style={{ color: 'var(--danger)' }}>
              <CircleAlert size={14} aria-hidden /> Could not save styles.css
            </span>
            <span className="ks-status" style={{ color: 'var(--warning)' }}>
              <TriangleAlert size={14} aria-hidden /> Claude changed this file
            </span>
            <span className="ks-status" style={{ color: 'var(--success)' }}>
              <Info size={14} aria-hidden /> Saved
            </span>
          </div>
        </Cell>
        <Cell name="box-margin / box-padding / box-gap">
          <div className="ks-bands">
            <span style={{ background: 'var(--box-margin)' }}>margin 16</span>
            <span style={{ background: 'var(--box-padding)' }}>padding 12</span>
            <span style={{ background: 'var(--box-gap)' }}>gap 8</span>
          </div>
        </Cell>
        <Cell name="code-*">
          <code className="ks-code">
            <span style={{ color: 'var(--code-property)' }}>padding</span>
            <span style={{ color: 'var(--code-punctuation)' }}>: </span>
            <span style={{ color: 'var(--code-token)' }}>var(--space-12)</span>
            <span style={{ color: 'var(--code-value)' }}> 20px</span>
            <span style={{ color: 'var(--code-punctuation)' }}>;</span>
          </code>
        </Cell>
      </div>

      <h3 className="ks-h3">Scales</h3>
      <div className="ks-strip">
        {primitives.map((p) => (
          <Swatch key={p} name={p} />
        ))}
      </div>
      <p className="ks-note">
        {Object.keys(design.colors).length} colour tokens in DESIGN.md · steps no role uses are
        marked "unused".
      </p>
    </Section>
  )
}
