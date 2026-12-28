import { useState } from 'react'
import type { ConnectionInfo, ConnectorInfo, WorkflowDefinition } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { Describe } from '../Describe.tsx'
import { appsOf } from '../editor/Panels.tsx'
import { api, go, reasons, useConnectors, useTitle } from '../lib.ts'
import { Link, Loading, Problems, SmallBeam } from '../parts.tsx'
import { EMPTY, PLACES, TEMPLATES } from '../recipes.ts'

export function NewWorkflow() {
  useTitle('New workflow')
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

/** In your own words, from a ready-made one, or from nothing. */
export function Beginnings() {
  const connectors = useConnectors()
  const accounts = useAccounts()
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  if (!connectors || (!accounts.data && !accounts.error)) return <Loading what="Loading the templates" />

  // It is a draft from the first moment, so nothing you do gets lost.
  const begin = (name: string, definition: WorkflowDefinition, part = 'trigger') => async () => {
    setBusy(true)
    try {
      const filled = withAccounts(definition, connectors, accounts.data?.connections ?? [])
      const { id } = await api<{ id: string }>('POST', '/workflows', { name, definition: filled, draft: true })
      go(`/workflows/${id}?part=${part}`, { replace: location.pathname === '/new' })
    } catch (error) {
      setProblems(reasons(error))
      setBusy(false)
      window.scrollTo(0, 0)
    }
  }
  const templates = [
    ...Object.values(PLACES).map(({ name, detail, path }) => ({ title: `From Instagram to ${name}`, detail, apps: ['instagram', 'ai-text', name === 'Threads' ? 'threads' : name === 'LinkedIn' ? 'linkedin' : name === 'YouTube' ? 'youtube' : 'buffer'], do: () => go(path) })),
    ...TEMPLATES.map(({ title, detail, definition, opens }) => ({ title, detail, apps: [definition.trigger.connector, ...definition.steps.map((step) => step.connector)], do: begin(title, definition, opens) })),
  ]
  return (
    <>
      {problems.length > 0 && <Problems list={problems} />}
      <Describe onBusy={setBusy} />
      <div className="question-about">
        <h2>Or take a ready-made one</h2>
        <p className="help">It opens as a draft. You fill in your own details, look at every step, and publish it when it is right.</p>
      </div>
      <ul className="templates">
        {templates.map(({ title, detail, apps: [first = '', ...steps], do: start }) => (
          <li key={title}>
            <button className="template" disabled={busy} onClick={start}>
              <b>{title}</b>
              <span className="help">{detail}</span>
              <SmallBeam apps={appsOf({ trigger: { connector: first }, steps }, connectors)} state="off" />
            </button>
          </li>
        ))}
        <li>
          <button className="template" disabled={busy} onClick={begin('New workflow', EMPTY)}>
            <b>An empty workflow</b>
            <span className="help">You choose what starts it, and every step.</span>
          </button>
        </li>
      </ul>
    </>
  )
}

/** Where you have only one account for an app, there is nothing to choose. */
function withAccounts({ trigger, steps }: WorkflowDefinition, connectors: ConnectorInfo[], connections: ConnectionInfo[]): WorkflowDefinition {
  const accountFor = (key: string, part: string) => {
    const app = connectors.find((connector) => connector.key === key)
    const needs = [...(app?.triggers ?? []), ...(app?.actions ?? [])].find((one) => one.key === part)?.connection
    const mine = connections.filter((connection) => connection.connector === key)
    return needs === 'required' && mine.length === 1 ? { connection: mine[0]!.id } : {}
  }
  return {
    trigger: { ...trigger, ...accountFor(trigger.connector, trigger.trigger) },
    steps: steps.map((step) => ({ ...step, ...accountFor(step.connector, step.action) })),
  }
}
