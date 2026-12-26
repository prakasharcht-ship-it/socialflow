import type { Attention, TriggerKind, WorkflowSummary } from '#shared'
import { go, upcoming, useConnectors, useLoad, when } from '../lib.ts'
import { Link, Loading, Problem, statusLabel, tone } from '../parts.tsx'
import { SETUP } from '../recipes.ts'

export function Workflows() {
  const { data, error, reload } = useLoad<WorkflowSummary[]>('/workflows')
  const attention = useLoad<Attention[]>('/attention', () => 60_000).data ?? []
  const connectors = useConnectors()

  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data) return <Loading what="Loading your workflows" />

  if (data.length === 0) {
    return (
      <section className="empty">
        <EmptyDrawing />
        <h1>No workflows yet</h1>
        <p>A workflow waits for something to happen, then does its steps in order.</p>
        <Beginnings />
      </section>
    )
  }

  return (
    <>
      {attention.length > 0 && (
        <section className="attention" aria-label="Needs you">
          <h2>Needs you</h2>
          <ul>
            {attention.map((item) => (
              <li key={item.title + item.href}>
                <Link href={item.href}>{item.title}</Link>
                <span className="message">{item.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="heading">
        <h1>Workflows</h1>
        <button className="main" onClick={() => go('/new')}>
          New workflow
        </button>
      </div>
      <ul className="rows">
        {data.map((workflow) => {
          const starter = connectors?.find((c) => c.key === workflow.trigger.connector)
          const kind = starter?.triggers.find((t) => t.key === workflow.trigger.trigger)?.kind
          return (
            <li key={workflow.id}>
              <Link href={`/workflows/${workflow.id}`} className="row">
                <Frame steps={workflow.steps} isOn={workflow.isOn || kind === 'manual'} />
                <span className="row-main">
                  <span className="row-title">{workflow.name}</span>
                  <span className="row-detail">
                    {howItStarts(workflow, kind, starter?.name ?? workflow.trigger.connector)}
                  </span>
                  <span className="row-detail">
                    {workflow.lastRun ? (
                      <>
                        Last run: <b className={`tone-text-${tone(workflow.lastRun.status)}`}>{statusLabel(workflow.lastRun.status).toLowerCase()}</b>, {when(workflow.lastRun.createdAt)}
                      </>
                    ) : (
                      'Has not run yet'
                    )}
                  </span>
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function NewWorkflow() {
  return (
    <>
      <Link href="/" className="back">
        All workflows
      </Link>
      <h1>New workflow</h1>
      <Beginnings />
    </>
  )
}

const BEGINNINGS = [
  { href: SETUP, title: 'From Instagram to your LinkedIn page', detail: 'A form with a few questions. Each new post is rewritten, shown to you, and posted after your tap.' },
  { href: '/workflows/new?example', title: 'A small example', detail: 'It needs no account, and shows how a workflow is made.' },
  { href: '/workflows/new', title: 'An empty workflow', detail: 'Choose what starts it, and add the steps yourself.' },
]

function Beginnings() {
  return (
    <ul className="rows">
      {BEGINNINGS.map(({ href, title, detail }) => (
        <li key={href}>
          <Link href={href} className="row">
            <span className="row-main">
              <span className="row-title">{title}</span>
              <span className="row-detail">{detail}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function howItStarts({ isOn, nextAt }: WorkflowSummary, kind: TriggerKind | undefined, name: string): string {
  if (kind === 'manual') return 'Starts when you press Run now'
  if (!isOn) return `Off, starts with ${name}`
  if (nextAt !== null && kind === 'clock') return `On, runs next ${upcoming(nextAt)}`
  if (nextAt !== null && kind === 'check') return `On, looks for new items next ${upcoming(nextAt)}`
  return `On, starts with ${name}`
}

/** A small section drawing with one beam per step. Solid when the workflow is on. */
function Frame({ steps, isOn }: { steps: number; isOn: boolean }) {
  const beams = Math.min(steps + 1, 5)
  const gap = 40 / beams
  return (
    <svg className={`frame${isOn ? ' on' : ''}`} viewBox="0 0 44 48" aria-hidden="true">
      {Array.from({ length: beams }, (_, i) => (
        <g key={i}>
          <rect x="3" y={3 + i * gap} width="38" height="4" />
          <path d={`M8 ${7 + i * gap}V${3 + (i + 1) * gap}M36 ${7 + i * gap}V${3 + (i + 1) * gap}`} />
        </g>
      ))}
      <path d="M0 44H44" />
    </svg>
  )
}

function EmptyDrawing() {
  return (
    <svg className="empty-drawing" viewBox="0 0 240 120" aria-hidden="true">
      <path className="ghost" d="M20 12h200v14H20zM40 26h14v80H40zM186 26h14v80h-14z" />
      <path className="solid" d="M0 106h240" />
      <path className="hatch" d="M10 118l12-12M34 118l12-12M58 118l12-12M82 118l12-12M106 118l12-12M130 118l12-12M154 118l12-12M178 118l12-12M202 118l12-12M226 118l12-12" />
    </svg>
  )
}
