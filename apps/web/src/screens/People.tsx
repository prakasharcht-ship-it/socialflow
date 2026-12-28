import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { InvitationInfo, People as Values, PersonInfo } from '#shared'
import { api, upcoming, useLoad, useTitle, when } from '../lib.ts'
import { CopyBox, Link, Loading, Problem, Question, useAct } from '../parts.tsx'

/** For the owner: who works in this Lintel, and links for new people. */
export function People() {
  useTitle('People')
  const { data, error, reload } = useLoad<Values>('/people')
  const [link, setLink] = useState<{ name: string; url: string }>()
  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data) return <Loading what="Loading who is here" />
  const { people, invitations, most, share } = data
  // The link on the screen may be the one that is worth nothing now.
  const forgetLink = () => setLink(undefined)
  return (
    <>
      <Link href="/settings" className="back">
        Settings
      </Link>
      <h1>People</h1>
      <div className="questions">
        <Question title="Invite somebody" detail="They get an account of their own, with their own workflows, connections and history. They can not see yours.">
          <Invite
            onMade={(name, url) => {
              setLink({ name, url })
              reload()
            }}
          />
          {link && <NewLink key={link.url} {...link} />}
        </Question>
        <Question title="Who is here" detail={`There is room for ${most} people, with the links that are still open.`}>
          {people.length + invitations.length === 0 && <p className="help">Nobody yet. Make a link and send it to somebody.</p>}
          {people.length > 0 && (
            <ul className="rows">
              {people.map((person) => (
                <Person key={person.id} person={person} reload={reload} onMade={(url) => setLink({ name: person.name, url })} onGone={forgetLink} />
              ))}
            </ul>
          )}
          {invitations.length > 0 && (
            <div className="field">
              <h3>Links that nobody has used yet</h3>
              <ul className="rows">
                {invitations.map((invitation) => (
                  <Open key={invitation.id} invitation={invitation} reload={reload} onGone={forgetLink} />
                ))}
              </ul>
            </div>
          )}
        </Question>
        <Question title="What everybody shares" detail="Lintel runs on the free plan of your Cloudflare account, and all of you use it together.">
          <p>
            Everybody you invite can have {share.switchedOn} workflows switched on, {share.actions} actions a month, and about 20 AI texts a day. You can change the actions for each person.
          </p>
          <p>Together, they never use more than 60% of the AI and the steps that are free for a day. The rest is always yours, and your workflows go first.</p>
        </Question>
      </div>
    </>
  )
}

function Invite({ onMade }: { onMade: (name: string, url: string) => void }) {
  const id = useId()
  const [name, setName] = useState('')
  const { act, busy, outcome } = useAct(() => {})
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void act(async () => {
      const { link } = await api<{ link: string }>('POST', '/people/invitations', { name })
      onMade(name.trim(), link)
      setName('')
    })
  }
  return (
    <form className="field" onSubmit={submit}>
      <label className="label" htmlFor={id}>
        Name
      </label>
      <div className="short-form">
        <input id={id} value={name} maxLength={60} autoComplete="off" required onChange={(e) => setName(e.target.value)} />
        <button className="main" disabled={busy || name.trim() === ''}>
          Make a link
        </button>
      </div>
      <span className="help">So that you know later who it is. They see it too.</span>
      {outcome}
    </form>
  )
}

/** Shown once, because Lintel keeps only a fingerprint of it. */
function NewLink({ name, url }: { name: string; url: string }) {
  const canShare = typeof navigator.share === 'function'
  const box = useRef<HTMLDivElement>(null)
  // On a phone, the button for it may be far below.
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <div ref={box}>
      <CopyBox label={`Link for ${name}`} value={url} copy="Copy link" help={`Send it to ${name} yourself, for example by WhatsApp or email. It works once and for 7 days, and you see it only now.`}>
        {canShare && (
          // Closing the list of apps without choosing one is no problem.
          <button type="button" className="small" onClick={() => void navigator.share({ title: 'Lintel', text: `${name}, here is your invitation to Lintel. The link works once.`, url }).catch(() => {})}>
            Send it
          </button>
        )}
      </CopyBox>
    </div>
  )
}

function Person({ person, reload, onMade, onGone }: { person: PersonInfo; reload: () => void; onMade: (url: string) => void; onGone: () => void }) {
  const { id, name, pausedAt, used, allowance, switchedOn, seenAt, joinedAt } = person
  const { act, busy, outcome } = useAct(reload)
  const field = useId()
  const [actions, setActions] = useState(String(allowance))
  const change = (body: object, note: string) => act(async () => (await api('PATCH', `/people/${id}`, body), note))
  const remove = () => {
    if (!confirm(`Remove ${name}? Their workflows, connections and history are deleted at once and for good.`)) return
    void act(async () => {
      await api('DELETE', `/people/${id}`)
      onGone()
    })
  }
  const newLink = () => act(async () => onMade((await api<{ link: string }>('POST', `/people/${id}/link`)).link))
  return (
    <li className="person">
      <span className="row-main">
        <b>{name}</b>
        <span className="row-detail">
          {pausedAt !== null ? `Paused ${when(pausedAt)}. Nothing of theirs runs.` : `${used.toLocaleString()} of ${allowance.toLocaleString()} actions this month, ${switchedOn === 1 ? '1 workflow' : `${switchedOn} workflows`} on`}
        </span>
        <span className="row-detail">{seenAt === null ? `Joined ${when(joinedAt)}` : `Last here ${when(seenAt)}`}</span>
      </span>
      <details className="found">
        <summary>Change</summary>
        <div className="form">
          <form
            className="field"
            onSubmit={(event) => {
              event.preventDefault()
              void change({ allowance: Number(actions) }, 'Saved. It counts from now on.')
            }}
          >
            <label className="label" htmlFor={field}>
              Most actions in a month
            </label>
            <div className="short-form">
              <input id={field} type="number" inputMode="numeric" min={1} required value={actions} onChange={(e) => setActions(e.target.value)} />
              <button disabled={busy || actions === '' || actions === String(allowance)}>Save</button>
            </div>
          </form>
          <div className="buttons">
            {pausedAt === null ? (
              <>
                <button className="small" disabled={busy} onClick={() => void change({ paused: true }, `${name} is paused. Nobody can sign in with their code, and nothing of theirs runs.`)}>
                  Pause
                </button>
                <button className="small" disabled={busy} onClick={() => void newLink()}>
                  They lost their code
                </button>
              </>
            ) : (
              <button className="small" disabled={busy} onClick={() => void change({ paused: false }, `${name} can go on. Runs that waited start again, and new posts count from now on.`)}>
                Let them go on
              </button>
            )}
            <button className="small danger" disabled={busy} onClick={remove}>
              Remove
            </button>
          </div>
          {outcome}
        </div>
      </details>
    </li>
  )
}

function Open({ invitation: { id, name, isBack, endsAt }, reload, onGone }: { invitation: InvitationInfo; reload: () => void; onGone: () => void }) {
  const { act, busy, outcome } = useAct(reload)
  const takeBack = () =>
    act(async () => {
      await api('DELETE', `/people/invitations/${id}`)
      onGone()
    })
  return (
    <li className="version">
      <span className="row-main">
        <b>{name}</b>
        <span className="row-detail">
          {isBack ? 'For a new sign-in code' : 'For a new account'}, until {upcoming(endsAt)}
        </span>
        {outcome}
      </span>
      <button className="small" disabled={busy} onClick={() => void takeBack()}>
        Take back
      </button>
    </li>
  )
}
