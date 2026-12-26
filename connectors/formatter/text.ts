import { number, StepError, text, type Action } from '#connector-kit'
import type { JsonObject } from '#shared'
import { choose, readLimit } from './choose.ts'

// The space before it goes too when a comma or a full stop follows.
const HASHTAG = /\s#[\p{L}\p{N}_]+(?=[,.;:!?])|(^|[\s(])#[\p{L}\p{N}_]+/gu
const LINK = /https?:\/\/[^\s<>"]+/gi
const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

const ways: Record<string, { label: string; change: (value: string, input: JsonObject) => string }> = {
  cut: { label: 'Cut it to a length', change: cut },
  tidy: { label: 'Take out extra spaces and empty lines', change: tidy },
  noTags: { label: 'Take out the hashtags', change: (value) => tidy(value.replace(HASHTAG, (_, before = '') => before)) },
  noLinks: { label: 'Take out the links', change: (value) => tidy(value.replace(LINK, '')) },
  replace: { label: 'Replace a word or a sign', change: replace },
  instead: { label: 'Use something else if it is empty', change: (value, input) => (value.trim() === '' ? text(input, 'instead') : value) },
  sentence: { label: 'Start with a capital letter', change: (value) => value.replace(/\p{L}/u, (letter) => letter.toUpperCase()) },
  title: { label: 'Start Each Word With A Capital Letter', change: (value) => value.replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase()) },
  upper: { label: 'ALL CAPITAL LETTERS', change: (value) => value.toUpperCase() },
  lower: { label: 'all small letters', change: (value) => value.toLowerCase() },
  plain: { label: 'Web page code to plain text', change: toPlain },
}

export const changeText: Action = {
  name: 'Change a text',
  description: 'Cuts it, tidies it up, or replaces something in it.',
  fields: [
    { key: 'text', label: 'Text', type: 'longText', mayTurnOutEmpty: true },
    { key: 'how', label: 'What to do', type: 'dropdown', required: true, default: 'cut', options: choose(ways) },
    { key: 'most', label: 'Most characters', type: 'number', required: true, default: 200, showIf: { field: 'how', is: ['cut'] }, help: 'It is cut between two words. The dots at the end count too.' },
    { key: 'find', label: 'Find', type: 'text', mayTurnOutEmpty: true, showIf: { field: 'how', is: ['replace'] }, help: 'Capital and small letters have to be the same.' },
    { key: 'with', label: 'Put this in its place', type: 'text', showIf: { field: 'how', is: ['replace'] }, help: 'Leave it empty to take the word out.' },
    { key: 'instead', label: 'Use this if it is empty', type: 'text', required: true, showIf: { field: 'how', is: ['instead'] } },
  ],
  sample: { text: 'The changed text', length: 16 },
  local: true,
  repeat: () => 'safe',
  really: () => null,
  problems: (input) => ((input['how'] ?? 'cut') === 'cut' ? readLimit(input, 'most', 'Most characters', 200).problems : []),
  run: async (input) => {
    const changed = ways[text(input, 'how')]!.change(text(input, 'text'), input)
    return { do: 'next', output: { text: changed, length: [...changed].length } }
  },
}

/** Counts a picture such as 👍 as one, and never leaves half of it behind. */
function cut(value: string, input: JsonObject): string {
  const most = number(input, 'most')
  if (most === null || !Number.isInteger(most) || most < 1) throw new StepError('badData', '“Most characters” has to be a whole number that is more than 0.')
  const trimmed = value.trim()
  const signs = [...trimmed]
  if (signs.length <= most) return trimmed
  const kept = signs.slice(0, most - 1).join('')
  const nextIsSpace = /\s/.test(signs[most - 1]!)
  const lastSpace = kept.search(/\s\S*$/)
  // One very long word, such as a link, has to be cut in the middle.
  const whole = nextIsSpace || lastSpace <= 0 ? kept : kept.slice(0, lastSpace)
  return `${whole.trimEnd()}…`
}

function replace(value: string, input: JsonObject): string {
  if (text(input, 'find') === '') throw new StepError('badData', '“Find” is empty.')
  return value.replaceAll(text(input, 'find'), () => text(input, 'with'))
}

function tidy(value: string): string {
  return value
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function toPlain(value: string): string {
  const words = value
    .replace(/<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (sign, decimal?: string, hex?: string, name?: string) => {
      const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : null
      if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
      return SIGNS[name!.toLowerCase()] ?? sign
    })
  return tidy(words)
}
