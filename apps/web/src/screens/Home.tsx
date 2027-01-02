import { useState } from 'react'
import type { Attention, RunSummary, WorkflowSummary } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { Describe } from '../Describe.tsx'
import { useConnectors, useLoad, useTitle, when } from '../lib.ts'
import { Link, Loading, Problem, Status } from '../parts.tsx'
import { TEMPLATES } from '../templates.ts'
import { TemplateBox } from './Templates.tsx'
import { NeedsYou, WorkflowRow } from './Workflows.tsx'

const MOST = 5

/** Where you begin: what needs you, a box for a new idea, and what went on lately. */
export function Home() {
  useTitle('Home')
  const { data: workflows, error, reload } = useLoad<WorkflowSummary[]>('/workflows')
  const attention = useLoad<Attention[]>('/attention', () => 60_000).data ?? []
  const runs = useLoad<{ runs: RunSummary[] }>('/runs', () => 60_000)
  const accounts = useAccounts()
  const connectors = useConnectors()
  const [, setBusy] = useState(false)

  if (error && !workflows) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!workflows || !connectors || (!accounts.data && !accounts.error)) return <Loading what="Opening Lintel" />

  const mine = new Set(accounts.data?.connections.map(({ connector }) => connector))
  const favorites = workflows.filter(({ isFavorite }) => isFavorite)
  const hasRun = workflows.some(({ isOn, lastRun }) => isOn || lastRun !== null)
  // Those that fit to the apps you connected. Without any, the ones that need none.
  const fitting =
    mine.size === 0
      ? TEMPLATES.filter(({ group }) => group === 'learn')
      : TEMPLATES.map((template) => ({ template, fits: [template.definition.trigger, ...template.definition.steps].filter(({ connector }) => mine.has(connector)).length }))
          .toSorted((a, b) => b.fits - a.fits)
          .map(({ template }) => template)

  return (
    <>
      <NeedsYou list={attention} />
      <div className="heading wide-part">
        <h1>Home</h1>
        <Link href="/new" className="button main in-side">
          New workflow
        </Link>
      </div>
      {!hasRun && <FirstSteps hasApp={mine.size > 0} hasWorkflow={workflows.length > 0} />}
      <Describe onBusy={setBusy} isShort />
      {workflows.length > 0 && (
        <section className="wide-part">
          <div className="heading">
            <h2>{favorites.length > 0 ? 'Your favorites' : 'Your newest workflows'}</h2>
            <Link href="/workflows">All workflows</Link>
          </div>
          <ul className="rows">
            {(favorites.length > 0 ? favorites : workflows).slice(0, MOST).map((workflow) => (
              <WorkflowRow key={workflow.id} workflow={workflow} connectors={connectors} onChanged={reload} />
            ))}
          </ul>
        </section>
      )}
      {runs.data && runs.data.runs.length > 0 && (
        <section className="wide-part">
          <div className="heading">
            <h2>What ran lately</h2>
            <Link href="/history">Whole history</Link>
          </div>
          <ul className="rows">
            {runs.data.runs.slice(0, MOST).map((run) => (
              <li key={run.id}>
                <Link href={`/history/${run.id}`} className="row lately">
                  <span className="row-name">{run.workflowName}</span>
                  <Status status={run.status} />
                  <span className="row-detail">{when(run.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="wide-part">
        <div className="heading">
          <h2>{mine.size === 0 ? 'To try without any account' : 'Templates for your apps'}</h2>
          <Link href="/templates">All templates</Link>
        </div>
        <ul className="templates">
          {fitting.slice(0, 3).map((template) => (
            <li key={template.key}>
              <TemplateBox template={template} connectors={connectors} />
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

/** For somebody who is new here. It goes away when the first workflow works. */
function FirstSteps({ hasApp, hasWorkflow }: { hasApp: boolean; hasWorkflow: boolean }) {
  const steps = [
    { name: 'Connect an app', detail: 'Telegram is the easiest one to begin with.', href: '/connections', isDone: hasApp },
    { name: 'Make your first workflow', detail: 'Take a template. Everything is filled in as far as it can be.', href: '/templates', isDone: hasWorkflow },
    { name: 'Publish it, and switch it on', detail: 'Test it before. Nothing runs until you say so.', href: '/workflows', isDone: false },
  ]
  const next = steps.findIndex(({ isDone }) => !isDone)
  return (
    <section className="first-steps wide-part">
      <h2>Your first workflow in three steps</h2>
      <ol>
        {steps.map(({ name, detail, href, isDone }, i) => (
          <li key={name} data-done={isDone || undefined}>
            <Link href={href} className={i === next ? 'next' : ''}>
              <b>{name}</b>
              <span className="help">{isDone ? 'Done' : detail}</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}
