import { createContext, use, useEffect, useState } from 'react'
import { lookUp, type Example, type Json, type Picture } from '#shared'
import { when } from '../lib.ts'

/** Everything that one earlier part of the workflow gives to the later ones. */
export interface Source {
  /** "trigger" or the key of the step. */
  key: string
  /** "Start" or the number of the step. */
  mark: string
  app: string
  example: Example
}

export interface Pickable {
  label: string
  insert: (path: string) => void
}

interface DataTools {
  sources: Source[]
  /** Tells which box gets the data that you tap. */
  use: (id: string, box: Pickable) => void
  add: (id: string, box: Pickable) => () => void
  /** On a phone, the list opens when you ask for it. */
  open: (id: string) => void
}

export const DataContext = createContext<DataTools | null>(null)
export const useData = () => use(DataContext)

const split = (path: string) => path.split(/[.[\]]+/).filter(Boolean)

/** videosLeftOut is "videos left out". */
const spoken = (key: string) => key.replace(/([a-z\d])([A-Z])(?=[a-z])/g, (_, before: string, capital: string) => `${before} ${capital.toLowerCase()}`)

/** trigger.pictures[0].url is "pictures 1 url" of the start. */
export function nameOf(path: string, sources: Source[]): { mark: string; label: string; state: 'fine' | 'unknown' | 'gone' } {
  const [root = '', ...rest] = split(path.trim())
  const label = rest.map((part) => (/^\d+$/.test(part) ? Number(part) + 1 : spoken(part))).join(' ') || 'everything'
  const source = sources.find((s) => s.key === root)
  if (!source) return { mark: '?', label, state: 'gone' }
  const there = source.example.from === 'made up' || lookUp({ [root]: source.example.data }, path) !== undefined
  return { mark: source.mark, label, state: there ? 'fine' : 'unknown' }
}

/** The server speaks of {{step1.text}}. People see “text” from step 1. */
export function withNames(text: string, sources: Source[]): string {
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, path: string) => {
    const { mark, label } = nameOf(path, sources)
    return `“${label}” from ${mark === '?' ? 'a deleted step' : mark === 'Start' ? 'the start' : `step ${mark}`}`
  })
}

export function whereFrom({ from, at }: Example): string {
  if (from === 'made up') return 'Only a made-up example so far'
  if (from === 'clock') return 'If it ran right now'
  return `${from === 'test' ? 'From your test' : 'From the last run'}, ${when(at!)}`
}

/** What earlier steps found, with real values. A tap puts it into the box. */
export function DataList({ sources, target, onPick }: { sources: Source[]; target: string | null; onPick: (path: string) => void }) {
  return (
    <div className="data-list">
      <p className="help">{target ? `Tap something to put it into “${target}”.` : 'This step has no box for it.'}</p>
      {sources.map(({ key, mark, app, example }) => (
        <section key={key}>
          <h3>
            <span className="mark">{mark}</span> {app}
          </h3>
          <p className="help">{whereFrom(example)}</p>
          <Branch path={key} value={example.data} real={example.from !== 'made up'} disabled={target === null} onPick={onPick} />
        </section>
      ))}
    </div>
  )
}

const MOST = 60

function Branch({ path, value, real, disabled, onPick }: { path: string; value: Json; real: boolean; disabled: boolean; onPick: (path: string) => void }) {
  if (value === null || typeof value !== 'object') return <p className="help">It gives no data.</p>
  // A name with other signs in it can not be written as a path.
  const entries = Object.entries(value).filter(([key, inner]) => /^[\w -]+$/.test(key) && (Array.isArray(inner) || !isEmptyObject(inner)))
  if (entries.length === 0) return <p className="help">It gave no data.</p>
  return (
    <ul>
      {entries.slice(0, MOST).map(([key, inner]) => {
        const here = Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}`
        const name = Array.isArray(value) ? `Number ${Number(key) + 1}` : spoken(key)
        const row = (example: string, pictures?: Picture[]) => (
          <button type="button" className="datum" disabled={disabled} onClick={() => onPick(here)}>
            <span className="datum-name">{name}</span>
            <span className="datum-value">{example}</span>
            {real && pictures && <Thumbs list={pictures} />}
          </button>
        )
        if (inner === null || typeof inner !== 'object') return <li key={key}>{row(inner === null || inner === '' ? 'empty' : String(inner))}</li>
        const pictures = asPictures(inner)
        const empty = isEmptyObject(inner)
        return (
          <li key={key}>
            {Array.isArray(inner) && row(empty ? 'empty' : pictures ? (inner.length === 1 ? '1 picture' : `all ${inner.length} pictures`) : `all ${inner.length} of them`, pictures)}
            {!empty && (
              <details open={!Array.isArray(inner)}>
                <summary>{Array.isArray(inner) ? 'Only one of them' : name}</summary>
                <Branch path={here} value={Array.isArray(inner) ? inner.slice(0, 5) : inner} real={real} disabled={disabled} onPick={onPick} />
              </details>
            )}
          </li>
        )
      })}
      {entries.length > MOST && <li className="help">and {entries.length - MOST} more</li>}
    </ul>
  )
}

function isEmptyObject(value: Json): boolean {
  return value !== null && typeof value === 'object' && Object.keys(value).length === 0
}

export function asPictures(value: Json | undefined): Picture[] | undefined {
  const isPicture = (item: Json) => item !== null && typeof item === 'object' && !Array.isArray(item) && typeof item['url'] === 'string' && 'alt' in item
  return Array.isArray(value) && value.length > 0 && value.every(isPicture) ? (value as unknown as Picture[]) : undefined
}

export function Thumbs({ list }: { list: Picture[] }) {
  return (
    <span className="thumbs">
      {list.slice(0, 4).map((picture) => (
        <Thumb key={picture.url} picture={picture} />
      ))}
    </span>
  )
}

function Thumb({ picture }: { picture: Picture }) {
  const [gone, setGone] = useState(false)
  useEffect(() => setGone(false), [picture.url])
  return gone ? null : <img src={`/api/picture?${new URLSearchParams({ url: picture.url })}`} alt="" loading="lazy" onError={() => setGone(true)} />
}
