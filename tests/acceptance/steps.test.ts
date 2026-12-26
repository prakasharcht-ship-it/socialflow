import { beforeEach, describe, expect, it } from 'vitest'
import { number, readDate } from '#connector-kit'
import { checkSaved, testStep } from '#engine'
import type { Json, JsonObject } from '#shared'
import formatter from '../../connectors/formatter/index.ts'
import { World } from '../helpers.ts'

let world: World
beforeEach(async () => {
  world = await World.create()
})

/** Does one step the way the engine does it. */
async function format(action: string, input: JsonObject): Promise<any> {
  const steps = [{ key: 'step1', connector: 'formatter', action, input }]
  const id = await world.workflow(steps, { on: false })
  const done = await testStep(world.deps, 'owner', id, { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps }, 'step1', null)
  if (done!.result !== 'worked') throw new Error((done as { message: string }).message)
  return done!.output
}
const problems = (action: string, input: JsonObject) => {
  const { fields, problems } = formatter.actions[action]!
  return [...checkSaved(fields, input), ...problems!(input)]
}
const text = async (how: string, value: string, more: JsonObject = {}) => (await format('text', { text: value, how, ...more })).text

describe('Formatter: texts', () => {
  it('cuts between two words, and never over the limit', async () => {
    expect(await text('cut', 'The new library opens on Monday', { most: 15 })).toBe('The new…')
    expect(await text('cut', 'The new library opens on Monday', { most: 16 })).toBe('The new library…')
    expect(await text('cut', 'Short', { most: 5 })).toBe('Short')
    expect(await text('cut', 'https://example.com/a-very-long-link', { most: 10 })).toBe('https://e…')
    expect(await text('cut', '👍👍👍👍', { most: 3 })).toBe('👍👍…')
    expect(await text('cut', 'x'.repeat(250))).toHaveLength(200)
  })

  it('tidies up, and takes out hashtags and links', async () => {
    expect(await text('tidy', '  a   b \n\n\n\n c\t')).toBe('a b\n\nc')
    expect(await text('noTags', 'New #library in #Chennai, see issue C#5\n#light #space')).toBe('New in, see issue C#5')
    expect(await text('noLinks', 'Look: https://example.com/x?y=1 now')).toBe('Look: now')
  })

  it('replaces exactly what you typed, also signs with a special meaning', async () => {
    expect(await text('replace', 'a.b.c', { find: '.', with: '$&' })).toBe('a$&b$&c')
    expect(await text('replace', 'one two', { find: ' ', with: '' })).toBe('onetwo')
    expect(problems('text', { how: 'replace', text: 'x' })).toEqual(['“Find” is empty.'])
  })

  it('changes capital letters and empty texts', async () => {
    expect(await text('sentence', 'élan vital')).toBe('Élan vital')
    expect(await text('title', "the architect's own house")).toBe("The Architect's Own House")
    expect(await text('upper', 'a')).toBe('A')
    expect(await text('lower', 'A')).toBe('a')
    expect(await text('instead', ' ', { instead: 'No caption' })).toBe('No caption')
    expect(await text('instead', 'x', { instead: 'No caption' })).toBe('x')
  })

  it('makes plain text of web page code', async () => {
    expect(await text('plain', '<p>Tom &amp; Asha&#8217;s <b>house</b></p><script>alert(1)</script><p>1 &lt; 2&nbsp;&unknown;</p>')).toBe('Tom & Asha’s house\n1 < 2 &unknown;')
  })

  it.each<[string, JsonObject, string[]]>([
    ['hashtags', {}, ['#library', '#light_1']],
    ['mentions', {}, ['@asha.k', '@tom']],
    ['links', {}, ['https://example.com/a_(b']],
    ['emails', {}, ['me@example.co.in']],
    ['numbers', {}, ['12000', '-3.5']],
    ['before', { sign: '—' }, ['One #library by @asha.k']],
    ['after', { sign: 'https://' }, []],
    ['pieces', { sign: ' ' }, ['a', 'b']],
    ['lines', {}, ['a', 'b']],
  ])('finds %s', async (what, more, expected) => {
    const material: Record<string, string> = {
      links: 'See https://example.com/a_(b), please.',
      emails: 'Mail me@example.co.in.',
      numbers: 'It cost 12,000 at -3.5 degrees in room A4',
      pieces: ' a  b ',
      lines: 'a\n\n b',
      after: 'nothing here',
    }
    const all = await format('takeApart', { text: material[what] ?? 'One #library by @asha.k — and (@tom). #light_1', what, ...more })
    expect(all).toEqual({ all: expected, first: expected[0] ?? '', last: expected.at(-1) ?? '', count: expected.length })
  })
})

describe('Formatter: numbers', () => {
  it.each<[JsonObject, number, string]>([
    [{ number: '0.1', how: 'add', second: '0.2' }, 0.3, '0.3'],
    [{ number: '1,234,567.5', how: 'same', look: 'commas' }, 1234567.5, '1,234,567.5'],
    [{ number: '12,34,567.5', how: 'same', look: 'indian' }, 1234567.5, '12,34,567.5'],
    [{ number: 1234567.5, how: 'same', look: 'dots' }, 1234567.5, '1.234.567,5'],
    [{ number: '10', how: 'divide', second: 4, decimals: 0 }, 3, '3'],
    [{ number: 20, how: 'rest', second: 10 }, 0, '0'],
    [{ number: 200, how: 'percent', second: 15 }, 30, '30'],
    [{ number: -0.001, how: 'same' }, 0, '0'],
  ])('%o', async (input, value, written) => {
    expect(await format('number', input)).toEqual({ number: value, text: written })
  })

  it('says what is wrong instead of counting with nonsense', async () => {
    await expect(format('number', { number: 1, how: 'divide', second: 0 })).rejects.toThrow('divided by 0')
    await expect(format('number', { number: '3,5', how: 'same' })).rejects.toThrow('“3,5” is not a number.')
    expect(problems('number', { number: 'many', how: 'add', second: '{{step1.x}}' })).toEqual(['“many” is not a number.'])
    expect(problems('number', { number: '', how: 'same' })).toEqual(['“Number” is empty.'])
  })

  it.each([['1.234,5'], ['3,5'], ['1,23,4'], ['12a'], [''], [' '], ['--1'], ['Infinity']])('%s is not a number', (value) => {
    expect(number({ value }, 'value')).toBeNull()
  })
})

describe('Formatter: dates', () => {
  const date = (input: JsonObject) => format('date', { timeZone: 'Asia/Kolkata', ...input })

  it('writes a date in many ways', async () => {
    const at = '2027-01-31T20:00:00Z'
    expect(await date({ date: at, look: 'full', withTime: true })).toMatchObject({ text: 'Monday, 1 February 2027, 01:30', date: '2027-02-01', time: '01:30', weekday: 'Monday' })
    for (const [look, written] of Object.entries({ long: '1 February 2027', short: '1 Feb 2027', dayMonth: '1 February', month: 'February 2027', dayFirst: '01/02/2027', monthFirst: '02/01/2027', computer: '2027-02-01' })) {
      expect(await date({ date: at, look })).toMatchObject({ text: written })
    }
  })

  it('counts on the calendar', async () => {
    expect(await date({ date: '31 January 2027', add: 1, unit: 'months' })).toMatchObject({ date: '2027-02-28', time: '00:00' })
    expect(await date({ date: '2028-02-29', add: 1, unit: 'years' })).toMatchObject({ date: '2029-02-28' })
    expect(await date({ date: '2027-01-01', add: -2, unit: 'weeks' })).toMatchObject({ date: '2026-12-18' })
    // The clocks change in Berlin on 28 March. Nine o'clock stays nine o'clock.
    expect(await format('date', { date: '2027-03-27T09:00', add: 1, unit: 'days', timeZone: 'Europe/Berlin' })).toMatchObject({ time: '09:00', at: '2027-03-28T07:00:00.000Z' })
    expect(await format('date', { date: '2027-03-27T09:00', add: 24, unit: 'hours', timeZone: 'Europe/Berlin' })).toMatchObject({ time: '10:00' })
  })

  it('means now when it is left empty, but not when the inserted data is empty', async () => {
    expect(await date({ date: '' })).toMatchObject({ date: '2027-01-10', time: '09:30' })
    await expect(date({ date: '{{trigger.body.nothing}}' })).rejects.toThrow('There was no date')
    expect(problems('date', { date: '10/01/2027', timeZone: 'Asia/Kolkata' })).toEqual([expect.stringContaining('not a clear date')])
  })

  it.each([
    ['2027-01-10', '2027-01-09T18:30:00.000Z'],
    ['2027-01-10 09:30', '2027-01-10T04:00:00.000Z'],
    ['2027-01-10T09:30:15.123Z', '2027-01-10T09:30:15.000Z'],
    ['2027-01-10T09:30:00-0500', '2027-01-10T14:30:00.000Z'],
    ['Sun, 10 Jan 2027 09:30:00 GMT', '2027-01-10T09:30:00.000Z'],
    ['10th January 2027', '2027-01-09T18:30:00.000Z'],
    ['January 10, 2027 at 9', null],
    ['January 10, 2027 9:30 pm', '2027-01-10T16:00:00.000Z'],
    ['Sunday 10 January 2027', '2027-01-09T18:30:00.000Z'],
    ['1799553600', '2027-01-10T04:00:00.000Z'],
    ['10/01/2027', null], ['31 February 2027', null], ['2027-13-01', null], ['2027-01-10 25:00', null], ['soon', null], ['', null],
  ])('reads “%s”', (given, expected) => {
    const found = readDate(given, 'Asia/Kolkata')
    expect(found && new Date(found.at).toISOString()).toBe(expected)
  })
})

describe('Formatter: lists', () => {
  it.each<[JsonObject, Json[], string]>([
    [{ list: 'b10\nB9\n\na', how: 'sort' }, ['a', 'B9', 'b10'], 'a, B9, b10'],
    [{ list: 'a\nb\nc', how: 'sortDown', between: 'line' }, ['c', 'b', 'a'], 'c\nb\na'],
    [{ list: 'a\nb\na', how: 'once', between: 'other', sign: ' + ' }, ['a', 'b'], 'a + b'],
    [{ list: 'a\nb\nc\nd', how: 'last', count: 2, between: 'space' }, ['c', 'd'], 'c d'],
    [{ list: 'a\nb', how: 'turn' }, ['b', 'a'], 'b, a'],
  ])('%o', async (input, list, joined) => {
    expect(await format('list', input)).toEqual({ list, text: joined, count: list.length, first: list[0], last: list.at(-1) })
  })

  it('takes one part of each item, and an empty list is no problem', async () => {
    const steps = [{ key: 'step1', connector: 'formatter', action: 'list', input: { list: '{{trigger.body.pictures}}', part: 'url', how: 'first', count: 1 } }]
    const id = await world.workflow(steps)
    const run = await world.start(id, { body: { pictures: [{ alt: 'no address' }, { url: 'one' }, { url: 'two' }] } })
    const empty = await world.start(id, { body: { pictures: [] } })
    await world.work()
    expect((await world.run(run)).steps[0]!.output).toMatchObject({ list: ['one'], text: 'one' })
    expect((await world.run(empty)).steps[0]!.output).toEqual({ list: [], text: '', count: 0, first: '', last: '' })
  })
})
