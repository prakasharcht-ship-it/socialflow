import '@fontsource-variable/familjen-grotesk'
import './style.css'
import './site/site.css'
import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { SessionInfo } from '#shared'
import { api, go, useLoad, usePath } from './lib.ts'
import { Gone, Link, Loading, Logo, Problem } from './parts.tsx'
import { forgetThisDevice } from './alerts.ts'
import { Allow } from './screens/Allow.tsx'
import { AppPage } from './screens/AppPage.tsx'
import { Apps } from './screens/Apps.tsx'
import { BackFromApp, Connection, Connections, NewConnection } from './screens/Connections.tsx'
import { History } from './screens/History.tsx'
import { Join } from './screens/Join.tsx'
import { People } from './screens/People.tsx'
import { Run } from './screens/Run.tsx'
import { Setup, SignIn } from './screens/SignIn.tsx'
import { FromInstagram } from './screens/FromInstagram.tsx'
import { WorkflowEditor } from './screens/WorkflowEditor.tsx'
import { NewWorkflow } from './screens/NewWorkflow.tsx'
import { TemplatePage, Templates } from './screens/Templates.tsx'
import { Settings } from './screens/Settings.tsx'
import { Usage } from './screens/Usage.tsx'
import { Workflows } from './screens/Workflows.tsx'
import { placeAt } from './recipes.ts'
import { isForAll, isPublic, Site } from './site/Site.tsx'

function App() {
  const session = useLoad<SessionInfo>('/session')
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

  // On a new screen, the keyboard and a screen reader start at its top too.
  const place = path.split('?')[0]!
  const main = useRef<HTMLElement>(null)
  const first = useRef(place)
  useEffect(() => {
    if (place === first.current) return
    first.current = place
    if (main.current && !main.current.contains(document.activeElement)) main.current.focus({ preventScroll: true })
  }, [place])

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
  const [, section = '', id = '', other = ''] = place.split('/')
  const setup = placeAt(place)
  // An app sent you here, so there is nothing around its question that leads away from it.
  const isAsked = section === 'allow'
  const { signedIn, person } = session.data
  if (section === 'join') return <Join person={person} onDone={session.reload} />
  if (isForAll(section) || (!signedIn && isPublic(section))) return <Site section={section} id={id} other={other} signedIn={signedIn} />
  if (!person) return <SignIn onDone={session.reload} why={isAsked ? 'An app wants to work in Lintel. Sign in first, then you decide.' : ''} />
  if (section === 'sign-in') return <GoOn />
  if (isAsked) return <Allow />

  const tab = section === 'apps' || section.startsWith('connect') ? 'connections' : section === 'people' ? 'settings' : ['history', 'usage', 'settings'].includes(section) ? section : 'workflows'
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
      <main ref={main} tabIndex={-1}>
        {section === 'history' && id ? (
          <Run key={id} id={id} />
        ) : section === 'history' ? (
          <History search={path.split('?')[1] ?? ''} />
        ) : section === 'workflows' && id ? (
          <WorkflowEditor key={id} id={id} />
        ) : section === 'new' ? (
          <NewWorkflow />
        ) : section === 'templates' && id ? (
          <TemplatePage key={id} id={id} signedIn />
        ) : section === 'templates' ? (
          <Templates />
        ) : setup ? (
          <FromInstagram key={setup} place={setup} />
        ) : section === 'connections' && id ? (
          id === 'new' ? <NewConnection app={new URLSearchParams(path.split('?')[1]).get('app') ?? ''} /> : <Connection key={id} id={id} />
        ) : section === 'connections' ? (
          <Connections />
        ) : section === 'connect' ? (
          <BackFromApp />
        ) : section === 'apps' && id ? (
          <AppPage key={place} id={id} other={other} signedIn />
        ) : section === 'apps' ? (
          <Apps />
        ) : section === 'usage' ? (
          <Usage />
        ) : section === 'settings' ? (
          <Settings person={person} onSignOut={() => void signOut()} onSignedOut={session.reload} />
        ) : section === 'people' && person.isOwner ? (
          <People />
        ) : section === '' || section === 'workflows' ? (
          <Workflows />
        ) : (
          <Gone what="There is no such page" why="The address is not complete, or it is from an older version of Lintel." href="/" back="All workflows" />
        )}
      </main>
    </>
  )
}

/** After signing in, back to where you wanted to go. Only an address of Lintel itself counts. */
function GoOn() {
  useEffect(() => {
    const to = new URLSearchParams(location.search).get('to') ?? '/'
    go(/^\/(?![/\\])/.test(to) ? to : '/', { replace: true })
  }, [])
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
