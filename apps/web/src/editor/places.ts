import { arrange, EACH, groupsAround, OTHERWISE, sameGroup, within, type Asks, type Branch, type Inside, type JsonObject, type StepDefinition } from '#shared'

/** Where a step can go: before another one, or at the end of the main line, a branch or a loop. */
export interface Place {
  inside: Inside | undefined
  before: string | null
}

/** The branches of a step, in order. Empty for a step that holds no others. */
export type BranchesOf = (step: StepDefinition) => Branch[]

/** The name of a place in the address of the page. */
export const partOf = ({ inside, before }: Place): string => (before !== null ? `add-before-${before}` : inside ? `add-end-${inside.step}-${inside.branch}` : 'add-end')

export function readPart(part: string, steps: StepDefinition[]): Place | null {
  if (part === 'add-end') return { inside: undefined, before: null }
  const next = steps.find((step) => part === `add-before-${step.key}`)
  if (next) return { inside: next.inside, before: next.key }
  const [, step, branch] = /^add-end-(step\d+)-(.+)$/.exec(part) ?? []
  return step && branch && steps.some((s) => s.key === step) ? { inside: { step, branch }, before: null } : null
}

/** Steps whose branch is gone. The list of what is missing tells about them, so they are never dropped in silence. */
export function lostIn(steps: StepDefinition[], branches: BranchesOf): StepDefinition[] {
  const placed = new Set(inOrder(steps, branches))
  return steps.filter((step) => !placed.has(step))
}

const inOrder = (steps: StepDefinition[], branches: BranchesOf) => arrange(steps, (step) => branches(step).map((branch) => branch.key))

/** In the order in which you read them, which is also the order in which they are saved. */
export const tidy = (steps: StepDefinition[], branches: BranchesOf): StepDefinition[] => [...inOrder(steps, branches), ...lostIn(steps, branches)]

/** Puts a step there, together with everything that is in it. */
export function putAt(steps: StepDefinition[], { inside, before }: Place, added: StepDefinition[], branches: BranchesOf): StepDefinition[] {
  const [first, ...rest] = added
  const { inside: _, ...step } = first!
  const at = before === null ? steps.length : steps.findIndex((s) => s.key === before)
  return tidy([...steps.slice(0, at), inside ? { ...step, inside } : step, ...rest, ...steps.slice(at)], branches)
}

export function without(steps: StepDefinition[], key: string): StepDefinition[] {
  const gone = new Set([key, ...within(steps, key).map((step) => step.key)])
  return steps.filter((step) => !gone.has(step.key))
}

/** Without a step that asks you. What it would have shown then goes on by itself, so the steps after it still get their text. */
export function withoutAsking(steps: StepDefinition[], { key, input }: StepDefinition, { text, pictures, video }: Asks): StepDefinition[] {
  const shown = (box: string) => JSON.stringify(input[box] ?? '').replace(/^"|"$/g, '')
  return without(steps, key).map((step) => {
    let words = JSON.stringify(step.input)
    for (const box of [text, pictures, video]) words = words.replace(new RegExp(`\\{\\{\\s*${key}\\.${box}\\s*\\}\\}`, 'g'), () => shown(box))
    return { ...step, input: JSON.parse(words) as JsonObject }
  })
}

export function moveTo(steps: StepDefinition[], key: string, place: Place, branches: BranchesOf): StepDefinition[] {
  const moving = [steps.find((step) => step.key === key)!, ...within(steps, key)]
  return putAt(without(steps, key), place, moving, branches)
}

/** The steps on the same line, in the same branch or in the same loop. */
export const siblings = (steps: StepDefinition[], step: StepDefinition): StepDefinition[] => steps.filter((other) => sameGroup(other.inside, step.inside))

/** A step with everything in it, under new names. Data from a copied step then comes from its copy. */
export function copyOf(steps: StepDefinition[], key: string, newKey: () => string): StepDefinition[] {
  const originals = [steps.find((step) => step.key === key)!, ...within(steps, key)]
  const names = new Map(originals.map((step) => [step.key, newKey()]))
  return originals.map((step) => {
    const input = JSON.stringify(step.input).replace(/(\{\{\s*)(step\d+)(?=[\s.[}])/g, (all, start: string, from: string) => (names.has(from) ? start + names.get(from)! : all))
    const { inside } = step
    return { ...step, key: names.get(step.key)!, ...(inside && names.has(inside.step) ? { inside: { ...inside, step: names.get(inside.step)! } } : {}), input: JSON.parse(input) as JsonObject }
  })
}

export interface Line {
  inside: Inside | undefined
  /** The number of the step that holds it. */
  mark: string | null
  name: string
}

/** The main line, and every branch and loop. */
export function linesOf(steps: StepDefinition[], branches: BranchesOf): Line[] {
  return [
    { inside: undefined, mark: null, name: 'The main line' },
    ...steps.flatMap((step, i) => branches(step).map((branch) => ({ inside: { step: step.key, branch: branch.key }, mark: String(i + 1), name: lineName(branch) }))),
  ]
}

/** The other lines that a step can move to. It can not move into itself. */
export function linesFor(steps: StepDefinition[], step: StepDefinition, branches: BranchesOf): Line[] {
  return linesOf(steps, branches).filter(({ inside }) => !sameGroup(inside, step.inside) && !groupsAround(steps, inside).some((group) => group.step === step.key))
}

export const lineName = ({ key, name }: Branch): string => (key === EACH || key === OTHERWISE ? name : `If “${name}”`)
