import { useEffect, useRef, useState } from 'react'
import { EACH, sameGroup, type Field, type Inside, type Json, type JsonObject, type RoundInfo, type RunDetail, type RunStatus, type RunStepDetail } from '#shared'
import { lineName } from '../editor/places.ts'
import { api, clock, duration, go, upcoming, useConnectors, useLoad, useOnce, useTitle, when } from '../lib.ts'
import { Beam, Data, Link, Loading, NotLoaded, Problem, Status, statusLabel, Structure, tone, WithLinks } from '../parts.tsx'
import { ReviewSheet } from '../ReviewSheet.tsx'

const MOVING: RunStatus[] = ['waiting', 'running']
const LATER: RunStatus[] = ['retrying', 'delayed']

export function Run({ id }: { id: string }) {
  const connectors = useConnectors()
  const { data: run, error, reload } = useLoad<RunDetail>(`/runs/${id}`, (run) => {
    if (MOVING.includes(run.status)) return Date.now() - run.createdAt < 60_000 ? 1500 : 6000
    return LATER.includes(run.status) || run.hold?.why === 'connection' || run.hold?.why === 'limit' ? 15_000 : null
  })
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const once = useOnce()
  useTitle(run && `Run of ${run.workflowName}`)

  if (error && !run) {
    return <NotLoaded error={error} what="This run is gone" why="Finished runs are deleted after as many days as you choose in Settings." href="/history" back="All runs" onAgain={reload} />
  }
  if (!run || !connectors) return <Loading what="Opening the run" />

  const press = (control: string, body?: unknown) => async () => {
    setBusy(true)
    setProblem('')
    try {
      const { runId } = await api<{ runId: string }>('POST', `/runs/${id}/${control}`, body)
      if (runId === id) reload()
      else go(`/history/${runId}`)
    } catch (e) {
      setProblem((e as Error).message)
      reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Link href="/history" className="back">
        All runs
      </Link>
      <h1>
        <Link href={`/workflows/${run.workflowId}`}>{run.workflowName}</Link>
      </h1>
      {run.hold?.review ? (
        <ReviewSheet review={run.hold.review} busy={busy} onApprove={(text) => void press('approve', { text })()} onRefuse={press('refuse')} />
      ) : (
        <section className={`verdict tone-${tone(run.status)}`} aria-live="polite">
          <h2>{headline(run)}</h2>
          {run.message && <p><WithLinks text={run.message} /></p>}
          {run.wakeAt && <p>{run.status === 'delayed' ? `It goes on ${upcoming(run.wakeAt)}.` : `The next try is at about ${clock(run.wakeAt)}.`}</p>}
          <div className="buttons">
            {run.hold?.why === 'connection' && run.hold.connection && (
              <button className="main" onClick={() => go(`/connections/${run.hold!.connection!.id}`)}>
                Open “{run.hold.connection.name}”
              </button>
            )}
            {run.hold?.why === 'connection' && (
              <button disabled={busy} onClick={press('continue')}>
                Try again now
              </button>
            )}
            {run.hold?.why === 'limit' && (
              <button className="main" onClick={() => go('/usage')}>
                See the limit
              </button>
            )}
            {run.hold?.why === 'many' && (
              <button className="main" disabled={busy} onClick={press('continue')}>
                Start this run
              </button>
            )}
            {run.hold?.why === 'unclear' && (
              <>
                <button className="main" disabled={busy} onClick={press('it-worked')}>
                  It arrived, go on
                </button>
                <button className="main" disabled={busy} onClick={press('send-again')}>
                  It did not arrive, send it again
                </button>
              </>
            )}
            {(run.status === 'error' || run.status === 'stopped') && (
              <button className="main" disabled={busy} onClick={press('continue')}>
                Try again from where it stopped
              </button>
            )}
            {run.status === 'retrying' && (
              <button className="main" disabled={busy} onClick={press('continue')}>
                Try again now
              </button>
            )}
            {run.status === 'error' && run.round !== '' && (
              <button disabled={busy} onClick={press('skip')}>
                Skip this one and go on with the next
              </button>
            )}
            {run.status === 'delayed' && run.wakeAt !== null && (
              <button className="main" disabled={busy} onClick={press('go-on-now')}>
                Go on now
              </button>
            )}
            {!MOVING.includes(run.status) && run.hold?.why !== 'limit' && (
              <button disabled={busy} onClick={press('repeat', { once: once() })}>
                Run all of it again
              </button>
            )}
            {[...MOVING, ...LATER, 'on hold'].includes(run.status) && (
              <button disabled={busy} onClick={press('stop')}>
                Stop
              </button>
            )}
          </div>
          {run.hold?.why === 'connection' && <p className="help">The run goes on by itself as soon as the connection works again.</p>}
          {run.hold?.why === 'limit' && <p className="help">It goes on by itself when the next month begins, or a minute after the limit is raised.</p>}
          {run.hold?.why === 'many' && (
            <p className="help">
              <Link href={`/workflows/${run.workflowId}`}>Open the workflow</Link> to start or skip all of them together.
            </p>
          )}
          {run.status === 'error' && run.version !== run.liveVersion && (
            <p className="help">You changed the workflow after this run started. “From where it stopped” uses the old steps. “Run all of it again” uses the new ones.</p>
          )}
        </section>
      )}
      {problem && <Problem>{problem}</Problem>}

      <h2>What happened</h2>
      <Structure grounded={run.status === 'success'}>
        <Beam tone="good">
          <details>
            <summary className="beam-head">
              <span className="beam-title">Started</span>
              <span className="beam-key">{when(run.createdAt)}</span>
            </summary>
            <div className="beam-body">
              <h3>Data it started with</h3>
              <Data value={run.triggerData} />
              {run.calledBy && (
                <p className="help">
                  This run is a step of <Link href={`/history/${run.calledBy.runId}`}>a run of “{run.calledBy.workflowName}”</Link>.
                </p>
              )}
              {run.replayOf && (
                <p className="help">
                  This repeats <Link href={`/history/${run.replayOf}`}>an earlier run</Link>.
                </p>
              )}
            </div>
          </details>
        </Beam>
        <Steps steps={run.steps} inside={null} run={run} />
      </Structure>
    </>
  )
}

function headline(run: RunDetail): string {
  if (run.status === 'success') return `Done in ${duration((run.finishedAt ?? run.createdAt) - run.createdAt)}`
  if (run.status === 'filtered') return 'Stopped as planned'
  return statusLabel(run.status)
}

/** The steps that lie next to each other: on the main line, in a branch, or in one round of a loop. */
function Steps({ steps, inside, run }: { steps: RunStepDetail[]; inside: Inside | null; run: RunDetail }) {
  return steps.filter((step) => sameGroup(step.inside ?? undefined, inside ?? undefined)).map((step) => <StepBeam key={step.key} step={step} all={steps} run={run} />)
}

function StepBeam({ step, all, run }: { step: RunStepDetail; all: RunStepDetail[]; run: RunDetail }) {
  const connector = useConnectors()?.find((c) => c.key === step.connector)
  const important = step.status === 'error' || (step.status === 'on hold' && step.error !== null) || (step.status === 'delayed' && step.called !== null)
  const time = step.status !== 'on hold' && step.startedAt !== null && step.finishedAt !== null ? duration(step.finishedAt - step.startedAt) : null
  const head = (
    <>
      <span className="icon" aria-hidden="true">
        {connector?.icon}
      </span>
      <span className="beam-title">{connector?.name ?? step.connector}</span>
      {/* You left it out after it did not work. A filter has no error. */}
      <Status status={step.status} {...(step.status === 'filtered' && step.error !== null ? { label: 'Skipped' } : {})} />
    </>
  )
  if (step.status === 'not reached' || step.status === 'not needed') {
    return (
      <Beam tone="none">
        <div className="beam-head">{head}</div>
      </Beam>
    )
  }
  return (
    <Beam tone={tone(step.status)}>
      {/* The key makes a step that just failed open by itself. */}
      <details key={step.status} open={important}>
        <summary className="beam-head">{head}</summary>
        <div className="beam-body">
          {step.error && <p className="error-text"><WithLinks text={step.error} /></p>}
          {step.called && (
            <p>
              <Link href={`/history/${step.called.runId}`}>Open the run of “{step.called.workflowName}”</Link>
            </p>
          )}
          {step.notes.map((note) => (
            <p key={note} className="note">
              {note}
            </p>
          ))}
          <p className="help">{[`Step ${step.number}`, time && `took ${time}`, step.attempts > 1 && `${step.attempts} tries`].filter(Boolean).join(', ')}</p>
          <h3>Data in</h3>
          <Data value={inWords(connector?.actions.find((a) => a.key === step.action)?.fields ?? [], step.input)} />
          {step.output !== null && (
            <>
              <h3>Data out</h3>
              <Data value={step.output} />
            </>
          )}
        </div>
      </details>
      {step.branches && <Branches step={step} all={all} run={run} />}
      {step.rounds && <Rounds step={step} rounds={step.rounds} run={run} />}
    </Beam>
  )
}

/** The branch that the run took, with its steps. The others are only named. */
function Branches({ step, all, run }: { step: RunStepDetail; all: RunStepDetail[]; run: RunDetail }) {
  const taken = step.branches!.find((branch) => branch.taken)
  if (!taken) return null
  const inside = { step: step.key, branch: taken.key }
  const others = step.branches!.filter((branch) => !branch.taken).map((branch) => `“${branch.name}”`)
  const isEmpty = !all.some((s) => sameGroup(s.inside ?? undefined, inside))
  return (
    <div className="inner">
      <h3>{lineName(taken)}</h3>
      {isEmpty ? (
        <p className="help">There are no steps in this branch.</p>
      ) : (
        <ol>
          <Steps steps={all} inside={inside} run={run} />
        </ol>
      )}
      {others.length > 0 && <p className="help">Not needed: {others.join(', ')}</p>}
    </div>
  )
}

const FIRST = 8

function Rounds({ step, rounds, run }: { step: RunStepDetail; rounds: RoundInfo[]; run: RunDetail }) {
  const [all, setAll] = useState(false)
  const isNow = (round: RoundInfo) => run.round === round.round || run.round.startsWith(`${round.round}/`)
  if (rounds.length === 0) return null
  const shown = rounds.filter((round) => all || round.number <= FIRST || isNow(round))
  const hidden = rounds.length - shown.length
  return (
    <div className="inner">
      <ol className="rounds">
        {shown.map((round) => (
          <Round key={round.round} info={round} loop={step.key} isNow={isNow(round)} run={run} />
        ))}
      </ol>
      {hidden > 0 && (
        <button className="small fit" onClick={() => setAll(true)}>
          Show the other {hidden}
        </button>
      )}
    </div>
  )
}

function Round({ info, loop, isNow, run }: { info: RoundInfo; loop: string; isNow: boolean; run: RunDetail }) {
  const [open, setOpen] = useState(isNow && run.status !== 'running')
  const head = (
    <>
      <span className="mark">{info.number}</span>
      <span className="round-about">{info.about}</span>
      {/* The run itself went on with the next one. */}
      <Status status={info.status} {...(info.status === 'filtered' ? { label: 'Skipped' } : {})} />
    </>
  )
  if (info.status === 'not reached') return <li className="round-head">{head}</li>
  return (
    <li>
      <details open={open} onToggle={(event) => event.target === event.currentTarget && setOpen(event.currentTarget.open)}>
        <summary className="round-head">{head}</summary>
        {open && <RoundSteps info={info} loop={loop} run={run} />}
      </details>
    </li>
  )
}

/** What happened in one round is only loaded when somebody looks at it. */
function RoundSteps({ info, loop, run }: { info: RoundInfo; loop: string; run: RunDetail }) {
  const { data, error, reload } = useLoad<RunStepDetail[]>(`/runs/${run.id}/round?${new URLSearchParams({ round: info.round })}`)
  // Something happened in it since it was loaded.
  const state = `${run.status}/${info.status}`
  const loaded = useRef(state)
  useEffect(() => {
    if (loaded.current === state && !(MOVING.includes(run.status) && info.status === 'running')) return
    loaded.current = state
    reload()
  }, [state, run])
  if (error && !data) return <Problem>{error.message}</Problem>
  if (!data) return <Loading what="Opening the round" />
  return (
    <ol className="round-steps">
      <Steps steps={data} inside={{ step: loop, branch: EACH }} run={run} />
    </ol>
  )
}

/** Uses the same words for the boxes as the editor does. */
function inWords(fields: Field[], input: Json): Json {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return input
  const words: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    const field = fields.find((f) => f.key === key)
    // Only Lintel needs it, to know a row again.
    if (field?.type === 'id') continue
    const rows = field?.type === 'list' && Array.isArray(value) ? value.map((row) => inWords(field.fields ?? [], row)) : undefined
    words[field?.label ?? key] = rows ?? field?.options?.find((option) => option.value === value)?.label ?? value
  }
  return words
}
