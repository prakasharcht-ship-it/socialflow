import type { JsonObject, StepDefinition } from './index.ts'

/**
 * How the steps of a workflow lie next to and inside each other. They are saved
 * as one flat list, in the order in which you read them. A step that is in a
 * branch or a loop says so itself.
 */
export interface Inside {
  /** The key of the step that holds this one. */
  step: string
  branch: string
}

/** The only "branch" of a loop. */
export const EACH = 'each'
/** The branch that is done when no rule fits. */
export const OTHERWISE = 'otherwise'
/** More would not fit on a phone, and nobody could follow it. */
export const DEEPEST = 3

/** For an action that holds other steps: they are repeated, or in branches that are the rows of a list. */
export type Holds = { each: string } | { list: string; key: string; name: string; otherwise: string }

export interface Branch {
  key: string
  name: string
}

export function branchesOf(holds: Holds | null | undefined, input: JsonObject): Branch[] {
  if (!holds) return []
  if ('each' in holds) return [{ key: EACH, name: holds.each }]
  const rows = input[holds.list]
  const named = (Array.isArray(rows) ? rows : []).flatMap((row, i): Branch[] => {
    if (row === null || typeof row !== 'object' || Array.isArray(row) || typeof row[holds.key] !== 'string') return []
    return [{ key: row[holds.key] as string, name: String(row[holds.name] ?? '').trim() || `Branch ${i + 1}` }]
  })
  return [...named, { key: OTHERWISE, name: holds.otherwise }]
}

export type Placed = Pick<StepDefinition, 'key' | 'inside'>

export function sameGroup(a: Inside | undefined, b: Inside | undefined): boolean {
  return a?.step === b?.step && a?.branch === b?.branch
}

/** The branches and loops around a place, the closest one first. */
export function groupsAround(steps: Placed[], inside: Inside | undefined): Inside[] {
  const around: Inside[] = []
  for (let at = inside; at !== undefined && around.length < steps.length; at = steps.find((s) => s.key === at!.step)?.inside) around.push(at)
  return around
}

/** Everything that is in a step, however deep. */
export function within<S extends Placed>(steps: S[], key: string): S[] {
  return steps.filter((step) => groupsAround(steps, step.inside).some((group) => group.step === key))
}

/**
 * The steps whose data can be used at a place: before the step `before`, or at
 * the end of the group. That is everything above it, except for two things. A
 * step in another branch is not done in the same run. And a step in a loop has a
 * different result in each round, so after the loop only the loop itself speaks.
 */
export function inReach(steps: Placed[], inside: Inside | undefined, before: string | null): string[] {
  const holder = inside && steps.find((step) => step.key === inside.step)
  const reach = holder ? [...inReach(steps, holder.inside, holder.key), holder.key] : []
  for (const step of steps) {
    if (!sameGroup(step.inside, inside)) continue
    if (step.key === before) break
    reach.push(step.key, ...inBranches(steps, step.key))
  }
  return reach
}

function inBranches(steps: Placed[], key: string): string[] {
  return steps.filter((s) => s.inside?.step === key && s.inside.branch !== EACH).flatMap((s) => [s.key, ...inBranches(steps, s.key)])
}

/** Whether a step is done again and again by the loop `loop` around it. */
export function isInLoop(steps: Placed[], inside: Inside | undefined, loop: string): boolean {
  return groupsAround(steps, inside).some((group) => group.step === loop && group.branch === EACH)
}

/** Puts the steps into the order in which you read them, one branch after the other. A step whose branch is gone is left out. */
export function arrange<S extends Placed>(steps: S[], branches: (step: S) => string[]): S[] {
  const group = (inside: Inside | undefined): S[] =>
    steps.filter((step) => sameGroup(step.inside, inside)).flatMap((step) => [step, ...branches(step).flatMap((branch) => group({ step: step.key, branch }))])
  return group(undefined)
}
