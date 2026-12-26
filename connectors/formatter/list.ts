import { text, type Action } from '#connector-kit'
import { lookUp, type Json } from '#shared'
import { choose, readLimit } from './choose.ts'

const NEEDS_COUNT = ['first', 'last']

const ways: Record<string, { label: string; change: (items: Json[], count: number) => Json[] }> = {
  all: { label: 'Keep all items', change: (items) => items },
  first: { label: 'Keep only the first items', change: (items, count) => items.slice(0, count) },
  last: { label: 'Keep only the last items', change: (items, count) => items.slice(-count) },
  once: { label: 'Keep each item only once', change: (items) => [...new Map(items.map((item) => [JSON.stringify(item), item])).values()] },
  sort: { label: 'Sort them from A to Z, or from small to large', change: (items) => items.toSorted(compare) },
  sortDown: { label: 'Sort them from Z to A, or from large to small', change: (items) => items.toSorted((a, b) => compare(b, a)) },
  turn: { label: 'Turn the order around', change: (items) => items.toReversed() },
}

const between: Record<string, { label: string; sign: string }> = {
  comma: { label: 'A comma', sign: ', ' },
  line: { label: 'A new line', sign: '\n' },
  space: { label: 'A space', sign: ' ' },
  other: { label: 'Something else', sign: '' },
}

export const changeList: Action = {
  name: 'Work with a list',
  description: 'Sorts or shortens a list, takes one part of each item, or makes one text of it.',
  fields: [
    { key: 'list', label: 'List', type: 'longText', mayTurnOutEmpty: true, placeholder: 'Pick a list from an earlier step', help: 'Or type a list yourself, with one item in each line.' },
    { key: 'part', label: 'Take only this part of each item', type: 'text', typed: true, placeholder: 'url', help: 'For items with several parts, such as pictures with a “url” and an “alt”. Leave it empty to keep the whole item.' },
    { key: 'how', label: 'What to do', type: 'dropdown', required: true, default: 'all', options: choose(ways) },
    { key: 'count', label: 'How many', type: 'number', required: true, default: 3, showIf: { field: 'how', is: NEEDS_COUNT } },
    { key: 'between', label: 'In the text, put between the items', type: 'dropdown', required: true, default: 'comma', options: choose(between) },
    { key: 'sign', label: 'Put this between them', type: 'text', showIf: { field: 'between', is: ['other'] } },
  ],
  sample: { list: ['light', 'space'], text: 'light, space', count: 2, first: 'light', last: 'space' },
  local: true,
  repeat: () => 'safe',
  really: () => null,
  problems: (input) => (NEEDS_COUNT.includes(String(input['how'])) ? readLimit(input, 'count', 'How many', 3).problems : []),
  run: async (input) => {
    const part = text(input, 'part').trim()
    const items = readItems(input['list'] ?? null)
    const parts = part === '' ? items : items.map((item) => lookUp(item, part) ?? null).filter((value) => value !== null)
    const list = ways[text(input, 'how')]!.change(parts, readLimit(input, 'count', 'How many', 3).value)
    const chosen = text(input, 'between')
    const sign = chosen === 'other' ? text(input, 'sign') : between[chosen]!.sign
    return { do: 'next', output: { list, text: list.map(inWords).join(sign), count: list.length, first: list[0] ?? '', last: list.at(-1) ?? '' } }
  },
}

function readItems(value: Json): Json[] {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return value === null ? [] : [value]
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

function compare(a: Json, b: Json): number {
  return inWords(a).localeCompare(inWords(b), 'en', { numeric: true, sensitivity: 'base' })
}

function inWords(value: Json): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}
