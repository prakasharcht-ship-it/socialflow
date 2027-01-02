import { useState, type AnchorHTMLAttributes, type ReactNode } from 'react'
import type { ConnectorInfo, Json, RunStatus, RunStepDetail } from '#shared'
import { DRAWN, FILLED } from './symbols.ts'
import { go, look, reasons, useTitle, type ApiError } from './lib.ts'

export function Link({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        go(href)
      }}
    />
  )
}

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 24 18" aria-hidden="true">
        <path d="M0 0h24v6H0zM4 6h4v12H4zM16 6h4v12h-4z" />
      </svg>
      Lintel
    </span>
  )
}

/** The symbol of an app. Its name always stands next to it, so it says nothing by itself. */
export function Tile({ app, sign, className = '' }: { app: string; sign?: string | undefined; className?: string }) {
  const path = FILLED[app] ?? DRAWN[app]
  return (
    <span className={`tile ${className}`} aria-hidden="true">
      {path ? (
        <svg viewBox="0 0 24 24" className={FILLED[app] ? 'filled' : 'drawn'}>
          <path d={path} />
        </svg>
      ) : (
        sign
      )}
    </span>
  )
}

/** The symbols of a whole workflow, each app once, in the order of the work. */
export function Tiles({ apps }: { apps: string[] }) {
  return (
    <span className="tiles" aria-hidden="true">
      {[...new Set(apps)].map((app) => (
        <Tile key={app} app={app} />
      ))}
    </span>
  )
}

const STATUS: Record<RunStatus | RunStepDetail['status'], { label: string; tone: string }> = {
  waiting: { label: 'Waiting for its turn', tone: 'quiet' },
  running: { label: 'Running', tone: 'busy' },
  delayed: { label: 'Delayed', tone: 'busy' },
  success: { label: 'Done', tone: 'good' },
  filtered: { label: 'Stopped as planned', tone: 'quiet' },
  error: { label: 'Failed', tone: 'bad' },
  retrying: { label: 'Will try again', tone: 'busy' },
  'on hold': { label: 'Needs you', tone: 'you' },
  stopped: { label: 'Stopped by you', tone: 'quiet' },
  'not reached': { label: 'Not reached', tone: 'none' },
  'not needed': { label: 'Not needed', tone: 'none' },
}

export const RUN_STATUSES: RunStatus[] = ['success', 'filtered', 'error', 'on hold', 'delayed', 'retrying', 'running', 'waiting', 'stopped']

export function statusLabel(status: RunStatus | RunStepDetail['status']): string {
  return STATUS[status].label
}

export function tone(status: RunStatus | RunStepDetail['status']): string {
  return STATUS[status].tone
}

export function Status({ status, label = statusLabel(status) }: { status: RunStatus | RunStepDetail['status']; label?: string }) {
  return <span className={`status tone-${tone(status)}`}>{label}</span>
}

export function Problem({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="problem" role="alert">
      <div>{children}</div>
      {action}
    </div>
  )
}

/** Instead of a screen that could not be loaded. */
export function NotLoaded({ error, what, why, href, back, onAgain }: { error: ApiError; what: string; why: string; href: string; back: string; onAgain: () => void }) {
  return error.status === 404 ? (
    <Gone what={what} why={why} href={href} back={back} />
  ) : (
    <Problem action={<button onClick={onAgain}>Try again</button>}>{error.message}</Problem>
  )
}

/** For an address that leads nowhere any more: a beam that lost its posts. */
export function Gone({ what, why, href, back }: { what: string; why: string; href: string; back: string }) {
  useTitle(what)
  return (
    <section className="empty">
      <svg className="empty-drawing" viewBox="0 0 320 96" aria-hidden="true">
        <path d="M20 88h280" />
        <path className="ghost" d="M44 22h232v12H44zM56 34h12v54H56zM252 34h12v54h-12z" />
      </svg>
      <h1>{what}</h1>
      <p>{why}</p>
      <Link className="button main" href={href}>
        {back}
      </Link>
    </section>
  )
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="loading" role="status">
      <span className="loading-beam" aria-hidden="true" />
      {what}
    </div>
  )
}

/**
 * A workflow drawn as a structure: every step is a beam on two posts, and the
 * work travels down like a load until it reaches the ground.
 */
export function Beam({ tone, children }: { tone?: string; children: ReactNode }) {
  return <li className={`beam${tone ? ` tone-${tone}` : ''}`}>{children}</li>
}

export function Structure({ grounded, children }: { grounded: boolean; children: ReactNode }) {
  return (
    <div className={`structure${grounded ? ' grounded' : ''}`}>
      <ol>{children}</ol>
      <div className="ground" aria-hidden="true" />
    </div>
  )
}

/** The names of all the apps, in the order of the work. */
export function appsOf({ trigger, steps }: { trigger: { connector: string }; steps: string[] }, connectors: ConnectorInfo[]): string[] {
  return [trigger.connector, ...steps].map((key) => connectors.find((c) => c.key === key)?.name ?? 'Not chosen yet')
}

/** The workflow as a small beam. Yellow while it is on, grey until it is published. */
export function SmallBeam({ apps, state }: { apps: string[]; state: string }) {
  const most = 5
  return (
    <span className={`small-beam ${state}`}>
      {apps.slice(0, apps.length > most ? most - 1 : most).map((app, i) => (
        <span key={i}>{app}</span>
      ))}
      {apps.length > most && <span>and {apps.length - most + 1} more</span>}
    </span>
  )
}

/** Shows data as names and values, without any programming signs. */
export function Data({ value }: { value: Json }) {
  if (value === null || value === '') return <span className="nothing">empty</span>
  if (typeof value !== 'object') return <span className="value">{String(value)}</span>
  const entries = Object.entries(value)
  if (entries.length === 0) return <span className="nothing">empty</span>
  return (
    <dl className="data">
      {entries.slice(0, 100).map(([key, inner]) => (
        <div key={key} className={inner !== null && typeof inner === 'object' && Object.keys(inner).length > 0 ? 'nested' : undefined}>
          <dt>{Array.isArray(value) ? Number(key) + 1 : key}</dt>
          <dd>
            <Data value={inner} />
          </dd>
        </div>
      ))}
      {entries.length > 100 && <span className="nothing">and {entries.length - 100} more</span>}
    </dl>
  )
}

/** Turns web addresses inside a sentence into links. */
export function WithLinks({ text }: { text: string }) {
  return text.split(/(https:\/\/[^\s,]*[^\s,.:;!?)”"'])/).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <a key={i} href={part} target="_blank" rel="noopener">
        {part.replace('https://', '')}
      </a>
    ),
  )
}

/** What it is about on the left, and what you can do on the right. */
export function Question({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return (
    <section className="question">
      <div className="question-about">
        <h2>{title}</h2>
        <p className="help">{detail}</p>
      </div>
      <div className="question-answer">{children}</div>
    </section>
  )
}

/** One of a few answers that need a word of explanation. */
export function Answer({ group, title, detail, checked, onChoose }: { group: string; title: string; detail: string; checked: boolean; onChoose: () => void }) {
  return (
    <label className="answer">
      <input type="radio" name={group} checked={checked} onChange={onChoose} />
      <span>
        <b>{title}</b>
        <span className="help">{detail}</span>
      </span>
    </label>
  )
}

/** Something to copy into another app. */
export function CopyBox({ label, value, help, copy = 'Copy address', children }: { label: string; value: string; help: string; copy?: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="field">
      <span className="label">{label}</span>
      <output className="code">{value}</output>
      <span className="help">{help}</span>
      <div className="buttons">
        <button
          type="button"
          className="small"
          onClick={async () => {
            await navigator.clipboard.writeText(value)
            setCopied(true)
          }}
        >
          {copied ? 'Copied' : copy}
        </button>
        {children}
      </div>
    </div>
  )
}

export function Problems({ list }: { list: string[] }) {
  return (
    <Problem>
      <ul>
        {list.map((problem) => (
          <li key={problem}>
            <WithLinks text={problem} />
          </li>
        ))}
      </ul>
    </Problem>
  )
}

/** Something that is saved right away, with what came out of it. */
export function useAct(reload: () => void) {
  const [problems, setProblems] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async (work: () => Promise<string | void>) => {
    setBusy(true)
    setProblems([])
    setNote('')
    try {
      setNote((await work()) ?? '')
      reload()
    } catch (error) {
      setProblems(reasons(error))
    } finally {
      setBusy(false)
    }
  }
  const outcome: ReactNode = (
    <div aria-live="polite" className="outcome">
      {problems.length > 0 && <Problems list={problems} />}
      {note && <p className="note">{note}</p>}
    </div>
  )
  return { act, busy, outcome }
}

/** What you look for stands in the address, so that Back brings you to the same list. */
export function SearchBox({ label, value }: { label: string; value: string }) {
  return (
    <label className="search-box">
      <span className="label">{label}</span>
      <input type="search" value={value} maxLength={60} autoComplete="off" onChange={(e) => look(e.target.value === '' ? '' : `?q=${encodeURIComponent(e.target.value)}`)} />
    </label>
  )
}
