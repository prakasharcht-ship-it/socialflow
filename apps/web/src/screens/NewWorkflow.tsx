import { useAccounts } from '../ConnectionForm.tsx'
import { Describe } from '../Describe.tsx'
import { useConnectors, useTitle } from '../lib.ts'
import { Link, Loading, Problems } from '../parts.tsx'
import { EMPTY } from '../recipes.ts'
import { Library, useBegin } from './Templates.tsx'

export function NewWorkflow() {
  useTitle('New workflow')
  return (
    <>
      <Link href="/workflows" className="back">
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
  const { begin, busy, setBusy, problems } = useBegin(connectors ?? [], accounts.data?.connections ?? [])
  if (!connectors || (!accounts.data && !accounts.error)) return <Loading what="Loading the templates" />
  return (
    <>
      {problems.length > 0 && <Problems list={problems} />}
      <Describe onBusy={setBusy} />
      <div className="question-about">
        <h2>Or take a ready-made one</h2>
        <p className="help">Open one to see every step of it. You can also start with an empty workflow, and choose everything yourself.</p>
        <button className="fit" disabled={busy} onClick={() => void begin('New workflow', EMPTY)}>
          Start with an empty workflow
        </button>
      </div>
      <Library />
    </>
  )
}
