import { useState } from 'react'
import type { ConnectorInfo, Field, Json, JsonObject, RunDetail, RunStatus, RunStepDetail } from '#shared'
import { api, clock, duration, go, useConnectors, useLoad, when } from '../lib.ts'
import { Beam, Data, Link, Loading, Problem, Status, statusLabel, Structure, tone } from '../parts.tsx'
import { ReviewSheet } from '../ReviewSheet.tsx'

const MOVING: RunStatus[] = ['waiting', 'running']
const LATER: RunStatus[] = ['retrying', 'delayed']

export function Run({ id }: { id: string }) {
  const connectors = useConnectors()
  const { data: run, error, reload } = useLoad<RunDetail>(`/runs/${id}`, (run) => {
    if (MOVING.includes(run.status)) return Date.now() - run.createdAt < 60_000 ? 1500 : 6000
    return LATER.includes(run.status) || run.hold?.why === 'connection' ? 15_000 : null
  })
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  if (error && !run) return <Problem action={<Link href="/history">All runs</Link>}>{error.message}</Problem>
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
          {run.message && <p>{run.message}</p>}
          {run.wakeAt && <p>The next try is at about {clock(run.wakeAt)}.</p>}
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
            {!MOVING.includes(run.status) && (
              <button disabled={busy} onClick={press('repeat')}>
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
              {run.replayOf && (
                <p className="help">
                  This repeats <Link href={`/history/${run.replayOf}`}>an earlier run</Link>.
                </p>
              )}
            </div>
          </details>
        </Beam>
        {run.steps.map((step) => (
          <StepBeam key={step.position} step={step} connector={connectors.find((c) => c.key === step.connector)} />
        ))}
      </Structure>
    </>
  )
}

function headline(run: RunDetail): string {
  if (run.status === 'success') return `Done in ${duration((run.finishedAt ?? run.createdAt) - run.createdAt)}`
  if (run.status === 'filtered') return 'Stopped as planned'
  return statusLabel(run.status)
}

function StepBeam({ step, connector }: { step: RunStepDetail; connector: ConnectorInfo | undefined }) {
  const important = step.status === 'error' || (step.status === 'on hold' && step.error !== null)
  const time = step.status !== 'on hold' && step.startedAt !== null && step.finishedAt !== null ? duration(step.finishedAt - step.startedAt) : null
  const head = (
    <>
      <span className="icon" aria-hidden="true">
        {connector?.icon}
      </span>
      <span className="beam-title">{connector?.name ?? step.connector}</span>
      <Status status={step.status} />
    </>
  )
  if (step.status === 'not reached') {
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
          {step.error && <p className="error-text">{step.error}</p>}
          {step.notes.map((note) => (
            <p key={note} className="note">
              {note}
            </p>
          ))}
          <p className="help">
            {[step.key, time && `took ${time}`, step.attempts > 1 && `${step.attempts} tries`].filter(Boolean).join(', ')}
          </p>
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
    </Beam>
  )
}

/** Uses the same words for the boxes as the editor does. */
function inWords(fields: Field[], input: Json): Json {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return input
  const words: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    const field = fields.find((f) => f.key === key)
    const rows = field?.type === 'list' && Array.isArray(value) ? value.map((row) => inWords(field.fields ?? [], row)) : undefined
    words[field?.label ?? key] = rows ?? field?.options?.find((option) => option.value === value)?.label ?? value
  }
  return words
}
