import { useState, type FormEvent } from 'react'
import { deviceName } from '../alerts.ts'
import { api, useTitle } from '../lib.ts'
import { Link, Logo, Problem } from '../parts.tsx'

export function SignIn({ onDone, why }: { onDone: () => void; why: string }) {
  useTitle('Sign in')
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setProblem('')
    try {
      await api('POST', '/sign-in', { code, device: deviceName(navigator.userAgent) })
      onDone()
    } catch (error) {
      setProblem((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="alone">
      <div className="doorway">
        <Link href="/" className="home" aria-label="Lintel, front page">
          <Logo />
        </Link>
        {why && <p>{why}</p>}
        <form onSubmit={submit}>
          {/* Lets your browser save the code like a password. */}
          <input type="text" name="username" autoComplete="username" value="Lintel" readOnly hidden />
          <label className="field">
            <span className="label">Sign-in code</span>
            <input type="password" name="password" autoComplete="current-password" value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
            <span className="help">The long code that you got when you joined. If this Lintel is yours, it is the one you saved in Cloudflare as SIGN_IN_CODE.</span>
          </label>
          {problem && <Problem>{problem}</Problem>}
          <button className="main wide" disabled={busy}>
            {busy ? 'Signing in' : 'Sign in'}
          </button>
        </form>
      </div>
    </main>
  )
}

function makeCode(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let code = ''
  while (code.length < 40) {
    for (const byte of crypto.getRandomValues(new Uint8Array(64))) {
      // Skipping the uneven rest keeps every letter equally likely.
      if (byte < 256 - (256 % letters.length) && code.length < 40) code += letters[byte % letters.length]
    }
  }
  return code
}

/** Shown until the owner has set a sign-in code in Cloudflare. */
export function Setup({ state, onCheck }: { state: 'missing' | 'too short'; onCheck: () => void }) {
  const [code] = useState(makeCode)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(code)
    setCopied(true)
  }
  return (
    <main className="alone">
      <div className="doorway">
        <Logo />
        <h1>{state === 'missing' ? 'One thing left: your sign-in code' : 'Your sign-in code is too short'}</h1>
        <p>
          {state === 'missing'
            ? 'Lintel is running, but nobody can sign in yet.'
            : 'It needs at least 32 characters, so that nobody can guess it.'}{' '}
          Here is a new code. It was made on this device just now and was not sent anywhere.
        </p>
        <output className="code">{code}</output>
        <button onClick={copy}>{copied ? 'Copied' : 'Copy code'}</button>
        <ol className="how">
          <li>Save the code somewhere safe, such as your password manager. You need it to sign in.</li>
          <li>Open the Cloudflare dashboard, then Workers &amp; Pages, then lintel.</li>
          <li>Open Settings. Under Variables and Secrets, choose Add.</li>
          <li>
            Set the type to Secret, the name to <b>SIGN_IN_CODE</b>, and paste the code as the value.
          </li>
          <li>Choose Deploy, wait a few seconds, then come back here.</li>
        </ol>
        <button className="main wide" onClick={onCheck}>
          I did this, check again
        </button>
      </div>
    </main>
  )
}
