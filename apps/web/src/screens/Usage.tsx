import { useEffect, useId, useState } from 'react'
import type { FreeUse, Usage as Values } from '#shared'
import { api, reasons, upcoming, useLoad, useTitle } from '../lib.ts'
import { Link, Loading, Problem, Problems, Question } from '../parts.tsx'

/** From here on, Lintel also sends an alert. */
const NEARLY = 0.8

export function Usage() {
  useTitle('Usage')
  const { data, error, reload } = useLoad<Values>('/usage')
  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data) return <Loading what="Counting" />
  const { month, used, limit, workflows, months, ai, queue, room } = data
  return (
    <>
      <h1>Usage</h1>
      <div className="questions">
        <Question title={`Actions in ${inWords(month)}`} detail="One action is one step that worked in an app: a post, a row, an email, or a text from the AI. Starts, filters, waiting and failed steps do not count.">
          <div className="field">
            <p className="big">
              <b>{used.toLocaleString()}</b> {limit !== null && `of ${limit.toLocaleString()}`}
            </p>
            {limit !== null && <Bar share={used / limit} warns />}
            {limit !== null && used < limit && used / limit >= NEARLY && <p className="note">You are close to your limit.</p>}
            {limit !== null && used >= limit && <p className="note">Your limit is reached. Runs wait until the next month starts, or until you raise the limit.</p>}
          </div>
          <Limit limit={limit} reload={reload} />
        </Question>
        {workflows.length > 0 && (
          <Question title="By workflow" detail={`Actions in ${inWords(month)}.`}>
            <Bars rows={workflows.map(({ id, name, actions }) => ({ key: id ?? '', name: id ? <Link href={`/workflows/${id}`}>{name}</Link> : 'Deleted workflows', value: actions }))} />
          </Question>
        )}
        {months.length > 1 && (
          <Question title="By month" detail="All workflows together.">
            <Bars rows={months.map((one) => ({ key: one.month, name: inWords(one.month), value: one.actions }))} />
          </Question>
        )}
        <Question title="What is free" detail="Lintel runs on the free plan of your Cloudflare account. If something is used up, it waits or tells you. It never costs money by itself.">
          <ul className="bars">
            <Free name="AI texts today" use={ai} about="Enough for about 100 captions a day." />
            <Free name="Steps today" use={queue} about="Enough for about 3,300 steps a day." />
            <li>
              <span>Room for your data</span>
              <b>
                {megabytes(room.used)} of {megabytes(room.all)} MB
              </b>
              <Bar share={room.used / room.all} warns />
              <span className="help">
                To make room, keep finished runs for fewer days in <Link href="/settings">Settings</Link>.
              </span>
            </li>
          </ul>
        </Question>
      </div>
    </>
  )
}

function Free({ name, use: { used, free, resetsAt }, about }: { name: string; use: FreeUse; about: string }) {
  const share = used / free
  return (
    <li>
      <span>{name}</span>
      <b>{used === 0 ? 'Not used yet' : share >= 1 ? 'Used up' : share < 0.01 ? 'Less than 1%' : `${Math.floor(share * 100)}%${share >= NEARLY ? ', nearly used up' : ''}`}</b>
      <Bar share={share} warns />
      <span className="help">
        {about} It starts anew {upcoming(resetsAt)}.
      </span>
    </li>
  )
}

/** The words next to it say the same, so it is only for the eyes. */
function Bar({ share, warns = false }: { share: number; warns?: boolean }) {
  const width = share <= 0 ? 0 : Math.max(1, Math.min(100, share * 100))
  return (
    <span className={`bar${warns ? ' of-all' : ''}${warns && share >= NEARLY ? ' nearly' : ''}`} aria-hidden="true">
      <span style={{ width: `${width}%` }} />
    </span>
  )
}

function Bars({ rows }: { rows: { key: string; name: React.ReactNode; value: number }[] }) {
  const most = Math.max(...rows.map((row) => row.value), 1)
  return (
    <ul className="bars">
      {rows.map(({ key, name, value }) => (
        <li key={key}>
          <span>{name}</span>
          <b>{value.toLocaleString()}</b>
          <Bar share={value / most} />
        </li>
      ))}
    </ul>
  )
}

function Limit({ limit, reload }: { limit: number | null; reload: () => void }) {
  const id = useId()
  const [value, setValue] = useState(limit === null ? '' : String(limit))
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => setValue(limit === null ? '' : String(limit)), [limit])
  const save = async (monthLimit: number | null) => {
    setBusy(true)
    setProblems([])
    try {
      await api('PATCH', '/settings', { monthLimit })
      reload()
    } catch (error) {
      setProblems(reasons(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="field"
      onSubmit={(event) => {
        event.preventDefault()
        void save(Number(value))
      }}
    >
      <label className="label" htmlFor={id}>
        Most actions in a month<span className="optional"> (optional)</span>
      </label>
      <div className="short-form">
        <input id={id} type="number" inputMode="numeric" min={1} required placeholder="No limit" value={value} onChange={(e) => setValue(e.target.value)} />
        <button disabled={busy || value === '' || value === String(limit ?? '')}>Save</button>
        {limit !== null && (
          <button type="button" className="plain" disabled={busy} onClick={() => void save(null)}>
            Take the limit away
          </button>
        )}
      </div>
      <span className="help">At this number, every run waits. You get an alert at 80%, and again when it is reached.</span>
      {problems.length > 0 && <Problems list={problems} />}
    </form>
  )
}

/** 2026-12 is December 2026. */
function inWords(month: string): string {
  return new Date(`${month}-15T12:00:00`).toLocaleDateString('en', { month: 'long', year: 'numeric' })
}

function megabytes(bytes: number): string {
  const amount = bytes / 1_000_000
  return amount < 10 ? amount.toFixed(1) : String(Math.round(amount))
}
