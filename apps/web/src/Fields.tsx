import { useId, useRef } from 'react'
import { isShown, type Field, type Json, type JsonObject } from '#shared'
import type { DataGroup } from './lib.ts'

interface Props {
  fields: Field[]
  values: JsonObject
  data: DataGroup[]
  onChange: (values: JsonObject) => void
}

/** Draws the boxes of any connector from its definition. */
export function Fields({ fields, values, data, onChange }: Props) {
  return fields
    .filter((field) => isShown(field, fields, values))
    .map((field) => (
      <Box key={field.key} field={field} value={values[field.key] ?? field.default ?? null} data={data} onChange={(value) => onChange({ ...values, [field.key]: value })} />
    ))
}

function Box({ field, value, data, onChange }: { field: Field; value: Json; data: DataGroup[]; onChange: (value: Json) => void }) {
  const id = useId()
  if (field.type === 'list') return <Rows field={field} value={value} data={data} onChange={onChange} />

  const label = (
    <label className="label" htmlFor={id}>
      {field.label}
      {!field.required && field.type !== 'dropdown' && field.type !== 'yesNo' && <span className="optional"> (optional)</span>}
    </label>
  )
  const help = field.help && (
    <span className="help" id={`${id}-help`}>
      {field.help}
    </span>
  )
  const describedBy = field.help ? `${id}-help` : undefined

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
  const text = value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return (
    <div className="field">
      {label}
      <TextWithData id={id} describedBy={describedBy} long={field.type === 'longText' || field.type === 'json'} code={field.type === 'json'} placeholder={field.placeholder} text={text} data={data} onChange={onChange} />
      {help}
    </div>
  )
}

function TextWithData(props: {
  id: string
  describedBy: string | undefined
  long: boolean
  code: boolean
  placeholder: string | undefined
  text: string
  data: DataGroup[]
  onChange: (text: string) => void
}) {
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const insert = (path: string) => {
    const at = box.current?.selectionStart ?? props.text.length
    const end = box.current?.selectionEnd ?? at
    const token = `{{${path}}}`
    props.onChange(props.text.slice(0, at) + token + props.text.slice(end))
    requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(at + token.length, at + token.length)
    })
  }
  const shared = {
    id: props.id,
    ref: box,
    value: props.text,
    placeholder: props.placeholder,
    'aria-describedby': props.describedBy,
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
    onChange: (e: { target: { value: string } }) => props.onChange(e.target.value),
  }
  return (
    <div className="with-data">
      {props.long ? <textarea rows={props.code ? 5 : 3} className={props.code ? 'code-box' : undefined} {...shared} /> : <input type="text" {...shared} />}
      {props.data.length > 0 && (
        <select className="insert" aria-label="Insert data from an earlier step" value="" onChange={(e) => e.target.value && insert(e.target.value)}>
          <option value="">Insert data</option>
          {props.data.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.items.map((item) => (
                <option key={item.path} value={item.path}>
                  {item.path.split('.').slice(1).join('.') || item.path}: {item.example}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
    </div>
  )
}

function Rows({ field, value, data, onChange }: { field: Field; value: Json; data: DataGroup[]; onChange: (value: Json) => void }) {
  const rows = Array.isArray(value) ? (value as JsonObject[]) : []
  const id = useId()
  return (
    <fieldset className="field list" aria-describedby={field.help ? id : undefined}>
      <legend className="label">
        {field.label}
        {!field.required && <span className="optional"> (optional)</span>}
      </legend>
      {field.help && (
        <span className="help" id={id}>
          {field.help}
        </span>
      )}
      {rows.map((row, i) => (
        <div className="list-row" key={i}>
          <Fields fields={field.fields ?? []} values={row} data={data} onChange={(next) => onChange(rows.map((old, j) => (j === i ? next : old)))} />
          <button type="button" className="plain" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            Remove this one
          </button>
        </div>
      ))}
      <button type="button" className="small" onClick={() => onChange([...rows, startValues(field.fields ?? [])])}>
        {rows.length === 0 ? 'Add one' : 'Add another'}
      </button>
    </fieldset>
  )
}

/** The values a new step starts with. */
export function startValues(fields: Field[]): JsonObject {
  const values: JsonObject = {}
  for (const field of fields) {
    if (field.default !== undefined) values[field.key] = field.default
    else if (field.type === 'list' && field.required) values[field.key] = [startValues(field.fields ?? [])]
  }
  return values
}
