export interface Bay {
  /** "trigger" or the key of the step. */
  key: string
  mark: string
  app: string
  what: string
  finished: boolean
}

interface Props {
  bays: Bay[]
  isOn: boolean
  /** The part that is open below: a key, or "add" with a position. */
  open: string
  onOpen: (part: string) => void
}

/**
 * The whole workflow as one long beam, with a bay for each part. Work goes from
 * left to right. On a phone the beam stands on its end. It is yellow while on.
 */
export function Drawing({ bays, isOn, open, onOpen }: Props) {
  const last = bays.length - 1
  return (
    <ol className={`drawing${isOn ? ' carries' : ''}`} style={{ '--bays': Math.min(bays.length + 1, 5) } as React.CSSProperties} aria-label="The parts of this workflow">
      {bays.map((bay, i) => (
        <li key={bay.key} className={open === bay.key ? 'open' : undefined}>
          {i > 0 && (
            <button className="between" aria-label={`Add a step before ${i}, ${bay.app}`} title="Add a step here" onClick={() => onOpen(`add${i - 1}`)}>
              <span aria-hidden="true" />
            </button>
          )}
          <button className="bay" aria-expanded={open === bay.key} onClick={() => onOpen(bay.key)}>
            <span className="mark">{bay.mark}</span>
            <b>{bay.app}</b>
            <span className="bay-what">{bay.what}</span>
            {!bay.finished && <span className="still">Not finished</span>}
          </button>
        </li>
      ))}
      <li className={`free${open === `add${last}` ? ' open' : ''}`}>
        <button className="bay" aria-expanded={open === `add${last}`} onClick={() => onOpen(`add${last}`)}>
          <b>Add a step</b>
        </button>
      </li>
    </ol>
  )
}
