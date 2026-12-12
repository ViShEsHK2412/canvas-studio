// Kitchen sink: every token and component of the design system on one page (emil-kitchen-sink).
// Dev only: served by Vite in dev at /kitchen-sink/, not part of the production build.
import '@fontsource-variable/inter'
import '@canvas/ui/tokens.css'
import './kitchen.css'
import { createRoot } from 'react-dom/client'
import { useComputed } from './kit.tsx'
import { Color } from './sections/Color.tsx'
import { Components } from './sections/Components.tsx'
import { Icons } from './sections/Icons.tsx'
import { Motion } from './sections/Motion.tsx'
import { Shape } from './sections/Shape.tsx'
import { Together } from './sections/Together.tsx'
import { Type } from './sections/Type.tsx'

const NAV = [
  ['color', 'Colour'],
  ['type', 'Type'],
  ['shape', 'Shape'],
  ['motion', 'Motion'],
  ['icons', 'Icons'],
  ['components', 'Components'],
  ['together', 'Together'],
] as const

/** The accent as the page renders it (never typed). */
function Accent() {
  const [ref, accent] = useComputed((el) =>
    getComputedStyle(el).getPropertyValue('--accent').trim().toUpperCase(),
  )
  return <span ref={ref as React.Ref<HTMLSpanElement>}>{accent ?? '…'}</span>
}

function Page() {
  return (
    <div className="ks-page">
      <header className="ks-header">
        <div>
          <h1 className="ks-h1">Canvas Studio design system</h1>
          <p className="ks-meta">
            DESIGN.md · packages/ui · dark only, square, accent <Accent /> (from scootch, MIT)
          </p>
        </div>
        <nav aria-label="Sections" className="ks-nav">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>
      </header>
      <main>
        <Color />
        <Type />
        <Shape />
        <Motion />
        <Icons />
        <Components />
        <Together />
      </main>
    </div>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<Page />)
