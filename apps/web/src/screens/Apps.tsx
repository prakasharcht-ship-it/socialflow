import type { AppKind, ConnectionInfo, ConnectorInfo } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { look, useConnectors, usePath, useTitle } from '../lib.ts'
import { Link, Loading, Problem, SearchBox, Tile } from '../parts.tsx'

export const KINDS: Record<AppKind, string> = { social: 'Social networks', messages: 'Messages and email', lists: 'Lists and notes', web: 'The web and AI' }

/** Everything that a workflow can be made of. */
export function Apps() {
  useTitle('Apps')
  const connectors = useConnectors()
  const accounts = useAccounts()
  if (accounts.error && !accounts.data) return <Problem action={<button onClick={accounts.reload}>Try again</button>}>{accounts.error.message}</Problem>
  if (!connectors || !accounts.data) return <Loading what="Loading the apps" />
  return (
    <>
      <h1>Apps</h1>
      <AppList connectors={connectors} connections={accounts.data.connections} />
    </>
  )
}

/** Without connections it is for visitors, who have none. */
export function AppList({ connectors, connections }: { connectors: ConnectorInfo[]; connections?: ConnectionInfo[] }) {
  const asked = new URLSearchParams(usePath().split('?')[1])
  const kind = asked.get('kind') as AppKind | null
  const words = (asked.get('q') ?? '').trim().toLowerCase()
  const byName = connectors.toSorted((a, b) => a.name.localeCompare(b.name))
  const parts = ({ name, description, triggers, actions }: ConnectorInfo) => [name, description, ...[...triggers, ...actions].flatMap((part) => [part.name, part.description])].join(' ').toLowerCase()
  const found = byName.filter((app) => app.facts && (kind === null || !(kind in KINDS) || app.facts.kind === kind) && parts(app).includes(words))
  const ofKind = (key: AppKind) => connectors.filter((app) => app.facts?.kind === key).length
  return (
    <div className="library sided">
      <div className="finder">
        <SearchBox label="Find an app" value={asked.get('q') ?? ''} />
        <div className="kinds" role="group" aria-label="What it is for">
          <button aria-pressed={kind === null} onClick={() => look('')}>
            All apps <span className="count">{connectors.filter((app) => app.facts).length}</span>
          </button>
          {(Object.keys(KINDS) as AppKind[]).map((key) => (
            <button key={key} aria-pressed={kind === key} onClick={() => look(`?kind=${key}`)}>
              {KINDS[key]} <span className="count">{ofKind(key)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="results">
      {found.length > 0 ? (
        <ul className="app-boxes">
          {found.map((app) => (
            <li key={app.key}>
              <AppBox app={app} title={app.name} detail={app.description} href={`/apps/${app.key}`} state={stateOf(app, connections)} />
            </li>
          ))}
        </ul>
      ) : (
        <NotThere />
      )}
      {words === '' && kind === null && (
        <section className="kind">
          <h2>Built into Lintel</h2>
          <p className="help">These do the small jobs between your apps. They need no account.</p>
          <ul className="app-boxes small">
            {byName
              .filter((app) => app.facts === null)
              .map((app) => (
                <li key={app.key} className="app-box">
                  <Tile app={app.key} sign={app.icon} />
                  <span className="app-words">
                    <b>{app.name}</b>
                    <span className="help">{app.description}</span>
                  </span>
                </li>
              ))}
          </ul>
        </section>
      )}
      </div>
    </div>
  )
}

export function AppBox({ app, title, detail, href, state }: { app: ConnectorInfo; title: string; detail: string; href: string; state?: string }) {
  return (
    <Link href={href} className="app-box">
      <Tile app={app.key} sign={app.icon} />
      <span className="app-words">
        <b>{title}</b>
        <span className="help">{detail}</span>
        {state && <span className="app-state">{state}</span>}
      </span>
    </Link>
  )
}

/** An app that Lintel does not know can often be reached all the same. */
function NotThere() {
  return (
    <div className="nothing-found">
      <h2>No app fits</h2>
      <p>
        Many other apps work too, if they can call a web address or be called at one. For that, look at <Link href="/apps/http-request">HTTP Request</Link>.
      </p>
      <button className="fit" onClick={() => look('')}>
        Show all apps
      </button>
    </div>
  )
}

export const needsAccount = (app: ConnectorInfo): boolean => [...app.triggers, ...app.actions].some((part) => part.connection === 'required')

function stateOf(app: ConnectorInfo, connections: ConnectionInfo[] | undefined): string {
  if (connections?.some((one) => one.connector === app.key)) return 'Connected'
  if (!needsAccount(app)) return 'Ready to use'
  return connections ? 'Not connected' : 'Needs your account'
}
