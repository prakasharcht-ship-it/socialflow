import { useEffect, useId, useState } from 'react'
import type { ConnectorInfo, JsonObject, TriggerPreview, WorkflowDefinition, WorkflowDetail, WorkflowSummary } from '#shared'
import { AccountPicker, useAccounts, type Accounts } from '../ConnectionForm.tsx'
import { Fields, startValues } from '../Fields.tsx'
import { api, go, reasons, unsaved, useConnectors, useOnce, useTitle } from '../lib.ts'
import { Answer, Link, Loading, Problems, Question } from '../parts.tsx'
import { fromInstagram, PLACES, TONES, type Answers, type PlaceKey } from '../recipes.ts'

interface MadeOne {
  id: string
  definition: WorkflowDefinition
  problems: string[]
  askFirst: boolean
}

/** A few questions instead of an editor. The result is a normal workflow that can be opened and changed. */
export function FromInstagram({ place }: { place: PlaceKey }) {
  useTitle(`From Instagram to ${PLACES[place].name}`)
  const connectors = useConnectors()
  const accounts = useAccounts()
  const [made, setMade] = useState<MadeOne>()
  if (made) return <Made place={place} {...made} />
  if (!connectors || !accounts.data) return <Loading what="Loading" />
  return <Questions place={place} connectors={connectors} accounts={accounts.data} onReload={accounts.reload} onMade={setMade} />
}

interface QuestionsProps {
  place: PlaceKey
  connectors: ConnectorInfo[]
  accounts: Accounts
  onReload: () => void
  onMade: (made: MadeOne) => void
}

type Through = Answers['through']['connector']

/** The places that let a small private program in, with what it takes to set that up. */
const DIRECTLY: Partial<Record<PlaceKey, { through: Through; title?: string; detail: string }>> = {
  linkedin: { through: 'linkedin', title: 'Directly, on your own profile', detail: 'Takes no place in Buffer. You make a free app at LinkedIn for it, on a computer, which takes about ten minutes. Every 60 days you approve it again with one tap.' },
  threads: { through: 'threads', detail: 'Takes no place in Buffer. You make a free app at Meta for it, which takes about ten minutes.' },
  youtube: { through: 'youtube', detail: 'Takes no place in Buffer. You make a free project at Google for it, on a computer, which takes about ten minutes.' },
}

const ONLY_BUFFER: Partial<Record<PlaceKey, string>> = {
  x: 'X takes money from programs that post. Buffer does not, so the post goes through your free Buffer account, which has room for three places. Connect X there first.',
}

function Questions({ place, connectors, accounts, onReload, onMade }: QuestionsProps) {
  const id = useId()
  const { name, detail } = PLACES[place]
  const app = (key: string) => connectors.find((c) => c.key === key)!
  const mine = (key: string) => accounts.connections.filter((c) => c.connector === key)
  const only = (key: string) => (mine(key).length === 1 ? mine(key)[0]!.id : undefined)

  const start = app('instagram').triggers.find((part) => part.key === 'newPost')!
  const [from, setFrom] = useState(only('instagram'))
  const [which, setWhich] = useState<JsonObject>({ which: 'all' })
  const [tone, setTone] = useState(TONES[0]!.value)
  const [about, setAbout] = useState('')
  const [askFirst, setAskFirst] = useState(false)
  const directly = DIRECTLY[place]
  const [way, setWay] = useState<Through>(directly && mine(directly.through).length > 0 ? directly.through : 'buffer')
  const [account, setAccount] = useState(only(way))
  const [target, setTarget] = useState<JsonObject>({})
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const action = app(way).actions.find((part) => part.key === (place === 'youtube' ? 'postVideo' : 'createPost'))!
  // The rest of its boxes are filled in by the workflow itself.
  const boxes = action.fields.filter(({ key }) => ['channel', 'category', 'visibility', 'madeWithAi', 'when'].includes(key))
  const settings: JsonObject = { ...startValues(boxes), ...(way === 'buffer' ? { when: 'now' } : {}), ...target }
  // An account that is saved but not approved yet can not do anything.
  const works = (id: string | undefined) => accounts.connections.find((c) => c.id === id)?.state === 'ready'
  const hasInstagram = works(from)
  const hasPlace = works(account) && (way !== 'buffer' || Boolean(settings['channel']))
  const unfinished = (from !== undefined && !hasInstagram) || (account !== undefined && !works(account))
  const twin = useTwin(from, account, String(settings['channel'] ?? ''))

  useEffect(() => {
    unsaved.current = about !== ''
    return () => void (unsaved.current = false)
  }, [about])

  const choose = (next: Through) => (setWay(next), setAccount(only(next)), setTarget({}))

  const create = async () => {
    setBusy(true)
    setProblems([])
    try {
      const definition = fromInstagram({ place, instagram: from!, which: String(which['which']), tone, about, askFirst, through: { connector: way, connection: account! }, target: settings })
      const made = await api<{ id: string }>('POST', '/workflows', { name: `Instagram to ${name}`, definition })
      unsaved.current = false
      const off = await api('POST', `/workflows/${made.id}/switch`, { on: true }).then(() => [], reasons)
      onMade({ id: made.id, definition, problems: off, askFirst })
    } catch (error) {
      setProblems(reasons(error))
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
        <h1>From Instagram to {name}</h1>
        <p>{detail}</p>
      </div>
      <Span
        parts={[
          { title: 'Instagram', detail: place === 'youtube' ? 'You post a reel.' : 'You post something new.', ready: hasInstagram },
          { title: 'AI text', detail: `The caption is rewritten for ${name}.`, ready: true },
          ...(askFirst ? [{ title: 'You', detail: 'Look at it, change it, approve it.', ready: true }] : []),
          { title: name, detail: place === 'youtube' ? 'The video is uploaded.' : 'It goes out with its pictures or its video.', ready: hasPlace },
        ]}
      />
      <div className="questions">
        <Question title="Your Instagram" detail="Lintel only reads your own posts. It never posts on Instagram.">
          <AccountPicker connector={app('instagram')} needs="required" value={from} accounts={accounts} onReload={onReload} onChange={setFrom} />
          {place !== 'youtube' && <Fields fields={start.fields} values={which} onChange={setWhich} />}
        </Question>
        <Question title={`Your ${name}`} detail={ONLY_BUFFER[place] ?? `There are two ways to ${name}. Both are free.`}>
          {directly && (
            <fieldset className="answers">
              <legend>How Lintel posts there</legend>
              <Answer group={`${id}-way`} title={place === 'linkedin' ? 'Through Buffer, on your page' : 'Through Buffer'} detail={place === 'linkedin' ? 'LinkedIn lets only checked companies post on pages by program, and Buffer is one. It takes one of the three places of a free account.' : `Quick to set up. You connect ${name} in Buffer, and it takes one of the three places of a free account.`} checked={way === 'buffer'} onChoose={() => choose('buffer')} />
              <Answer group={`${id}-way`} title={directly.title ?? 'Directly'} detail={directly.detail} checked={way !== 'buffer'} onChoose={() => choose(directly.through)} />
            </fieldset>
          )}
          <AccountPicker
            connector={app(way)}
            needs="required"
            value={account}
            accounts={accounts}
            onReload={onReload}
            onChange={(next) => {
              setAccount(next)
              const { channel: _, ...rest } = target
              setTarget(rest)
            }}
          />
          {account !== undefined && boxes.length > 0 && <Fields key={way} fields={boxes} values={settings} source={{ connector: way, kind: 'action', part: action.key, connection: account, group: name, ifNone: `Open Buffer, connect ${name} there under Channels, and then load this list again.` }} onChange={setTarget} />}
          {twin && (
            <p className="note">
              “{twin.name}” already posts there. If both are on, each Instagram post appears twice. <Link href={`/workflows/${twin.id}`}>Open the other one</Link>
            </p>
          )}
        </Question>
        <Question title="The words" detail="The AI changes only the style. It adds no facts of its own.">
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
        <Question title="Before it goes out" detail="You can change this later in the workflow.">
          <fieldset className="answers">
            <legend>What Lintel does with the finished text</legend>
            <Answer group={`${id}-ask`} title="Post it by itself" detail={`You do nothing. ${(settings['visibility'] ?? 'public') === 'public' ? 'Everyone can see it as soon as it is posted.' : 'It goes out as you chose above.'}`} checked={!askFirst} onChoose={() => setAskFirst(false)} />
            <Answer group={`${id}-ask`} title="Show it to me first" detail="It waits until you have looked at it and tapped Approve." checked={askFirst} onChoose={() => setAskFirst(true)} />
          </fieldset>
        </Question>
        <div className="finish">
          {problems.length > 0 && <Problems list={problems} />}
          <button className="main" disabled={!hasInstagram || !hasPlace || busy} onClick={create}>
            {busy ? 'Switching it on' : 'Switch it on'}
          </button>
          <span className="help">{hasInstagram && hasPlace ? 'Posts that are already on Instagram count as old.' : unfinished ? 'One of the accounts above still needs you.' : `Connect Instagram and choose your ${name} first.`}</span>
        </div>
      </div>
    </>
  )
}

/** Another workflow that is on and brings the same Instagram posts to the same place. */
function useTwin(instagram: string | undefined, account: string | undefined, channel: string): { id: string; name: string } | undefined {
  const [others, setOthers] = useState<{ id: string; name: string; live: WorkflowDefinition }[]>([])
  useEffect(() => {
    let live = true
    const load = async () => {
      const all = await api<WorkflowSummary[]>('GET', '/workflows')
      const likely = all.filter(({ isOn, trigger }) => isOn && trigger.connector === 'instagram')
      const details = await Promise.all(likely.map(({ id }) => api<WorkflowDetail>('GET', `/workflows/${id}`)))
      if (live) setOthers(details.flatMap(({ id, name, live: definition }) => (definition ? [{ id, name, live: definition }] : [])))
    }
    // Without it, only the warning is missing.
    load().catch(() => {})
    return () => void (live = false)
  }, [])
  if (!account) return undefined
  return others.find(({ live }) => live.trigger.connection === instagram && live.steps.some(({ connection, input }) => connection === account && (channel === '' ? input['channel'] === undefined && connection !== instagram : input['channel'] === channel)))
}

const WHO_SEES_IT: Record<string, string> = { unlisted: 'Only people with the link can see it there.', private: 'Only you can see it there.' }

function Made({ place, id, definition, problems, askFirst }: MadeOne & { place: PlaceKey }) {
  const { name } = PLACES[place]
  const [trouble, setTrouble] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const once = useOnce()

  const tryIt = async () => {
    setBusy(true)
    setTrouble([])
    try {
      const found = await api<TriggerPreview>('POST', '/triggers/preview', { trigger: definition.trigger })
      const newest = found.kind === 'items' ? found.items[0] : undefined
      if (newest === undefined) return setTrouble([place === 'youtube' ? 'There is no reel on this Instagram account yet.' : 'There is no fitting post on this Instagram account yet.'])
      const { runId } = await api<{ runId: string }>('POST', `/workflows/${id}/run`, { data: newest, once: once(newest) })
      go(`/history/${runId}`)
    } catch (error) {
      setTrouble(reasons(error))
    } finally {
      setBusy(false)
    }
  }

  const works = problems.length === 0
  const others = (Object.keys(PLACES) as PlaceKey[]).filter((key) => key !== place)
  const what = place === 'youtube' ? 'reel' : 'post'
  return (
    <>
      <div className="lead">
        <h1>{works ? 'It is on' : 'It is saved, but still off'}</h1>
        <p>
          {!works
            ? 'Lintel could not read your Instagram account just now. Open the workflow and switch it on there.'
            : askFirst
              ? `Lintel looks for a new ${what} every 15 minutes. When there is one, it waits for you on the first page of Lintel.`
              : `Lintel looks for a new ${what} every 15 minutes, and posts it on ${name} by itself.`}
        </p>
      </div>
      {!works && <Problems list={problems} />}
      {works && (
        <section className="try">
          <h2>Try it now</h2>
          <p>
            {askFirst
              ? `Lintel takes your newest ${what} and shows you the text it made of it. Nothing goes to ${name} before you approve.`
              : `Lintel takes your newest ${what} and really posts it on ${name}. ${WHO_SEES_IT[String(definition.steps.at(-1)!.input['visibility'])] ?? 'Everyone can see it there.'}`}
          </p>
          <button className="main fit" onClick={tryIt} disabled={busy}>
            {busy ? `Fetching the ${what}` : askFirst ? `Try it with my newest ${what}` : `Post my newest ${what} on ${name}`}
          </button>
          {trouble.length > 0 && <Problems list={trouble} />}
        </section>
      )}
      <Link href={`/workflows/${id}`}>Open the workflow</Link>
      <section className="try">
        <h2>Do the same for another place</h2>
        <ul className="next-places">
          {others.map((key) => (
            <li key={key}>
              <Link href={PLACES[key].path}>From Instagram to {PLACES[key].name}</Link>
            </li>
          ))}
        </ul>
      </section>
    </>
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
