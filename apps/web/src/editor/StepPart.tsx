import { useState } from 'react'
import type { ConnectorInfo, StepDefinition, StepTest } from '#shared'
import { AccountPicker, type Accounts } from '../ConnectionForm.tsx'
import { Fields } from '../Fields.tsx'
import { api, reasons, type ApiError } from '../lib.ts'
import { Data, Problems } from '../parts.tsx'
import { withNames, type Source } from './data.tsx'
import type { Draft } from './useDraft.ts'

export type ActionInfo = ConnectorInfo['actions'][number]

interface Props {
  connector: ConnectorInfo
  action: ActionInfo
  step: StepDefinition
  accounts: Accounts | undefined
  onReloadAccounts: () => void
  onChange: (step: StepDefinition) => void
}

export function StepSettings({ connector, action, step, accounts, onReloadAccounts, onChange }: Props) {
  return (
    <>
      {action.connection && (
        <AccountPicker
          connector={connector}
          needs={action.connection}
          value={step.connection}
          accounts={accounts}
          onReload={onReloadAccounts}
          onChange={(connection) => {
            const { connection: _, ...rest } = step
            onChange(connection === undefined ? rest : { ...rest, connection })
          }}
        />
      )}
      <Fields fields={action.fields} values={step.input} source={{ connector: step.connector, action: step.action, connection: step.connection }} onChange={(input) => onChange({ ...step, input })} />
    </>
  )
}

interface TryProps {
  workflowId: string
  stepKey: string
  /** All parts of the workflow, to name data in messages. */
  sources: Source[]
  draft: Draft
  missing: string[]
  /** There is new example data. */
  onDone: () => void
}

/** Does only this step, with the example data. */
export function TryStep({ workflowId, stepKey, sources, draft, missing, onDone }: TryProps) {
  const [test, setTest] = useState<StepTest>()
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const start = async (sure: boolean) => {
    setBusy(true)
    setProblems([])
    if (!sure) setTest(undefined)
    try {
      if (!(await draft.save())) return
      // The code makes sure that one yes is never used twice, whatever the connection does.
      const body = { step: stepKey, revision: draft.revision(), ...(sure ? { yes: crypto.randomUUID() } : {}) }
      const answer = await api<StepTest>('POST', `/workflows/${workflowId}/test`, body)
      setTest(answer)
      if (answer.result === 'worked') onDone()
    } catch (error) {
      setTest(undefined)
      const lost = sure && [0, 500, 502, 503, 504].includes((error as ApiError).status)
      setProblems(lost ? ['Lintel did not hear back, so nobody knows if it was sent. Look in the app before you test again.'] : reasons(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="try-step">
      <h3>Try it</h3>
      {missing.length > 0 ? (
        <ul className="missing">
          {missing.map((text) => (
            <li key={text}>{withNames(text, sources)}</li>
          ))}
        </ul>
      ) : (
        <p className="help">Does only this step, with the example data. The workflow that runs is not touched.</p>
      )}
      {test?.result === 'asks' ? (
        <div className="asks" role="alert">
          <p>
            <b>This is not a rehearsal.</b> {test.really}
          </p>
          <div className="buttons">
            <button type="button" className="main" disabled={busy} onClick={() => void start(true)}>
              {busy ? 'Doing it' : 'Yes, do it'}
            </button>
            <button type="button" disabled={busy} onClick={() => setTest(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="fit" disabled={busy || missing.length > 0} onClick={() => void start(false)}>
          {busy ? 'Testing' : 'Test this step'}
        </button>
      )}
      <div aria-live="polite">
        {problems.length > 0 && <Problems list={problems} />}
        {test && test.result !== 'asks' && <Result test={test} sources={sources} />}
      </div>
    </section>
  )
}

function Result({ test, sources }: { test: Exclude<StepTest, { result: 'asks' }>; sources: Source[] }) {
  const tone = test.result === 'worked' ? 'good' : test.result === 'stops' ? 'quiet' : 'bad'
  return (
    <div className={`verdict tone-${tone}`}>
      <h3>{test.result === 'worked' ? 'It worked' : test.result === 'stops' ? 'A run would stop here' : test.unclear ? 'Nobody knows if it arrived' : 'It did not work'}</h3>
      {test.result === 'failed' && <p>{withNames(test.message, sources)}</p>}
      {test.result === 'stops' && <p>{test.because}</p>}
      {test.result === 'worked' && test.waits && <p>In a real run, it waits here for your tap. The test goes on as if you had approved it unchanged.</p>}
      {test.notes.map((note) => (
        <p key={note} className="note">
          {withNames(note, sources)}
        </p>
      ))}
      {test.result !== 'failed' && (
        <div>
          <h4>What it gives to the next steps</h4>
          <Data value={test.output} />
        </div>
      )}
      <details className="found">
        <summary>What it was given</summary>
        <Data value={test.input} />
      </details>
    </div>
  )
}
