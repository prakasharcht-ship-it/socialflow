import { hasData, isTimeZone, localTime, momentOf, number, readDate, spokenTime, StepError, text, type Action, type LocalTime } from '#connector-kit'
import type { JsonObject } from '#shared'
import { choose } from './choose.ts'

const looks: Record<string, { label: string; look: Intl.DateTimeFormatOptions | ((time: LocalTime) => string) }> = {
  long: { label: '31 January 2027', look: { day: 'numeric', month: 'long', year: 'numeric' } },
  full: { label: 'Sunday, 31 January 2027', look: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } },
  short: { label: '31 Jan 2027', look: { day: 'numeric', month: 'short', year: 'numeric' } },
  dayMonth: { label: '31 January', look: { day: 'numeric', month: 'long' } },
  month: { label: 'January 2027', look: { month: 'long', year: 'numeric' } },
  dayFirst: { label: '31/01/2027', look: ({ year, month, day }) => `${two(day)}/${two(month)}/${year}` },
  monthFirst: { label: '01/31/2027', look: ({ year, month, day }) => `${two(month)}/${two(day)}/${year}` },
  computer: { label: '2027-01-31', look: ({ year, month, day }) => `${year}-${two(month)}-${two(day)}` },
}

const units: Record<string, { label: string }> = { minutes: { label: 'Minutes' }, hours: { label: 'Hours' }, days: { label: 'Days' }, weeks: { label: 'Weeks' }, months: { label: 'Months' }, years: { label: 'Years' } }

export const changeDate: Action = {
  name: 'Work with a date',
  description: 'Writes a date in another way, or counts days and hours from it.',
  fields: [
    { key: 'date', label: 'Date', type: 'text', placeholder: '2027-01-31', help: 'Pick it from an earlier step, or type it like 2027-01-31 or 31 January 2027. Leave it empty for this moment.' },
    { key: 'add', label: 'Add', type: 'number', required: true, default: 0, help: 'With a minus in front, it goes back in time.' },
    { key: 'unit', label: 'Counted in', type: 'dropdown', required: true, default: 'days', options: choose(units) },
    { key: 'timeZone', label: 'Time zone', type: 'timeZone', required: true },
    { key: 'look', label: 'Write it like', type: 'dropdown', required: true, default: 'long', options: choose(looks) },
    { key: 'withTime', label: 'Write the time behind it', type: 'yesNo', default: false },
  ],
  sample: { text: '31 January 2027', date: '2027-01-31', time: '09:00', weekday: 'Sunday', timeZone: 'Asia/Kolkata', at: '2027-01-31T03:30:00.000Z' },
  local: true,
  repeat: () => 'safe',
  really: () => null,
  problems: (input) => {
    const zone = text(input, 'timeZone')
    const date = text(input, 'date')
    return [
      ...(zone === '' || isTimeZone(zone) ? [] : ['Choose a time zone from the list.']),
      ...(date.trim() === '' || hasData(date) || readDate(date, 'UTC') !== null ? [] : [notClear(date)]),
      ...(input['add'] === undefined || input['add'] === '' || hasData(input['add']) || number(input, 'add') !== null ? [] : ['“Add” has to be a number.']),
    ]
  },
  run: async (input, { now, leftEmpty }) => {
    const zone = text(input, 'timeZone')
    const found = leftEmpty('date') ? { at: now } : readDate(text(input, 'date'), zone)
    if (found === null) throw new StepError('badData', text(input, 'date').trim() === '' ? 'There was no date in the inserted data.' : notClear(text(input, 'date')))
    const amount = number(input, 'add')
    if (amount === null) throw new StepError('badData', '“Add” has to be a number.')
    const at = shift(found.at, amount, text(input, 'unit'), zone)
    if (!(Math.abs(at) < 8e15)) throw new StepError('badData', 'This date is too far away.')
    const { look } = looks[text(input, 'look')]!
    const spoken = spokenTime(at, zone)
    const day = typeof look === 'function' ? look(localTime(at, zone)) : new Intl.DateTimeFormat('en-GB', { ...look, timeZone: zone }).format(at)
    // Browsers and servers do not agree about the comma after the weekday.
    const written = text(input, 'look') === 'full' ? `${spoken.weekday}, ${day.replace(/^[^\d]+/, '')}` : day
    return { do: 'next', output: { text: input['withTime'] === true ? `${written}, ${spoken.time}` : written, ...spoken } }
  },
}

/** Days are days on the calendar, so 9:00 stays 9:00 when the clocks change. A month later than 31 January is the last day of February. */
function shift(at: number, amount: number, unit: string, zone: string): number {
  if (unit === 'minutes' || unit === 'hours') return at + amount * (unit === 'hours' ? 3_600_000 : 60_000)
  if (!Number.isInteger(amount)) throw new StepError('badData', `“Add” has to be a whole number of ${unit}.`)
  const local = localTime(at, zone)
  const rest = at - momentOf(local, zone)
  if (unit === 'days' || unit === 'weeks') return momentOf({ ...local, day: local.day + amount * (unit === 'weeks' ? 7 : 1) }, zone) + rest
  const months = local.month - 1 + amount * (unit === 'years' ? 12 : 1)
  const last = new Date(Date.UTC(local.year, months + 1, 0)).getUTCDate()
  return momentOf({ ...local, month: months + 1, day: Math.min(local.day, last) }, zone) + rest
}

function notClear(date: JsonObject[string]): string {
  return `“${String(date).slice(0, 60)}” is not a clear date. Write it like 2027-01-31 or 31 January 2027.`
}

function two(value: number): string {
  return String(value).padStart(2, '0')
}
