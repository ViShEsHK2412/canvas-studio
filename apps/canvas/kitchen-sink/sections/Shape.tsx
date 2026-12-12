import { Button, TextField } from '@canvas/ui'
import { design } from '../design.ts'
import { Cell, Section } from '../kit.tsx'

// Read from the page, never typed: the number the browser actually resolved.
function Computed({ name }: { name: string }) {
  return <>{getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim()}</>
}

export function Shape() {
  return (
    <Section id="shape" title="3 · Shape, space and depth">
      <div className="ks-grid">
        {Object.keys(design.rounded).map((r) => (
          <Cell key={r} name={`radius-${r}`}>
            <div className="ks-box" style={{ borderRadius: `var(--radius-${r})` }} />
          </Cell>
        ))}
        <Cell name="nested: input + button in a popup on the canvas" wide>
          <div className="ks-nest" style={{ background: 'var(--surface-canvas)' }}>
            <div
              className="ks-nest"
              style={{ background: 'var(--surface)', boxShadow: 'var(--shadow-panel)' }}
            >
              <div className="ks-row ks-field-row">
                <TextField label="Selector" value=".hero h1.title" onCommit={() => {}} />
                <Button>Add rule</Button>
                <Button variant="secondary">Only this one</Button>
              </div>
            </div>
          </div>
        </Cell>
      </div>

      <h3 className="ks-h3">Shadows on the canvas, in order</h3>
      <div className="ks-shadows" style={{ background: 'var(--surface-canvas)' }}>
        {Object.keys(design.shadows).map((s) => (
          <div
            key={s}
            className="ks-shadow"
            style={{
              background:
                s === 'shadow-ring'
                  ? 'var(--surface)'
                  : s === 'shadow-popover'
                    ? 'var(--surface-raised)'
                    : 'var(--surface)',
              boxShadow: `var(--${s})`,
            }}
          >
            {s}
          </div>
        ))}
      </div>

      <h3 className="ks-h3">Space</h3>
      <div className="ks-scale">
        {Object.entries(design.spacing).map(([k, v]) => (
          <div key={k} className="ks-scale-row">
            <span className="ks-meta num">{k}</span>
            <span className="ks-bar" style={{ width: `var(--${k})` }} title={v} />
          </div>
        ))}
      </div>

      <h3 className="ks-h3">Sizes</h3>
      <div className="ks-scale">
        {Object.entries(design.sizes)
          .filter(([k]) => !['size-block', 'size-panel'].includes(k))
          .map(([k, v]) => (
            <div key={k} className="ks-scale-row">
              <span className="ks-meta num">{k}</span>
              <span
                className="ks-square"
                style={{ width: `var(--${k})`, height: `var(--${k})` }}
                title={v}
              />
            </div>
          ))}
      </div>

      <h3 className="ks-h3">Layers (z-index), bottom to top</h3>
      <div className="ks-scale">
        {Object.entries(design.layers).map(([k]) => (
          <div key={k} className="ks-scale-row">
            <span className="ks-meta num">{k}</span>
            <span className="ks-meta num">
              <Computed name={k} />
            </span>
          </div>
        ))}
      </div>
    </Section>
  )
}
