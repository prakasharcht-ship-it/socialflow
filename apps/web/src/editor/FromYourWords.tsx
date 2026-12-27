import type { Described } from '#shared'
import type { Bay } from './Drawing.tsx'

/** What the draft can not do stands on top, so you do not find out later. */
export function LeftOut({ list }: { list: string[] }) {
  if (list.length === 0) return null
  return (
    <div className="notice left-out">
      <b>Not in this draft</b>
      <ul>
        {list.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </div>
  )
}

interface FromYourWordsProps {
  described: Described
  bays: Bay[]
  onOpen: (part: string) => void
  onHide: () => void
}

/** Your description next to what you should look at in the draft that came out of it. */
export function FromYourWords({ described: { wish, notes }, bays, onOpen, onHide }: FromYourWordsProps) {
  const general = notes.filter(({ at }) => at === null)
  // You may have deleted a step in the meantime.
  const byPart = bays.map((bay) => ({ bay, texts: notes.filter(({ at }) => at === bay.key).map(({ text }) => text) })).filter(({ texts }) => texts.length > 0)
  return (
    <section className="from-words">
      <div>
        <h2>Your words</h2>
        <blockquote>{wish}</blockquote>
        <p className="help">An AI chose the steps, and it can misunderstand you. Open each part, and see if it does what you mean.</p>
        <button className="small" onClick={onHide}>
          Hide this
        </button>
      </div>
      {general.length + byPart.length > 0 && (
        <div>
          <h2>Look at this first</h2>
          {general.map(({ text }) => (
            <p key={text}>{text}</p>
          ))}
          <ul>
            {byPart.map(({ bay, texts }) => (
              <li key={bay.key}>
                <button className="plain" onClick={() => onOpen(bay.key)}>
                  <span className="mark">{bay.mark}</span> {bay.app}
                </button>
                {texts.map((text) => (
                  <p key={text}>{text}</p>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
