import { useEffect, useId, useState } from 'react'
import type { Picture, Review } from '#shared'
import { unsaved } from './lib.ts'

interface Props {
  review: Review
  busy: boolean
  onApprove: (text: string) => void
  onRefuse: () => void
}

/** What waits for your tap: the pictures, and the text that you can still change. */
export function ReviewSheet({ review, busy, onApprove, onRefuse }: Props) {
  const id = useId()
  const [text, setText] = useState(review.text)
  const changed = text !== review.text
  const over = review.most === null ? 0 : text.length - review.most
  const empty = text.trim() === '' && review.pictures.length === 0 && !review.video

  useEffect(() => {
    unsaved.current = changed
    return () => void (unsaved.current = false)
  }, [changed])

  const decide = (answer: () => void) => {
    unsaved.current = false
    answer()
  }

  return (
    <section className={`review${review.pictures.length > 0 ? ' with-pictures' : ''}`} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>This waits for your OK</h2>
      {review.pictures.length > 0 && <Pictures list={review.pictures} />}
      <div className="review-words">
        {review.video && (
          <p>
            A video goes out with this text.{' '}
            <a href={review.video} target="_blank" rel="noopener noreferrer">
              Watch the video
            </a>
          </p>
        )}
        <div className="field">
          <label className="label" htmlFor={id}>
            Text
          </label>
          <textarea id={id} value={text} rows={12} onChange={(e) => setText(e.target.value)} aria-describedby={`${id}-count`} />
          <span className={over > 0 ? 'error-text' : 'help'} id={`${id}-count`} aria-live={over > 0 ? 'polite' : 'off'}>
            {over > 0 ? `${over} characters too many. The most is ${review.most}.` : `${text.length}${review.most === null ? '' : ` of ${review.most}`} characters`}
          </span>
        </div>
        <div className="buttons">
          <button className="main" disabled={busy || over > 0 || empty} onClick={() => decide(() => onApprove(text))}>
            {changed ? 'Approve with my changes' : 'Approve'}
          </button>
          <button disabled={busy} onClick={() => decide(onRefuse)}>
            No, stop here
          </button>
          {changed && (
            <button className="plain" onClick={() => setText(review.text)}>
              Undo my changes
            </button>
          )}
        </div>
        <p className="help">Nothing is sent before you approve. You can take as long as you like.</p>
      </div>
    </section>
  )
}

function Pictures({ list }: { list: Picture[] }) {
  return (
    // It scrolls sideways, so the arrow keys have to reach it too.
    <ul tabIndex={list.length > 1 ? 0 : undefined} className={`pictures${list.length === 1 ? ' single' : ''}`} aria-label={list.length === 1 ? '1 picture' : `${list.length} pictures`}>
      {list.map((picture, i) => (
        <li key={i}>
          <Preview picture={picture} number={i + 1} />
        </li>
      ))}
    </ul>
  )
}

function Preview({ picture, number }: { picture: Picture; number: number }) {
  const [gone, setGone] = useState(false)
  if (gone) return <span className="picture-gone">Picture {number} can not be shown here any more. The link to it has run out.</span>
  return <img src={`/api/picture?${new URLSearchParams({ url: picture.url })}`} alt={picture.alt || `Picture ${number}`} loading="lazy" onError={() => setGone(true)} />
}
