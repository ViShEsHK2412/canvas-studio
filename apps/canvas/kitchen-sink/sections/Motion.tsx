import { useState } from 'react'
import { Section } from '../kit.tsx'

// Pressing plays it once. Never loops; plays under reduced motion too only if the tokens allow it
// (they go to 0ms, which is the point of the check).
function Tile({ name, uses, kind }: { name: string; uses: string; kind: 'fill' | 'fade' }) {
  const [on, setOn] = useState(false)
  return (
    // ds-allow raw-element: a large tile that plays a motion sample when pressed, not a button in the UI
    <button type="button" className="ks-motion" onClick={() => setOn((v) => !v)} aria-pressed={on}>
      <span className="ks-meta">{name} · ease-out</span>
      <span className="ks-meta">{uses}</span>
      <span
        className="ks-motion-thing"
        data-kind={kind}
        data-on={on || undefined}
        style={{
          transitionDuration: `var(--${name})`,
          transitionTimingFunction: 'var(--ease-out)',
        }}
      />
      <span className="ks-meta">Press to {on ? 'reverse' : 'play'}</span>
    </button>
  )
}

export function Motion() {
  return (
    <Section id="motion" title="4 · Motion">
      <div className="ks-grid">
        <Tile name="dur-micro" uses="Hover fills and colour changes" kind="fill" />
        <Tile name="dur-fast" uses="CSS popup and picker outline fading in" kind="fade" />
      </div>
      <p className="ks-note">
        State changes (pressed, selected, checked) are instant. Both durations are 0 under reduced
        motion.
      </p>
    </Section>
  )
}
