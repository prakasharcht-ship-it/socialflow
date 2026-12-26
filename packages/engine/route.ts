import { EACH, sameGroup, type Inside, type Placed } from '#shared'

/**
 * Where a run goes next. Everything in here only thinks, and saves nothing.
 *
 * A run has one bookmark: the step to do next, and the round of every loop
 * around that step. It is saved together with each finished step, so after a
 * crash the run goes on from exactly there.
 */
export interface Place {
  /** The key of the step to do next. Null: there is nothing left to do. */
  at: string | null
  /** The loops around it, the outermost first. */
  loops: Loop[]
}

export interface Loop {
  /** The key of the step that holds the loop. */
  step: string
  /** The first round is 1. */
  round: number
  of: number
}

export interface Move {
  place: Place
  /** Loops that end with this move, the innermost first. Their results are complete now. */
  ended: Ended[]
}

export interface Ended {
  step: string
  rounds: number
  /** The loops around the one that ended. */
  loops: Loop[]
}

/** Names a round of all loops together, such as 'step3:2/step5:1'. Empty on the main line. */
export function roundName(loops: Loop[]): string {
  return loops.map(({ step, round }) => `${step}:${round}`).join('/')
}

/** The rounds whose data counts at a place: the main line, and the current round of each loop. */
export function roundsAround(loops: Loop[]): string[] {
  return ['', ...loops.map((_, i) => roundName(loops.slice(0, i + 1)))]
}

/** Reads the bookmark. A run without one is at the start, or began before there were branches and loops. */
export function readPlace(steps: Placed[], saved: string | null, position: number): Place {
  if (saved !== null) return JSON.parse(saved) as Place
  return { at: (position === 0 ? firstIn(steps, undefined) : steps[position])?.key ?? null, loops: [] }
}

/** The step here is done. */
export function onward(steps: Placed[], { at, loops }: Place): Move {
  return follow(steps, steps.find((step) => step.key === at)!, loops)
}

/** The step here sends the run into one of its branches. An empty branch is over at once. */
export function intoBranch(steps: Placed[], place: Place, branch: string): Move {
  const first = firstIn(steps, { step: place.at!, branch })
  return first ? { place: { at: first.key, loops: place.loops }, ended: [] } : onward(steps, place)
}

/** The step here repeats what is in it. */
export function intoLoop(steps: Placed[], place: Place, rounds: number): Move {
  const step = place.at!
  const first = firstIn(steps, { step, branch: EACH })
  if (rounds > 0 && first) return { place: { at: first.key, loops: [...place.loops, { step, round: 1, of: rounds }] }, ended: [] }
  return onward(steps, place)
}

/** Leaves out the rest of this round. Null if the run is not in a loop. */
export function nextRound(steps: Placed[], { loops }: Place): Move | null {
  const loop = loops.at(-1)
  if (!loop) return null
  return follow(steps, steps.findLast((step) => sameGroup(step.inside, { step: loop.step, branch: EACH }))!, loops)
}

/** After a step comes the next one beside it. If there is none, its group is over: a branch ends, or a round. */
function follow(steps: Placed[], from: Placed, loops: Loop[]): Move {
  const ended: Ended[] = []
  for (let step = from; ; ) {
    const next = steps.slice(steps.indexOf(step) + 1).find((other) => sameGroup(other.inside, step.inside))
    if (next) return { place: { at: next.key, loops }, ended }
    const { inside } = step
    if (!inside) return { place: { at: null, loops: [] }, ended }
    if (inside.branch === EACH) {
      const loop = loops.at(-1)!
      const around = loops.slice(0, -1)
      if (loop.round < loop.of) return { place: { at: firstIn(steps, inside)!.key, loops: [...around, { ...loop, round: loop.round + 1 }] }, ended }
      ended.push({ step: loop.step, rounds: loop.of, loops: around })
      loops = around
    }
    step = steps.find((holder) => holder.key === inside.step)!
  }
}

function firstIn(steps: Placed[], inside: Inside | undefined): Placed | undefined {
  return steps.find((step) => sameGroup(step.inside, inside))
}
