import { sameGroup, type Inside, type StepDefinition } from '#shared'
import { lineName, partOf, type BranchesOf } from './places.ts'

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
  steps: StepDefinition[]
  branches: BranchesOf
  isOn: boolean
  /** The part that is open below: a key, or the name of a place for a new step. */
  open: string
  onOpen: (part: string) => void
}

/** The style sheet counts with this as well. */
const FULL_ROW = 5

/**
 * The whole workflow as one long beam, with a bay for each part. Work goes from
 * left to right. On a phone the beam stands on its end. It is yellow while on.
 * Branches and loops hang below the step that holds them.
 */
export function Drawing(props: Props) {
  return (
    <div className={`plan${props.isOn ? ' carries' : ''}`}>
      <Line {...props} inside={undefined} />
    </div>
  )
}

function Line({ inside, ...props }: Props & { inside: Inside | undefined }) {
  const { bays, steps, branches, open, onOpen } = props
  const bayOf = (key: string) => bays.find((bay) => bay.key === key)!
  // After a step with branches, the line goes on in a new row.
  const rows: Bay[][] = [inside ? [] : [bayOf('trigger')]]
  for (const step of steps.filter((s) => sameGroup(s.inside, inside))) {
    rows.at(-1)!.push(bayOf(step.key))
    if (branches(step).length > 0) rows.push([])
  }
  const end = partOf({ inside, before: null })
  const columns = bayCount(steps, inside, branches)

  return rows.map((row, i) => {
    const isLast = i === rows.length - 1
    const holder = isLast ? undefined : steps.find((step) => step.key === row.at(-1)!.key)
    return (
      <div key={row[0]?.key ?? end} className="storey">
        <ol className="drawing" style={{ '--bays': columns } as React.CSSProperties} aria-label={inside ? undefined : i === 0 ? 'The parts of this workflow' : 'After that'}>
          {row.map((bay) => (
            <li key={bay.key} className={open === bay.key ? 'open' : undefined}>
              {bay.key !== 'trigger' && <Between bay={bay} onOpen={onOpen} />}
              <button className="bay" aria-expanded={open === bay.key} onClick={() => onOpen(bay.key)}>
                <span className="mark">{bay.mark}</span>
                <b>{bay.app}</b>
                <span className="bay-what">{bay.what}</span>
                {!bay.finished && <span className="still">Not finished</span>}
              </button>
            </li>
          ))}
          {isLast && (
            <li className={`free${open === end ? ' open' : ''}`}>
              <button className="bay" aria-label={`Add a step ${endOf(inside, bayOf)}`} aria-expanded={open === end} onClick={() => onOpen(end)}>
                <b>Add a step</b>
              </button>
            </li>
          )}
        </ol>
        {holder && (
          <div className="branches">
            {branches(holder).map((branch) => (
              <section
                key={branch.key}
                style={{ '--bays': bayCount(steps, { step: holder.key, branch: branch.key }, branches) } as React.CSSProperties}
                aria-label={`Step ${bayOf(holder.key).mark}, ${lineName(branch)}`}
              >
                <h2>
                  <span className="mark">{bayOf(holder.key).mark}</span> {lineName(branch)}
                </h2>
                <Line {...props} inside={{ step: holder.key, branch: branch.key }} />
              </section>
            ))}
          </div>
        )}
      </div>
    )
  })
}

/** Says to someone who can not see the drawing which of its ends this is. */
function endOf(inside: Inside | undefined, bayOf: (key: string) => Bay): string {
  return inside ? `at the end of this branch of ${bayOf(inside.step).mark}, ${bayOf(inside.step).app}` : 'at the end'
}

/** How many bays a line needs next to each other. Lines that are shorter than a full row can stand side by side. */
function bayCount(steps: StepDefinition[], inside: Inside | undefined, branches: BranchesOf): number {
  const line = steps.filter((step) => sameGroup(step.inside, inside))
  const start = inside ? 0 : 1
  return line.some((step) => branches(step).length > 0) ? FULL_ROW : Math.min(start + line.length + 1, FULL_ROW)
}

function Between({ bay, onOpen }: { bay: Bay; onOpen: (part: string) => void }) {
  return (
    <button className="between" aria-label={`Add a step before ${bay.mark}, ${bay.app}`} title="Add a step here" onClick={() => onOpen(`add-before-${bay.key}`)}>
      <span aria-hidden="true" />
    </button>
  )
}
