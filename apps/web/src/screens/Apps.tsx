import type { AppKind, ConnectionInfo, ConnectorInfo } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { look, useConnectors, usePath, useTitle } from '../lib.ts'
import { Link, Loading, Problem, SearchBox } from '../parts.tsx'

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
      <Link href="/connections" className="back">
        All connections
      </Link>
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
  return (
    <div className="library">
      <div className="finder">
        <SearchBox label="Find an app" value={asked.get('q') ?? ''} />
        <div className="kinds" role="group" aria-label="What it is for">
          <button aria-pressed={kind === null} onClick={() => look('')}>
            All
          </button>
          {(Object.keys(KINDS) as AppKind[]).map((key) => (
            <button key={key} aria-pressed={kind === key} onClick={() => look(`?kind=${key}`)}>
              {KINDS[key]}
            </button>
          ))}
        </div>
      </div>
      {found.length > 0 ? (
        <ul className="rows">
          {found.map((app) => (
            <li key={app.key}>
              <Link href={`/apps/${app.key}`} className="app-row">
                <span className="row-title">{app.name}</span>
                <span className="row-detail">{app.description}</span>
                <span className="app-state">{stateOf(app, connections)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <NotThere />
      )}
      {words === '' && kind === null && (
        <section>
          <h2>Parts of Lintel itself</h2>
          <p className="help">They need no account, and there is nothing to pay or to approve.</p>
          <dl className="own-parts">
            {byName.map(
              (app) =>
                app.facts === null && (
                  <div key={app.key}>
                    <dt>{app.name}</dt>
                    <dd className="help">{app.description}</dd>
                  </div>
                ),
            )}
          </dl>
        </section>
      )}
    </div>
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
