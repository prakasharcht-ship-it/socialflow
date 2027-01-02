import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { branchesOf, examplesAt, isInLoop, sampleOf, startsByItself, typedExample, USUAL_EVERY, within, type ConnectorInfo, type Example, type Examples, type Json, type JsonObject, type StepDefinition, type WorkflowDefinition, type WorkflowDetail } from '#shared'
import { useAccounts, type Accounts } from '../ConnectionForm.tsx'
import { Chooser } from '../editor/Chooser.tsx'
import { withNames, type Source } from '../editor/data.tsx'
import { Drawing, type Bay } from '../editor/Drawing.tsx'
import { FromYourWords, LeftOut } from '../editor/FromYourWords.tsx'
import { Head, Held } from '../editor/Head.tsx'
import { LastRuns, RunNow, Settings, Versions } from '../editor/Panels.tsx'
import { copyOf, lineName, linesFor, lostIn, moveTo, partOf, putAt, readPart, siblings, tidy, without, withoutAsking, type BranchesOf } from '../editor/places.ts'
import { Sheet } from '../editor/Sheet.tsx'
import { StartExample, StartSettings } from '../editor/StartPart.tsx'
import { StepSettings, TryStep, type ActionInfo } from '../editor/StepPart.tsx'
import { useDraft } from '../editor/useDraft.ts'
import { startValues } from '../Fields.tsx'
import { api, go, look, reasons, upcoming, useConnectors, useLoad, usePath, useTitle, useWide } from '../lib.ts'
import { Link, Loading, NotLoaded, Problem, Problems } from '../parts.tsx'

export function WorkflowEditor({ id }: { id: string }) {
  const connectors = useConnectors()
  const accounts = useAccounts()
  const workflow = useLoad<WorkflowDetail>(`/workflows/${id}`, (w) => (w.isOn ? 30_000 : null))
  const { data, error, reload } = workflow
  useTitle(data?.name)
  if (error && !data) {
    return <NotLoaded error={error} what="This workflow is gone" why="It was deleted, or the address is not complete." href="/workflows" back="All workflows" onAgain={reload} />
  }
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

  const actionOf = (step: StepDefinition) => connectors.find((c) => c.key === step.connector)?.actions.find((a) => a.key === step.action)
  const branches: BranchesOf = (step) => branchesOf(actionOf(step)?.holds, step.input)

  // ---- What each part gives to the next ones
  const everything = useMemo((): Source[] => {
    const parts = steps.map((step, i) => {
      const action = actionOf(step)
      return { key: step.key, mark: String(i + 1), app: connectors.find((c) => c.key === step.connector)?.name ?? 'Not chosen yet', sample: action && sampleOf(action, step.input), gives: action?.gives }
    })
    const typed = start && typedExample(start, trigger.input)
    const first = { key: 'trigger', mark: 'Start', app: starter?.name ?? 'Not chosen yet', sample: start?.sample, gives: null }
    return [first, ...parts].map(({ sample = null, gives, ...part }) => {
      if (typed && part.key === 'trigger') return { ...part, example: typed }
      const real = examples.data?.found[part.key]
      if (!real || real.from === 'made up') return { ...part, example: { ...real, data: real && !gives ? real.data : sample, from: 'made up', at: null } }
      return { ...part, example: gives ? { ...real, data: withNew(real.data, sample) } : real }
    })
  }, [trigger, steps, connectors, starter, start, examples.data])

  /** The parts whose data can be used at a place. In a loop, they show what the first round gets. */
  const sourcesAt = (inside: StepDefinition['inside'], before: string | null): Source[] => {
    const here = examplesAt(steps, inside, before, Object.fromEntries(everything.map((source): [string, Example] => [source.key, source.example])))
    const list = everything.flatMap((source) => (here[source.key] ? [{ ...source, example: here[source.key]! }] : []))
    // In a loop, the item is what you need most.
    const isLoop = (source: Source) => isInLoop(steps, inside, source.key)
    return [...list.filter(isLoop).reverse(), ...list.filter((source) => !isLoop(source))]
  }

  // Another app in the same place has other data. What a loop goes through and what another workflow gives depends on the settings too.
  const shape = [
    `${trigger.connector}/${trigger.trigger}`,
    ...steps.map((step) => `${step.connector}/${step.action}${branches(step).length > 0 || actionOf(step)?.fields.some((field) => field.type === 'workflow') ? JSON.stringify(step.input) : ''}`),
  ].join()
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
  const setSteps = (next: StepDefinition[]) => draft.change({ trigger, steps: tidy(next, branches) })
  /** Names for new steps that were never used before. */
  const newKeys = () => {
    const used = [...steps, ...(workflow.live?.steps ?? [])].map((s) => s.key).concat(Object.keys(examples.data?.found ?? {}))
    let last = Math.max(0, ...used.map((key) => Number(/^step(\d+)$/.exec(key)?.[1] ?? 0)))
    return () => `step${++last}`
  }
  /** Other settings can take a branch away, and the steps in it with it. */
  const setStep = (next: StepDefinition) => {
    const changed = steps.map((old) => (old.key === next.key ? next : old))
    const lost = lostIn(changed, branches).filter((step) => !lostIn(steps, branches).includes(step))
    if (lost.length > 0 && !confirm(`This also deletes ${lost.length === 1 ? 'the step' : `the ${lost.length} steps`} in there. Go on?`)) return false
    setSteps(changed.filter((step) => !lost.includes(step)))
    return true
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
      const off = !workflow.isOn && startsByItself(start?.kind)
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
  const kindOf = (definition: WorkflowDefinition, key: string) => {
    const step = definition.steps.find((s) => s.key === key)
    return key === 'trigger' ? `${definition.trigger.connector} ${definition.trigger.trigger}` : `${step?.connector} ${step?.action}`
  }
  // What was missing in something else that you chose before does not count any more.
  const missingAt = (key: string) => (kindOf(draft.checked, key) === kindOf(draft.definition, key) ? draft.problems.filter((flaw) => flaw.at === key) : [])
  const bays: Bay[] = everything.map(({ key, mark, app }, i) => {
    const what = i === 0 ? (start?.name ?? 'Choose what starts it') : (actionOf(steps[i - 1]!)?.name ?? 'Choose what it does')
    return { key, mark, app, what, finished: missingAt(key).length === 0 }
  })
  const numberOf = (step: StepDefinition) => steps.indexOf(step) + 1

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
            <Missing list={missingAt('trigger').map((flaw) => flaw.text)} sources={everything} />
          </>
        ),
        right: (
          <StartExample
            key={shape}
            workflow={workflow}
            info={start}
            trigger={trigger}
            example={everything[0]!.example}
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
    const place = readPart(open, steps)
    if (place) {
      const holder = steps.find((step) => step.key === place.inside?.step)
      const branch = holder && branches(holder).find((b) => b.key === place.inside!.branch)
      const next = steps.find((step) => step.key === place.before)
      return {
        title: next ? `What happens before step ${numberOf(next)}?` : branch ? `${lineName(branch)}: what happens ${siblings(steps, { key: '', inside: place.inside } as StepDefinition).length > 0 ? 'next' : 'first'}?` : 'What happens next?',
        left: (
          <Chooser
            connectors={connectors}
            parts={(c) => c.actions}
            onPick={(connector, action) => {
              const step = makeStep(newKeys()(), connector, action)
              setSteps(putAt(steps, place, [step], branches))
              look(`?part=${step.key}`)
            }}
          />
        ),
      }
    }
    const moving = steps.find((step) => open === `move-${step.key}`)
    if (moving) {
      return {
        title: `Where should step ${numberOf(moving)} go?`,
        about: 'It goes to the end of what is there. After that, you can move it earlier.',
        left: (
          <ul className="choices beginnings">
            {linesFor(steps, moving, branches).map(({ inside, mark, name }) => {
              const there = steps.filter((step) => step.inside?.step === inside?.step && step.inside?.branch === inside?.branch)
              return (
                <li key={partOf({ inside, before: null })}>
                  <button
                    className="choice"
                    onClick={() => {
                      setSteps(moveTo(steps, moving.key, { inside, before: null }, branches))
                      show(moving.key)
                    }}
                  >
                    <b>
                      {mark && <span className="mark">{mark}</span>} {name}
                    </b>
                    <span className="help">{there.length === 0 ? 'Nothing is there yet.' : `After ${there.map((step) => `${numberOf(step)} ${connectors.find((c) => c.key === step.connector)?.name}`).at(-1)}`}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ),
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
              const old = steps.find((step) => step.key === change[1])!
              if (setStep({ ...makeStep(old.key, connector, action), ...(old.inside ? { inside: old.inside } : {}) })) look(`?part=${old.key}`)
            }}
          />
        ),
      }
    }
    if (open === 'run' && workflow.live && kind) {
      const same = workflow.live.trigger.connector === trigger.connector && workflow.live.trigger.trigger === trigger.trigger
      return { title: 'Run now', left: <RunNow workflow={workflow} info={kind} example={same ? everything[0]!.example : { data: kind.sample, from: 'made up', at: null }} changed={draft.changed} /> }
    }
    if (open === 'versions') return { title: 'Versions', left: <Versions workflow={workflow} connectors={connectors} changed={draft.changed} onOpen={openVersion} /> }
    if (open === 'settings') return { title: 'Settings', left: <Settings workflow={workflow} onReload={reload} /> }

    const step = steps.find((s) => s.key === open)
    if (!step) return null
    const connector = connectors.find((c) => c.key === step.connector)
    const action = actionOf(step)
    const line = siblings(steps, step)
    const at = line.indexOf(step)
    const inIt = within(steps, step.key).length
    return {
      title: <Title mark={String(numberOf(step))} app={connector?.name ?? 'Unknown'} />,
      about: action ? `${action.name}. ${action.description}` : 'This connector is no longer part of Lintel.',
      tools: (
        <>
          <button className="small" onClick={() => show(`change-${step.key}`)}>
            Choose something else
          </button>
          <button
            className="small"
            onClick={() => {
              const copies = copyOf(steps, step.key, newKeys())
              setSteps(putAt(steps, { inside: step.inside, before: line[at + 1]?.key ?? null }, copies, branches))
              look(`?part=${copies[0]!.key}`)
            }}
          >
            {inIt > 0 ? 'Copy all of it' : 'Copy'}
          </button>
          {at > 0 && (
            <button className="small" onClick={() => setSteps(moveTo(steps, step.key, { inside: step.inside, before: line[at - 1]!.key }, branches))}>
              Move earlier
            </button>
          )}
          {at < line.length - 1 && (
            <button className="small" onClick={() => setSteps(moveTo(steps, line[at + 1]!.key, { inside: step.inside, before: step.key }, branches))}>
              Move later
            </button>
          )}
          {linesFor(steps, step, branches).length > 0 && (
            <button className="small" onClick={() => show(`move-${step.key}`)}>
              Move to another place
            </button>
          )}
          <button
            className="small danger"
            onClick={() => {
              const before = steps
              setSteps(action?.asks ? withoutAsking(steps, step, action.asks) : without(steps, step.key))
              close()
              const what = `Step ${numberOf(step)}, ${connector?.name ?? step.connector},`
              setNotice({
                text: inIt === 0 ? `${what} is deleted.` : `${what} is deleted, and ${inIt === 1 ? 'the step' : `the ${inIt} steps`} in it.`,
                action: { label: 'Undo', do: () => (setSteps(before), setNotice(undefined)) },
              })
            }}
          >
            Delete
          </button>
        </>
      ),
      sources: sourcesAt(step.inside, step.key),
      left: connector && action && (
        <>
          <StepSettings connector={connector} action={action} step={step} accounts={accounts} onReloadAccounts={onReloadAccounts} onChange={setStep} />
          <TryStep key={step.key} workflowId={workflow.id} stepKey={step.key} branches={branches(step)} sources={everything} draft={draft} missing={missingAt(step.key)} onDone={examples.reload} />
        </>
      ),
    }
  }
  const opened = panel()
  const firstFlaw = draft.problems[0]?.at

  return (
    <>
      <div className="wide-part stack" inert={!wide && opened !== null}>
        <Link href="/workflows" className="back">
          All workflows
        </Link>
        <Head workflow={workflow} kind={kind?.kind} busy={busy} open={open} onFlip={flip} onOpen={toggle} onRenamed={reload} />
        {workflow.isOn && workflow.status.problem && (
          <Problem>
            <b>The last look did not work.</b> {workflow.status.problem} {workflow.status.nextAt !== null && `Lintel looks again ${upcoming(workflow.status.nextAt)}.`}
          </Problem>
        )}
        {workflow.switchedOff && (
          <div className="verdict tone-you">
            <h2>Lintel switched this off</h2>
            <p>{workflow.switchedOff}</p>
            <div className="buttons">
              <button className="main" onClick={() => go(`/history?workflow=${workflow.id}&status=error`)}>
                See what failed
              </button>
              <button disabled={busy} onClick={flip}>
                Switch it on again
              </button>
              <button disabled={busy} onClick={() => act(async () => void (await post('switch', { on: false })))}>
                Leave it off
              </button>
            </div>
          </div>
        )}
        {workflow.described && <LeftOut list={workflow.described.leftOut} />}
        {workflow.status.held > 0 && <Held count={workflow.status.held} busy={busy} onAnswer={(start) => act(async () => void (await post('held', { start })))} />}
        {problems.length > 0 && <Problems list={problems.map((text) => withNames(text, everything))} />}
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
        <Drawing bays={bays} steps={steps} branches={branches} isOn={workflow.isOn} open={open === 'start' ? 'trigger' : open.replace(/^(change|move)-/, '')} onOpen={toggle} />
      </div>
      {opened ? (
        <Sheet key={open} {...opened} sources={opened.sources ?? []} everything={everything} wide={wide} onClose={close} />
      ) : (
        <div className="wide-part stack">
          <p className="help">Tap a part to see or change what it does.</p>
          {workflow.described && (
            <FromYourWords described={workflow.described} bays={bays} onOpen={show} onHide={() => act(async () => void (await api('DELETE', `/workflows/${workflow.id}/described`)))} />
          )}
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
