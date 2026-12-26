import { useEffect, useId, useState } from 'react'
import { EVERY, USUAL_EVERY, type ConnectorInfo, type Json, type TriggerDefinition, type TriggerPreview } from '#shared'
import { AccountPicker, type Accounts } from './ConnectionForm.tsx'
import { Fields, startValues } from './Fields.tsx'
import { api, type ApiError } from './lib.ts'
import { Data, Problems } from './parts.tsx'

export type TriggerInfo = ConnectorInfo['triggers'][number]

interface Props {
  connectors: ConnectorInfo[]
  trigger: TriggerDefinition
  accounts: Accounts | undefined
  onReloadAccounts: () => void
  onChange: (trigger: TriggerDefinition) => void
  /** Real data from the app, to pick from in later steps. */
  onLooked: (data: Json) => void
}

/** Everything about what starts a workflow. */
export function TriggerSettings({ connectors, trigger, accounts, onReloadAccounts, onChange, onLooked }: Props) {
  const id = useId()
  const connector = connectors.find((c) => c.key === trigger.connector)
  const info = connector?.triggers.find((t) => t.key === trigger.trigger)
  return (
    <>
      <select
        aria-label="What starts it"
        value={`${trigger.connector}/${trigger.trigger}`}
        onChange={(e) => {
          const [app, key] = e.target.value.split('/')
          const next = connectors.find((c) => c.key === app)?.triggers.find((t) => t.key === key)
          onChange({ connector: app!, trigger: key!, ...(next?.kind === 'check' ? { every: USUAL_EVERY } : {}), input: startValues(next?.fields ?? []) })
        }}
      >
        {connectors.flatMap((c) =>
          c.triggers.map((t) => (
            <option key={`${c.key}/${t.key}`} value={`${c.key}/${t.key}`}>
              {t.name}
            </option>
          )),
        )}
      </select>
      <p className="help">{info?.description}</p>
      {connector && info?.connection && (
        <AccountPicker
          connector={connector}
          needs={info.connection}
          value={trigger.connection}
          accounts={accounts}
          onReload={onReloadAccounts}
          onChange={(connection) => {
            const { connection: _, ...rest } = trigger
            onChange(connection === undefined ? rest : { ...rest, connection })
          }}
        />
      )}
      <Fields fields={info?.fields ?? []} values={trigger.input} data={[]} onChange={(input) => onChange({ ...trigger, input })} />
      {info?.kind === 'check' && (
        <div className="field">
          <label className="label" htmlFor={id}>
            How often to look
          </label>
          <select id={id} value={trigger.every ?? USUAL_EVERY} onChange={(e) => onChange({ ...trigger, every: Number(e.target.value) })}>
            {EVERY.map((minutes) => (
              <option key={minutes} value={minutes}>
                {every(minutes)}
              </option>
            ))}
          </select>
        </div>
      )}
      {info?.kind === 'clock' && <NextTimes trigger={trigger} />}
      {info?.kind === 'check' && <LookNow trigger={trigger} onLooked={onLooked} />}
    </>
  )
}

function every(minutes: number): string {
  if (minutes < 60) return `Every ${minutes} minutes`
  if (minutes === 60) return 'Every hour'
  return minutes === 1440 ? 'Once a day' : `Every ${minutes / 60} hours`
}

function NextTimes({ trigger }: { trigger: TriggerDefinition }) {
  const [preview, setPreview] = useState<TriggerPreview>()
  const [problems, setProblems] = useState<string[]>([])
  const key = JSON.stringify(trigger)
  useEffect(() => {
    let live = true
    const timer = setTimeout(async () => {
      try {
        const next = await api<TriggerPreview>('POST', '/triggers/preview', { trigger })
        if (live) (setPreview(next), setProblems([]))
      } catch (error) {
        if (live) (setPreview(undefined), setProblems((error as ApiError).problems))
      }
    }, 400)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key])

  if (problems.length > 0) return <Problems list={problems} />
  if (preview?.kind !== 'times') return null
  const { timeZone } = preview
  return (
    <div className="field" aria-live="polite">
      <span className="label">The next times</span>
      <ul>
        {preview.times.map((time) => (
          <li key={time}>{new Date(time).toLocaleString(undefined, { timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}</li>
        ))}
      </ul>
    </div>
  )
}

function LookNow({ trigger, onLooked }: { trigger: TriggerDefinition; onLooked: (data: Json) => void }) {
  const [preview, setPreview] = useState<TriggerPreview>()
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const key = JSON.stringify(trigger)
  // What was found with other settings says nothing about these.
  useEffect(() => (setPreview(undefined), setProblems([])), [key])

  const look = async () => {
    setBusy(true)
    setProblems([])
    try {
      const found = await api<TriggerPreview>('POST', '/triggers/preview', { trigger })
      setPreview(found)
      if (found.kind === 'items' && found.items[0] !== undefined) onLooked(found.items[0])
    } catch (error) {
      const { problems: list, message } = error as ApiError
      setPreview(undefined)
      setProblems(list.length > 0 ? list : [message])
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="field" aria-live="polite">
      <div className="buttons">
        <button type="button" className="small" onClick={look} disabled={busy}>
          {busy ? 'Looking' : 'Look now'}
        </button>
      </div>
      <span className="help">Shows what Lintel would find. It starts nothing.</span>
      {problems.length > 0 && <Problems list={problems} />}
      {preview?.kind === 'items' && (
        <>
          <p>
            <b>{preview.count === 1 ? '1 item' : `${preview.count} items`} in the list.</b> They all count as old when you switch the workflow on.
          </p>
          {preview.items.map((item, i) => (
            <details key={i} className="found">
              <summary>{i === 0 ? 'The newest one' : `Number ${i + 1}`}</summary>
              <Data value={item} />
            </details>
          ))}
        </>
      )}
    </div>
  )
}
