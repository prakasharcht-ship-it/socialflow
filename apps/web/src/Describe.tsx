import { useId, useRef, useState } from 'react'
import { api, go, reasons } from './lib.ts'
import { Problems } from './parts.tsx'
import { ownTimeZone } from './times.ts'

const LONGEST = 2000

const EXAMPLES = [
  'When I post on Instagram, add the date, the text and the link to my Google sheet.',
  'Every Monday at 9, suggest three ideas for posts about our work, and show them to me.',
  'When someone fills in my contact form, write a friendly answer, and let me check it before it goes out by email.',
]

/** Say it in your own words, and get a draft to look through. The empty frame is what Lintel fills with steps. */
export function Describe({ onBusy, isShort = false }: { onBusy: (busy: boolean) => void; isShort?: boolean }) {
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const [wish, setWish] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const make = async () => {
    if (busy) return
    if (wish.trim() === '') return box.current?.focus()
    setProblems([])
    setBusy(true)
    onBusy(true)
    try {
      const { id: workflow } = await api<{ id: string }>('POST', '/drafts', { wish, timeZone: ownTimeZone() })
      go(`/workflows/${workflow}`, { replace: location.pathname === '/new' })
    } catch (error) {
      setProblems(reasons(error))
      setBusy(false)
      onBusy(false)
    }
  }
  return (
    <form
      className="describe"
      onSubmit={(event) => {
        event.preventDefault()
        void make()
      }}
    >
      <h2>
        <label htmlFor={id}>What should happen by itself?</label>
      </h2>
      <div className={busy ? 'frame busy' : 'frame'}>
        <textarea
          id={id}
          ref={box}
          rows={isShort ? 3 : 4}
          maxLength={LONGEST}
          readOnly={busy}
          aria-describedby={`${id}-help`}
          placeholder="When I post on Instagram, add it to my sheet and send me an email."
          value={wish}
          onChange={(event) => setWish(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && (event.metaKey || event.ctrlKey) && (event.preventDefault(), void make())}
        />
      </div>
      {problems.length > 0 && <Problems list={problems} />}
      {busy ? (
        <p role="status">The AI chooses the steps and fills in the boxes. This can take up to a minute.</p>
      ) : (
        <>
          <p className="help" id={`${id}-help`}>
            Use your own words. Say what starts it, and what should happen then. You get a draft to look through, and nothing runs before you publish it. Do not write passwords or keys here.
          </p>
          <button className="main">Make a draft</button>
          {!isShort && <div className="examples">
            <h3>For example</h3>
            <ul>
              {EXAMPLES.map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    onClick={() => {
                      setWish(example)
                      box.current?.focus()
                    }}
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </div>}
        </>
      )}
    </form>
  )
}
