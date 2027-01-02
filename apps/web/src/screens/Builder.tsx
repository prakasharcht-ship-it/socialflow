import { useId } from 'react'
import type { ConnectorInfo, WorkflowDefinition } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { look, usePath } from '../lib.ts'
import { Problems, Tile } from '../parts.tsx'
import { definitionOf, type Part } from '../twoApps.ts'
import { SignInFirst } from './AppPage.tsx'
import { useBegin } from './Templates.tsx'

/** The ways to start that belong to Lintel itself. Another workflow is none that one begins with. */
const OWN_STARTS = ['schedule', 'webhook', 'manual']

interface BuilderProps {
  /** The apps to choose from. */
  apps: ConnectorInfo[]
  connectors: ConnectorInfo[]
  signedIn: boolean
  /** What is chosen at first, such as `telegram.newMessage`. */
  usual?: { from: string; to: string }
}

/**
 * Two lists and two boxes to tick make a small workflow. What was chosen stands
 * in the address, so it is still there after the sign-in, and can be sent on.
 */
export function Builder({ apps, connectors, signedIn, usual }: BuilderProps) {
  const asked = new URLSearchParams(usePath().split('?')[1])
  const own = connectors.filter(({ key }) => OWN_STARTS.includes(key))
  const starts = [...apps, ...own].flatMap((app) => app.triggers.map((part): Part => ({ app, key: `${app.key}.${part.key}`, name: part.name })))
  const ends = apps.flatMap((app) => app.actions.map((part): Part => ({ app, key: `${app.key}.${part.key}`, name: part.name })))
  const from = pick(starts, asked.get('from') ?? usual?.from) ?? starts[0]!
  // At first, the work goes on in another app than the one that started it.
  const to = pick(ends, asked.get('do') ?? usual?.to) ?? ends.find((one) => one.app !== from.app) ?? ends[0]
  const [withAi, withOk] = [asked.get('ai') === 'yes', asked.get('ok') === 'yes']
  if (!to) return <p>Neither of these two can do something at the end. Choose another app for that.</p>

  const choose = (change: Record<string, string>) => {
    const next = { from: from.key, do: to.key, ...(withAi ? { ai: 'yes' } : {}), ...(withOk ? { ok: 'yes' } : {}), ...change }
    look(`?${new URLSearchParams(Object.entries(next).filter(([, value]) => value !== ''))}`)
  }
  const parts = [from, ...(withAi ? [own_('ai-text', 'write')] : []), ...(withOk ? [own_('approval', 'ask')] : []), to]
  const address = `/build?${new URLSearchParams({ from: from.key, do: to.key, ...(withAi ? { ai: 'yes' } : {}), ...(withOk ? { ok: 'yes' } : {}) })}`

  return (
    <div className="builder wide-part">
      <div className="builder-words">
        <Choice label="When this happens" parts={starts} value={from.key} onChange={(key) => choose({ from: key })} />
        <label className="tick">
          <input type="checkbox" checked={withAi} onChange={(e) => choose({ ai: e.target.checked ? 'yes' : '' })} />
          Let the AI write a text about it
        </label>
        <label className="tick">
          <input type="checkbox" checked={withOk} onChange={(e) => choose({ ok: e.target.checked ? 'yes' : '' })} />
          Ask me before it goes on
        </label>
        <Choice label="Then do this" parts={ends} value={to.key} onChange={(key) => choose({ do: key })} />
        {signedIn ? <Open connectors={connectors} name={`${from.app.name} and ${to.app.name}`} definition={definitionOf(from, to, { withAi, withOk })} /> : <SignInFirst to={address} words="Sign in to build it" />}
      </div>
      <div className="structure grounded builds" aria-live="polite">
        <ol>
          {parts.map((part) => (
            <li key={part.key} className="beam">
              <div className="beam-head">
                <Tile app={part.app.key} sign={part.app.icon} />
                <span className="beam-title">{part.name}</span>
                <span className="beam-key">{part.app.name}</span>
              </div>
            </li>
          ))}
        </ol>
        <div className="ground" aria-hidden="true" />
      </div>
    </div>
  )

  function own_(key: string, action: string): Part {
    const app = connectors.find((one) => one.key === key)!
    return { app, key: `${key}.${action}`, name: app.actions.find((one) => one.key === action)!.name }
  }
}

const pick = (parts: Part[], key: string | undefined) => parts.find((part) => part.key === key)

function Choice({ label, parts, value, onChange }: { label: string; parts: Part[]; value: string; onChange: (key: string) => void }) {
  const id = useId()
  const apps = [...new Set(parts.map((part) => part.app))]
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {apps.map((app) => (
          <optgroup key={app.key} label={app.name}>
            {parts
              .filter((part) => part.app === app)
              .map((part) => (
                <option key={part.key} value={part.key}>
                  {app.name}: {part.name}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </div>
  )
}

function Open({ connectors, name, definition }: { connectors: ConnectorInfo[]; name: string; definition: WorkflowDefinition }) {
  const accounts = useAccounts()
  const { begin, busy, problems } = useBegin(connectors, accounts.data?.connections ?? [])
  return (
    <div className="field">
      {problems.length > 0 && <Problems list={problems} />}
      <button className="main fit" disabled={busy || (!accounts.data && !accounts.error)} onClick={() => void begin(name, definition)}>
        {busy ? 'Opening' : 'Open it as a draft'}
      </button>
      <span className="help">You fill in the boxes there. Nothing runs before you publish it and switch it on.</span>
    </div>
  )
}
