import { StepError, text } from '#connector-kit'
import type { JsonObject } from '#shared'

/** What YouTube takes, whether a video comes directly or through Buffer. */
export const MOST_ON_YOUTUBE = { title: 100, description: 5000 }

export const CATEGORIES = [
  { value: '22', label: 'People and blogs' },
  { value: '26', label: 'How-to and style' },
  { value: '27', label: 'Education' },
  { value: '28', label: 'Science and technology' },
  { value: '19', label: 'Travel and events' },
  { value: '24', label: 'Entertainment' },
  { value: '1', label: 'Film and animation' },
  { value: '10', label: 'Music' },
  { value: '17', label: 'Sports' },
  { value: '15', label: 'Pets and animals' },
  { value: '20', label: 'Gaming' },
  { value: '2', label: 'Cars and vehicles' },
  { value: '23', label: 'Comedy' },
  { value: '25', label: 'News and politics' },
  { value: '29', label: 'Nonprofits' },
]

/** YouTube refuses the signs < and >. A title that is too long ends after a word. */
export function readTexts(input: JsonObject): { title: string; description: string } {
  const plain = (key: string) => text(input, key).replace(/[<>]/g, '').trim()
  const given = plain('title').replace(/\s+/g, ' ')
  const all = plain('text')
  const [first = '', ...rest] = all.split('\n')
  const whole = given === '' ? first.trim() : given
  const title = whole.length <= MOST_ON_YOUTUBE.title ? whole : `${whole.slice(0, MOST_ON_YOUTUBE.title).replace(/\s*\S*$/, '') || whole.slice(0, MOST_ON_YOUTUBE.title - 1)}…`
  // Nobody wants to read the same line twice.
  const description = given === '' && title === whole ? rest.join('\n').trim() : all
  if (description.length > MOST_ON_YOUTUBE.description) throw new StepError('badData', `The description has ${description.length} characters. YouTube takes at most ${MOST_ON_YOUTUBE.description}.`)
  return { title, description }
}
