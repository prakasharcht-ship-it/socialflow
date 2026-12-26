import { useEffect, useId, useState, type ReactNode } from 'react'
import { EVERY, USUAL_EVERY, type ConnectorInfo, type Example, type Json, type JsonObject, type TriggerDefinition, type TriggerPreview, type WorkflowDetail } from '#shared'
import { AccountPicker, type Accounts } from '../ConnectionForm.tsx'
import { Fields } from '../Fields.tsx'
import { api, reasons } from '../lib.ts'
import { CopyBox, Data, Problems } from '../parts.tsx'
import { asPictures, Thumbs, whereFrom } from './data.tsx'

export type TriggerInfo = ConnectorInfo['triggers'][number]

interface SettingsProps {
  connector: ConnectorInfo
  info: TriggerInfo
  trigger: TriggerDefinition
  accounts: Accounts | undefined
  onReloadAccounts: () => void
  onChange: (trigger: TriggerDefinition) => void
}

/** The boxes for what starts a workflow. */
export function StartSettings({ connector, info, trigger, accounts, onReloadAccounts, onChange }: SettingsProps) {
  const id = useId()
  return (
    <>
      {info.connection && (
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
      <Fields fields={info.fields} values={trigger.input} source={{ connector: trigger.connector, kind: 'trigger', part: trigger.trigger, connection: trigger.connection }} onChange={(input) => onChange({ ...trigger, input })} />
      {info.kind === 'check' && (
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
      {info.kind === 'clock' && <NextTimes trigger={trigger} />}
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
        if (live) (setPreview(undefined), setProblems(reasons(error)))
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

// ---- Example data, for the steps that come after

interface ExampleProps {
  workflow: WorkflowDetail
  info: TriggerInfo
  trigger: TriggerDefinition
  example: Example
  listening: boolean
  /** Everything has to be on the server before Lintel can look or listen. */
  save: () => Promise<boolean>
  onReload: () => void
  onNewAddress: () => void
}

export function StartExample({ workflow, info, trigger, example, listening, save, onReload, onNewAddress }: ExampleProps) {
  const [typing, setTyping] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const tell = async (work: () => Promise<unknown>) => {
    setProblems([])
    try {
      if (!(await save())) return
      await work()
      onReload()
    } catch (error) {
      setProblems(reasons(error))
    }
  }
  const keep = (data: Json) => tell(() => api('PUT', `/workflows/${workflow.id}/example`, { data }).then(() => setTyping(false)))
  const typed = info.kind === 'webhook' || info.kind === 'manual'

  return (
    <>
      <h3>Example data</h3>
      <p className="help">{info.kind === 'clock' ? 'The next steps can use what the clock says.' : info.kind === 'call' ? 'The next steps are tested with the examples that you type on this page.' : 'The next steps show you these values to pick from, and are tested with them.'}</p>
      {info.kind === 'webhook' && (
        <CopyBox label="Your secret address" value={workflow.webhookUrl} help="Anyone who has this address can start the workflow, so give it only to the app that should use it.">
          <button type="button" className="small" onClick={() => confirm('Make a new address? The old one stops working right away.') && onNewAddress()}>
            Make a new address
          </button>
        </CopyBox>
      )}
      {info.kind === 'webhook' && (
        <div className="field" aria-live="polite">
          {listening ? (
            <p className="note">Lintel is waiting. Send something to your address now, and it appears here. This works for 10 minutes.</p>
          ) : (
            <div className="buttons">
              <button type="button" className="small" onClick={() => tell(() => api('POST', `/workflows/${workflow.id}/listen`))}>
                Catch an example
              </button>
            </div>
          )}
        </div>
      )}
      {info.kind === 'check' && <Items trigger={trigger} chosen={example.from === 'made up' ? null : example.data} verb="Use as example" onChoose={(item) => void keep(item)} />}
      {typed && !typing && (
        <button type="button" className="small fit" onClick={() => setTyping(true)}>
          Type an example
        </button>
      )}
      {typing ? (
        <TypedStart
          kind={info.kind}
          start={example.data}
          actions={(data) => (
            <div className="buttons">
              <button type="button" disabled={data === undefined} onClick={() => void keep(data!)}>
                Use as example
              </button>
              <button type="button" className="plain" onClick={() => setTyping(false)}>
                Cancel
              </button>
            </div>
          )}
        />
      ) : (
        info.kind !== 'check' && (
          <div className="field">
            <span className="help">{whereFrom(example)}</span>
            <Data value={example.data} />
          </div>
        )
      )}
      {problems.length > 0 && <Problems list={problems} />}
    </>
  )
}

/** Looks into the app and shows what is there. It starts nothing. */
export function Items({ trigger, chosen, verb, onChoose }: { trigger: TriggerDefinition; chosen: Json; verb: string; onChoose: (item: Json) => void }) {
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
      if (found.kind === 'items' && found.items[0] !== undefined && chosen === null) onChoose(found.items[0])
    } catch (error) {
      setPreview(undefined)
      setProblems(reasons(error))
    } finally {
      setBusy(false)
    }
  }
  const items = preview?.kind === 'items' ? preview.items : chosen === null ? [] : [chosen]
  const same = JSON.stringify(chosen)
  return (
    <div className="field" aria-live="polite">
      <div className="buttons">
        <button type="button" className="small" onClick={look} disabled={busy}>
          {busy ? 'Looking' : preview ? 'Look again' : 'Look now'}
        </button>
      </div>
      <span className="help">
        {preview?.kind === 'items' ? `${preview.count === 1 ? '1 item' : `${preview.count} items`} in the list, the newest first. Looking starts nothing.` : 'Shows what Lintel would find. It starts nothing.'}
      </span>
      {problems.length > 0 && <Problems list={problems} />}
      <ul className="items">
        {items.map((item, i) => {
          const isChosen = JSON.stringify(item) === same
          return (
            <li key={i} className={isChosen ? 'chosen' : undefined}>
              <ItemHead item={item} />
              <div className="buttons">
                {isChosen ? (
                  <b className="chosen-mark">Chosen</b>
                ) : (
                  <button type="button" className="small" onClick={() => onChoose(item)}>
                    {verb}
                  </button>
                )}
              </div>
              <details className="found">
                <summary>All its data</summary>
                <Data value={item} />
              </details>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** The first text that says something, with its pictures. */
function ItemHead({ item }: { item: Json }) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return <p>{String(item)}</p>
  const pictures = Object.values(item).map(asPictures).find(Boolean)
  // The cells of a row, for example, are one level deeper.
  const values = Object.values(item).flatMap((value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.values(value) : [value]))
  const texts = values.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
  const words = texts.find((text) => /\s/.test(text.trim())) ?? texts.find((text) => !text.startsWith('http')) ?? 'An item without text'
  return (
    <div className="item-head">
      {pictures && <Thumbs list={pictures} />}
      <p className="message">{words}</p>
    </div>
  )
}

interface TypedProps {
  kind: TriggerInfo['kind']
  start: Json
  actions: (data: Json | undefined) => ReactNode
}

/** Data that you type yourself: as names with values, or as JSON if it is more complicated than that. */
export function TypedStart({ kind, start, actions }: TypedProps) {
  const id = useId()
  const whole: JsonObject = start !== null && typeof start === 'object' && !Array.isArray(start) ? start : {}
  const body = kind === 'call' ? whole : (whole['body'] ?? {})
  const flat = body !== null && typeof body === 'object' && !Array.isArray(body) && Object.values(body).every((value) => value === null || typeof value !== 'object')
  const [asJson, setAsJson] = useState(!flat)
  const [pairs, setPairs] = useState(() => (flat ? Object.entries(body as JsonObject).map(([name, value]) => ({ name, value: value === null ? '' : String(value) })) : []))
  const [text, setText] = useState(JSON.stringify(body, null, 2))

  let given: Json | undefined
  if (asJson) {
    try {
      given = JSON.parse(text) as Json
    } catch {
      given = undefined
    }
  } else given = Object.fromEntries(pairs.filter((pair) => pair.name.trim() !== '').map(({ name, value }) => [name.trim(), asValue(value)]))
  const data = given === undefined || kind === 'call' ? given : kind === 'webhook' ? { method: 'POST', query: {}, ...whole, body: given } : { ...whole, body: given }

  return (
    <div className="form">
      {asJson ? (
        <div className="field">
          <label className="label" htmlFor={id}>
            Data as JSON
          </label>
          <textarea id={id} className="code-box" rows={8} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoCapitalize="none" />
          {given === undefined && <span className="error-text">This is not valid JSON yet. Check the quotes and commas.</span>}
        </div>
      ) : (
        <fieldset className="field list pairs">
          <legend className="label">Data</legend>
          {pairs.map((pair, i) => {
            const set = (change: object) => setPairs(pairs.map((old, j) => (j === i ? { ...old, ...change } : old)))
            return (
              <div className="pair" key={i}>
                <input aria-label="Name" placeholder="Name" value={pair.name} autoCapitalize="none" onChange={(e) => set({ name: e.target.value })} />
                <input aria-label={`Value of ${pair.name || 'this one'}`} placeholder="Value" value={pair.value} onChange={(e) => set({ value: e.target.value })} />
                <button type="button" className="plain" aria-label={`Remove ${pair.name || 'this one'}`} onClick={() => setPairs(pairs.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
            )
          })}
          <div className="buttons">
            <button type="button" className="small" onClick={() => setPairs([...pairs, { name: '', value: '' }])}>
              {pairs.length === 0 ? 'Add one' : 'Add another'}
            </button>
            <button type="button" className="plain" onClick={() => (setText(JSON.stringify(given, null, 2)), setAsJson(true))}>
              Write it as JSON
            </button>
          </div>
        </fieldset>
      )}
      {actions(data)}
    </div>
  )
}

/** 1200 is a number. 0987 and +91 98 are not, they are text. */
function asValue(text: string): Json {
  return text !== '' && String(Number(text)) === text && Number.isSafeInteger(Math.trunc(Number(text))) ? Number(text) : text
}
