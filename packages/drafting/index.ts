import { StepError, text, type Action, type Connector, type Trigger } from '#connector-kit'
import { findAction, firstRound, loadChoices, usedPaths, type EngineDeps } from '#engine'
import {
  EVERY,
  examplesAt,
  isShown,
  sameGroup,
  sampleOf,
  startValues,
  USUAL_EVERY,
  type Choice,
  type Described,
  type Example,
  type JsonObject,
  type Note,
  type StepDefinition,
  type TriggerDefinition,
  type WorkflowDefinition,
} from '#shared'
import { askFirst } from './ask-first.ts'
import { askForBoxes, HOW_OFTEN, isGroup } from './boxes.ts'
import { cleanBoxes } from './clean.ts'
import { namedIn, namesOf, offerFor, plainWords, unknownApps, unusedApps } from './parts.ts'
import { askForPlan, type Plan, type Planned } from './plan.ts'

/** The most characters of a description. */
export const LONGEST_WISH = 2000

export interface Drafted {
  name: string
  definition: WorkflowDefinition
  described: Described
}

/**
 * Turns a description in your own words into a draft. The AI only chooses from
 * what Lintel has, and Lintel checks every part of its answer. Nothing is saved
 * here, and nothing can start from it before you publish it. Without a
 * definition, there is nothing that Lintel could do for this wish.
 */
export async function draftFrom(deps: EngineDeps, ownerId: string, { wish, timeZone }: { wish: string; timeZone: string }): Promise<Drafted | { leftOut: string[] }> {
  const { connectors } = deps
  const missing = unknownApps(connectors, wish)
  const plan = await askForPlan(deps, ownerId, wish, offerFor(connectors, wish), missing)
  const leftOut = notPossible(missing, plan)
  if (plan.steps.length === 0 && (!plan.start || leftOut.length > 0)) return { leftOut }

  const notes: Note[] = []
  let said: Record<string, JsonObject> = {}
  try {
    said = await askForBoxes(deps, ownerId, wish, plan)
  } catch (error) {
    // The steps alone are useful already.
    if (!(error instanceof StepError)) throw error
    const why = error.retryAfterMs === undefined ? error.message : 'The free AI amount of today is used up.'
    notes.push({ at: null, text: `The boxes are still empty. ${why} Fill them in yourself, or describe it again later.` })
  }

  const { definition, added, names } = askFirst(connectors, await putTogether(deps, ownerId, { wish, timeZone, plan, said, notes }), timeZone)
  const parts = [definition.trigger, ...definition.steps]
  for (const name of unusedApps(connectors, wish, parts.map(({ connector }) => connector), JSON.stringify(parts.map(({ input }) => input)))) {
    notes.push({ at: null, text: `You wrote “${name}”, but nothing in this draft works with it. Look whether a step is missing.` })
  }
  return {
    name: plan.name || 'New workflow',
    definition,
    described: {
      wish,
      leftOut,
      notes: [
        ...added.map((at): Note => ({ at, text: 'Lintel put this in, so that nothing goes out without your OK.' })),
        ...notes.map(({ at, text }): Note => ({ at: (at !== null && names.get(at)) || at, text })),
      ],
    },
  }
}

interface Pieces {
  wish: string
  timeZone: string
  plan: Plan
  said: Record<string, JsonObject>
  /** What the person should look at. More can be added. */
  notes: Note[]
}

/** The start and the steps with their boxes, one after the other, because each one can use the data of those above it. */
async function putTogether(deps: EngineDeps, ownerId: string, { wish, timeZone, plan, said, notes }: Pieces): Promise<WorkflowDefinition> {
  const accounts = await readOnlyAccounts(deps, ownerId)
  const found: Record<string, Example> = {}
  const named = new Set<string>()
  const steps: StepDefinition[] = []

  const fillIn = async (at: string, app: Connector, part: { kind: 'trigger' | 'action'; key: string; part: Trigger | Action; what?: string }, known: JsonObject, change = (input: JsonObject) => input) => {
    const { input, unsure } = cleanBoxes(part.part, said[at] ?? {}, { wish, timeZone, known, named, callThisApp: namesOf(app) })
    for (const label of unsure) notes.push({ at, text: `Look at “${label}”. The AI wanted to use data there that does not exist, so Lintel took it out.` })
    const connection = part.part.connection === 'required' ? accounts.get(app.key) : undefined
    const settled: Settled = connection === undefined ? { input: change(input), done: [], own: [], notThere: [] } : await chooseFromAccount(deps, ownerId, [part.what ?? '', wish], connection, app, part, change(input))
    for (const name of settled.notThere) notes.push({ at, text: `Your ${app.name} account has no ${name} yet, so nothing is chosen here.` })
    for (const label of settled.own) notes.push({ at, text: `“${label}” is your own address. Change it if you meant someone else.` })
    for (const field of part.part.fields) {
      const names = field.type === 'handOver' && field.live ? Object.keys((settled.input[field.key] ?? {}) as JsonObject) : []
      if (names.length > 0 && !settled.done.includes(field.key)) notes.push({ at, text: names.length === 1 ? `The name ${names[0]} is only a guess. It has to be the same as in your own list.` : `The names ${inARow(names)} are only a guess. They have to be the same as in your own list.` })
    }
    return { ...(connection === undefined ? {} : { connection }), input: settled.input }
  }

  /** Whether the AI put data of this step into a box. */
  const allSaid = JSON.stringify(Object.values(said))
  const isUsed = (key: string) => allSaid.includes(`${key}.`)

  let trigger: TriggerDefinition = { connector: '', trigger: '', input: {} }
  if (plan.start) {
    const { app, key, part } = plan.start
    const filled = await fillIn('trigger', app, { kind: 'trigger', key, part }, {})
    const every = Number(said['trigger']?.[HOW_OFTEN])
    trigger = { connector: app.key, trigger: key, ...filled, ...(part.kind === 'check' ? { every: EVERY.includes(every) ? every : USUAL_EVERY } : {}) }
    found['trigger'] = { data: sampleOf(part, trigger.input), from: 'made up', at: null }
  }
  /** An AI that is told to write about something new also has to get it, and a post needs a text. If the answer has neither, it is about what starts the workflow. */
  const withSomethingToTell = ({ key, part: { part } }: Planned, input: JsonObject): JsonObject => {
    const shown = part.shows?.(input)
    const post = shown?.text
    const box = part.reads ?? post
    if (box === undefined || (part.reads ? usedPaths(input).length > 0 : text(input, box).trim() !== '')) return input
    const data = found['trigger']?.data
    const paths = (plan.start?.part.tells ?? []).flatMap((name) => {
      const inner = isGroup(data) ? data[name] : undefined
      if (!isGroup(inner)) return [name]
      // Such as the columns of a sheet. An AI can read them all, but a post is only about those that the wish names.
      const meant = Object.keys(inner).filter((one) => wordsIn(wish).includes(one.toLowerCase()))
      return meant.length > 0 ? meant.map((one) => `${name}.${one}`) : post === undefined ? [name] : []
    })
    if (paths.length === 0) return input
    notes.push({ at: key, text: 'The AI gave this step nothing to work with, so Lintel put in what starts the workflow.' })
    const pictures = shown?.pictures !== undefined && text(input, shown.pictures) === '' && isGroup(data) && Array.isArray(data['pictures']) ? { [shown.pictures]: '{{trigger.pictures}}' } : {}
    return { ...input, ...pictures, [box]: [text(input, box), ...paths.map((path) => `{{trigger.${path}}}`)].join('\n\n').trim() }
  }
  /** What an AI wrote, or a website answered, is of no use if no step takes it. Then it goes into the next text that has no data yet. */
  const withWhatWasWritten = ({ key, part: { part } }: Planned, input: JsonObject, known: Record<string, Example>): JsonObject => {
    const box = part.asks || part.reads ? undefined : part.fields.find((field) => field.type === 'longText' && field.required)?.key
    const writer = plan.steps.findLast((step) => (step.part.part.reads || step.part.part.tells) && known[step.key] && !isUsed(step.key))
    const written = writer && known[writer.key]!.data
    if (box === undefined || !isGroup(written) || usedPaths(input[box] ?? null).length > 0) return input
    const task = Object.values(steps.find((step) => step.key === writer!.key)!.input)
    const words = text(input, box)
    const { tells } = writer!.part.part
    // An answer only goes where there is nothing yet, because not every one is worth telling.
    if (tells && words.trim() !== '') return input
    notes.push({ at: key, text: `This text would have been about nothing, so Lintel put in what comes from “${writer!.part.app.name}”.` })
    return { ...input, [box]: [task.includes(words) ? '' : words, ...(tells ?? Object.keys(written)).map((name) => `{{${writer!.key}.${name}}}`)].join('\n\n').trim() }
  }
  for (const planned of plan.steps) {
    const { app, key: action, part } = planned.part
    const known = examplesAt(steps, planned.inside, null, found)
    const notesBefore = notes.length
    const filled = await fillIn(planned.key, app, { kind: 'action', key: action, part, what: planned.what }, Object.fromEntries(Object.entries(known).map(([key, { data }]) => [key, data])), (input) => withSomethingToAsk(deps.connectors, part, withSomethingToTell(planned, withWhatWasWritten(planned, withBranches(planned, input), known)), steps, known))
    // The same thing twice in a row, such as an email in place of an app that Lintel does not have.
    const isAgain = part.really(filled.input) !== null && steps.some((other) => other.connector === app.key && other.action === action && sameGroup(other.inside, planned.inside) && JSON.stringify(other.input) === JSON.stringify(filled.input))
    if (isAgain && !isUsed(planned.key)) {
      notes.length = notesBefore
      continue
    }
    const step: StepDefinition = { key: planned.key, ...(planned.inside ? { inside: planned.inside } : {}), connector: app.key, action, ...filled }
    steps.push(step)
    if (part.gives) named.add(step.key)
    const example: Example = { data: sampleOf(part, step.input), from: 'made up', at: null }
    found[step.key] = part.holds && 'each' in part.holds ? { ...example, round: await firstRound(deps, part, step, known) } : example
  }
  return { trigger, steps }
}

/** The branches are known from the first answer. The second one only gave the rules for them. */
function withBranches(planned: Planned, input: JsonObject): JsonObject {
  const { holds, fields } = planned.part.part
  if (!holds || 'each' in holds) return input
  const said = (Array.isArray(input[holds.list]) ? input[holds.list] : []) as JsonObject[]
  const empty = startValues(fields.find(({ key }) => key === holds.list)?.fields ?? [], '')
  const rows = planned.branches.map(({ key, name }, i) => {
    const named = said.find((row) => String(row[holds.name] ?? '').trim().toLowerCase() === name.toLowerCase())
    return { ...empty, ...(named ?? (said.length === planned.branches.length ? said[i] : {})), [holds.key]: key, [holds.name]: name }
  })
  return { ...input, [holds.list]: rows }
}

/** A question without any data is of no use. Then it is about what was written last. */
function withSomethingToAsk(connectors: Connector[], { asks }: Action, input: JsonObject, steps: StepDefinition[], known: Record<string, Example>): JsonObject {
  if (!asks || usedPaths(input[asks.text] ?? null).length > 0) return input
  // Not what an app said about a row or an email.
  const last = steps.findLast((step) => known[step.key] && findAction(connectors, step.connector, step.action)?.really(step.input) === null)
  const data = last && known[last.key]!.data
  const texts = isGroup(data) ? Object.entries(data).filter(([, value]) => typeof value === 'string') : []
  return texts.length === 0 ? input : { ...input, [asks.text]: [text(input, asks.text), ...texts.map(([name]) => `{{${last!.key}.${name}}}`)].join('\n\n').trim() }
}

/** Where a person has only one account for an app, there is nothing to choose. */
async function readOnlyAccounts({ db }: EngineDeps, ownerId: string): Promise<Map<string, string>> {
  const { results } = await db.prepare('SELECT connector, MIN(id) AS id FROM connections WHERE owner_id = ? GROUP BY connector HAVING COUNT(*) = 1').bind(ownerId).all<{ connector: string; id: string }>()
  return new Map(results.map(({ connector, id }) => [connector, id]))
}

interface Settled {
  input: JsonObject
  /** The boxes that Lintel could fill in or check with the account. */
  done: string[]
  /** The names of boxes that got something of the person's own, such as their address. */
  own: string[]
  /** What was asked for, but the account does not have it. */
  notThere: string[]
}

/** Some choices are only known to the account, such as your pages or the sheets of a spreadsheet. Lintel takes one only if it is clear which one is meant. `sayings` are what the AI said about this step, and the wish. */
async function chooseFromAccount(deps: EngineDeps, ownerId: string, sayings: string[], connection: string, app: Connector, { kind, key, part }: { kind: 'trigger' | 'action'; key: string; part: Trigger | Action }, given: JsonObject): Promise<Settled> {
  let input = given
  const done: string[] = []
  const own: string[] = []
  const notThere: string[] = []
  for (const field of part.fields) {
    const isOwn = !field.live && part.choices?.[field.key] !== undefined && text(input, field.key).trim() === ''
    if (!(field.live || isOwn) || !isShown(field, part.fields, input)) continue
    let choices: Choice[] | null
    try {
      choices = await loadChoices(deps, ownerId, { connector: app.key, kind, part: key, field: field.key, connection, input })
    } catch (error) {
      if (!(error instanceof StepError)) throw error
      // Something is not filled in yet, or the app does not answer. The person chooses it in the editor.
      break
    }
    if (choices === null) continue
    if (field.type === 'handOver') {
      const names = Object.entries((input[field.key] ?? {}) as JsonObject)
      input = { ...input, [field.key]: Object.fromEntries(names.map(([name, value]) => [choices.find((choice) => choice.value.toLowerCase() === name.toLowerCase())?.value ?? name, value])) }
      if (names.every(([name]) => choices.some((choice) => choice.value.toLowerCase() === name.toLowerCase()))) done.push(field.key)
      continue
    }
    const { choice, missing } = pick(choices, sayings, isOwn ? [] : (app.reaches ?? []))
    if (missing !== undefined) notThere.push(missing)
    // What comes after it depends on it.
    if (choice === null) break
    input = { ...input, [field.key]: choice }
    done.push(field.key)
    if (isOwn) own.push(field.label)
  }
  return { input, done, own, notThere }
}

/** The only choice, or the one that the sayings speak of. `names` are what the app reaches, such as "LinkedIn". A choice for one of them is never taken if another one was asked for. */
function pick(choices: Choice[], sayings: string[], names: string[]): { choice: string | null; missing?: string } {
  const asked = sayings.map((words) => namedIn(words, names)).find((found) => found.length > 0) ?? []
  const left = choices.filter(({ label }) => {
    const has = namedIn(label, names)
    return asked.length === 0 || has.length === 0 || has.some((name) => asked.includes(name))
  })
  if (left.length === 0 && choices.length > 0) return { choice: null, missing: asked[0] }
  if (left.length === 1) return { choice: left[0]!.value }
  const known = names.map((name) => name.toLowerCase())
  for (const words of sayings) {
    const said = new Set(wordsIn(words).filter((word) => !known.includes(word)))
    const shared = (label: string) => new Set(wordsIn(label).filter((word) => said.has(word))).size + Number(namedIn(label, asked).length > 0)
    const fits = left.map(({ value, label }) => ({ value, shared: shared(label) })).sort((a, b) => b.shared - a.shared)
    if (fits[0] && fits[0].shared > (fits[1]?.shared ?? 0)) return { choice: fits[0].value }
  }
  return { choice: null }
}

const wordsIn = (words: string): string[] => plainWords(words).split(' ').filter((word) => word.length > 2)

/** What Lintel can not do: in the words of the AI, and by the names of well-known apps, in case it forgot one. */
function notPossible(missing: string[], { leftOut, steps }: Plan): string[] {
  const reached = steps.flatMap(({ part }) => part.app.reaches ?? []).map((name) => name.toLowerCase())
  // Such as "X is not supported yet", although a step posts there.
  const isWrong = (words: string) => reached.includes(plainWords(words).replace(/\b(posting|post|on|to|the|is|are|not|supported|available|possible|yet)\b/g, ' ').trim())
  const said = leftOut.filter((words) => !/^(none|nothing|empty|n\/?a|no|-)?\.?$/i.test(words) && !isWrong(words))
  const forgotten = missing.filter((name) => !said.some((words) => words.toLowerCase().includes(name.toLowerCase())))
  return [...said, ...forgotten.map((name) => `${name}: Lintel has no connector for it yet.`)]
}

function inARow(names: string[]): string {
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
