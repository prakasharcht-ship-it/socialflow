import { defineConnector, hasData, isTimeZone, nextTime, number, readDate, localTime, momentOf, spokenTime, StepError, text, WEEKDAYS } from '#connector-kit'
import type { Field, JsonObject } from '#shared'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const UNITS: Record<string, number> = { minutes: MINUTE, hours: 60 * MINUTE, days: DAY, weeks: 7 * DAY }
const LONGEST = 366 * DAY
const TOO_LONG = 'A delay can be one year at most.'

const timeZone: Field = { key: 'timeZone', label: 'Time zone', type: 'timeZone', required: true }

export default defineConnector({
  key: 'delay',
  name: 'Delay',
  icon: '⧗',
  version: '1.0.0',
  description: 'Waits before the next step.',
  triggers: {},
  actions: {
    for: {
      name: 'Wait for some time',
      description: 'The run goes on after this time. Until then it uses nothing, and you can switch the workflow off or change it without losing the run.',
      fields: [
        { key: 'amount', label: 'How long', type: 'number', required: true, default: 1 },
        { key: 'unit', label: 'Counted in', type: 'dropdown', required: true, default: 'days', options: Object.keys(UNITS).map((unit) => ({ value: unit, label: unit[0]!.toUpperCase() + unit.slice(1) })) },
      ],
      sample: { until: '2027-01-12T03:30:00.000Z' },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => {
        if (hasData(input['amount']) || input['amount'] === '' || input['amount'] === null) return []
        const time = duration(input)
        if (time === null) return ['“How long” has to be a number that is more than 0.']
        return time > LONGEST ? [TOO_LONG] : []
      },
      run: async (input, { now }) => {
        const time = duration(input)
        if (time === null) throw new StepError('badData', '“How long” has to be a number that is more than 0.')
        return until(now + time, now, { until: new Date(now + time).toISOString() })
      },
    },
    untilDate: {
      name: 'Wait until a date',
      description: 'The run goes on at this moment. If it has already passed, the run goes on at once.',
      fields: [
        { key: 'date', label: 'Date', type: 'text', required: true, placeholder: '2027-01-31', help: 'Pick it from an earlier step, or type it like 2027-01-31 or 31 January 2027.' },
        { key: 'time', label: 'At what time', type: 'time', required: true, default: '09:00', help: 'Only counts if the date comes without a time.' },
        timeZone,
      ],
      sample: { date: '2027-01-31', time: '09:00', weekday: 'Sunday', timeZone: 'Asia/Kolkata', at: '2027-01-31T03:30:00.000Z' },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => {
        const problems = checkClock(input)
        const zone = isTimeZone(text(input, 'timeZone')) ? text(input, 'timeZone') : 'UTC'
        if (text(input, 'date') !== '' && !hasData(input['date']) && readDate(text(input, 'date'), zone) === null) problems.push(notClear(text(input, 'date')))
        return problems
      },
      run: async (input, { now }) => {
        const zone = text(input, 'timeZone')
        const found = readDate(text(input, 'date'), zone)
        if (found === null) throw new StepError('badData', notClear(text(input, 'date')))
        const at = found.hasTime ? found.at : momentOf({ ...localTime(found.at, zone), ...clock(input) }, zone)
        return until(at, now, spokenTime(at, zone))
      },
    },
    untilNext: {
      name: 'Wait until the next time of day',
      description: 'For example until 9 in the morning, or until Monday at 9. If it is exactly that time now, the run waits for the next one.',
      fields: [
        {
          key: 'day',
          label: 'On which day',
          type: 'dropdown',
          required: true,
          default: 'day',
          options: [{ value: 'day', label: 'Any day' }, { value: 'weekdays', label: 'Monday to Friday' }, ...[1, 2, 3, 4, 5, 6, 0].map((day) => ({ value: String(day), label: WEEKDAYS[day]! }))],
        },
        { key: 'time', label: 'At what time', type: 'time', required: true, default: '09:00' },
        timeZone,
      ],
      sample: { date: '2027-01-11', time: '09:00', weekday: 'Monday', timeZone: 'Asia/Kolkata', at: '2027-01-11T03:30:00.000Z' },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: checkClock,
      run: async (input, { now }) => {
        const day = text(input, 'day')
        const zone = text(input, 'timeZone')
        const often = day === 'day' || day === 'weekdays' ? day : 'week'
        const at = nextTime({ often, ...clock(input), weekday: Number(day), monthDay: 1, timeZone: zone }, now)
        return until(at, now, spokenTime(at, zone))
      },
    },
  },
})

function duration(input: JsonObject): number | null {
  const amount = number(input, 'amount')
  return amount !== null && amount > 0 ? Math.round(amount * (UNITS[text(input, 'unit') || 'days'] ?? DAY)) : null
}

function until(at: number, now: number, output: JsonObject) {
  if (at - now > LONGEST) throw new StepError('badData', TOO_LONG)
  return { do: 'sleep' as const, until: at, output }
}

function clock(input: JsonObject): { hour: number; minute: number } {
  const [hour = 9, minute = 0] = (text(input, 'time') || '09:00').split(':').map(Number)
  return { hour, minute }
}

function checkClock(input: JsonObject): string[] {
  return [
    ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(text(input, 'time') || '09:00') ? [] : ['“At what time” has to look like 09:00.']),
    ...(text(input, 'timeZone') === '' || isTimeZone(text(input, 'timeZone')) ? [] : ['Choose a time zone from the list.']),
  ]
}

function notClear(date: string): string {
  return `“${date.slice(0, 60)}” is not a clear date. Write it like 2027-01-31 or 31 January 2027.`
}
