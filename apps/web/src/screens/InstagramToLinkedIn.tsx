import { useEffect, useId, useState, type ReactNode } from 'react'
import type { ConnectorInfo, TriggerPreview, WorkflowDefinition } from '#shared'
import { AccountPicker, useAccounts, type Accounts } from '../ConnectionForm.tsx'
import { Fields } from '../Fields.tsx'
import { api, go, unsaved, useConnectors, type ApiError } from '../lib.ts'
import { Link, Loading, Problems } from '../parts.tsx'
import { instagramToLinkedIn, TONES } from '../recipes.ts'

/** A few questions instead of an editor. The result is a normal workflow that can be opened and changed. */
export function InstagramToLinkedIn() {
  const connectors = useConnectors()
  const accounts = useAccounts()
  const [made, setMade] = useState<{ id: string; definition: WorkflowDefinition; problems: string[] }>()
  if (made) return <Made {...made} />
  if (!connectors || !accounts.data) return <Loading what="Loading" />
  return <Questions connectors={connectors} accounts={accounts.data} onReload={accounts.reload} onMade={setMade} />
}

interface QuestionsProps {
  connectors: ConnectorInfo[]
  accounts: Accounts
  onReload: () => void
  onMade: (made: { id: string; definition: WorkflowDefinition; problems: string[] }) => void
}

function Questions({ connectors, accounts, onReload, onMade }: QuestionsProps) {
  const id = useId()
  const instagram = connectors.find((c) => c.key === 'instagram')!
  const buffer = connectors.find((c) => c.key === 'buffer')!
  const only = (key: string) => {
    const mine = accounts.connections.filter((c) => c.connector === key)
    return mine.length === 1 ? mine[0]!.id : undefined
  }
  const [from, setFrom] = useState(only('instagram'))
  const [through, setThrough] = useState(only('buffer'))
  const [tone, setTone] = useState(TONES[0]!.value)
  const [about, setAbout] = useState('')
  const [target, setTarget] = useState<{ channel?: string; when: string }>({ when: 'next' })
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const ready = from !== undefined && through !== undefined && Boolean(target.channel)

  useEffect(() => {
    unsaved.current = about !== ''
    return () => void (unsaved.current = false)
  }, [about])

  const create = async () => {
    setBusy(true)
    setProblems([])
    try {
      const definition = instagramToLinkedIn({ instagram: from!, buffer: through!, channel: target.channel!, tone, about, when: target.when })
      const made = await api<{ id: string }>('POST', '/workflows', { name: 'Instagram to LinkedIn', definition })
      unsaved.current = false
      const off = await api('POST', `/workflows/${made.id}/switch`, { on: true }).then(() => [], reasons)
      onMade({ id: made.id, definition, problems: off })
    } catch (error) {
      setProblems(reasons(error as ApiError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Link href="/new" className="back">
        New workflow
      </Link>
      <div className="lead">
        <h1>From Instagram to your LinkedIn page</h1>
        <p>Each new post with pictures becomes a LinkedIn post. You see it first, and it goes out after your tap.</p>
      </div>
      <Span
        parts={[
          { title: 'Instagram', detail: 'You post one or more pictures.', ready: from !== undefined },
          { title: 'AI text', detail: 'The caption is rewritten for LinkedIn.', ready: true },
          { title: 'You', detail: 'Look at it, change it, approve it.', ready: true },
          { title: 'LinkedIn', detail: 'It goes out with every picture.', ready: through !== undefined && Boolean(target.channel) },
        ]}
      />
      <div className="questions">
        <Question title="Your Instagram" detail="Lintel only reads your own posts. It never posts on Instagram.">
          <AccountPicker connector={instagram} needs="required" value={from} accounts={accounts} onReload={onReload} onChange={setFrom} />
        </Question>
        <Question title="The words" detail="You can still change each text before it goes out.">
          <div className="field">
            <label className="label" htmlFor={`${id}-tone`}>
              How it should sound
            </label>
            <select id={`${id}-tone`} value={tone} onChange={(e) => setTone(e.target.value)}>
              {TONES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor={`${id}-about`}>
              What the AI should know about you<span className="optional"> (optional)</span>
            </label>
            <textarea id={`${id}-about`} rows={3} maxLength={1000} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="We design small houses with natural materials. Use British spelling." />
          </div>
        </Question>
        <Question title="Your LinkedIn page" detail="LinkedIn lets only registered companies post to pages by program. Buffer is allowed to, so the post goes through your free Buffer account.">
          <AccountPicker
            connector={buffer}
            needs="required"
            value={through}
            accounts={accounts}
            onReload={onReload}
            onChange={(next) => {
              setThrough(next)
              setTarget({ when: target.when })
            }}
          />
          {through !== undefined && (
            <Fields
              fields={buffer.actions[0]!.fields.filter((field) => field.key === 'channel' || field.key === 'when')}
              values={target}
              data={[]}
              source={{ connector: 'buffer', action: buffer.actions[0]!.key, connection: through }}
              onChange={(next) => setTarget({ channel: String(next['channel'] ?? ''), when: String(next['when'] ?? 'next') })}
            />
          )}
        </Question>
        <div className="finish">
          {problems.length > 0 && <Problems list={problems} />}
          <button className="main" disabled={!ready || busy} onClick={create}>
            {busy ? 'Switching it on' : 'Switch it on'}
          </button>
          <span className="help">{ready ? 'Posts that are already on Instagram count as old.' : 'Connect Instagram and choose your LinkedIn page first.'}</span>
        </div>
      </div>
    </>
  )
}

function Made({ id, definition, problems }: { id: string; definition: WorkflowDefinition; problems: string[] }) {
  const [trouble, setTrouble] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const tryIt = async () => {
    setBusy(true)
    setTrouble([])
    try {
      const found = await api<TriggerPreview>('POST', '/triggers/preview', { trigger: definition.trigger })
      const newest = found.kind === 'items' ? found.items[0] : undefined
      if (newest === undefined) return setTrouble(['There is no post with pictures on this Instagram account yet.'])
      const { runId } = await api<{ runId: string }>('POST', `/workflows/${id}/run`, { data: newest })
      go(`/history/${runId}`)
    } catch (error) {
      setTrouble(reasons(error as ApiError))
    } finally {
      setBusy(false)
    }
  }

  const works = problems.length === 0
  return (
    <>
      <div className="lead">
        <h1>{works ? 'It is on' : 'It is saved, but still off'}</h1>
        <p>
          {works
            ? 'Lintel looks for a new Instagram post every 15 minutes. When there is one, it waits for you on the first page of Lintel.'
            : 'Lintel could not read your Instagram account just now. Open the workflow and switch it on there.'}
        </p>
      </div>
      {!works && <Problems list={problems} />}
      {works && (
        <section className="try">
          <h2>Try it now</h2>
          <p>Lintel takes your newest Instagram post and shows you the text it made of it. Nothing goes to LinkedIn before you approve.</p>
          <button className="main fit" onClick={tryIt} disabled={busy}>
            {busy ? 'Fetching the post' : 'Try it with my newest post'}
          </button>
          {trouble.length > 0 && <Problems list={trouble} />}
        </section>
      )}
      <Link href={`/workflows/${id}`}>Open the workflow</Link>
    </>
  )
}

function reasons(error: ApiError): string[] {
  return error.problems?.length > 0 ? error.problems : [error.message]
}

function Question({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return (
    <section className="question">
      <div className="question-about">
        <h2>{title}</h2>
        <p className="help">{detail}</p>
      </div>
      <div className="question-answer">{children}</div>
    </section>
  )
}

/** One beam that spans the whole automation. A post is drawn solid once its part is ready to carry. */
function Span({ parts }: { parts: { title: string; detail: string; ready: boolean }[] }) {
  const stands = parts.every((part) => part.ready)
  return (
    <ol className={`span${stands ? ' stands' : ''}`}>
      {parts.map(({ title, detail, ready }) => (
        <li key={title} className={ready ? 'ready' : undefined}>
          <b>{title}</b>
          <span>{detail}</span>
          {!ready && <span className="still">Not set up yet</span>}
        </li>
      ))}
    </ol>
  )
}
