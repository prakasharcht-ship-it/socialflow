import { text, type Connector, type Fades } from '#connector-kit'
import { findAction, findTrigger, usedPaths } from '#engine'
import { groupsAround, inReach, sameGroup, startValues, type JsonObject, type StepDefinition, type WorkflowDefinition } from '#shared'

export interface AskedFirst {
  definition: WorkflowDefinition
  /** The steps that ask, and that were not there before. */
  added: string[]
  /** What each step is called now, by its old name. */
  names: Map<string, string>
}

/**
 * Nothing that other people see may go out without your OK. So in front of each
 * such step there has to be one that asks you, and what goes out is exactly what
 * you approved. This does not depend on what the AI did about it.
 */
export function askFirst(connectors: Connector[], { trigger, steps: given }: WorkflowDefinition, timeZone: string): AskedFirst {
  const steps = [...given]
  const added: string[] = []
  const asking = connectors.flatMap((app) => Object.entries(app.actions).flatMap(([key, { asks, fields }]) => (asks ? [{ app: app.key, key, asks, fields }] : [])))[0]
  if (!asking) return renumber({ trigger, steps }, added)
  const { asks } = asking
  let last = steps.length
  const newKey = () => `step${++last}`
  const isAsking = (key: string) => steps.some((step) => step.key === key && step.connector === asking.app && step.action === asking.key)
  /** The questions that you have surely answered when this step comes, the closest one first. One in a branch may never have been asked. */
  const askedBefore = ({ key, inside }: StepDefinition) => {
    const around = groupsAround(steps, inside)
    return inReach(steps, inside, key)
      .filter((other) => isAsking(other) && groupsAround(steps, steps.find((step) => step.key === other)!.inside).every((group) => around.some((one) => sameGroup(one, group))))
      .reverse()
  }
  const put = (step: StepDefinition, before: StepDefinition) => {
    steps.splice(steps.indexOf(before), 0, before.inside ? { ...step, inside: before.inside } : step)
    return step.key
  }
  /** What each asking step shows, once that is settled. */
  const settled = new Map<string, string>()

  for (const step of given) {
    const shown = findAction(connectors, step.connector, step.action)?.shows?.(step.input)
    if (!shown) continue
    const words = text(step.input, shown.text)
    const pictures = shown.pictures === undefined ? '' : text(step.input, shown.pictures)
    const above = askedBefore(step)

    let ask = above.find((key) => words.trim() === `{{${key}.${asks.text}}}`)
    if (ask === undefined) {
      const sources = [...new Set(usedPaths([words, pictures]).map(sourceOf))]
      ask = above.find((key) => {
        const place = steps.find((other) => other.key === key)!
        const known = ['trigger', ...inReach(steps, place.inside, key)]
        return sources.every((source) => known.includes(source)) && (!settled.has(key) || settled.get(key) === words)
      })
      if (ask === undefined) {
        ask = put({ key: newKey(), connector: asking.app, action: asking.key, input: startValues(asking.fields, timeZone) }, step)
        added.push(ask)
      }
      change(ask, { [asks.text]: words })
      change(step.key, { [shown.text]: `{{${ask}.${asks.text}}}` })
    }
    settled.set(ask, text(inputOf(ask), asks.text))
    if (pictures !== '' && !usedPaths(pictures).some((path) => sourceOf(path) === ask)) change(ask, { [asks.pictures]: pictures })
    if (shown.most !== undefined && text(inputOf(ask), asks.most) === '') change(ask, { [asks.most]: shown.most })
    if (shown.pictures !== undefined) refresh(step.key, shown.pictures)
  }
  for (const { key } of steps.filter((step) => !isAsking(step.key))) useApproved(key)
  return renumber({ trigger, steps }, added)

  function inputOf(key: string): JsonObject {
    return steps.find((step) => step.key === key)!.input
  }

  function change(key: string, values: JsonObject): void {
    const at = steps.findIndex((step) => step.key === key)
    steps[at] = { ...steps[at]!, input: { ...steps[at]!.input, ...values } }
  }

  /** You can still change a text while you approve it. So everything after that takes your version, and not what a step wrote before. */
  function useApproved(key: string): void {
    for (const ask of askedBefore(steps.find((step) => step.key === key)!)) {
      const words = text(inputOf(ask), asks.text).trim()
      const [path] = usedPaths(words)
      if (path === undefined || words !== `{{${path}}}` || sourceOf(path) === 'trigger' || isAsking(sourceOf(path))) continue
      change(key, JSON.parse(JSON.stringify(inputOf(key)).replaceAll(words, `{{${ask}.${asks.text}}}`)) as JsonObject)
    }
  }

  /** Days can pass before you tap. Links that stop working by then are got again right before they are needed. */
  function refresh(key: string, box: string): void {
    const [path] = usedPaths(inputOf(key)[box] ?? null)
    // What you approved has the same links as what you were shown.
    const original = path !== undefined && isAsking(sourceOf(path)) ? usedPaths(inputOf(sourceOf(path))[asks.pictures] ?? null)[0] : path
    if (original === undefined) return
    const from = sourceOf(original)
    const source = from === 'trigger' ? trigger : steps.find((step) => step.key === from)
    const fades = source && fadesOf(connectors, source)
    if (!fades || original.slice(from.length + 1) !== fades.part) return
    const again = findAction(connectors, source.connector, fades.again)
    if (!again) return
    const input = { ...startValues(again.fields, timeZone), ...Object.fromEntries(Object.entries(fades.from).map(([field, part]) => [field, `{{${from}.${part}}}`])) }
    const fresh = put({ key: newKey(), connector: source.connector, action: fades.again, ...(source.connection ? { connection: source.connection } : {}), input }, steps.find((step) => step.key === key)!)
    change(key, { [box]: `{{${fresh}.${fades.part}}}` })
  }
}

function fadesOf(connectors: Connector[], part: WorkflowDefinition['trigger'] | StepDefinition): Fades | undefined {
  return ('action' in part ? findAction(connectors, part.connector, part.action) : findTrigger(connectors, part.connector, part.trigger))?.fades
}

const sourceOf = (path: string): string => path.split(/[.[]/)[0]!.trim()

/** Counts the steps from 1 again, in the order in which they stand. */
function renumber({ trigger, steps }: WorkflowDefinition, added: string[]): AskedFirst {
  const names = new Map(steps.map((step, i) => [step.key, `step${i + 1}`]))
  const renamed = steps.map(({ key, inside, input, ...step }): StepDefinition => {
    const moved = JSON.stringify(input).replace(/(\{\{\s*)(step\d+)(?=[\s.[}])/g, (all, start: string, from: string) => (names.has(from) ? start + names.get(from)! : all))
    return { key: names.get(key)!, ...(inside ? { inside: { ...inside, step: names.get(inside.step)! } } : {}), ...step, input: JSON.parse(moved) as JsonObject }
  })
  return { definition: { trigger, steps: renamed }, added: added.map((key) => names.get(key)!), names }
}
