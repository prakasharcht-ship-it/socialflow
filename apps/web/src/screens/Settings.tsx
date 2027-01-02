import { useEffect, useId, useState } from 'react'
import type { HelperInfo, LogEntry, SessionInfo, Settings as Values } from '#shared'
import { readAlertState, stopHere, switchAlertsOff, switchAlertsOn, type AlertState } from '../alerts.ts'
import { api, useLoad, useTitle, when } from '../lib.ts'
import { CopyBox, Link, Loading, Problem, Question, useAct } from '../parts.tsx'
import { ConnectApp } from './ConnectApp.tsx'

export function Settings({ person, onSignOut, onSignedOut }: { person: NonNullable<SessionInfo['person']>; onSignOut: () => void; onSignedOut: () => void }) {
  useTitle('Settings')
  const { data, error, reload } = useLoad<Values>('/settings')
  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data) return <Loading what="Loading your settings" />
  return (
    <>
      <h1>Settings</h1>
      <div className="questions">
        {person.isOwner && (
          <Question title="People" detail="Whoever you invite gets workflows and connections of their own here. They can not see yours.">
            <Link href="/people" className="button fit">
              Invite and manage people
            </Link>
          </Question>
        )}
        <Question title="Alerts" detail="Lintel tells you when something waits for your OK, when a run fails, when an account needs you, and before something free is used up.">
          <Alerts settings={data} reload={reload} />
        </Question>
        <Question title="AI apps" detail="Tell Claude, ChatGPT or a code agent such as Codex or OpenCode what you want, and it builds, tests and runs your workflows here for you.">
          <Helpers />
        </Question>
        <Question title="History" detail="Finished runs are deleted after some time, with all their data. What still runs or waits stays.">
          <KeepDays days={data.keepDays} reload={reload} />
        </Question>
        <Question title="Sign-ins and changes" detail="The newest first. Lintel keeps this list for a year.">
          <Log />
        </Question>
        <Question title="Sign out" detail="Your workflows keep running. Alerts on this device stop.">
          <button className="fit" onClick={onSignOut}>
            Sign out on this device
          </button>
          <SignOutEverywhere onDone={onSignedOut} />
        </Question>
        {!person.isOwner && (
          <Question title="Your account" detail={`You are here as ${person.name}. The person who runs this Lintel invited you.`}>
            <NewCode />
            <Leave onDone={onSignedOut} />
          </Question>
        )}
      </div>
    </>
  )
}

/** The same as in the settings, on a page of its own. */
export function AiApps() {
  useTitle('Claude and other AI')
  return (
    <>
      <h1>Claude and other AI</h1>
      <p className="lead">Tell Claude, ChatGPT or a code agent what you want, and it builds, tests and runs your workflows here for you. They never see your keys.</p>
      <div className="stack">
        <Helpers />
      </div>
    </>
  )
}

/** The apps that you let in, and how to bring in one more. */
function Helpers() {
  const { data, error, reload } = useLoad<{ helpers: HelperInfo[]; address: string }>('/helpers')
  const { act, busy, outcome } = useAct(reload)
  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data) return <Loading what="Loading who may come in" />
  const { helpers, address } = data
  const remove = ({ id, name }: HelperInfo) => {
    if (!confirm(`Remove ${name}? It can not get into Lintel any more. Your workflows stay as they are.`)) return
    void act(async () => (await api('DELETE', `/helpers/${id}`), `Removed. To let ${name} in again, connect Lintel there once more.`))
  }
  return (
    <>
      {helpers.length > 0 && (
        <ul className="rows">
          {helpers.map((helper) => (
            <li key={helper.id} className="version">
              <span className="row-main">
                <b>{helper.name}</b>
                <span className="row-detail">{helper.usedAt === null ? `Let in ${when(helper.createdAt)}, not used yet` : `Last here ${when(helper.usedAt)}`}</span>
              </span>
              <span className="buttons">
                <select
                  className="small"
                  aria-label={`What ${helper.name} may do`}
                  value={helper.mayChange ? 'all' : 'look'}
                  disabled={busy}
                  onChange={(e) => {
                    const mayChange = e.target.value === 'all'
                    void act(async () => (await api('PATCH', `/helpers/${helper.id}`, { mayChange }), mayChange ? `${helper.name} may do everything now.` : `${helper.name} may only look now.`))
                  }}
                >
                  <option value="all">May do everything</option>
                  <option value="look">May only look</option>
                </select>
                <button className="small" disabled={busy} onClick={() => remove(helper)}>
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {outcome}
      {helpers.length === 0 ? (
        <ConnectApp address={address} />
      ) : (
        <details className="found">
          <summary>Connect another app</summary>
          <div className="form">
            <ConnectApp address={address} />
          </div>
        </details>
      )}
    </>
  )
}

function SignOutEverywhere({ onDone }: { onDone: () => void }) {
  const { act, busy, outcome } = useAct(onDone)
  const press = () => {
    if (!confirm('Sign out on every phone and computer, also here? You need your sign-in code to come back.')) return
    void act(async () => {
      await api('POST', '/sign-out-everywhere')
      await stopHere().catch(() => {})
    })
  }
  return (
    <div className="field">
      <button className="danger fit" disabled={busy} onClick={press}>
        Sign out on every device
      </button>
      <span className="help">
        For a lost phone, or a sign-in in the list above that was not you. Every device needs your sign-in code again, and gets no alerts until you switch them on there. Claude and your other AI apps have to ask you again too. Your workflows and connections stay as they are.
      </span>
      {outcome}
    </div>
  )
}

/** For somebody who was invited. The code of the owner is in Cloudflare. */
function NewCode() {
  const [code, setCode] = useState('')
  const { act, busy, outcome } = useAct(() => {})
  const press = () => {
    if (!confirm('Make a new sign-in code? The old one stops working, and your other devices have to sign in again.')) return
    void act(async () => setCode((await api<{ code: string }>('POST', '/account/code')).code))
  }
  if (code) return <CopyBox label="Your new sign-in code" value={code} copy="Copy code" help="Save it now, for example in your password manager. Lintel can not show it again." />
  return (
    <div className="field">
      <button className="fit" disabled={busy} onClick={press}>
        Make a new sign-in code
      </button>
      <span className="help">For a code that you lost, or that somebody else has seen.</span>
      {outcome}
    </div>
  )
}

function Leave({ onDone }: { onDone: () => void }) {
  const { act, busy, outcome } = useAct(onDone)
  const press = () => {
    if (!confirm('Delete your account? All your workflows, connections and history are gone at once and for good.')) return
    void act(async () => {
      await api('DELETE', '/account')
      await stopHere().catch(() => {})
    })
  }
  return (
    <div className="field">
      <button className="danger fit" disabled={busy} onClick={press}>
        Delete my account
      </button>
      <span className="help">Everything that is yours goes with it. What you have already posted in other apps stays there.</span>
      {outcome}
    </div>
  )
}

const FIRST = 5

/** What was changed, and from where somebody signed in. */
function Log() {
  const { data, error, reload } = useLoad<LogEntry[]>('/log')
  const [all, setAll] = useState(false)
  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data) return <Loading what="Loading the list" />
  if (data.length === 0) return <p className="help">Nothing yet. From now on, you find it here.</p>
  return (
    <div className="field">
      <ul className="rows log">
        {data.slice(0, all ? undefined : FIRST).map(({ id, what, workflow, createdAt }) => (
          <li key={id}>
            <span>{workflow === null ? what.charAt(0).toUpperCase() + what.slice(1) : `${workflow}: ${what}`}</span>
            <span className="row-detail">{when(createdAt)}</span>
          </li>
        ))}
      </ul>
      {data.length > FIRST && !all && (
        <button className="small fit" onClick={() => setAll(true)}>
          Show older ones
        </button>
      )}
    </div>
  )
}

function Alerts({ settings, reload }: { settings: Values; reload: () => void }) {
  const id = useId()
  const { act, busy, outcome } = useAct(reload)
  const [here, setHere] = useState<{ state: AlertState; id: string | null }>()
  useEffect(() => {
    readAlertState(settings).then(setHere, () => setHere({ state: 'not possible', id: null }))
  }, [settings])
  const others = settings.devices.filter((device) => here?.state !== 'on' || device.id !== here.id)
  const { mail, mailChoices } = settings
  const isAnywhere = settings.devices.length > 0 || mail !== null

  return (
    <>
      <div className="field">
        <h3>On this device</h3>
        {here && <ThisDevice {...here} busy={busy} onSwitch={() => void act(async () => (here.state === 'on' ? switchAlertsOff(here.id!) : switchAlertsOn(settings.pushKey)))} />}
      </div>
      {others.length > 0 && (
        <div className="field">
          <h3>{here?.state === 'on' ? 'On your other devices' : 'On your devices'}</h3>
          <ul className="rows">
            {others.map((device) => (
              <li key={device.id} className="version">
                <span className="row-main">
                  <b>{device.name}</b>
                  <span className="row-detail">Added {when(device.createdAt)}</span>
                </span>
                <button className="small" disabled={busy} onClick={() => void act(async () => void (await api('DELETE', `/devices/${device.id}`)))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="field">
        <h3>
          <label htmlFor={id}>By email</label>
        </h3>
        {mailChoices.length === 0 ? (
          <span className="help">
            <Link href="/connections/new?app=gmail">Connect your Gmail account</Link>, and Lintel can send alerts to your own address.
          </span>
        ) : (
          <>
            <select id={id} value={mail ?? ''} disabled={busy} onChange={(e) => void act(async () => (await api('PATCH', '/settings', { mail: e.target.value || null }), 'Saved.'))}>
              <option value="">No emails</option>
              {mailChoices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  To myself, through “{choice.label}”
                </option>
              ))}
              {mail !== null && !mailChoices.some((choice) => choice.value === mail) && <option value={mail}>A deleted account</option>}
            </select>
            <span className="help">They go from your Gmail address to the same address.</span>
          </>
        )}
      </div>
      {isAnywhere && (
        <button className="fit" disabled={busy} onClick={() => void act(async () => (await api('POST', '/alerts/test'), 'Sent. It arrives within a few seconds.'))}>
          Send me a test
        </button>
      )}
      {outcome}
    </>
  )
}

function ThisDevice({ state, busy, onSwitch }: { state: AlertState; busy: boolean; onSwitch: () => void }) {
  if (state === 'needs home screen') {
    return (
      <>
        <p>An iPhone or iPad shows alerts only from a website on its Home Screen.</p>
        <ol className="how">
          <li>In Safari, tap the Share button, then “Add to Home Screen”.</li>
          <li>Open Lintel with its new icon and sign in there.</li>
          <li>Come back to this page and switch alerts on.</li>
        </ol>
      </>
    )
  }
  if (state === 'not possible') return <p>This browser can not show alerts. Try Chrome, Edge, Firefox or Safari in its newest version, and not a private window.</p>
  if (state === 'refused') {
    return (
      <>
        <p>This browser blocks notifications from Lintel. You can change that:</p>
        <ol className="how">
          <li>Tap the small sign to the left of the web address. In Chrome it shows two sliders.</li>
          <li>Open Permissions or Notifications, and allow notifications.</li>
          <li>Load this page again. Then there is a switch here.</li>
        </ol>
        <span className="help">If you find nothing about notifications there, open the settings of the browser, then Notifications, and allow them. On a phone, they can also be off for the whole browser in the settings of the phone.</span>
      </>
    )
  }
  return (
    <>
      <div className="switch-line">
        <button role="switch" aria-checked={state === 'on'} aria-label="Alerts on this device" className="switch" disabled={busy} onClick={onSwitch}>
          <span />
        </button>
        <b>{state === 'on' ? 'On' : 'Off'}</b>
      </div>
      {state === 'off' && <span className="help">Your browser asks you once whether Lintel may show notifications. Say yes.</span>}
    </>
  )
}

function KeepDays({ days, reload }: { days: number; reload: () => void }) {
  const id = useId()
  const [value, setValue] = useState(String(days))
  const { act, busy, outcome } = useAct(reload)
  useEffect(() => setValue(String(days)), [days])
  return (
    <form
      className="field"
      onSubmit={(event) => {
        event.preventDefault()
        void act(async () => (await api('PATCH', '/settings', { keepDays: Number(value) }), 'Saved. What is older is deleted within the next hours.'))
      }}
    >
      <label className="label" htmlFor={id}>
        Days to keep
      </label>
      <div className="short-form">
        <input id={id} type="number" inputMode="numeric" min={1} max={365} required value={value} onChange={(e) => setValue(e.target.value)} />
        <button disabled={busy || value === String(days)}>Save</button>
      </div>
      <span className="help">From 1 to 365. If you choose fewer days, older runs are gone for good.</span>
      {outcome}
    </form>
  )
}
