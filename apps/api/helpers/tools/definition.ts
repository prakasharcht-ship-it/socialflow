import { connectors } from '#connectors'
import { findAction, findTrigger } from '#engine'
import type { Field, JsonObject, Json, StepDefinition, TriggerDefinition, WorkflowDefinition } from '#shared'
import { readDefinition } from '../../workflows.ts'
import { isGroup, object, Refused, text, type Shape } from './kit.ts'

const BOXES: Shape = { type: 'object', description: 'What goes into the boxes, by their key.' }
const ACCOUNT = text('The id of the account, from lintel_list_connections.', { maxLength: 60 })

export const TRIGGER: Shape = {
  ...object(
    {
      connector: text('Such as rss.', { maxLength: 60 }),
      trigger: text('The key of the trigger, such as newItem.', { maxLength: 60 }),
      connection: ACCOUNT,
      every: { type: 'integer', description: 'Only for a trigger of the kind "check": minutes between two looks.' },
      input: BOXES,
    },
    ['connector', 'trigger'],
  ),
  description: 'What starts the workflow.',
}

export const STEPS: Shape = {
  type: 'array',
  description: 'All steps, in the order in which they are done.',
  maxItems: 50,
  items: object(
    {
      key: text('step1, step2 and so on. Keep the keys of steps that were there before.', { pattern: '^step\\d{1,4}$' }),
      inside: { ...object({ step: text('The key of the step that holds this one.'), branch: text('The id of the branch, "otherwise", or "each" in a loop.', { maxLength: 40 }) }, ['step', 'branch']), description: 'Only for a step in a branch or a loop.' },
      connector: text('Such as buffer.', { maxLength: 60 }),
      action: text('The key of the action, such as createPost.', { maxLength: 60 }),
      connection: ACCOUNT,
      input: BOXES,
    },
    ['key', 'connector', 'action'],
  ),
}

/** Brings it into the form in which it is saved. Refuses what Lintel would otherwise quietly leave empty. */
export function toDefinition(trigger: Json, steps: Json): WorkflowDefinition {
  const given = steps as unknown as StepDefinition[]
  const problems = [...checkTrigger(trigger as unknown as TriggerDefinition), ...given.flatMap(checkStep)]
  if (problems.length > 0) throw new Refused(['Nothing was saved.', ...problems])
  const definition = readDefinition({ trigger, steps })
  if (definition === null) throw new Refused('Nothing was saved. Two steps have the same key, or a step stands before the one that it is inside of.')
  return definition
}

export function checkTrigger({ connector, trigger, input }: TriggerDefinition): string[] {
  const app = connectors.find((c) => c.key === connector)
  const found = findTrigger(connectors, connector, trigger)
  if (!app || !found) return [`trigger: ${unknownPart(connector, trigger, 'trigger')}`]
  return checkBoxes(found.fields, input ?? {}, 'trigger')
}

function checkStep({ key, connector, action, input }: StepDefinition): string[] {
  const found = findAction(connectors, connector, action)
  return found ? checkBoxes(found.fields, input ?? {}, key) : [`${key}: ${unknownPart(connector, action, 'action')}`]
}

function unknownPart(connector: string, part: string, kind: 'trigger' | 'action'): string {
  const app = connectors.find((c) => c.key === connector)
  if (!app) return `There is no connector “${connector}”. There are: ${connectors.map((c) => c.key).join(', ')}.`
  const parts = Object.keys(kind === 'trigger' ? app.triggers : app.actions)
  return parts.length === 0 ? `“${connector}” has no ${kind}.` : `“${connector}” has no ${kind} “${part}”. It has: ${parts.join(', ')}.`
}

function checkBoxes(fields: Field[], input: JsonObject, where: string): string[] {
  const unknown = Object.keys(input)
    .filter((key) => !fields.some((field) => field.key === key))
    .map((key) => `${where}: There is no box “${key}”. ${fields.length === 0 ? 'It has no boxes.' : `The boxes: ${fields.map((field) => field.key).join(', ')}.`}`)
  return [...unknown, ...fields.flatMap((field) => checkBox(field, input[field.key], `${where}.${field.key}`))]
}

function checkBox({ type, fields = [] }: Field, value: Json | undefined, where: string): string[] {
  if (type === 'id' && (typeof value !== 'string' || !/^[\w-]{1,40}$/.test(value))) return [`${where}: Choose a short id for it, such as "a". The steps that belong to it say it under “inside”.`]
  if (value === undefined || value === null) return []
  if (type === 'list') {
    if (!Array.isArray(value)) return [`${where}: has to be a list of rows, each with: ${fields.map((field) => field.key).join(', ')}.`]
    return value.flatMap((row, i) => (isGroup(row) ? checkBoxes(fields, row, `${where}[${i}]`) : [`${where}[${i}]: has to be an object with: ${fields.map((field) => field.key).join(', ')}.`]))
  }
  if (type === 'handOver') return isGroup(value) ? [] : [`${where}: has to be an object with names and values.`]
  if (type === 'json' || type === 'pictures') return []
  return typeof value === 'object' ? [`${where}: has to be text. To hand over data, write {{step1.name}} into it.`] : []
}
