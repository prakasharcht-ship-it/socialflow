import { useEffect, useMemo, useRef, useState } from 'react'
import type { ConnectorInfo, Json, RunDetail, RunSummary, StepDefinition, WorkflowDefinition, WorkflowDetail } from '#shared'
import { Fields, startValues } from '../Fields.tsx'
import { AccountPicker, useAccounts, type Accounts } from '../ConnectionForm.tsx'
import { api, ApiError, clock, go, paths, unsaved, upcoming, useConnectors, useLoad, when, type DataGroup } from '../lib.ts'
import { Beam, CopyBox, Link, Loading, Problem, Problems, Structure } from '../parts.tsx'
import { TriggerSettings, type TriggerInfo } from '../Trigger.tsx'

const EMPTY: WorkflowDefinition = { trigger: { connector: 'webhook', trigger: 'received', input: {} }, steps: [] }

const EXAMPLE: WorkflowDefinition = {
  ...EMPTY,
  steps: [
    { key: 'step1', connector: 'filter', action: 'onlyIf', input: { match: 'all', rules: [{ value: '{{trigger.body.name}}', test: 'exists', compare: '' }] } },
    {
      key: 'step2',
      connector: 'http-request',
      action: 'send',
      input: { method: 'POST', url: 'https://postman-echo.com/post', bodyKind: 'json', json: '{\n  "message": "Hello {{trigger.body.name}}"\n}', again: 'send', headers: [] },
    },
  ],
}

export function WorkflowEditor({ id }: { id: string | null }) {
  const connectors = useConnectors()
  if (!connectors) return <Loading what="Loading" />
  if (id === null) {
    const example = location.search === '?example'
    return <Editor connectors={connectors} saved={null} name={example ? 'My first workflow' : ''} definition={example ? EXAMPLE : EMPTY} lastRun={null} reload={() => {}} />
  }
  return <Existing id={id} connectors={connectors} />
}

function Existing({ id, connectors }: { id: string; connectors: ConnectorInfo[] }) {
  const { data, error, reload } = useLoad<WorkflowDetail>(`/workflows/${id}`, (workflow) => (workflow.status.nextAt === null ? null : 30_000))
  const [lastRun, setLastRun] = useState<RunDetail | null>(null)

  // The newest run shows what the data really looks like.
  useEffect(() => {
    void (async () => {
      const { runs } = await api<{ runs: RunSummary[] }>('GET', `/runs?workflow=${id}`)
      if (runs[0]) setLastRun(await api<RunDetail>('GET', `/runs/${runs[0].id}`))
    })().catch(() => {})
  }, [id])

  if (error && !data) return <Problem action={<Link href="/">All workflows</Link>}>{error.message}</Problem>
  if (!data) return <Loading what="Opening the workflow" />
  return <Editor key={data.version} connectors={connectors} saved={data} name={data.name} definition={data.definition} lastRun={lastRun} reload={reload} />
}

interface EditorProps {
  connectors: ConnectorInfo[]
  saved: WorkflowDetail | null
  name: string
  definition: WorkflowDefinition
  lastRun: RunDetail | null
  reload: () => void
}

function Editor({ connectors, saved, lastRun, reload, ...start }: EditorProps) {
  const [name, setName] = useState(start.name)
  const [definition, setDefinition] = useState(start.definition)
  const [opened, setOpened] = useState<string[]>(saved ? [] : start.definition.steps.map((s) => s.key))
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [looked, setLooked] = useState<Json>()
  const accounts = useAccounts()
  const problemBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (problems.length > 0) problemBox.current?.scrollIntoView({ block: 'center' })
  }, [problems])
  const changed = !saved || name !== start.name || JSON.stringify(definition) !== JSON.stringify(start.definition)
  const { trigger, steps } = definition
  const triggerInfo = connectors.find((c) => c.key === trigger.connector)?.triggers.find((t) => t.key === trigger.trigger)

  // Real data is better than an example.
  const startData = looked ?? (fits(triggerInfo?.sample, lastRun?.triggerData) ? lastRun!.triggerData : (triggerInfo?.sample ?? null))

  useEffect(() => {
    unsaved.current = changed && (saved !== null || steps.length > 0)
    const warn = (event: BeforeUnloadEvent) => unsaved.current && event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed, saved, steps.length])
  useEffect(() => () => void (unsaved.current = false), [])

  const dataFor = useMemo(() => {
    const groups: DataGroup[] = [{ label: 'From the start', items: paths('trigger', startData) }]
    return steps.map((step) => {
      const upTo = groups.slice()
      const real = lastRun?.steps.find((s) => s.key === step.key && s.status === 'success')?.output
      const action = connectors.find((c) => c.key === step.connector)
      groups.push({ label: `From ${step.key}: ${action?.name ?? ''}`, items: paths(step.key, real ?? action?.actions.find((a) => a.key === step.action)?.sample ?? null) })
      return upTo
    })
  }, [steps, lastRun, connectors, startData])

  const setSteps = (next: StepDefinition[]) => setDefinition({ ...definition, steps: next })
  const move = (from: number, to: number) => {
    const next = steps.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    setSteps(next)
  }
  const add = (connector: ConnectorInfo, action: ConnectorInfo['actions'][number]) => {
    const key = `step${Math.max(0, ...steps.map((s) => Number(s.key.slice(4)))) + 1}`
    setSteps([...steps, { key, connector: connector.key, action: action.key, input: startValues(action.fields) }])
    setOpened([...opened, key])
  }

  /** Returns the id of the workflow, or null if it could not be saved. */
  const save = async (): Promise<string | null> => {
    setProblems([])
    try {
      if (saved) {
        await api('PUT', `/workflows/${saved.id}`, { name, version: saved.version, definition })
        return saved.id
      }
      return (await api<{ id: string }>('POST', '/workflows', { name, definition })).id
    } catch (error) {
      const { problems: list, message } = error as ApiError
      setProblems(list.length > 0 ? list : [message])
      return null
    }
  }
  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      setProblems([(error as Error).message])
    } finally {
      setBusy(false)
    }
  }
  const saveOnly = () =>
    act(async () => {
      const id = await save()
      if (id === null) return
      unsaved.current = false
      if (saved) reload()
      else go(`/workflows/${id}`, { replace: true })
    })

  return (
    <>
      <Link href="/" className="back">
        All workflows
      </Link>
      <label className="field title">
        <span className="label">Name</span>
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="What does this workflow do?" />
      </label>

      {saved && (
        <Controls
          workflow={saved}
          kind={triggerInfo?.kind}
          startData={startData}
          changed={changed}
          onRun={(data) =>
            act(async () => {
              if (changed && (await save()) === null) return
              const { runId } = await api<{ runId: string }>('POST', `/workflows/${saved.id}/run`, { data })
              unsaved.current = false
              go(`/history/${runId}`)
            })
          }
          onAct={(path, body) => act(async () => (await api('POST', `/workflows/${saved.id}/${path}`, body), reload()))}
          busy={busy}
        />
      )}

      <h2>Steps</h2>
      <Structure grounded={steps.length > 0}>
        <Beam>
          <div className="beam-head">
            <span className="label">What starts it</span>
          </div>
          <div className="beam-body">
            <TriggerSettings
              connectors={connectors}
              trigger={trigger}
              accounts={accounts.data}
              onReloadAccounts={accounts.reload}
              onChange={(next) => {
                setLooked(undefined)
                setDefinition({ ...definition, trigger: next })
              }}
              onLooked={setLooked}
            />
            {triggerInfo?.kind === 'webhook' &&
              (saved?.definition.trigger.connector === trigger.connector ? <Address workflow={saved} onNew={() => act(async () => (await api('POST', `/workflows/${saved.id}/new-address`), reload()))} /> : <p className="help">You get the address when you save.</p>)}
          </div>
        </Beam>
        {steps.map((step, i) => (
          <Step
            key={step.key}
            step={step}
            connector={connectors.find((c) => c.key === step.connector)}
            data={dataFor[i] ?? []}
            open={opened.includes(step.key)}
            onToggle={(open) => setOpened(open ? [...new Set([...opened, step.key])] : opened.filter((k) => k !== step.key))}
            accounts={accounts.data}
            onReloadAccounts={accounts.reload}
            onChange={(next) => setSteps(steps.map((old) => (old.key === step.key ? next : old)))}
            onRemove={() => setSteps(steps.filter((old) => old.key !== step.key))}
            onUp={i > 0 ? () => move(i, i - 1) : undefined}
            onDown={i < steps.length - 1 ? () => move(i, i + 1) : undefined}
          />
        ))}
        <li className="slot">
          <span className="label">Add a step</span>
          <div className="buttons">
            {connectors.flatMap((c) =>
              c.actions.map((a) => (
                <button key={`${c.key}/${a.key}`} className="small" onClick={() => add(c, a)}>
                  <span aria-hidden="true">{c.icon}</span> {c.name}
                  {c.actions.length + c.triggers.length > 1 && `: ${a.name.toLowerCase()}`}
                </button>
              )),
            )}
          </div>
        </li>
      </Structure>

      {problems.length > 0 && (
        <div ref={problemBox}>
          <Problems list={problems} />
        </div>
      )}

      {saved && (
        <button
          className="plain danger"
          onClick={() => {
            if (!confirm(`Delete “${saved.name}” and its whole history? This can not be undone.`)) return
            void act(async () => {
              await api('DELETE', `/workflows/${saved.id}`)
              unsaved.current = false
              go('/')
            })
          }}
        >
          Delete this workflow
        </button>
      )}

      {changed && (
        <div className="save-bar">
          <span>{saved ? 'Not saved yet' : 'New workflow'}</span>
          <button className="main" onClick={saveOnly} disabled={busy}>
            {busy ? 'Saving' : 'Save'}
          </button>
        </div>
      )}
    </>
  )
}

function Step(props: {
  step: StepDefinition
  connector: ConnectorInfo | undefined
  data: DataGroup[]
  open: boolean
  onToggle: (open: boolean) => void
  accounts: Accounts | undefined
  onReloadAccounts: () => void
  onChange: (step: StepDefinition) => void
  onRemove: () => void
  onUp: (() => void) | undefined
  onDown: (() => void) | undefined
}) {
  const { step, connector } = props
  const action = connector?.actions.find((a) => a.key === step.action)
  return (
    <Beam>
      <details open={props.open} onToggle={(e) => e.currentTarget.open !== props.open && props.onToggle(e.currentTarget.open)}>
        <summary className="beam-head">
          <span className="icon" aria-hidden="true">
            {connector?.icon}
          </span>
          <span className="beam-title">{connector?.name ?? step.connector}</span>
          <span className="beam-key">{step.key}</span>
        </summary>
        <div className="beam-body">
          <p className="help">{action?.description}</p>
          {connector && action?.connection && (
            <AccountPicker
              connector={connector}
              needs={action.connection}
              value={step.connection}
              accounts={props.accounts}
              onReload={props.onReloadAccounts}
              onChange={(connection) => {
                const { connection: _, ...rest } = step
                props.onChange(connection === undefined ? rest : { ...rest, connection })
              }}
            />
          )}
          <Fields fields={action?.fields ?? []} values={step.input} data={props.data} source={{ connector: step.connector, action: step.action, connection: step.connection }} onChange={(input) => props.onChange({ ...step, input })} />
          <div className="buttons">
            {props.onUp && (
              <button className="small" onClick={props.onUp}>
                Move up
              </button>
            )}
            {props.onDown && (
              <button className="small" onClick={props.onDown}>
                Move down
              </button>
            )}
            <button className="small danger" onClick={props.onRemove}>
              Remove step
            </button>
          </div>
        </div>
      </details>
    </Beam>
  )
}

function Address({ workflow, onNew }: { workflow: WorkflowDetail; onNew: () => void }) {
  return (
    <CopyBox label="Your secret address" value={workflow.webhookUrl} help="Anyone who has this address can start the workflow, so share it only with the app that should use it.">
      <button className="small" onClick={() => confirm('Make a new address? The old one stops working right away.') && onNew()}>
        Make a new address
      </button>
    </CopyBox>
  )
}

/** Data from another kind of start has other names, so it can not help here. */
function fits(sample: Json | undefined, data: Json | undefined): boolean {
  const names = (value: Json | undefined) => (value !== null && typeof value === 'object' ? Object.keys(value) : [])
  return names(sample).some((name) => names(data).includes(name))
}

function Controls(props: {
  workflow: WorkflowDetail
  kind: TriggerInfo['kind'] | undefined
  startData: Json
  changed: boolean
  busy: boolean
  onRun: (data?: Json) => void
  onAct: (path: string, body: unknown) => void
}) {
  const { workflow, kind, busy } = props
  const { status, isOn } = workflow
  const [open, setOpen] = useState(false)
  const [edited, setEdited] = useState<string | null>(null)

  // Only the body is worth changing when data arrives from outside.
  const start = props.startData !== null && typeof props.startData === 'object' && !Array.isArray(props.startData) ? props.startData : {}
  const inBody = kind === 'webhook' || kind === 'manual'
  const text = edited ?? JSON.stringify(inBody ? (start['body'] ?? {}) : props.startData, null, 2)
  let data: Json | undefined
  try {
    data = JSON.parse(text) as Json
  } catch {
    data = undefined
  }

  return (
    <section className="controls">
      {kind !== 'manual' && (
        <div className="switch-row">
          <button role="switch" aria-checked={isOn} aria-label="Workflow is on" className="switch" disabled={busy || props.changed} onClick={() => props.onAct('switch', { on: !isOn })}>
            <span />
          </button>
          <span>
            <b>{isOn ? 'On' : 'Off'}</b>
            <span className="help">{props.changed ? 'Save your changes first.' : inWords(kind, isOn, status)}</span>
          </span>
        </div>
      )}
      {isOn && status.problem && (
        <Problem>
          <b>The last look did not work.</b> {status.problem} {status.nextAt !== null && `Lintel looks again ${upcoming(status.nextAt)}.`}
        </Problem>
      )}
      {status.held > 0 && (
        <div className="verdict tone-you">
          <h2>{status.held} new items came at once</h2>
          <p>That can be right, or a mistake in the settings. Lintel waits for you before it starts them.</p>
          <div className="buttons">
            <button className="main" disabled={busy} onClick={() => confirm(`Start ${status.held} runs now?`) && props.onAct('held', { start: true })}>
              Start them all
            </button>
            <button disabled={busy} onClick={() => confirm(`Skip ${status.held} items? They will not start later either.`) && props.onAct('held', { start: false })}>
              Skip them
            </button>
          </div>
        </div>
      )}
      {open ? (
        <div className="test">
          {kind === 'clock' ? (
            <p>The steps run for real, as if the time had come.</p>
          ) : (
            <label className="field">
              <span className="label">Data to start with</span>
              <textarea className="code-box" rows={inBody ? 5 : 9} value={text} onChange={(e) => setEdited(e.target.value)} spellCheck={false} autoCapitalize="none" />
              <span className="help">{data === undefined ? 'This is not valid JSON yet. Check the quotes and commas.' : 'The steps run for real with this data.'}</span>
            </label>
          )}
          <div className="buttons">
            <button
              className="main"
              disabled={data === undefined || busy}
              // A schedule fills in the time itself.
              onClick={() => (kind === 'clock' ? props.onRun() : props.onRun(inBody ? { ...start, body: data ?? {} } : data))}
            >
              {props.changed ? 'Save and run' : 'Run now'}
            </button>
            <button onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className="main" onClick={() => setOpen(true)}>
          Run now
        </button>
      )}
      <Link href={`/history?workflow=${workflow.id}`}>See its history</Link>
    </section>
  )
}

function inWords(kind: TriggerInfo['kind'] | undefined, isOn: boolean, { nextAt, checkedAt, found }: WorkflowDetail['status']): string {
  if (kind === 'clock') return isOn && nextAt !== null ? `It runs next ${upcoming(nextAt)}.` : 'Nothing starts by itself. Run now still works.'
  if (kind === 'check') {
    if (!isOn || nextAt === null) return 'It does not look. When you switch it on, everything that is already there counts as old.'
    const last = checkedAt === null ? '' : ` The last look was ${when(checkedAt)}${found === null ? '' : `, with ${found} in the list`}.`
    return `It looks for new items again at ${clock(nextAt)}.${last}`
  }
  return isOn ? 'It runs when data arrives.' : 'Data that arrives is refused. Run now still works.'
}
