import type { Action, Trigger } from '#connector-kit'
import { askForm, type EngineDeps } from '#engine'
import { arrange, EACH, groupsAround, OTHERWISE, sameGroup, type Branch, type Inside, type Json, type JsonObject } from '#shared'
import { examplesFor } from './examples.ts'
import { NONE, type Offer, type Part } from './parts.ts'

/** What the AI chose, before anything is filled in. */
export interface Plan {
  name: string
  start: Part<Trigger> | null
  steps: Planned[]
  /** What the AI said that it could not do. */
  leftOut: string[]
}

export interface Planned {
  key: string
  inside?: Inside
  what: string
  part: Part<Action>
  /** For a step that holds branches: those with a name of their own. */
  branches: Branch[]
}

const MOST_STEPS = 20
const MOST_LEFT_OUT = 5

/** The first question to the AI: what starts it, and which steps follow. `missing` are apps in the wish that Lintel does not have. */
export async function askForPlan(deps: EngineDeps, ownerId: string, wish: string, offer: Offer, missing: string[]): Promise<Plan> {
  const said = await askForm(deps, ownerId, {
    system: instructions(offer),
    user: [`<wish>\n${wish}\n</wish>`, ...missing.map((name) => `The lists do not have ${name}. Choose no step for what the wish wants to do with it, and name that under "cannot".`)].join('\n\n'),
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        starts_when: { type: 'string' },
        start: { type: 'string', enum: [...offer.starts.map(({ id }) => id), NONE] },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              number: { type: 'integer' },
              what: { type: 'string' },
              do: { type: 'string', enum: offer.steps.map(({ id }) => id) },
              inside: { type: 'integer' },
              branch: { type: 'string' },
            },
            required: ['number', 'what', 'do', 'inside', 'branch'],
          },
        },
        cannot: { type: 'array', items: { type: 'string' } },
      },
      required: ['name', 'starts_when', 'start', 'steps', 'cannot'],
    },
    fits: ({ start, steps }) => typeof start === 'string' && Array.isArray(steps),
    temperature: 0.1,
  })
  const words = (value: Json | undefined, most: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '')
  return {
    name: words(said['name'], 100),
    start: offer.starts.find(({ id }) => id === said['start']) ?? null,
    steps: readSteps(said['steps'], offer),
    leftOut: (Array.isArray(said['cannot']) ? said['cannot'] : []).map((value) => words(value, 200)).filter((value) => value !== '').slice(0, MOST_LEFT_OUT),
  }
}

export function instructions(offer: Offer): string {
  const { starts, steps } = offer
  const examples = examplesFor(offer)
  const line = ({ id, app, part }: Part) => `- ${id}: ${app.name}${app.reaches ? ` (${app.reaches.join(', ')})` : ''}. ${part.name}. ${part.description}`
  const asks = steps.find(({ part }) => part.asks)
  const tellsMe = steps.find(({ app }) => app.sendToMe)
  const holds = (test: (part: Action) => boolean) => steps.filter(({ part }) => test(part)).map(({ id }) => id).join(', ')
  const loops = holds((part) => part.holds !== undefined && 'each' in part.holds)
  const paths = holds((part) => part.holds !== undefined && !('each' in part.holds))
  return [
    'You plan workflows for Lintel, a tool that does things automatically. A person describes a wish. You choose the one thing that starts the workflow, and then the steps, in the order in which they happen.',
    `These can start a workflow:\n${starts.map(line).join('\n')}\n- ${NONE}: nothing here fits`,
    `These can be steps:\n${steps.map(line).join('\n')}`,
    [
      'Rules:',
      '- Choose only from these lists. If the wish needs an app or a thing that is not in them, leave that part out and name it under "cannot". Never put something else in its place.',
      '- Choose as few steps as the wish needs, and nothing that it does not ask for. What starts the workflow already gives its data to all steps, so no step has to fetch it.',
      '- If the wish does not say what starts it, choose the start for a button that the person presses.',
      `- If it says what starts it, but nothing in the first list can notice that, choose "${NONE}" and name it under "cannot".`,
      ...(asks ? [`- Choose ${asks.id} only if the person wants to look at something first. Lintel asks by itself before anything is posted.`] : []),
      ...(tellsMe ? [`- To remind the person of something, or to tell them something, choose ${tellsMe.id}.`] : []),
      ...(loops ? [`- ${loops} is only for doing the same with every item of a list. Give each step that is repeated the number of that step as "inside".`] : []),
      ...(paths ? [`- ${paths} is only for doing different things in different cases. Give each step in a case the number of that step as "inside", and a short name for the case as "branch". The case for everything else is named "Otherwise".`] : []),
      '- All other steps have "inside": 0 and "branch": "".',
      '- "cannot" is empty if everything can be done.',
    ].join('\n'),
    [
      'Answer in JSON with these parts:',
      '- "name": a short name for the workflow, in the language of the wish',
      '- "starts_when": what starts it, in a few words',
      '- "start": what you chose from the first list',
      '- "steps": for each step its "number" (1, 2, 3 and so on), "what" it does here in your own words, "do" with what you chose from the second list, "inside" and "branch"',
      '- "cannot": what the wish asks for and the lists do not have',
    ].join('\n'),
    ...(examples.length > 0 ? [`Examples of wishes and good answers:\n\n${examples.join('\n\n')}`] : []),
  ].join('\n\n')
}

/** The AI may count wrongly or forget what is inside of what. This makes the most of it. */
function readSteps(said: Json | undefined, offer: Offer): Planned[] {
  const rows = (Array.isArray(said) ? said : []).filter((row): row is JsonObject => row !== null && typeof row === 'object' && !Array.isArray(row)).slice(0, MOST_STEPS)
  const steps: (Planned & { number: number })[] = []
  for (const [i, row] of rows.entries()) {
    const part = offer.steps.find(({ id }) => id === row['do'])
    if (!part) continue
    const step: Planned & { number: number } = { number: Number(row['number'] ?? i + 1), key: `step${i + 1}`, what: String(row['what'] ?? '').slice(0, 300), part, branches: [] }
    const name = String(row['branch'] ?? '').trim()
    const meant = steps.find(({ number }) => number === Number(row['inside'] ?? 0))
    // It named a branch, but counted wrongly: then it is the closest one above.
    const holder = meant?.part.part.holds ? meant : name === '' ? undefined : steps.findLast(({ part: { part } }) => part.holds && !('each' in part.holds))
    const branch = holder && branchFor(holder, name)
    if (holder && branch) step.inside = { step: holder.key, branch }
    // "Inside" of a step that holds nothing means: next to it.
    else if (meant?.inside) step.inside = meant.inside
    steps.push(step)
  }
  for (const loop of steps.filter(({ part }) => part.part.holds)) {
    if (steps.some(({ inside }) => inside?.step === loop.key)) continue
    // A loop with nothing in it was meant for what comes after it.
    if ('each' in loop.part.part.holds!) for (const next of steps.slice(steps.indexOf(loop) + 1)) if (sameGroup(next.inside, loop.inside)) next.inside = { step: loop.key, branch: EACH }
  }
  // From the last one up, because what is left empty can itself be the only thing in another one.
  const useful = steps.reduceRight<typeof steps>((kept, step) => (step.part.part.holds && !kept.some(({ inside }) => inside?.step === step.key) ? kept : [step, ...kept]), [])
  const placed = useful.map(({ number: _, ...step }) => (groupsAround(useful, step.inside).every((group) => useful.some(({ key }) => key === group.step)) ? step : { ...step, inside: undefined }))
  return arrange(placed.map(({ inside, ...step }): Planned => (inside ? { ...step, inside } : step)), (step) => [...step.branches.map(({ key }) => key), OTHERWISE, EACH])
}

/** The key of the branch with this name. A new name makes a new branch. */
function branchFor(holder: Planned, name: string): string | null {
  const { holds } = holder.part.part
  if (!holds) return null
  if ('each' in holds) return EACH
  if (name === '' || /^(otherwise|else|other|others|default|sonst)$/i.test(name)) return OTHERWISE
  const known = holder.branches.find((branch) => branch.name.toLowerCase() === name.toLowerCase())
  if (known) return known.key
  const branch = { key: crypto.randomUUID().slice(0, 8), name: name.slice(0, 60) }
  holder.branches.push(branch)
  return branch.key
}

/** The boxes of a step that holds branches already know their names. */
export function boxOfBranches({ part, branches }: Planned): JsonObject {
  const { holds } = part.part
  return holds && !('each' in holds) ? { [holds.list]: branches.map(({ key, name }) => ({ [holds.key]: key, [holds.name]: name })) } : {}
}
