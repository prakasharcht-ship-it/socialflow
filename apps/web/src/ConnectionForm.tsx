import { useEffect, useId, useState } from 'react'
import type { ConnectionInfo, ConnectionState, ConnectorInfo, JsonObject, NeedsConnection } from '#shared'
import { Fields, startValues } from './Fields.tsx'
import { api, reasons, useConnectors, useLoad } from './lib.ts'
import { CopyBox, Link, Problems, WithLinks } from './parts.tsx'

export interface Accounts {
  connections: ConnectionInfo[]
  /** Where an app sends you back to after you approved. */
  returnAddress: string
}

export function useAccounts(every?: (data: Accounts) => number | null) {
  return useLoad<Accounts>('/connections', every)
}

interface FormProps {
  connector: ConnectorInfo
  returnAddress: string
  /** Empty for a new one. */
  saved?: ConnectionInfo
  onSaved: (id: string, state: ConnectionState) => void
  onCancel?: () => void
}

/** Draws the boxes of any way to sign in from its definition. */
export function ConnectionForm({ connector, returnAddress, saved, onSaved, onCancel }: FormProps) {
  const [way, setWay] = useState(saved?.signIn ?? connector.signIns[0]?.key ?? '')
  const signIn = connector.signIns.find((s) => s.key === way)
  const [name, setName] = useState(saved?.name ?? (connector.signIns.length === 1 ? connector.name : ''))
  const [values, setValues] = useState<JsonObject>(saved?.details ?? startValues(signIn?.fields ?? []))
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const id = useId()
  if (!signIn) return null

  const save = async () => {
    setBusy(true)
    setProblems([])
    try {
      const body = { connector: connector.key, signIn: way, name, values }
      const done = await api<{ id: string; state: ConnectionState }>(saved ? 'PUT' : 'POST', `/connections${saved ? `/${saved.id}` : ''}`, body)
      onSaved(done.id, done.state)
    } catch (error) {
      setProblems(reasons(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      {!saved && connector.signIns.length > 1 && (
        <div className="field">
          <label className="label" htmlFor={`${id}-way`}>
            How to sign in
          </label>
          <select
            id={`${id}-way`}
            value={way}
            onChange={(e) => {
              setWay(e.target.value)
              // Boxes with the same name, such as the site, keep what you typed.
              setValues({ ...startValues(connector.signIns.find((s) => s.key === e.target.value)?.fields ?? []), ...values })
            }}
          >
            {connector.signIns.map((s) => (
              <option key={s.key} value={s.key}>
                {s.name}
              </option>
            ))}
          </select>
          <span className="help">{signIn.description}</span>
        </div>
      )}
      {signIn.how.length > 0 && (
        <details className="found" open={!saved}>
          <summary>How to get it</summary>
          <ol className="how">
            {signIn.how.map((step) => (
              <li key={step}>
                <WithLinks text={step} />
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="field">
        <label className="label" htmlFor={`${id}-name`}>
          Name
        </label>
        <input id={`${id}-name`} value={name} maxLength={60} autoComplete="off" placeholder="Shop, studio account" onChange={(e) => setName(e.target.value)} />
        <span className="help">Only for you, to tell your accounts apart.</span>
      </div>
      {signIn.needsApproval && <CopyBox label="Return address" value={returnAddress} help="The developer settings of the app ask for it. Other apps call it “callback URL” or “redirect URI”." />}
      <Fields fields={signIn.fields} values={values} onChange={setValues} secretsSaved={saved !== undefined} />
      {problems.length > 0 && <Problems list={problems} />}
      <div className="buttons">
        <button className="main" disabled={busy}>
          {busy ? 'Testing the sign-in' : signIn.needsApproval && !saved ? 'Save, then approve' : 'Save connection'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

/** Leads to the approval page of the app. It opens in a new tab, so nothing here is lost. */
export function Approve({ id, endsAt, onReady }: { id: string; /** Of an account that still works, when it ends without this. */ endsAt?: number | null; onReady?: () => void }) {
  const [address, setAddress] = useState('')
  const [problem, setProblem] = useState('')
  const { data, reload } = useAccounts(() => (address === '' ? null : 3000))
  const now = data?.connections.find((c) => c.id === id)
  const trouble = useConnectors()?.find((c) => c.key === now?.connector)?.signIns.find((s) => s.key === now?.signIn)?.trouble ?? []
  const ready = now?.state === 'ready' && now.endsAt !== (endsAt ?? undefined)

  useEffect(() => {
    if (ready) onReady?.()
  }, [ready])

  // From now on, look every few seconds whether you have approved.
  useEffect(() => {
    if (address !== '') reload()
  }, [address])

  const start = async () => {
    setProblem('')
    try {
      setAddress((await api<{ address: string }>('POST', `/connections/${id}/approve`)).address)
    } catch (error) {
      setProblem((error as Error).message)
    }
  }
  if (address === '') {
    return (
      <>
        <button type="button" className="main" onClick={start}>
          Get the approval page
        </button>
        {problem && <Problems list={[problem]} />}
      </>
    )
  }
  return (
    <div className="field">
      <a className="button main" href={address} target="_blank" rel="noopener">
        Approve on {new URL(address).host}
      </a>
      <span className="help">It opens in a new tab and works for 15 minutes. Approve there, then come back here. This page notices it by itself.</span>
      {trouble.length > 0 && (
        <details className="found">
          <summary>If that page shows an error</summary>
          <dl className="what-helps">
            {trouble.map(({ sees, helps }) => (
              <div key={sees}>
                <dt>{sees}</dt>
                <dd>
                  <WithLinks text={helps} />
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  )
}

interface PickerProps {
  connector: ConnectorInfo
  needs: NeedsConnection
  value: string | undefined
  accounts: Accounts | undefined
  onReload: () => void
  onChange: (id: string | undefined) => void
}

/** Chooses the account for one step, or adds one without leaving the workflow. */
export function AccountPicker({ connector, needs, value, accounts, onReload, onChange }: PickerProps) {
  const id = useId()
  const [adding, setAdding] = useState(false)
  if (!accounts) return null
  const mine = accounts.connections.filter((c) => c.connector === connector.key)
  const chosen = mine.find((c) => c.id === value)
  const none = mine.length === 0 && value === undefined && needs === 'required'

  return (
    <div className="field">
      {!none && (
        <label className="label" htmlFor={id}>
          Account
        </label>
      )}
      {none && !adding && (
        <button type="button" className="fit" onClick={() => setAdding(true)}>
          Connect {connector.name}
        </button>
      )}
      {!none && (
        <select
          id={id}
          value={adding ? 'new' : (value ?? '')}
          onChange={(e) => {
            setAdding(e.target.value === 'new')
            if (e.target.value !== 'new') onChange(e.target.value || undefined)
          }}
        >
          <option value="">{needs === 'required' ? 'Choose…' : 'No account needed'}</option>
          {mine.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.state === 'ready' ? '' : ' (needs you)'}
            </option>
          ))}
          {value !== undefined && !chosen && <option value={value}>Deleted account</option>}
          <option value="new">Add an account…</option>
        </select>
      )}
      {chosen && !adding && chosen.state === 'needs approval' && <Approve id={chosen.id} onReady={onReload} />}
      {chosen && !adding && chosen.state === 'needs reconnecting' && (
        <span className="help">
          This account needs you. <Link href={`/connections/${chosen.id}`}>Open it</Link>
        </span>
      )}
      {chosen && !adding && chosen.state === 'ready' && chosen.problem !== null && (
        <span className="help">
          Something was missing when Lintel tested this account. <Link href={`/connections/${chosen.id}`}>See what it is</Link>
        </span>
      )}
      {adding && (
        <div className="list-row">
          <ConnectionForm
            connector={connector}
            returnAddress={accounts.returnAddress}
            onCancel={() => setAdding(false)}
            onSaved={(newId) => {
              setAdding(false)
              onChange(newId)
              onReload()
            }}
          />
        </div>
      )}
    </div>
  )
}
