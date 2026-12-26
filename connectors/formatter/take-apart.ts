import { StepError, text, type Action } from '#connector-kit'
import type { JsonObject } from '#shared'
import { choose } from './choose.ts'

const NEEDS_SIGN = ['pieces', 'before', 'after']

const ways: Record<string, { label: string; find: (value: string, input: JsonObject) => string[] }> = {
  hashtags: { label: 'The hashtags', find: (value) => [...value.matchAll(/(?:^|[\s(])(#[\p{L}\p{N}_]+)/gu)].map((match) => match[1]!) },
  mentions: { label: 'The people that are mentioned with @', find: (value) => [...value.matchAll(/(?:^|[\s(])(@[A-Za-z0-9_](?:[A-Za-z0-9_.]*[A-Za-z0-9_])?)/g)].map((match) => match[1]!) },
  links: { label: 'The links', find: (value) => [...value.matchAll(/https?:\/\/[^\s<>"]+/gi)].map((match) => match[0].replace(/[).,;:!?'’]+$/, '')) },
  emails: { label: 'The email addresses', find: (value) => [...value.matchAll(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}/g)].map((match) => match[0]) },
  numbers: { label: 'The numbers', find: (value) => [...value.matchAll(/(?<![\p{L}\d.])-?\d+(?:,\d{2,3})*(?:\.\d+)?(?![\p{L}\d])/gu)].map((match) => match[0].replaceAll(',', '')) },
  lines: { label: 'The lines', find: (value) => value.split('\n') },
  pieces: { label: 'The pieces between a sign', find: (value, input) => value.split(text(input, 'sign')) },
  before: { label: 'What comes before a sign', find: (value, input) => [value.split(text(input, 'sign'))[0]!] },
  after: { label: 'What comes after a sign', find: (value, input) => (value.includes(text(input, 'sign')) ? [value.slice(value.indexOf(text(input, 'sign')) + text(input, 'sign').length)] : []) },
}

export const takeApart: Action = {
  name: 'Take a text apart',
  description: 'Finds the hashtags, links, lines or other pieces of a text.',
  fields: [
    { key: 'text', label: 'Text', type: 'longText', mayTurnOutEmpty: true },
    { key: 'what', label: 'What to look for', type: 'dropdown', required: true, default: 'hashtags', options: choose(ways) },
    { key: 'sign', label: 'The sign', type: 'text', mayTurnOutEmpty: true, showIf: { field: 'what', is: NEEDS_SIGN }, placeholder: ',', help: 'It can also be a word. If it comes more than once, the first one counts for “before” and “after”.' },
  ],
  sample: { all: ['#architecture', '#light'], first: '#architecture', last: '#light', count: 2 },
  local: true,
  repeat: () => 'safe',
  really: () => null,
  run: async (input) => {
    if (NEEDS_SIGN.includes(text(input, 'what')) && text(input, 'sign') === '') throw new StepError('badData', '“The sign” is empty.')
    const all = ways[text(input, 'what')]!
      .find(text(input, 'text'), input)
      .map((piece) => piece.trim())
      .filter((piece) => piece !== '')
    return { do: 'next', output: { all, first: all[0] ?? '', last: all.at(-1) ?? '', count: all.length } }
  },
}
