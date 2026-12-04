import '@fontsource-variable/inter'
import '@canvas/ui/tokens.css'
import { lazy, StrictMode, Suspense, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { createServices, ServicesContext } from './state/app.ts'
import { Editor } from './ui/Editor.tsx'

// Dev-only workbenches: excluded from production builds.
const Playground = import.meta.env.DEV ? lazy(() => import('./dev/Playground.tsx')) : null
const States = import.meta.env.DEV ? lazy(() => import('./dev/States.tsx')) : null
const InspectorStates = import.meta.env.DEV
  ? lazy(() => import('./dev/inspector-states/InspectorStates.tsx'))
  : null

const subscribeHash = (listener: () => void) => {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

function App() {
  const hash = useSyncExternalStore(subscribeHash, () => location.hash)
  if (Playground && hash === '#/playground')
    return (
      <Suspense>
        <Playground />
      </Suspense>
    )
  if (States && hash === '#/states')
    return (
      <Suspense>
        <States />
      </Suspense>
    )
  if (InspectorStates && hash === '#/inspector-states')
    return (
      <Suspense>
        <InspectorStates />
      </Suspense>
    )
  return (
    <ServicesContext value={services}>
      <Editor />
    </ServicesContext>
  )
}

const services = createServices()
services.connection.start()

const root = document.getElementById('root')
if (!root) throw new Error('#root missing')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
