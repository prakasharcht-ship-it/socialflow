import { useEffect, useId, useState } from 'react'
import { isShown, type CallableWorkflow, type Choice, type Field, type Json, type JsonObject } from '#shared'
import { useData } from './editor/data.tsx'
import { TokenBox } from './editor/TokenBox.tsx'
import { api, useLoad } from './lib.ts'
import { Link, Problems } from './parts.tsx'

/** Where the choices of a "live" dropdown come from. */
export interface Source {
  connector: string
  action: string
  connection: string | undefined
}

interface Props {
  fields: Field[]
  values: JsonObject
  onChange: (values: JsonObject) => void
  /** The secret boxes were filled in before, and may stay empty. */
  secretsSaved?: boolean
  source?: Source
}

/** Draws the boxes of any connector from its definition. Inside the editor, they also take data from earlier steps. */
export function Fields({ fields, values, onChange, secretsSaved = false, source }: Props) {
  return fields
    .filter((field) => field.type !== 'id' && isShown(field, fields, values))
    .map((field) => {
      const value = values[field.key] ?? field.default ?? null
      const change = (next: Json) => onChange({ ...values, [field.key]: next })
      if (field.type === 'handOver') {
        const workflow = values[fields.find((other) => other.type === 'workflow')?.key ?? '']
        return <HandOver key={field.key} field={field} workflow={String(workflow ?? '')} value={value} onChange={change} />
      }
      return <Box key={field.key} field={field} value={value} secretsSaved={secretsSaved} source={source} onChange={change} />
    })
}

interface BoxProps {
  field: Field
  value: Json
  secretsSaved: boolean
  source: Source | undefined
  onChange: (value: Json) => void
}

function Box({ field, value, secretsSaved, source, onChange }: BoxProps) {
  const id = useId()
  const data = useData()
  if (field.type === 'list') return <Rows field={field} value={value} onChange={onChange} />

  const words = (
    <>
      {field.label}
      {!field.required && !field.mayTurnOutEmpty && field.type !== 'dropdown' && field.type !== 'yesNo' && <span className="optional"> (optional)</span>}
    </>
  )
  const label = (
    <label className="label" htmlFor={id}>
      {words}
    </label>
  )
  const help = field.help && (
    <span className="help" id={`${id}-help`}>
      {field.help}
    </span>
  )
  const describedBy = field.help ? `${id}-help` : undefined

  if (field.type === 'dropdown' && field.live) {
    return (
      <div className="field">
        {label}
        <LiveChoices id={id} describedBy={describedBy} field={field.key} source={source} value={String(value ?? '')} onChange={onChange} />
        {help}
      </div>
    )
  }
  if (field.type === 'workflow') {
    return (
      <div className="field">
        {label}
        <Workflows id={id} describedBy={describedBy} value={String(value ?? '')} onChange={onChange} />
        {help}
      </div>
    )
  }
  if (field.type === 'dropdown') {
    return (
      <div className="field">
        {label}
        <select id={id} aria-describedby={describedBy} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {value === null && <option value="">Choose…</option>}
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {help}
      </div>
    )
  }
  if (field.type === 'yesNo') {
    return (
      <div className="field check">
        <input id={id} type="checkbox" checked={value === true} aria-describedby={describedBy} onChange={(e) => onChange(e.target.checked)} />
        {label}
        {help}
      </div>
    )
  }
  if (field.type === 'timeZone') {
    return (
      <div className="field">
        {label}
        <TimeZones id={id} value={String(value ?? '')} onChange={onChange} />
        {help}
      </div>
    )
  }
  if (field.type === 'time' || field.type === 'secret') {
    return (
      <div className="field">
        {label}
        <input
          id={id}
          type={field.type === 'time' ? 'time' : 'password'}
          autoComplete={field.type === 'time' ? 'off' : 'new-password'}
          aria-describedby={describedBy}
          placeholder={field.type === 'secret' && secretsSaved ? 'Saved. Type to replace it' : undefined}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        />
        {help}
      </div>
    )
  }
  const text = value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  const long = field.type === 'longText' || field.type === 'json'
  const code = field.type === 'json'
  if (data && !field.typed) {
    return (
      <div className="field">
        <span className="label" id={`${id}-label`} onClick={() => document.getElementById(id)?.focus()}>
          {words}
        </span>
        <TokenBox id={id} label={field.label} labelledBy={`${id}-label`} describedBy={describedBy} long={long} code={code} placeholder={field.placeholder} text={text} onChange={onChange} />
        {help}
      </div>
    )
  }
  const shared = {
    id,
    value: text,
    placeholder: field.placeholder,
    'aria-describedby': describedBy,
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  }
  return (
    <div className="field">
      {label}
      {long ? <textarea rows={code ? 5 : 3} className={code ? 'code-box' : undefined} {...shared} /> : <input type="text" {...shared} />}
      {help}
    </div>
  )
}

/** A dropdown with what is in your account right now. */
function LiveChoices({ id, describedBy, field, source, value, onChange }: { id: string; describedBy: string | undefined; field: string; source: Source | undefined; value: string; onChange: (value: string) => void }) {
  const [round, setRound] = useState(0)
  const [found, setFound] = useState<{ choices?: Choice[]; problem?: string }>({})
  const { connector, action, connection } = source ?? {}
  useEffect(() => {
    setFound({})
    if (!connection) return
    let live = true
    api<Choice[]>('POST', '/choices', { connector, action, field, connection }).then(
      (choices) => {
        if (!live) return
        setFound({ choices })
        // With only one possible answer there is nothing to ask.
        if (value === '' && choices.length === 1) onChange(choices[0]!.value)
      },
      (error: Error) => live && setFound({ problem: error.message }),
    )
    return () => {
      live = false
    }
  }, [connector, action, field, connection, round])

  const { choices, problem } = found
  if (!connection) return <span className="help">Choose the account first.</span>
  return (
    <>
      <select id={id} aria-describedby={describedBy} value={value} disabled={!choices && !problem} onChange={(e) => onChange(e.target.value)}>
        {value === '' && <option value="">{choices || problem ? 'Choose…' : 'Loading your list'}</option>}
        {value !== '' && !choices?.some((c) => c.value === value) && <option value={value}>{choices ? 'What you chose is no longer there' : 'As you chose before'}</option>}
        {choices?.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
      {problem && <Problems list={[problem]} />}
      {problem && (
        <div className="buttons">
          <button type="button" className="small" onClick={() => setRound(round + 1)}>
            Load the list again
          </button>
        </div>
      )}
    </>
  )
}

/** Your workflows that can be used as a step. */
function Workflows({ id, describedBy, value, onChange }: { id: string; describedBy: string | undefined; value: string; onChange: (value: string) => void }) {
  const { data, error } = useLoad<CallableWorkflow[]>('/callable')
  if (error && !data) return <Problems list={[error.message]} />
  if (data?.length === 0 && value === '') {
    return (
      <span className="help">
        You have no workflow for this yet. <Link href="/new">Make a new one</Link> that starts with “When another workflow uses this one”, and publish it. Then you can choose it here.
      </span>
    )
  }
  return (
    <>
      <select id={id} aria-describedby={describedBy} value={value} disabled={!data} onChange={(e) => onChange(e.target.value)}>
        {value === '' && <option value="">{data ? 'Choose…' : 'Loading your workflows'}</option>}
        {value !== '' && !data?.some((workflow) => workflow.id === value) && <option value={value}>{data ? 'What you chose can not be used any more' : 'As you chose before'}</option>}
        {data?.map((workflow) => (
          <option key={workflow.id} value={workflow.id}>
            {workflow.name}
          </option>
        ))}
      </select>
      {value !== '' && (
        <Link className="help" href={`/workflows/${value}`}>
          Open that workflow
        </Link>
      )}
    </>
  )
}

/** One box for each thing that the chosen workflow is given. */
function HandOver({ field, workflow, value, onChange }: { field: Field; workflow: string; value: Json; onChange: (value: Json) => void }) {
  const { data } = useLoad<CallableWorkflow[]>('/callable')
  const chosen = data?.find((w) => w.id === workflow)
  if (!chosen) return null
  const values = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const boxes = chosen.given.map(({ name, example }): Field => ({ key: name, label: name, type: 'longText', placeholder: example }))
  return (
    <fieldset className="field list">
      <legend className="label">{field.label}</legend>
      {boxes.length === 0 ? (
        <span className="help">Nothing. “{chosen.name}” does not ask for any data.</span>
      ) : (
        <div className="list-row">
          <Fields fields={boxes} values={values} onChange={onChange} />
        </div>
      )}
    </fieldset>
  )
}

function Rows({ field, value, onChange }: { field: Field; value: Json; onChange: (value: Json) => void }) {
  const rows = Array.isArray(value) ? (value as JsonObject[]) : []
  const id = useId()
  const itsId = field.fields?.find((inner) => inner.type === 'id')?.key
  const swap = (i: number) => onChange([...rows.slice(0, i - 1), rows[i]!, rows[i - 1]!, ...rows.slice(i + 1)])
  return (
    <fieldset className="field list" aria-describedby={field.help ? id : undefined}>
      <legend className="label">
        {field.label}
        {!field.required && !field.mayTurnOutEmpty && <span className="optional"> (optional)</span>}
      </legend>
      {field.help && (
        <span className="help" id={id}>
          {field.help}
        </span>
      )}
      {rows.map((row, i) => (
        <div className="list-row" key={itsId ? String(row[itsId]) : i}>
          <Fields fields={field.fields ?? []} values={row} onChange={(next) => onChange(rows.map((old, j) => (j === i ? next : old)))} />
          <div className="buttons">
            {i > 0 && (
              <button type="button" className="plain" onClick={() => swap(i)}>
                Move up
              </button>
            )}
            <button type="button" className="plain" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              Remove this {field.one ?? 'one'}
            </button>
          </div>
        </div>
      ))}
      <button type="button" className="small" onClick={() => onChange([...rows, startValues(field.fields ?? [])])}>
        {rows.length === 0 ? `Add ${field.one ? `a ${field.one}` : 'one'}` : ['Add another', field.one].filter(Boolean).join(' ')}
      </button>
    </fieldset>
  )
}

/** Some browsers still use old names for these cities. */
const NEW_NAMES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
}
const newName = (zone: string) => NEW_NAMES[zone] ?? zone

function TimeZones({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const zones = [...new Set([...Intl.supportedValuesOf('timeZone').map(newName), 'UTC', ...(value === '' ? [] : [value])])].sort()
  const regions = new Map<string, string[]>()
  for (const zone of zones) {
    const region = zone.includes('/') ? zone.split('/')[0]! : 'Other'
    regions.set(region, [...(regions.get(region) ?? []), zone])
  }
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {value === '' && <option value="">Choose…</option>}
      {[...regions].map(([region, list]) => (
        <optgroup key={region} label={region}>
          {list.map((zone) => (
            <option key={zone} value={zone}>
              {zone.split('/').slice(1).join(', ').replaceAll('_', ' ') || zone}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

/** The values a new step starts with. */
export function startValues(fields: Field[]): JsonObject {
  const values: JsonObject = {}
  for (const field of fields) {
    if (field.default !== undefined) values[field.key] = field.default
    else if (field.type === 'id') values[field.key] = crypto.randomUUID().slice(0, 8)
    else if (field.type === 'timeZone') values[field.key] = newName(Intl.DateTimeFormat().resolvedOptions().timeZone)
    else if (field.type === 'list' && field.required) values[field.key] = [startValues(field.fields ?? [])]
  }
  return values
}
