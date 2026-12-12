import { Button, CssRuleBlock, Funnel, IconButton, type Rect, Tag } from '@canvas/ui'
import { Hand, MousePointer2, SquareMousePointer } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Section } from '../kit.tsx'

// The Phase 4 CSS block beside a picked button, built only from the system: the accent Tag above
// the element, a dotted Funnel from the element's corners to the block's, the CssRuleBlock beside
// the object. The "object" is user content (an iframe in the real app), so its look is inline here.
export function Together() {
  const stage = useRef<HTMLDivElement>(null)
  const picked = useRef<HTMLSpanElement>(null)
  const block = useRef<HTMLElement>(null)
  const [join, setJoin] = useState<{ from: Rect; to: Rect } | null>(null)

  useLayoutEffect(() => {
    const measure = () => {
      const st = stage.current?.getBoundingClientRect()
      const e = picked.current?.querySelector('.ks-object-btn')?.getBoundingClientRect()
      const b = block.current?.getBoundingClientRect()
      if (!st || !e || !b) return
      const rel = (r: DOMRect) => ({
        x: r.left - st.left,
        y: r.top - st.top,
        width: r.width,
        height: r.height,
      })
      setJoin({ from: rel(e), to: rel(b) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (stage.current) ro.observe(stage.current)
    if (block.current) ro.observe(block.current)
    return () => ro.disconnect()
  }, [])

  return (
    <Section id="together" title="7 · Together: the CSS block on the canvas">
      <div className="ks-stage" ref={stage}>
        <div className="ks-object-wrap">
          <div className="ks-object-label">Pricing card</div>
          <div className="ks-object">
            <div className="ks-object-page">
              <p className="ks-object-eyebrow">Enterprise</p>
              <h1 className="ks-object-h1">Pro plan</h1>
              <p className="ks-object-p">Everything in Starter, plus SSO and audit logs.</p>
              <span className="ks-picked" ref={picked}>
                <span className="ks-tag-anchor">
                  <Tag tone="accent">a.card__cta</Tag>
                </span>
                <span className="ks-object-btn">Start 14-day trial</span>
              </span>
            </div>
          </div>
        </div>

        <CssRuleBlock
          ref={block}
          className="ks-block"
          label="CSS of a.card__cta"
          rules={[
            {
              selector: 'a',
              file: 'base.css',
              line: 21,
              declarations: [
                { property: 'color', value: 'LinkText', overridden: true },
                { property: 'text-decoration', value: 'underline', overridden: true },
              ],
            },
            {
              selector: '.card__cta',
              file: 'styles.css',
              line: 29,
              declarations: [
                { property: 'display', value: 'block' },
                { property: 'padding', value: '10px 16px' },
                { property: 'font', value: '500 14px/20px var(--font-sans)' },
                { property: 'text-align', value: 'center' },
                { property: 'color', value: '#ffffff' },
                { property: 'background', value: '#111111' },
                {
                  property: 'box-shadow',
                  value: '0 1px 2px rgb(0 0 0 / 0.2), inset 0 1px 0 hsl(0 0% 100% / 0.1)',
                },
                { property: 'text-decoration', value: 'none' },
              ],
            },
            {
              selector: '.card__cta:hover',
              file: 'styles.css',
              line: 40,
              state: true,
              declarations: [{ property: 'background', value: '#333333' }],
            },
          ]}
        />
        {join ? <Funnel from={join.from} to={join.to} /> : null}

        <div className="ks-toolbar" role="toolbar" aria-label="Tools (sample)">
          <IconButton label="Move" shortcut="V" aria-pressed>
            <MousePointer2 size={14} aria-hidden />
          </IconButton>
          <IconButton label="Hand" shortcut="H">
            <Hand size={14} aria-hidden />
          </IconButton>
          <IconButton label="Pick an element" shortcut="Ctrl+Shift+C">
            <SquareMousePointer size={14} aria-hidden />
          </IconButton>
        </div>
        <div className="ks-statusline">
          <span>
            Interacting with <b>Pricing card</b>
          </span>
          <span className="ks-meta">· Esc to leave</span>
          <Button variant="ghost" className="num">
            100%
          </Button>
        </div>
      </div>
    </Section>
  )
}
