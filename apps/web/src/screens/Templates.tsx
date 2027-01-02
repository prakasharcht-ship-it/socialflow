import { useState } from 'react'
import type { ConnectionInfo, ConnectorInfo, StepDefinition, WorkflowDefinition } from '#shared'
import { branchesOf } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { api, go, look, reasons, useConnectors, usePath, useTitle } from '../lib.ts'
import { appsOf, Gone, Link, Loading, Problems, SearchBox, Tile, Tiles } from '../parts.tsx'
import { GROUPS, templateAt, TEMPLATES, type Group, type Template } from '../templates.ts'

/** All of them, sorted by what you want to get done. */
export function Templates() {
  useTitle('Templates')
  return (
    <>
      <h1>Templates</h1>
      <p className="lead">Ready-made workflows. Choose one, connect your apps, and switch it on.</p>
      <Library />
    </>
  )
}

export function Library() {
  const connectors = useConnectors()
  const asked = new URLSearchParams(usePath().split('?')[1])
  const chosen = asked.get('group') as Group | null
  const words = (asked.get('q') ?? '').trim().toLowerCase()
  const show = (group: Group | null) => () => look(group === null ? '' : `?group=${group}`)
  const fits = ({ title, detail, definition }: Template) => {
    const apps = connectors ? appsOf({ trigger: definition.trigger, steps: definition.steps.map((step) => step.connector) }, connectors) : []
    return [title, detail, ...apps].join(' ').toLowerCase().includes(words)
  }
  const groups = (Object.keys(GROUPS) as Group[])
    .filter((group) => chosen === null || !(chosen in GROUPS) || group === chosen)
    .map((group) => ({ group, templates: TEMPLATES.filter((template) => template.group === group && fits(template)) }))
    .filter(({ templates }) => templates.length > 0)
  return (
    <div className="library sided">
      <div className="finder">
        <SearchBox label="Find a template" value={asked.get('q') ?? ''} />
        <div className="kinds" role="group" aria-label="What it is for">
          <button aria-pressed={chosen === null} onClick={show(null)}>
            All templates <span className="count">{TEMPLATES.length}</span>
          </button>
          {(Object.keys(GROUPS) as Group[]).map((group) => (
            <button key={group} aria-pressed={chosen === group} onClick={show(group)}>
              {GROUPS[group].name} <span className="count">{TEMPLATES.filter((template) => template.group === group).length}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="results">
      {groups.length === 0 && (
        <div className="nothing-found">
          <h2>No template fits</h2>
          <p>
            Look for the name of an app, or <Link href="/build">put two apps together</Link> yourself.
          </p>
          <button className="fit" onClick={show(null)}>
            Show all templates
          </button>
        </div>
      )}
      {groups.map(({ group, templates }) => (
        <section key={group} className="kind">
          <h2>{GROUPS[group].name}</h2>
          <p className="help">{GROUPS[group].detail}</p>
          <ul className="templates">
            {templates.map((template) => (
              <li key={template.key}>
                <TemplateBox template={template} connectors={connectors} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      </div>
    </div>
  )
}

/** A box with the apps, what it does, and which apps they are in words. */
export function TemplateBox({ template: { key, title, detail, definition }, connectors }: { template: Template; connectors: ConnectorInfo[] | undefined }) {
  const apps = [definition.trigger.connector, ...definition.steps.map((step) => step.connector)]
  return (
    <Link href={`/templates/${key}`} className="template">
      <Tiles apps={apps} />
      <b>{title}</b>
      <span className="help">{detail}</span>
      <span className="template-apps">{connectors && [...new Set(apps)].map((app) => connectors.find((one) => one.key === app)?.name).join(', ')}</span>
    </Link>
  )
}

/** One of them, step by step. Visitors see the same page, and sign in from there. */
export function TemplatePage({ id, signedIn }: { id: string; signedIn: boolean }) {
  const template = templateAt(id)
  const connectors = useConnectors()
  useTitle(template?.title)
  if (!template) return <Gone what="There is no such template" why="The address is not complete, or it is from an older version of Lintel." href="/templates" back="All templates" />
  if (!connectors) return <Loading what="Loading the template" />
  const { title, detail, definition } = template
  return (
    <>
      <Link href="/templates" className="back">
        All templates
      </Link>
      <div className="exhibit wide-part">
        <div className="exhibit-words">
          <h1>{title}</h1>
          <p className="lead">{detail}</p>
          {signedIn ? (
            <Use template={template} connectors={connectors} />
          ) : (
            <>
              <Needs template={template} connectors={connectors} connections={null} />
              <div className="field">
                <Link href={`/sign-in?to=/templates/${id}`} className="button main">
                  Sign in to use it
                </Link>
                <span className="help">No account yet? The person who runs this Lintel can invite you.</span>
              </div>
            </>
          )}
        </div>
        <section>
          <h2>What happens, step by step</h2>
          <Steps definition={definition} connectors={connectors} />
        </section>
      </div>
    </>
  )
}

/** What it takes, and the button that begins. */
function Use({ template, connectors }: { template: Template; connectors: ConnectorInfo[] }) {
  const accounts = useAccounts()
  const { begin, busy, problems } = useBegin(connectors, accounts.data?.connections ?? [])
  if (!accounts.data && !accounts.error) return <Loading what="Looking at your accounts" />
  return (
    <>
      <Needs template={template} connectors={connectors} connections={accounts.data?.connections ?? null} />
      {problems.length > 0 && <Problems list={problems} />}
      <div className="field">
        <button className="main fit" disabled={busy} onClick={() => (template.form ? go(template.form) : void begin(template.title, template.definition, template.opens))}>
          {busy ? 'Opening' : 'Use this template'}
        </button>
        <span className="help">{template.form ? 'A form asks you a few questions, and builds the workflow from your answers.' : 'It opens as a draft. Nothing runs before you publish it and switch it on.'}</span>
      </div>
    </>
  )
}

function Needs({ template: { definition, need }, connectors, connections }: { template: Template; connectors: ConnectorInfo[]; connections: ConnectionInfo[] | null }) {
  const accounts = accountsOf(definition, connectors)
  if (accounts.length === 0 && !need) return <p>You need no account for it.</p>
  return (
    <section className="needs">
      <h2>What you need</h2>
      <ul>
        {accounts.map(({ key, name }) => {
          const isThere = connections?.some((connection) => connection.connector === key)
          return (
            <li key={key}>
              {isThere ? `Your account for ${name}. It is connected.` : <>An account for {name}. {connections ? <Link href={`/connections/new?app=${key}`}>Connect it</Link> : null}</>}
            </li>
          )
        })}
        {need && <li>{need}</li>}
      </ul>
    </section>
  )
}

const partOf = (app: ConnectorInfo | undefined, key: string) => [...(app?.triggers ?? []), ...(app?.actions ?? [])].find((part) => part.key === key)

/** The apps in it that work only with an account of yours. */
function accountsOf({ trigger, steps }: WorkflowDefinition, connectors: ConnectorInfo[]): ConnectorInfo[] {
  const parts = [{ connector: trigger.connector, part: trigger.trigger }, ...steps.map((step) => ({ connector: step.connector, part: step.action }))]
  return connectors.filter((app) => parts.some(({ connector, part }) => connector === app.key && partOf(app, part)?.connection === 'required'))
}

function Steps({ definition: { trigger, steps }, connectors }: { definition: WorkflowDefinition; connectors: ConnectorInfo[] }) {
  const find = (key: string) => connectors.find((app) => app.key === key)
  const start = find(trigger.connector)
  return (
    <div className="structure grounded">
      <ol>
        <Part symbol={trigger.connector} app={start?.name} what={partOf(start, trigger.trigger)?.name} detail={partOf(start, trigger.trigger)?.description} />
        {steps.filter((step) => !step.inside).map(draw)}
      </ol>
      <div className="ground" aria-hidden="true" />
    </div>
  )

  function draw(step: StepDefinition) {
    const app = find(step.connector)
    const action = app?.actions.find((one) => one.key === step.action)
    const task = step.connector === 'ai-text' ? String(step.input['task'] ?? '') : ''
    return (
      <Part key={step.key} symbol={step.connector} app={app?.name} what={action?.name} detail={action?.description}>
        {task !== '' && (
          <details className="told">
            <summary>What the AI is told</summary>
            <p>{task}</p>
          </details>
        )}
        {branchesOf(action?.holds, step.input).map((branch) => {
          const inside = steps.filter((one) => one.inside?.step === step.key && one.inside.branch === branch.key)
          return (
            <div key={branch.key} className="inner">
              <h3>{branch.name}</h3>
              {inside.length > 0 ? <ol>{inside.map(draw)}</ol> : <p className="help">Nothing more happens here. It goes on below.</p>}
            </div>
          )
        })}
      </Part>
    )
  }
}

function Part({ symbol, app = '', what = '', detail = '', children }: { symbol: string; app?: string | undefined; what?: string | undefined; detail?: string | undefined; children?: React.ReactNode }) {
  return (
    <li className="beam">
      <div className="beam-head">
        <Tile app={symbol} />
        <span className="beam-title">{what}</span>
        <span className="beam-key">{app}</span>
      </div>
      <div className="beam-body">
        <p className="help">{detail}</p>
      </div>
      {children}
    </li>
  )
}

/** Makes a draft from a template. It is saved from the first moment, so nothing you do gets lost. */
export function useBegin(connectors: ConnectorInfo[], connections: ConnectionInfo[]) {
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const begin = async (name: string, definition: WorkflowDefinition, part = 'trigger') => {
    setBusy(true)
    setProblems([])
    try {
      const { id } = await api<{ id: string }>('POST', '/workflows', { name, definition: withAccounts(definition, connectors, connections), draft: true })
      go(`/workflows/${id}?part=${part}`, { replace: location.pathname === '/new' })
    } catch (error) {
      setProblems(reasons(error))
      setBusy(false)
      window.scrollTo(0, 0)
    }
  }
  return { begin, busy, setBusy, problems }
}

/** Where you have only one account for an app, there is nothing to choose. */
function withAccounts({ trigger, steps }: WorkflowDefinition, connectors: ConnectorInfo[], connections: ConnectionInfo[]): WorkflowDefinition {
  const accountFor = (key: string, part: string) => {
    const mine = connections.filter((connection) => connection.connector === key)
    return partOf(connectors.find((app) => app.key === key), part)?.connection === 'required' && mine.length === 1 ? { connection: mine[0]!.id } : {}
  }
  return {
    trigger: { ...trigger, ...accountFor(trigger.connector, trigger.trigger) },
    steps: steps.map((step) => ({ ...step, ...accountFor(step.connector, step.action) })),
  }
}
