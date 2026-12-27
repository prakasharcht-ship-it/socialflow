import { useEffect, useState } from 'react'
import type { HelperWish } from '#shared'
import { api, reasons, useTitle } from '../lib.ts'
import { Loading, Logo, Problem, Problems } from '../parts.tsx'

/** An app such as Claude stands at the door, and you say yes or no. */
export function Allow() {
  useTitle('Let an app in')
  // Lintel checks everything in here again with each answer.
  const [search] = useState(location.search)
  const [wish, setWish] = useState<HelperWish>()
  const [mayChange, setMayChange] = useState(true)
  const [problems, setProblems] = useState<string[]>([])
  const [leaving, setLeaving] = useState(false)
  const [round, setRound] = useState(0)

  useEffect(() => {
    setProblems([])
    api<HelperWish>('POST', '/helpers/ask', { search }).then(setWish, (error) => setProblems(reasons(error)))
  }, [search, round])

  const answer = async (path: string, body: object) => {
    setLeaving(true)
    setProblems([])
    try {
      const { goTo } = await api<{ goTo: string }>('POST', path, { search, ...body })
      location.assign(goTo)
    } catch (error) {
      setProblems(reasons(error))
      setLeaving(false)
    }
  }

  return (
    <main className="alone">
      <div className="doorway">
        <Logo />
        {wish ? (
          <>
            <div className="lead">
              <h1>{wish.name} wants to work in Lintel</h1>
              <p>{wish.isLocal ? `It is a program on this device, made by ${wish.site}.` : `Lintel checked that it really comes from ${wish.site}.`}</p>
            </div>
            {wish.isLocal && <p className="note">Allow it only if you started this yourself just now. If you did not, choose “Do not allow”.</p>}
            <fieldset className="answers">
              <legend>What it may do</legend>
              <Answer
                title="Everything"
                detail="Build and change workflows, test them, switch them on and off, run them, delete them, and give the OK for what waits."
                checked={mayChange}
                onChoose={() => setMayChange(true)}
              />
              <Answer title="Only look" detail="Read your workflows and what happened in them. It can not change or send anything." checked={!mayChange} onChoose={() => setMayChange(false)} />
            </fieldset>
            <p className="help">It can read the texts in your workflows and runs. It never gets your sign-in code or the keys of your accounts. You can remove it at any time in the settings of Lintel.</p>
            <div aria-live="polite" className="outcome">
              {problems.length > 0 && <Problems list={problems} />}
            </div>
            <div className="buttons">
              <button className="main" disabled={leaving} onClick={() => void answer('/helpers/allow', { mayChange })}>
                {leaving ? 'One moment' : 'Allow'}
              </button>
              <button disabled={leaving} onClick={() => void answer('/helpers/refuse', {})}>
                Do not allow
              </button>
            </div>
          </>
        ) : problems.length > 0 ? (
          <>
            <h1>This did not work</h1>
            <Problem action={<button onClick={() => setRound(round + 1)}>Try again</button>}>{problems.join(' ')}</Problem>
          </>
        ) : (
          <Loading what="Checking who asks" />
        )}
      </div>
    </main>
  )
}

function Answer({ title, detail, checked, onChoose }: { title: string; detail: string; checked: boolean; onChoose: () => void }) {
  return (
    <label className="answer">
      <input type="radio" name="may" checked={checked} onChange={onChoose} />
      <span>
        <b>{title}</b>
        <span className="help">{detail}</span>
      </span>
    </label>
  )
}
