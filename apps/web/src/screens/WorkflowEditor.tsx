import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { USUAL_EVERY, sampleOf, type ConnectorInfo, type Examples, type Json, type JsonObject, type StepDefinition, type WorkflowDetail } from '#shared'
import { useAccounts, type Accounts } from '../ConnectionForm.tsx'
import { Chooser } from '../editor/Chooser.tsx'
import { DataContext, DataList, withNames, type Pickable, type Source } from '../editor/data.tsx'
import { Drawing, type Bay } from '../editor/Drawing.tsx'
import { LastRuns, RunNow, Settings, Versions } from '../editor/Panels.tsx'
import { StartExample, StartSettings } from '../editor/StartPart.tsx'
import { StepSettings, TryStep, type ActionInfo } from '../editor/StepPart.tsx'
import { useDraft } from '../editor/useDraft.ts'
import { startValues } from '../Fields.tsx'
import { api, clock, look, reasons, upcoming, useConnectors, useLoad, usePath, useWide, when } from '../lib.ts'
import { Link, Loading, Problem, Problems } from '../parts.tsx'

export function WorkflowEditor({ id }: { id: string }) {
  const connectors = useConnectors()
  const accounts = useAccounts()
  const workflow = useLoad<WorkflowDetail>(`/workflows/${id}`, (w) => (w.isOn ? 30_000 : null))
  const { data, error, reload } = workflow
  if (error && !data) return <Problem action={<Link href="/">All workflows</Link>}>{error.message}</Problem>
  if (!data || !connectors) return <Loading what="Opening the workflow" />
  return <Editor workflow={data} connectors={connectors} accounts={accounts.data} onReloadAccounts={accounts.reload} reload={reload} />
}

interface EditorProps {
  workflow: WorkflowDetail
  connectors: ConnectorInfo[]
  accounts: Accounts | undefined
  onReloadAccounts: () => void
  reload: () => void
}

function Editor({ workflow, connectors, accounts, onReloadAccounts, reload }: EditorProps) {
  const draft = useDraft(workflow)
  const { trigger, steps } = draft.definition
  const examples = useLoad<Examples>(`/workflows/${workflow.id}/examples`, (e) => (e.listening ? 2500 : null))
  const [notice, setNotice] = useState<{ text: string; action?: { label: string; do: () => void } }>()
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const wide = useWide()
  const path = usePath()
  const open = new URLSearchParams(path.split('?')[1]).get('part') ?? ''

  const starter = connectors.find((c) => c.key === trigger.connector)
  const start = starter?.triggers.find((t) => t.key === trigger.trigger)
  const kind = connectors.find((c) => c.key === workflow.live?.trigger.connector)?.triggers.find((t) => t.key === workflow.live?.trigger.trigger)

  // ---- What each part gives to the next ones
  const sources = useMemo((): Source[] => {
    const parts = steps.map((step, i) => {
      const connector = connectors.find((c) => c.key === step.connector)
      const action = connector?.actions.find((a) => a.key === step.action)
      return { key: step.key, mark: String(i + 1), app: connector?.name ?? 'Not chosen yet', sample: action && sampleOf(action, step.input), gives: action?.gives }
    })
    return [{ key: 'trigger', mark: 'Start', app: starter?.name ?? 'Not chosen yet', sample: start?.sample, gives: null }, ...parts].map(({ sample = null, gives, ...part }) => {
      const real = examples.data?.found[part.key]
      if (!real || real.from === 'made up') return { ...part, example: { data: real && !gives ? real.data : sample, from: 'made up', at: null } }
      return { ...part, example: gives ? { ...real, data: withNew(real.data, sample) } : real }
    })
  }, [steps, connectors, starter, start, examples.data])

  // Another app in the same place has other data.
  const shape = [trigger, ...steps].map((part) => `${part.connector}/${'trigger' in part ? part.trigger : part.action}`).join()
  const loadedShape = useRef(shape)
  useEffect(() => {
    if (draft.saving || loadedShape.current === shape) return
    loadedShape.current = shape
    examples.reload()
  }, [draft.saving, shape])

  // ---- Opening one part at a time
  const show = (part: string) => look(part ? `?part=${part}` : '', { push: !wide && part !== '' && open === '' })
  const close = () => ((history.state as { sheet?: true } | null)?.sheet && !wide ? history.back() : show(''))
  const toggle = (part: string) => (part === open ? close() : (setNotice(undefined), show(part)))

  // ---- Changing the steps
  const setSteps = (next: StepDefinition[]) => draft.change({ trigger, steps: next })
  const newKey = () => {
    const used = [...steps, ...(workflow.live?.steps ?? [])].map((s) => s.key).concat(Object.keys(examples.data?.found ?? {}))
    return `step${Math.max(0, ...used.map((key) => Number(/^step(\d+)$/.exec(key)?.[1] ?? 0))) + 1}`
  }
  const onlyAccount = (connector: ConnectorInfo, needs: string | null) => {
    const mine = accounts?.connections.filter((c) => c.connector === connector.key) ?? []
    return needs === 'required' && mine.length === 1 ? { connection: mine[0]!.id } : {}
  }
  const makeStep = (key: string, connector: ConnectorInfo, action: ActionInfo): StepDefinition => ({
    key,
    connector: connector.key,
    action: action.key,
    ...onlyAccount(connector, action.connection),
    input: startValues(action.fields),
  })
  const putAt = (at: number, step: StepDefinition) => {
    setSteps([...steps.slice(0, at), step, ...steps.slice(at)])
    look(`?part=${step.key}`)
  }

  // ---- Everything that talks to the server
  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblems([])
    setNotice(undefined)
    try {
      await work()
    } catch (error) {
      setProblems(reasons(error))
    } finally {
      setBusy(false)
      reload()
    }
  }
  const post = (what: string, body: object = {}) => api('POST', `/workflows/${workflow.id}/${what}`, body)
  const flip = () => act(async () => void (await post('switch', { on: !workflow.isOn })))
  const publish = () =>
    act(async () => {
      if (!(await draft.save())) return
      const { version } = await api<{ version: number }>('POST', `/workflows/${workflow.id}/publish`, { revision: draft.revision() })
      const off = !workflow.isOn && start?.kind !== 'manual'
      setNotice({ text: off ? `Version ${version} is published. It is still off.` : `Version ${version} is published and runs from now on.`, ...(off ? { action: { label: 'Switch it on', do: () => void act(async () => void (await post('switch', { on: true }))) } } : {}) })
    })
  const throwAway = () => {
    if (!confirm('Throw away your changes? The workflow stays as it runs now.')) return
    void act(async () => {
      if (!(await draft.save())) return
      await post('drop-draft', { revision: draft.revision() })
      if (open.startsWith('step')) close()
    })
  }
  const openVersion = (version: number) =>
    act(async () => {
      if (!(await draft.save())) return
      await post(`versions/${version}/open`, { revision: draft.revision() })
      close()
      setNotice({ text: `Version ${version} is open as a draft. Look at it, then publish it.` })
    })

  // ---- The part that is open
  const missingAt = (key: string) => draft.problems.filter((flaw) => flaw.at === key).map((flaw) => flaw.text)
  const bays: Bay[] = sources.map(({ key, mark, app }, i) => {
    const step = steps[i - 1]
    const what = i === 0 ? start?.name : connectors.find((c) => c.key === step?.connector)?.actions.find((a) => a.key === step?.action)?.name
    return { key, mark, app, what: what ?? 'Choose what starts it', finished: missingAt(key).length === 0 }
  })
  const position = steps.findIndex((s) => s.key === open)

  const panel = (): { title: ReactNode; about?: string; tools?: ReactNode; sources?: Source[]; left: ReactNode; right?: ReactNode } | null => {
    if (open === 'trigger' && starter && start) {
      return {
        title: <Title mark="Start" app={starter.name} />,
        about: `${start.name}. ${start.description}`,
        tools: (
          <button className="small" onClick={() => show('start')}>
            Choose something else
          </button>
        ),
        left: (
          <>
            <StartSettings connector={starter} info={start} trigger={trigger} accounts={accounts} onReloadAccounts={onReloadAccounts} onChange={(next) => draft.change({ trigger: next, steps })} />
            <Missing list={missingAt('trigger')} sources={sources} />
          </>
        ),
        right: (
          <StartExample
            key={shape}
            workflow={workflow}
            info={start}
            trigger={trigger}
            example={sources[0]!.example}
            listening={examples.data?.listening ?? false}
            save={draft.save}
            onReload={examples.reload}
            onNewAddress={() => void act(async () => void (await post('new-address')))}
          />
        ),
      }
    }
    if (open === 'start' || open === 'trigger') {
      return {
        title: 'What starts it?',
        left: (
          <Chooser
            connectors={connectors}
            parts={(c) => c.triggers}
            onPick={(connector, part) => {
              const next = { connector: connector.key, trigger: part.key, ...onlyAccount(connector, part.connection), ...(part.kind === 'check' ? { every: USUAL_EVERY } : {}), input: startValues(part.fields) }
              draft.change({ trigger: next, steps })
              look('?part=trigger')
            }}
          />
        ),
      }
    }
    const adding = /^add(\d+)$/.exec(open)
    if (adding) {
      const at = Math.min(Number(adding[1]), steps.length)
      return {
        title: at === steps.length ? 'What happens next?' : `What happens before step ${at + 1}?`,
        left: <Chooser connectors={connectors} parts={(c) => c.actions} onPick={(connector, action) => putAt(at, makeStep(newKey(), connector, action))} />,
      }
    }
    const change = /^change-(step\d+)$/.exec(open)
    if (change && steps.some((s) => s.key === change[1])) {
      return {
        title: 'What should this step do instead?',
        left: (
          <Chooser
            connectors={connectors}
            parts={(c) => c.actions}
            onPick={(connector, action) => {
              setSteps(steps.map((old) => (old.key === change[1] ? makeStep(old.key, connector, action) : old)))
              look(`?part=${change[1]}`)
            }}
          />
        ),
      }
    }
    if (open === 'run' && workflow.live && kind) {
      const same = workflow.live.trigger.connector === trigger.connector && workflow.live.trigger.trigger === trigger.trigger
      return { title: 'Run now', left: <RunNow workflow={workflow} info={kind} example={same ? sources[0]!.example : { data: kind.sample, from: 'made up', at: null }} changed={draft.changed} /> }
    }
    if (open === 'versions') return { title: 'Versions', left: <Versions workflow={workflow} connectors={connectors} changed={draft.changed} onOpen={openVersion} /> }
    if (open === 'settings') return { title: 'Settings', left: <Settings workflow={workflow} onReload={reload} /> }

    const step = steps[position]
    if (!step) return null
    const connector = connectors.find((c) => c.key === step.connector)
    const action = connector?.actions.find((a) => a.key === step.action)
    const earlier = sources.slice(0, position + 1)
    const move = (to: number) => {
      const next = steps.slice()
      next.splice(to, 0, ...next.splice(position, 1))
      setSteps(next)
    }
    return {
      title: <Title mark={String(position + 1)} app={connector?.name ?? 'Unknown'} />,
      about: action ? `${action.name}. ${action.description}` : 'This connector is no longer part of Lintel.',
      tools: (
        <>
          <button className="small" onClick={() => show(`change-${step.key}`)}>
            Choose something else
          </button>
          <button className="small" onClick={() => putAt(position + 1, { ...step, key: newKey() })}>
            Copy
          </button>
          {position > 0 && (
            <button className="small" onClick={() => move(position - 1)}>
              Move earlier
            </button>
          )}
          {position < steps.length - 1 && (
            <button className="small" onClick={() => move(position + 1)}>
              Move later
            </button>
          )}
          <button
            className="small danger"
            onClick={() => {
              const before = steps
              setSteps(steps.filter((old) => old.key !== step.key))
              close()
              setNotice({ text: `Step ${position + 1}, ${connector?.name ?? step.connector}, is deleted.`, action: { label: 'Undo', do: () => (setSteps(before), setNotice(undefined)) } })
            }}
          >
            Delete
          </button>
        </>
      ),
      sources: earlier,
      left: connector && action && (
        <>
          <StepSettings connector={connector} action={action} step={step} accounts={accounts} onReloadAccounts={onReloadAccounts} onChange={(next) => setSteps(steps.map((old) => (old.key === step.key ? next : old)))} />
          <TryStep key={step.key} workflowId={workflow.id} stepKey={step.key} sources={sources} draft={draft} missing={missingAt(step.key)} onDone={examples.reload} />
        </>
      ),
    }
  }
  const opened = panel()
  const firstFlaw = draft.problems[0]?.at

  return (
    <>
      <div className="wide-part stack" inert={!wide && opened !== null}>
        <Link href="/" className="back">
          All workflows
        </Link>
        <Head workflow={workflow} kind={kind?.kind} busy={busy} open={open} onFlip={flip} onOpen={toggle} onRenamed={reload} />
        {workflow.isOn && workflow.status.problem && (
          <Problem>
            <b>The last look did not work.</b> {workflow.status.problem} {workflow.status.nextAt !== null && `Lintel looks again ${upcoming(workflow.status.nextAt)}.`}
          </Problem>
        )}
        {workflow.status.held > 0 && <Held count={workflow.status.held} busy={busy} onAnswer={(start) => act(async () => void (await post('held', { start })))} />}
        {problems.length > 0 && <Problems list={problems.map((text) => withNames(text, sources))} />}
        {notice && (
          <div className="notice" role="status">
            <span>{notice.text}</span>
            {notice.action && (
              <button className="small" onClick={notice.action.do}>
                {notice.action.label}
              </button>
            )}
          </div>
        )}
        <Drawing bays={bays} isOn={workflow.isOn} open={open === 'start' ? 'trigger' : open.replace('change-', '')} onOpen={toggle} />
      </div>
      {opened ? (
        <Sheet key={open} {...opened} sources={opened.sources ?? []} wide={wide} onClose={close} />
      ) : (
        <div className="wide-part stack">
          <p className="help">Tap a part to see or change what it does.</p>
          <LastRuns workflowId={workflow.id} />
        </div>
      )}

      {(draft.changed || draft.trouble) && (
        <div className="save-bar" inert={!wide && opened !== null}>
          <span aria-live="polite">
            {draft.trouble
              ? draft.trouble.text
              : draft.problems.length > 0 && !draft.saving
                ? workflow.version === 0
                  ? 'Not published yet. Something is still missing.'
                  : `Saved as a draft. Something is still missing. Version ${workflow.version} keeps running.`
                : workflow.version === 0
                  ? 'Saved as a draft. Nothing runs before you publish.'
                  : `Saved as a draft. Version ${workflow.version} keeps running.`}
          </span>
          <span className="buttons">
            {draft.trouble ? (
              <button onClick={() => (draft.trouble!.elsewhere ? (draft.giveUp(), reload()) : void draft.save())}>{draft.trouble.elsewhere ? 'Reload' : 'Try again'}</button>
            ) : (
              <>
                {workflow.version > 0 && (
                  <button disabled={busy} onClick={throwAway}>
                    Throw away
                  </button>
                )}
                {firstFlaw && !draft.saving ? (
                  <button className="main" onClick={() => show(firstFlaw)}>
                    Show what is missing
                  </button>
                ) : (
                  <button className="main" disabled={busy} onClick={() => void publish()}>
                    {busy ? 'Publishing' : 'Publish'}
                  </button>
                )}
              </>
            )}
          </span>
        </div>
      )}
    </>
  )
}

/** Real data, for exactly the names that the step has now. */
function withNew(real: Json, sample: Json): Json {
  const isGroup = (value: Json) => value !== null && typeof value === 'object' && !Array.isArray(value)
  if (!isGroup(real) || !isGroup(sample)) return real
  const known = real as JsonObject
  return Object.fromEntries(Object.keys(sample as JsonObject).map((name) => [name, name in known ? known[name]! : 'Not known before the next test']))
}

function Title({ mark, app }: { mark: string; app: string }) {
  return (
    <>
      <span className="mark">{mark}</span> {app}
    </>
  )
}

function Missing({ list, sources }: { list: string[]; sources: Source[] }) {
  if (list.length === 0) return null
  return (
    <ul className="missing">
      {list.map((text) => (
        <li key={text}>{withNames(text, sources)}</li>
      ))}
    </ul>
  )
}

interface SheetProps {
  title: ReactNode
  about?: string
  tools?: ReactNode
  /** Data that the boxes in here can use. */
  sources: Source[]
  left: ReactNode
  right?: ReactNode
  wide: boolean
  onClose: () => void
}

/** The settings of one part: below the drawing, or over the whole screen of a phone. */
function Sheet({ title, about, tools, sources, left, right, wide, onClose }: SheetProps) {
  const sheet = useRef<HTMLElement>(null)
  const picker = useRef<HTMLDialogElement>(null)
  const boxes = useRef(new Map<string, Pickable>())
  const [active, setActive] = useState<string>()
  const [first, setFirst] = useState<string>()

  useEffect(() => {
    // On a phone it covers everything, so the reading starts here.
    if (wide) sheet.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    else sheet.current?.querySelector('h2')?.focus()
  }, [])

  const add = useCallback((id: string, box: Pickable) => {
    boxes.current.set(id, box)
    // Without a tap before, the data goes into the first box.
    setFirst(sheet.current?.querySelector('.token-box')?.id)
    return () => {
      boxes.current.delete(id)
      setFirst(sheet.current?.querySelector('.token-box')?.id)
    }
  }, [])
  const use = useCallback((id: string, box: Pickable) => {
    boxes.current.set(id, box)
    setActive(id)
  }, [])
  const tools_ = useMemo(() => ({ sources, use, add, open: () => picker.current?.showModal() }), [sources, use, add])

  const target = boxes.current.get(active ?? '') ?? boxes.current.get(first ?? '')
  const list = (
    <DataList
      sources={sources}
      target={target?.label ?? null}
      onPick={(path) => {
        picker.current?.close()
        target?.insert(path)
      }}
    />
  )
  const second = right ?? (sources.length > 0 && wide && (
    <>
      <h3>Data you can use</h3>
      {list}
    </>
  ))
  return (
    <section ref={sheet} className={`sheet${second ? ' two' : ''}`}>
      <header className="sheet-head">
        <h2 tabIndex={-1}>{title}</h2>
        <button className="small" onClick={onClose}>
          {wide ? 'Close' : 'Done'}
        </button>
      </header>
      {about && <p className="help">{about}</p>}
      {tools && <div className="buttons tools">{tools}</div>}
      <div className="sheet-body">
        <div className="sheet-left">
          {sources.length > 0 ? <DataContext value={tools_}>{left}</DataContext> : left}
        </div>
        {second && <div className="sheet-right">{second}</div>}
      </div>
      {sources.length > 0 && !wide && (
        <dialog ref={picker} className="picker" aria-label="Insert data">
          <header className="sheet-head">
            <h2>Insert data</h2>
            <button className="small" onClick={() => picker.current?.close()}>
              Cancel
            </button>
          </header>
          {list}
        </dialog>
      )}
    </section>
  )
}

interface HeadProps {
  workflow: WorkflowDetail
  kind: string | undefined
  busy: boolean
  open: string
  onFlip: () => void
  onOpen: (part: string) => void
  onRenamed: () => void
}

function Head({ workflow, kind, busy, open, onFlip, onOpen, onRenamed }: HeadProps) {
  const [name, setName] = useState(workflow.name)
  const [problem, setProblem] = useState('')
  useEffect(() => setName(workflow.name), [workflow.name])
  const rename = async () => {
    if (name.trim() === workflow.name) return
    try {
      await api('PATCH', `/workflows/${workflow.id}`, { name })
      setProblem('')
      onRenamed()
    } catch (error) {
      setProblem(reasons(error).join(' '))
    }
  }
  const { isOn, version } = workflow
  const button = (part: string, label: string) => (
    <button aria-expanded={open === part} onClick={() => onOpen(part)}>
      {label}
    </button>
  )
  return (
    <div className="editor-head">
      <h1>
        <textarea
          className="name"
          aria-label="Name of the workflow"
          rows={1}
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value.replace(/\s+/g, ' '))}
          onBlur={() => void rename()}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())}
        />
      </h1>
      {problem && <p className="error-text">{problem}</p>}
      <div className="state">
        {kind !== 'manual' && (
          <button role="switch" aria-checked={isOn} aria-label="Workflow is on" className="switch" disabled={busy || version === 0} onClick={onFlip}>
            <span />
          </button>
        )}
        <p>
          <b>{version === 0 ? 'Not published yet' : kind === 'manual' ? 'Ready' : isOn ? 'On' : 'Off'}</b>
          <span className="help">{version === 0 ? 'Put it together below, then publish it.' : inWords(kind, isOn, workflow.status)}</span>
        </p>
      </div>
      <div className="buttons">
        {version > 0 && button('run', 'Run now')}
        {version > 0 && button('versions', 'Versions')}
        {button('settings', 'Settings')}
      </div>
    </div>
  )
}

function Held({ count, busy, onAnswer }: { count: number; busy: boolean; onAnswer: (start: boolean) => void }) {
  return (
    <div className="verdict tone-you">
      <h2>{count} new items came at once</h2>
      <p>That can be right, or a mistake in the settings. Lintel waits for you before it starts them.</p>
      <div className="buttons">
        <button className="main" disabled={busy} onClick={() => confirm(`Start ${count} runs now?`) && onAnswer(true)}>
          Start them all
        </button>
        <button disabled={busy} onClick={() => confirm(`Skip ${count} items? They will not start later either.`) && onAnswer(false)}>
          Skip them
        </button>
      </div>
    </div>
  )
}

function inWords(kind: string | undefined, isOn: boolean, { nextAt, checkedAt, found }: WorkflowDetail['status']): string {
  if (kind === 'manual') return 'It starts when you press Run now.'
  if (kind === 'clock') return isOn && nextAt !== null ? `It runs next ${upcoming(nextAt)}.` : 'Nothing starts by itself. Run now still works.'
  if (kind === 'check') {
    if (!isOn || nextAt === null) return 'It does not look. When you switch it on, everything that is already there counts as old.'
    const last = checkedAt === null ? '' : ` The last look was ${when(checkedAt)}${found === null ? '' : `, with ${found} in the list`}.`
    return `It looks for new items again at ${clock(nextAt)}.${last}`
  }
  return isOn ? 'It runs when data arrives.' : 'Data that arrives is refused. Run now still works.'
}
