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
  const { month, used, limit, allowance, workflows, months, ai, queue, room } = data
  const isAllowance = limit !== null && limit === allowance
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
            {isAllowance && <p className="help">This is your part of what everybody here shares. The person who invited you can give you more.</p>}
            {limit !== null && used >= limit && <p className="note">Your limit is reached. Runs wait until the next month starts, or until {isAllowance ? 'you get more' : 'you raise the limit'}.</p>}
          </div>
          <Limit limit={isAllowance ? null : limit} most={allowance} reload={reload} />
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
        <Question title="What is free" detail={
            room
              ? 'Lintel runs on the free plan of your Cloudflare account. If something is used up, it waits or tells you. It never costs money by itself. Everybody you invited is counted here too.'
              : 'Everybody here shares a free plan. This is your part of it for one day. If it is used up, your workflows wait until the next day.'
          }>
          <ul className="bars">
            <Free name="AI texts today" use={ai} about={`Enough for about ${ai.free / 100} captions a day.`} />
            <Free name="Steps today" use={queue} about={`Enough for about ${room ? '3,300' : queue.free} steps a day.`} />
            {room && (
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
            )}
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

/** `most` is there for somebody who was invited, because their own limit can only be smaller. */
function Limit({ limit, most, reload }: { limit: number | null; most: number | null; reload: () => void }) {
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
        <input id={id} type="number" inputMode="numeric" min={1} max={most ?? undefined} required placeholder={most === null ? 'No limit' : String(most)} value={value} onChange={(e) => setValue(e.target.value)} />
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
