import { answerToError, readAnswer, StepError, text, type CheckTrigger, type Item } from '#connector-kit'
import { lookUp, type Json } from '#shared'

const LONGEST_LIST = 1000

/** Works for any app that can give its newest items as a JSON list. */
export const newItems: CheckTrigger = {
  name: 'When a web list has a new item',
  description: 'Reads the list every few minutes and starts one run for each new item.',
  kind: 'check',
  connection: 'optional',
  fields: [
    { key: 'url', label: 'Web address of the list', type: 'url', required: true, placeholder: 'https://', help: 'An address that answers with a list in JSON, newest items included.' },
    { key: 'listAt', label: 'Where the list is', type: 'text', placeholder: 'data.posts', help: 'Leave it empty if the whole answer is the list. If you do not know, press “Look now” and Lintel tells you.' },
    { key: 'idAt', label: 'Which part is the ID', type: 'text', default: 'id', help: 'The part that is different for every item and never changes. Lintel uses it to know what it has seen before.' },
    {
      key: 'startOn',
      label: 'Start a run when an item',
      type: 'dropdown',
      required: true,
      default: 'new',
      options: [
        { value: 'new', label: 'is new' },
        { value: 'changed', label: 'is new, or was changed' },
      ],
    },
    { key: 'changedAt', label: 'Which part shows the time of the change', type: 'text', required: true, showIf: { field: 'startOn', is: ['changed'] }, placeholder: 'updated_at' },
    {
      key: 'order',
      label: 'Order of the list',
      type: 'dropdown',
      required: true,
      default: 'newest',
      options: [
        { value: 'newest', label: 'Newest first' },
        { value: 'oldest', label: 'Oldest first' },
      ],
    },
  ],
  sample: { id: 123, item: { id: 123, title: 'A new post' } },
  tells: ['item'],
  look: async (input, request) => {
    const response = await request(text(input, 'url').trim())
    const answer = readAnswer(response.text, response.cutShort)
    if (response.status < 200 || response.status >= 300) throw answerToError(response.status, answer, response.headers)
    if (response.cutShort) {
      throw new StepError('badData', 'The answer is longer than 256 KB. Ask the app for fewer items. Many apps let you add something like ?limit=20 to the address.')
    }
    const list = findList(answer, text(input, 'listAt').trim())
    const items = list.map((item, i): Item => {
      const id = item !== null && typeof item === 'object' ? part(item, text(input, 'idAt'), i) : item
      const key = text(input, 'startOn') === 'changed' ? `${keyOf(id)}@${keyOf(part(item, text(input, 'changedAt'), i))}` : keyOf(id)
      return { key, data: { id, item } }
    })
    return text(input, 'order') === 'oldest' ? items : items.reverse()
  },
}

function findList(answer: Json, path: string): Json[] {
  const found = path === '' ? answer : lookUp(answer, path)
  if (Array.isArray(found)) {
    if (found.length > LONGEST_LIST) throw new StepError('badData', `The list has ${found.length} items. Lintel reads at most ${LONGEST_LIST}, so ask the app for fewer.`)
    return found
  }
  if (typeof answer === 'string') throw new StepError('badData', 'The answer is not JSON. It may be a normal web page. Look in the documentation of the app for its API address.')
  const lists = findPathsOfLists(answer)
  const hint = lists.length === 0 ? 'There is no list anywhere in the answer.' : `There is a list at: ${lists.slice(0, 5).join(', ')}.`
  throw new StepError('badData', `${path === '' ? 'The answer itself is not a list' : `There is no list at “${path}”`}. ${hint}`)
}

function findPathsOfLists(value: Json, path = '', depth = 0): string[] {
  if (Array.isArray(value)) return [path]
  if (value === null || typeof value !== 'object' || depth > 3) return []
  return Object.entries(value).flatMap(([key, inner]) => findPathsOfLists(inner, path === '' ? key : `${path}.${key}`, depth + 1))
}

function part(item: Json, path: string, index: number): Json {
  const found = path.trim() === '' ? undefined : lookUp(item, path.trim())
  if (found !== undefined && found !== null && found !== '') return found
  const names = item !== null && typeof item === 'object' ? ` It has these parts: ${Object.keys(item).slice(0, 12).join(', ')}.` : ''
  throw new StepError('badData', `Item ${index + 1} of the list has nothing at “${path}”.${names}`)
}

function keyOf(value: Json): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}
