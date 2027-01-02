import { useEffect, useState } from 'react'
import type { ConnectionInfo, ConnectorInfo } from '#shared'
import { Approve, ConnectionForm, useAccounts } from '../ConnectionForm.tsx'
import { api, go, useConnectors, useTitle } from '../lib.ts'
import { Gone, Link, Loading, Problem, Problems, WithLinks } from '../parts.tsx'

export function Connections() {
  useTitle('Connections')
  const { data, error, reload } = useAccounts()
  const connectors = useConnectors()
  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data || !connectors) return <Loading what="Loading your connections" />

  if (data.connections.length === 0) {
    return (
      <section className="empty">
        <h1>No connections yet</h1>
        <p>A connection is a saved sign-in to an app, such as an API key. You enter it once, and any step can use it.</p>
        <p>Keys and passwords are encrypted. They are never shown again, not even to you, and they never appear in history.</p>
        <div className="buttons">
          <button className="main" onClick={() => go('/connections/new')}>
            Add a connection
          </button>
          <button onClick={() => go('/apps')}>See all apps</button>
        </div>
      </section>
    )
  }
  return (
    <>
      <div className="heading">
        <h1>Connections</h1>
        <div className="buttons">
          <button onClick={() => go('/apps')}>See all apps</button>
          <button className="main" onClick={() => go('/connections/new')}>
            Add one
          </button>
        </div>
      </div>
      <ul className="rows">
        {data.connections.map((connection) => {
          const { label, tone } = state(connection)
          return (
            <li key={connection.id}>
              <Link href={`/connections/${connection.id}`} className="row">
                <span className="row-main">
                  <span className="row-title">{connection.name}</span>
                  <span className="row-detail">
                    <span className={`status tone-${tone}`}>{label}</span>
                  </span>
                  <span className="row-detail">{describe(connection, connectors)}</span>
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function NewConnection({ app: given }: { app: string }) {
  useTitle('New connection')
  const { data } = useAccounts()
  const able = useConnectors()?.filter((c) => c.signIns.length > 0)
  const [app, setApp] = useState(given)
  if (!data || !able) return <Loading what="Loading" />
  const connector = able.find((c) => c.key === app) ?? (able.length === 1 ? able[0] : undefined)
  return (
    <>
      <Back />
      <h1>New connection</h1>
      {able.length > 1 && (
        <label className="field">
          <span className="label">App</span>
          <select value={app} onChange={(e) => setApp(e.target.value)}>
            <option value="">Choose…</option>
            {able.toSorted((a, b) => a.name.localeCompare(b.name)).map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {connector && <ConnectionForm key={connector.key} connector={connector} returnAddress={data.returnAddress} onSaved={(id) => go(`/connections/${id}`, { replace: true })} />}
    </>
  )
}

export function Connection({ id }: { id: string }) {
  const { data, error, reload } = useAccounts()
  const connectors = useConnectors()
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [round, setRound] = useState(0)
  const connection = data?.connections.find((c) => c.id === id)
  useTitle(connection?.name)

  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data || !connectors) return <Loading what="Opening the connection" />
  const connector = connectors.find((c) => c.key === connection?.connector)
  if (!connection || !connector) {
    return <Gone what="This connection is gone" why="It was deleted, or the address is not complete." href="/connections" back="All connections" />
  }
  const signIn = connector.signIns.find((s) => s.key === connection.signIn)
  const { label, tone, words } = state(connection)
  const hint = connection.state === 'ready' && !connection.proven && signIn?.fields.some((field) => field.key === 'testAddress') ? 'Fill in “Address for a test” below, and Lintel can check that the sign-in works.' : words

  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblems([])
    setNote('')
    try {
      await work()
    } catch (e) {
      setProblems([(e as Error).message])
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Back />
      <h1>{connection.name}</h1>
      <section className={`verdict tone-${tone}`} aria-live="polite">
        <h2>{label}</h2>
        <p>
          <WithLinks text={connection.problem ?? hint} />
        </p>
        {note && <p>{note}</p>}
        <p className="help">{describe(connection, connectors)}</p>
        <div className="buttons">
          {(connection.state !== 'ready' || connection.endsAt !== null) && signIn?.needsApproval && <Approve key={`${id}-${round}-${connection.endsAt}`} id={id} endsAt={connection.state === 'ready' ? connection.endsAt : null} onReady={reload} />}
          {connection.state !== 'needs approval' && (
            <button
              disabled={busy}
              onClick={() =>
                act(async () => {
                  const { proven } = await api<{ proven: boolean }>('POST', `/connections/${id}/test`)
                  setNote(proven ? 'Tested just now.' : 'Without an address for a test, Lintel can not check it.')
                  reload()
                })
              }
            >
              {busy ? 'Testing' : 'Test again'}
            </button>
          )}
        </div>
      </section>
      {problems.length > 0 && <Problems list={problems} />}

      <h2>Change it</h2>
      <ConnectionForm
        key={round}
        connector={connector}
        returnAddress={data.returnAddress}
        saved={connection}
        onSaved={(_, next) => {
          setNote(next === 'ready' ? 'Saved.' : '')
          setProblems([])
          reload()
          setRound(round + 1)
          window.scrollTo(0, 0)
        }}
      />
      <button
        className="plain danger"
        disabled={busy}
        onClick={() => {
          if (!confirm(`Delete “${connection.name}”? Lintel forgets the sign-in.`)) return
          void act(async () => {
            await api('DELETE', `/connections/${id}`)
            go('/connections')
          })
        }}
      >
        Delete this connection
      </button>
    </>
  )
}

/** The app sent you back after its approval page. */
interface Finished {
  name: string
  /** You are signed in, but the app does not let Lintel work yet. */
  missing?: { connection: string; why: string }
}
let finishing: Promise<Finished> | undefined
export function BackFromApp() {
  useTitle('Connecting')
  const [done, setDone] = useState<Finished>()
  const [problem, setProblem] = useState('')
  useEffect(() => {
    const given = new URLSearchParams(location.search)
    finishing ??= api<Finished>('POST', '/connections/finish', {
      state: given.get('state') ?? '',
      code: given.get('code') ?? '',
      error: given.get('error_description') ?? given.get('error') ?? '',
    })
    finishing.then(setDone, (e: Error) => setProblem(e.message))
    // The code works once, but it should not stay in the address bar either.
    history.replaceState(null, '', location.pathname)
  }, [])

  if (problem) return <Problem action={<button onClick={() => go('/connections')}>See my connections</button>}>{problem}</Problem>
  if (!done) return <Loading what="Finishing the connection" />
  if (done.missing) {
    const { connection, why } = done.missing
    return (
      <section className="empty">
        <h1>“{done.name}” is signed in, but one thing is missing</h1>
        <p>
          <WithLinks text={why} />
        </p>
        <p>Then open the connection and press “Test again”.</p>
        <button className="main" onClick={() => go(`/connections/${connection}`)}>
          Open the connection
        </button>
      </section>
    )
  }
  return (
    <section className="empty">
      <h1>“{done.name}” is connected</h1>
      <p>You can close this tab and go back to where you were.</p>
      <button className="main" onClick={() => go('/connections')}>
        See my connections
      </button>
    </section>
  )
}

function Back() {
  return (
    <Link href="/connections" className="back">
      All connections
    </Link>
  )
}

function state({ state, proven, problem }: ConnectionInfo): { label: string; tone: string; words: string } {
  if (state === 'needs approval') return { label: 'Not finished', tone: 'you', words: 'Approve Lintel on the page of the app. Nothing can use this connection before that.' }
  if (state === 'needs reconnecting') return { label: 'Needs you', tone: 'you', words: '' }
  if (proven) return { label: 'Works', tone: 'good', words: 'Lintel made a test call, and the app accepted it.' }
  if (problem !== null) return { label: 'Signed in, but the test failed', tone: 'you', words: '' }
  return { label: 'Saved, not tested', tone: 'quiet', words: 'Press “Test again”, and Lintel checks that the sign-in works.' }
}

function describe({ connector, signIn, usedBy }: ConnectionInfo, connectors: ConnectorInfo[]): string {
  const app = connectors.find((c) => c.key === connector)
  const way = app?.signIns.find((s) => s.key === signIn)?.name
  const uses = usedBy.length === 0 ? 'Not used yet' : `Used by ${usedBy.join(', ')}`
  return `${way ?? signIn} for ${app?.name ?? connector}. ${uses}.`
}
