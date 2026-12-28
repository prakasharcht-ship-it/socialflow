import { useEffect, useState } from 'react'
import type { SessionInfo } from '#shared'
import { api, go, useTitle, type ApiError } from '../lib.ts'
import { CopyBox, Link, Loading, Logo, Problem } from '../parts.tsx'

type State = { at: 'looking' } | { at: 'asked'; name: string; isBack: boolean } | { at: 'not good'; why: string; canTryAgain: boolean } | { at: 'in'; code: string }

/** Where the link of an invitation leads. Its secret stands after the #, so it is in no log. */
export function Join({ person, onDone }: { person: SessionInfo['person']; onDone: () => void }) {
  useTitle('Your invitation')
  const [token] = useState(() => location.hash.slice(1))
  const [state, setState] = useState<State>({ at: 'looking' })
  const [busy, setBusy] = useState(false)
  const [round, setRound] = useState(0)

  const fail = (error: unknown) => setState({ at: 'not good', why: (error as Error).message, canTryAgain: (error as ApiError).status !== 404 })
  useEffect(() => {
    setState({ at: 'looking' })
    api<{ name: string; isBack: boolean }>('POST', '/invitation', { token }).then((answer) => setState({ at: 'asked', ...answer }), fail)
  }, [token, round])

  const join = async () => {
    setBusy(true)
    try {
      setState({ at: 'in', code: (await api<{ code: string }>('POST', '/join', { token })).code })
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="alone">
      <div className="doorway">
        <Logo />
        {state.at === 'looking' && <Loading what="Looking at your invitation" />}
        {state.at === 'not good' && (
          <>
            <Problem action={state.canTryAgain ? <button onClick={() => setRound(round + 1)}>Try again</button> : undefined}>{state.why}</Problem>
            <Link href="/">To the front page</Link>
          </>
        )}
        {state.at === 'asked' && (
          <>
            <h1>{state.isBack ? `Welcome back, ${state.name}` : `${state.name}, you are invited`}</h1>
            <p>
              {state.isBack
                ? 'You get a new sign-in code. Your old one stops working. Your workflows and connections are as you left them.'
                : 'Lintel does the same small jobs for you again and again, such as putting your new Instagram posts on LinkedIn. You get an account of your own. Nobody else who works here can see your workflows and connections.'}
            </p>
            <p className="help">
              The person who sent you this link runs this Lintel and looks after its database. So go on only if you trust them. What is stored, and how you delete it, is on the page about <Link href="/privacy">privacy</Link>.
            </p>
            {person && <p className="note">You are signed in as {person.name} in this browser. If you go on, you change to the other account here. To keep both, open the link in a private window or on another device.</p>}
            <button className="main wide" disabled={busy} onClick={() => void join()}>
              {state.isBack ? 'Get my new code' : 'Open my account'}
            </button>
          </>
        )}
        {state.at === 'in' && (
          <>
            <h1>Save your sign-in code</h1>
            <p>You need it to sign in on another phone or computer, or after 30 days. It is like a password that nobody can guess.</p>
            <CopyBox label="Your code" value={state.code} copy="Copy code" help="Put it into your password manager or a note that only you can see. Lintel can not show it again." />
            <button
              className="main wide"
              onClick={() => {
                go('/', { replace: true })
                onDone()
              }}
            >
              I saved it, go on
            </button>
          </>
        )}
      </div>
    </main>
  )
}
