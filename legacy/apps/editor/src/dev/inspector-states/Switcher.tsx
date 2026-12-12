import type { Fixture } from './fixtures.ts'

/**
 * Workbench chrome, deliberately outside the design system: system font, grays, plain links.
 * Every state is a real link (`?__state=…#/inspector-states`), so a reload keeps it.
 */
export function Switcher({
  states,
  current,
  problems,
}: {
  states: Record<string, Fixture>
  current: string
  problems: string[]
}) {
  const groups = Object.entries(states).reduce<Record<string, string[]>>((acc, [key, f]) => {
    acc[f.group] = [...(acc[f.group] ?? []), key]
    return acc
  }, {})
  return (
    <nav
      aria-label="Workbench states"
      style={{
        width: 220,
        flexShrink: 0,
        height: '100vh',
        overflowY: 'auto',
        padding: '8px 10px',
        background: '#f3f3f3',
        color: '#555',
        font: '12px/1.4 system-ui, sans-serif',
        borderRight: '1px solid #ddd',
      }}
    >
      <div style={{ fontWeight: 600, color: '#333', marginBottom: 6 }}>Properties panel states</div>
      {problems.length > 0 ? (
        <ul style={{ color: '#a00', margin: '0 0 8px', paddingLeft: 14 }}>
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {Object.entries(groups).map(([group, keys]) => (
        <div key={group} style={{ marginBottom: 8 }}>
          <div
            style={{ color: '#888', textTransform: 'uppercase', fontSize: 10, margin: '6px 0 2px' }}
          >
            {group}
          </div>
          {keys.map((k) => (
            <a
              key={k}
              href={`?__state=${k}#/inspector-states`}
              aria-current={k === current ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault()
                history.pushState(null, '', `?__state=${k}#/inspector-states`)
                dispatchEvent(new PopStateEvent('popstate'))
              }}
              style={{
                display: 'block',
                padding: '1px 6px',
                borderRadius: 3,
                color: k === current ? '#000' : '#555',
                background: k === current ? '#fff' : 'transparent',
                textDecoration: 'none',
              }}
            >
              {k}
            </a>
          ))}
        </div>
      ))}
    </nav>
  )
}
