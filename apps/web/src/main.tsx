import '@fontsource-variable/familjen-grotesk'
import './style.css'
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { api, go, useLoad, usePath } from './lib.ts'
import { Link, Loading, Logo, Problem } from './parts.tsx'
import { forgetThisDevice } from './alerts.ts'
import { Apps } from './screens/Apps.tsx'
import { BackFromApp, Connection, Connections, NewConnection } from './screens/Connections.tsx'
import { History } from './screens/History.tsx'
import { Run } from './screens/Run.tsx'
import { Setup, SignIn } from './screens/SignIn.tsx'
import { InstagramToLinkedIn } from './screens/InstagramToLinkedIn.tsx'
import { WorkflowEditor } from './screens/WorkflowEditor.tsx'
import { NewWorkflow } from './screens/NewWorkflow.tsx'
import { Settings } from './screens/Settings.tsx'
import { Usage } from './screens/Usage.tsx'
import { Workflows } from './screens/Workflows.tsx'
import { SETUP } from './recipes.ts'

function App() {
  const session = useLoad<{ signInCode: 'ready' | 'missing' | 'too short'; signedIn: boolean }>('/session')
  const path = usePath()

  useEffect(() => {
    window.addEventListener('signed-out', session.reload)
    return () => window.removeEventListener('signed-out', session.reload)
  }, [session.reload])

  // Someone tapped an alert while Lintel was already open.
  useEffect(() => {
    const open = ({ data }: MessageEvent<{ go?: unknown }>) => typeof data?.go === 'string' && data.go.startsWith('/') && go(data.go)
    navigator.serviceWorker?.addEventListener('message', open)
    return () => navigator.serviceWorker?.removeEventListener('message', open)
  }, [])

  if (!session.data) {
    return (
      <main className="alone">
        {session.error ? (
          <Problem action={<button onClick={session.reload}>Try again</button>}>{session.error.message}</Problem>
        ) : (
          <Loading what="Opening Lintel" />
        )}
      </main>
    )
  }
  if (session.data.signInCode !== 'ready') return <Setup state={session.data.signInCode} onCheck={session.reload} />
  if (!session.data.signedIn) return <SignIn onDone={session.reload} />

  const [, section = '', id] = path.split('?')[0]!.split('/')
  const tab = section === 'apps' || section.startsWith('connect') ? 'connections' : ['history', 'usage', 'settings'].includes(section) ? section : 'workflows'
  const signOut = async () => {
    await forgetThisDevice().catch(() => {})
    await api('POST', '/sign-out').catch(() => {})
    session.reload()
  }

  return (
    <>
      <header className="top">
        <Link href="/" className="home" aria-label="Lintel, all workflows">
          <Logo />
        </Link>
        <nav className="tabs" aria-label="Main">
          <Link href="/" aria-current={tab === 'workflows' ? 'page' : undefined}>
            Workflows
          </Link>
          <Link href="/connections" aria-current={tab === 'connections' ? 'page' : undefined}>
            Connections
          </Link>
          <Link href="/history" aria-current={tab === 'history' ? 'page' : undefined}>
            History
          </Link>
          <Link href="/usage" aria-current={tab === 'usage' ? 'page' : undefined}>
            Usage
          </Link>
        </nav>
        <Link href="/settings" className="to-settings" aria-current={tab === 'settings' ? 'page' : undefined}>
          Settings
        </Link>
      </header>
      <main>
        {section === 'history' && id ? (
          <Run key={id} id={id} />
        ) : section === 'history' ? (
          <History search={path.split('?')[1] ?? ''} />
        ) : section === 'workflows' && id ? (
          <WorkflowEditor key={id} id={id} />
        ) : section === 'new' ? (
          <NewWorkflow />
        ) : path === SETUP ? (
          <InstagramToLinkedIn />
        ) : section === 'connections' && id ? (
          id === 'new' ? <NewConnection app={new URLSearchParams(path.split('?')[1]).get('app') ?? ''} /> : <Connection key={id} id={id} />
        ) : section === 'connections' ? (
          <Connections />
        ) : section === 'connect' ? (
          <BackFromApp />
        ) : section === 'apps' ? (
          <Apps />
        ) : section === 'usage' ? (
          <Usage />
        ) : section === 'settings' ? (
          <Settings onSignOut={() => void signOut()} />
        ) : (
          <Workflows />
        )}
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
