import type { Action, Trigger } from '#connector-kit'
import { askForm, type EngineDeps } from '#engine'
import { EVERY, type Field, type Json, type JsonObject } from '#shared'
import type { Part } from './parts.ts'
import { boxOfBranches, type Plan } from './plan.ts'

/** How often a timed check looks. It is asked like a box. */
export const HOW_OFTEN = 'every'

/** The second question to the AI: what goes into the boxes. It gets only the boxes of the chosen steps. By step, as the AI said it. */
export async function askForBoxes(deps: EngineDeps, ownerId: string, wish: string, { start, steps }: Plan): Promise<Record<string, JsonObject>> {
  const parts = [...(start ? [{ key: 'trigger', part: start as Part, what: '', names: {} }] : []), ...steps.map((step) => ({ key: step.key, part: step.part as Part, what: step.what, names: boxOfBranches(step) }))]
  const schemas = parts.flatMap(({ key, part, names }): [string, JsonObject][] => {
    const looks: JsonObject = 'kind' in part.part && part.part.kind === 'check' ? { [HOW_OFTEN]: { type: 'string', enum: EVERY.map(String) } } : {}
    const { properties, required } = schemaOf(part.part.fields, names)
    const all = { ...looks, ...properties }
    return Object.keys(all).length === 0 ? [] : [[key, { type: 'object', properties: all, required }]]
  })
  if (schemas.length === 0) return {}
  const said = await askForm(deps, ownerId, {
    system: INSTRUCTIONS,
    user: [
      `<wish>\n${wish}\n</wish>`,
      ...parts.map(({ key, part, what, names }) => describe(key, part, what, names)),
      `Answer only in JSON, in exactly this form, with what goes into the boxes in place of the dots. Leave out boxes that you do not need.\n${JSON.stringify(Object.fromEntries(schemas.map(([key, schema]) => [key, patternOf(schema)])))}`,
    ].join('\n\n'),
    schema: { type: 'object', properties: Object.fromEntries(schemas), required: schemas.map(([key]) => key) },
    fits: (answer) => schemas.some(([key]) => isGroup(answer[key])),
    temperature: 0.1,
  })
  return Object.fromEntries(Object.entries(said).filter((entry): entry is [string, JsonObject] => isGroup(entry[1])))
}

const INSTRUCTIONS = [
  'You fill in the boxes of a workflow in Lintel, a tool that does things automatically. A person described a wish, and the steps for it are already chosen.',
  [
    'Data:',
    '- A box can hold data from the start or from an earlier step. Write it exactly as it stands under "gives", with two braces on each side. In a run, the real data takes its place.',
    '- A box can also have words and data in it, one after the other.',
    '- To show, send, post or save something, put its data into the box. Words that only speak of it are not enough. Add words of your own only if the wish asks for them.',
    '- An AI step sees nothing but its own boxes. If it works with something, such as a post, an article or a row, put the data of it into its box for text.',
    '- A step can use only the start and the steps above it, never itself or a later one.',
  ].join('\n'),
  [
    'Rules:',
    '- Fill in every box that says "needed", and other boxes only if the wish needs them.',
    '- Never make up an email address, a web address, a name or a number. If the wish does not say it, answer with an empty text: "". The person fills it in later.',
    '- Never write words such as [name] or <link> in place of something that you do not know.',
    '- If a step passes something on, give it everything that belongs to it: the text, the pictures and the link, as far as there are boxes for them.',
    '- Tell an AI step exactly what to write, with everything that the wish says about it, such as the language, the length and the tone.',
    '- Write texts that people will read in the language of the wish.',
  ].join('\n'),
].join('\n\n')

/** One part of the workflow, with its boxes and its data, in words. */
function describe(key: string, { app, part }: Part, what: string, names: JsonObject): string {
  return [
    `${key}: ${app.name}. ${part.name}.${what === '' ? '' : ` Here: ${what}`}`,
    ...('kind' in part && part.kind === 'check' ? [`  box "${HOW_OFTEN}": how many minutes until Lintel looks again. Usually 15.`] : []),
    ...inWords(part.fields, names, '  '),
    ...givenBy(key, part),
  ].join('\n')
}

function inWords(fields: Field[], names: JsonObject, indent: string): string[] {
  return fields.flatMap((field) => {
    if (!isAsked(field)) return []
    const about = [
      `${indent}box "${field.key}"${field.required && field.default === undefined ? ' (needed)' : ''}: ${field.label}.`,
      field.help,
      field.showIf && `Only if "${field.showIf.field}" is ${field.showIf.is.join(' or ')}.`,
      field.options && `One of: ${field.options.map(({ value, label }) => `${value} (${label})`).join(', ')}.`,
      field.type === 'handOver' && 'A list of columns, each with "name" and "value".',
      field.type === 'time' && 'Such as 09:00 or 17:30.',
      field.typed && 'Only words, no data.',
      typeof field.default === 'string' || typeof field.default === 'number' ? `Usually ${field.default}.` : undefined,
    ]
    const line = about.filter(Boolean).join(' ')
    if (field.type !== 'list') return [line]
    const rows = names[field.key]
    const usual = Array.isArray(field.default) ? ` Usually only ${field.default.map((row) => JSON.stringify(row)).join(', ')}.` : ''
    const known = Array.isArray(rows) ? ` Exactly these, in this order: ${rows.map((row) => Object.values(row as JsonObject).at(-1)).join(', ')}.` : ''
    return [`${line} A list.${usual}${known} In each:`, ...inWords(field.fields ?? [], {}, `${indent}  `)]
  })
}

/** What the next steps can use. */
function givenBy(key: string, part: Trigger | Action): string[] {
  if (part.gives) return [`  gives: one piece of data for each name in "${part.gives.list}", such as {{${key}.${Object.keys(part.sample as JsonObject)[0]}}}`]
  if ('holds' in part && part.holds && 'each' in part.holds) {
    return [`  gives to the steps inside it: {{${key}.item}} (this item of the list. If the items have parts, then such as {{${key}.item.url}}), {{${key}.number}} (1 for the first one), {{${key}.count}}`]
  }
  // What is new comes first, because the AI often takes the first thing that could fit.
  const first = 'tells' in part ? (part.tells ?? []) : []
  const sample = isGroup(part.sample) ? { ...Object.fromEntries(first.map((name) => [name, (part.sample as JsonObject)[name]!])), ...part.sample } : part.sample
  const list = pathsOf(sample, key, 0)
  return list.length === 0 ? [] : [`  gives: ${list.join(', ')}`]
}

function pathsOf(value: Json, path: string, depth: number): string[] {
  if (Array.isArray(value)) return [`{{${path}}} (a list)`]
  if (!isGroup(value)) return [`{{${path}}} (such as ${JSON.stringify(typeof value === 'string' ? value.slice(0, 60) : value)})`]
  const parts = Object.entries(value).flatMap(([name, inner]) => pathsOf(inner, `${path}.${name}`, depth + 1))
  // What an app sends, or the columns of a sheet, have other names for each person.
  return depth === 1 && parts.length > 0 ? [`${parts.join(', ')} (these last names are only examples, so use the names from the wish)`] : parts
}

/** Only a person can choose these, or Lintel fills them in by itself. */
function isAsked({ type, live, options }: Field): boolean {
  if (type === 'id' || type === 'timeZone' || type === 'workflow' || type === 'secret') return false
  if (type === 'handOver') return live === true
  return type !== 'dropdown' || options !== undefined
}

function schemaOf(fields: Field[], names: JsonObject): { properties: JsonObject; required: string[] } {
  const asked = fields.filter(isAsked)
  return {
    properties: Object.fromEntries(asked.map((field) => [field.key, schemaOfOne(field, names)])),
    required: asked.filter((field) => field.required && !field.showIf).map(({ key }) => key),
  }
}

function schemaOfOne(field: Field, names: JsonObject): JsonObject {
  if (field.type === 'yesNo') return { type: 'boolean' }
  if (field.type === 'dropdown') return { type: 'string', enum: field.options!.map(({ value }) => value) }
  if (field.type === 'handOver') return { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } }, required: ['name', 'value'] } }
  if (field.type === 'list') return { type: 'array', items: { type: 'object', ...schemaOf(field.fields ?? [], names) } }
  return { type: 'string' }
}

/** An empty answer that fits a schema. The AI keeps to the form much better if it sees it. */
function patternOf(schema: JsonObject): Json {
  if (schema['type'] === 'object') return Object.fromEntries(Object.entries(schema['properties'] as JsonObject).map(([key, inner]) => [key, patternOf(inner as JsonObject)]))
  return schema['type'] === 'array' ? [patternOf(schema['items'] as JsonObject)] : schema['type'] === 'boolean' ? false : '...'
}

export function isGroup(value: Json | undefined): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
