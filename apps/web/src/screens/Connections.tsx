import { useEffect, useState } from 'react'
import type { AiUse, ConnectionInfo, ConnectorInfo } from '#shared'
import { Approve, ConnectionForm, useAccounts } from '../ConnectionForm.tsx'
import { api, clock, go, useConnectors, useLoad } from '../lib.ts'
import { Link, Loading, Problem, Problems } from '../parts.tsx'

export function Connections() {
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
        <button className="main" onClick={() => go('/connections/new')}>
          Add a connection
        </button>
        <Ai />
      </section>
    )
  }
  return (
    <>
      <div className="heading">
        <h1>Connections</h1>
        <button className="main" onClick={() => go('/connections/new')}>
          Add one
        </button>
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
      <Ai />
    </>
  )
}

/** The AI needs no sign-in, but it has a limit per day. */
function Ai() {
  const { data } = useLoad<AiUse>('/ai-use')
  if (!data) return null
  const { used, free, resetsAt } = data
  const share = used >= free ? 100 : Math.min(99, Math.round((used / free) * 100))
  return (
    <section className="field">
      <h2>Free AI</h2>
      <p>{used === 0 ? 'Not used yet today.' : `${share}% of today’s free allowance is used.`} It starts anew at {clock(resetsAt)}.</p>
      <meter min={0} max={free} value={Math.min(used, free)} aria-label="Free AI used today" />
      <p className="help">It is part of your free Cloudflare account and needs no sign-in. One caption takes about 1%.</p>
    </section>
  )
}

export function NewConnection() {
  const { data } = useAccounts()
  const able = useConnectors()?.filter((c) => c.signIns.length > 0)
  const [app, setApp] = useState('')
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
            {able.map((c) => (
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

  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data || !connectors) return <Loading what="Opening the connection" />
  const connection = data.connections.find((c) => c.id === id)
  const connector = connectors.find((c) => c.key === connection?.connector)
  if (!connection || !connector) return <Problem action={<Link href="/connections">All connections</Link>}>This connection no longer exists.</Problem>
  const signIn = connector.signIns.find((s) => s.key === connection.signIn)
  const { label, tone, words } = state(connection)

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
        <p>{connection.problem ?? words}</p>
        {note && <p>{note}</p>}
        <p className="help">{describe(connection, connectors)}</p>
        <div className="buttons">
          {connection.state !== 'ready' && signIn?.needsApproval && <Approve key={`${id}-${round}`} id={id} onReady={reload} />}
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
let finishing: Promise<{ name: string }> | undefined
export function BackFromApp() {
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  useEffect(() => {
    const given = new URLSearchParams(location.search)
    finishing ??= api<{ name: string }>('POST', '/connections/finish', {
      state: given.get('state') ?? '',
      code: given.get('code') ?? '',
      error: given.get('error_description') ?? given.get('error') ?? '',
    })
    finishing.then((done) => setName(done.name), (e: Error) => setProblem(e.message))
    // The code works once, but it should not stay in the address bar either.
    history.replaceState(null, '', location.pathname)
  }, [])

  if (problem) return <Problem action={<button onClick={() => go('/connections')}>See my connections</button>}>{problem}</Problem>
  if (!name) return <Loading what="Finishing the connection" />
  return (
    <section className="empty">
      <h1>“{name}” is connected</h1>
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

function state({ state, proven }: ConnectionInfo): { label: string; tone: string; words: string } {
  if (state === 'needs approval') return { label: 'Not finished', tone: 'you', words: 'Approve Lintel on the page of the app. Nothing can use this connection before that.' }
  if (state === 'needs reconnecting') return { label: 'Needs you', tone: 'you', words: '' }
  if (proven) return { label: 'Works', tone: 'good', words: 'Lintel made a test call, and the app accepted it.' }
  return { label: 'Saved, not tested', tone: 'quiet', words: 'Fill in “Address for a test” below, and Lintel can check that the sign-in works.' }
}

function describe({ connector, signIn, usedBy }: ConnectionInfo, connectors: ConnectorInfo[]): string {
  const app = connectors.find((c) => c.key === connector)
  const way = app?.signIns.find((s) => s.key === signIn)?.name
  const uses = usedBy.length === 0 ? 'Not used yet' : `Used by ${usedBy.join(', ')}`
  return `${way ?? signIn} for ${app?.name ?? connector}. ${uses}.`
}
