import { defineConnector, text } from '#connector-kit'
import type { JsonObject } from '#shared'
import { localTime, nextTime, type Rule } from './times.ts'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export default defineConnector({
  key: 'schedule',
  name: 'Schedule',
  icon: '◷',
  version: '1.0.0',
  description: 'Starts at a time that you choose, again and again.',
  triggers: {
    time: {
      name: 'At a set time',
      description: 'Starts by itself every hour, day, week or month.',
      kind: 'clock',
      fields: [
        {
          key: 'often',
          label: 'How often',
          type: 'dropdown',
          required: true,
          default: 'day',
          options: [
            { value: 'hour', label: 'Every hour' },
            { value: 'day', label: 'Every day' },
            { value: 'weekdays', label: 'Monday to Friday' },
            { value: 'week', label: 'Every week' },
            { value: 'month', label: 'Every month' },
          ],
        },
        {
          key: 'weekday',
          label: 'On which day',
          type: 'dropdown',
          required: true,
          default: '1',
          showIf: { field: 'often', is: ['week'] },
          options: [1, 2, 3, 4, 5, 6, 0].map((day) => ({ value: String(day), label: WEEKDAYS[day]! })),
        },
        {
          key: 'monthDay',
          label: 'On which day of the month',
          type: 'number',
          required: true,
          default: 1,
          showIf: { field: 'often', is: ['month'] },
          help: 'From 1 to 31. A shorter month uses its last day.',
        },
        { key: 'minute', label: 'Minutes past the hour', type: 'number', required: true, default: 0, showIf: { field: 'often', is: ['hour'] }, help: 'From 0 to 59.' },
        { key: 'time', label: 'At what time', type: 'time', required: true, default: '09:00', showIf: { field: 'often', is: ['day', 'weekdays', 'week', 'month'] } },
        { key: 'timeZone', label: 'Time zone', type: 'timeZone', required: true },
      ],
      sample: { date: '2027-01-10', time: '09:00', weekday: 'Sunday', timeZone: 'Asia/Kolkata', at: '2027-01-10T03:30:00.000Z' },
      problems: (input) => {
        const often = text(input, 'often') || 'day'
        const problems: string[] = []
        if (often === 'hour' && !isWhole(input['minute'] ?? 0, 0, 59)) problems.push('“Minutes past the hour” has to be a whole number from 0 to 59.')
        if (often === 'month' && !isWhole(input['monthDay'] ?? 1, 1, 31)) problems.push('“On which day of the month” has to be a whole number from 1 to 31.')
        if (often !== 'hour' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(text(input, 'time') || '09:00')) problems.push('“At what time” has to look like 09:00.')
        if (text(input, 'timeZone') !== '' && !isTimeZone(text(input, 'timeZone'))) problems.push('Choose a time zone from the list.')
        return problems
      },
      next: (input, after) => nextTime(rule(input), after),
      data: (input, at) => {
        const timeZone = text(input, 'timeZone')
        const local = localTime(at, timeZone)
        const two = (n: number) => String(n).padStart(2, '0')
        return {
          date: `${local.year}-${two(local.month)}-${two(local.day)}`,
          time: `${two(local.hour)}:${two(local.minute)}`,
          weekday: WEEKDAYS[new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay()]!,
          timeZone,
          at: new Date(at).toISOString(),
        }
      },
    },
  },
  actions: {},
})

function rule(input: JsonObject): Rule {
  const [hour = 9, minute = 0] = text(input, 'time').split(':').map(Number)
  const often = text(input, 'often') as Rule['often']
  return {
    often,
    hour,
    minute: often === 'hour' ? Number(input['minute']) : minute,
    weekday: Number(input['weekday']),
    monthDay: Number(input['monthDay']),
    timeZone: text(input, 'timeZone'),
  }
}

function isWhole(value: unknown, from: number, to: number): boolean {
  const number = typeof value === 'string' && value.trim() === '' ? NaN : Number(value)
  return Number.isInteger(number) && number >= from && number <= to
}

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}
