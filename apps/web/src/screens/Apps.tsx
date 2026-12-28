import type { ConnectionInfo, ConnectorInfo } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { go, useConnectors, useTitle } from '../lib.ts'
import { Link, Loading, Problem } from '../parts.tsx'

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
  const byName = connectors.toSorted((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      <ul className="rows wide-part">
        {byName.map(
          (app) =>
            app.facts && (
              <li key={app.key}>
                <App app={app} mine={connections?.filter((c) => c.connector === app.key)} />
              </li>
            ),
        )}
      </ul>
      <h2>Parts of Lintel itself</h2>
      <p className="help">They need no account, and there is nothing to pay or to approve.</p>
      <dl className="own-parts wide-part">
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
    </>
  )
}

function App({ app, mine }: { app: ConnectorInfo; mine: ConnectionInfo[] | undefined }) {
  const needsAccount = [...app.triggers, ...app.actions].some((part) => part.connection === 'required')
  return (
    <details className="app">
      <summary>
        <span className="row-title">{app.name}</span>
        <span className="row-detail">{app.description}</span>
        <span className="app-state">{mine && mine.length > 0 ? 'Connected' : !needsAccount ? 'Ready to use' : mine ? 'Not connected' : 'Needs your account'}</span>
      </summary>
      <div className="app-about">
        <Facts app={app} />
        {mine && app.signIns.length > 0 && <Accounts names={mine} app={app} />}
      </div>
    </details>
  )
}

function Facts({ app: { facts, triggers, actions } }: { app: ConnectorInfo }) {
  const { cost, approval, limits } = facts!
  const rows = [
    ['It can start', triggers.map((part) => part.name).join('. ')],
    ['It can do', actions.map((part) => part.name).join('. ')],
    ['Cost', cost],
    ['What it needs', approval],
    ['Limits', limits],
  ]
  return (
    <dl className="facts">
      {rows.map(
        ([name, words]) =>
          words && (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{words}</dd>
            </div>
          ),
      )}
    </dl>
  )
}

function Accounts({ names, app }: { names: { id: string; name: string }[]; app: ConnectorInfo }) {
  return (
    <div className="buttons">
      {names.map(({ id, name }) => (
        <button key={id} className="small" onClick={() => go(`/connections/${id}`)}>
          Open “{name}”
        </button>
      ))}
      <button className="small" onClick={() => go(`/connections/new?app=${app.key}`)}>
        {names.length === 0 ? `Connect ${app.name}` : 'Add another account'}
      </button>
    </div>
  )
}
