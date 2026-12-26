const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export interface Rule {
  often: 'hour' | 'day' | 'weekdays' | 'week' | 'month'
  hour: number
  minute: number
  /** 0 is Sunday. */
  weekday: number
  monthDay: number
  timeZone: string
}

export interface LocalTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

/** The first moment after `after` that fits the rule, on the clock of its time zone. */
export function nextTime(rule: Rule, after: number): number {
  const local = localTime(after, rule.timeZone)

  if (rule.often === 'hour') {
    // By the local clock, because in India the whole hour is at :30 in UTC.
    const at = Math.floor(after / MINUTE) * MINUTE + (rule.minute - local.minute) * MINUTE
    return at > after ? at : at + HOUR
  }

  // Go through the calendar day by day. Two months always contain every rule.
  for (let i = 0; i <= 62; i++) {
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day + i))
    if (!fits(rule, date)) continue
    const at = momentOf({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: rule.hour, minute: rule.minute }, rule.timeZone)
    if (at > after) return at
  }
  throw new Error('This schedule has no next time')
}

function fits({ often, weekday, monthDay }: Rule, date: Date): boolean {
  const day = date.getUTCDay()
  if (often === 'weekdays') return day >= 1 && day <= 5
  if (often === 'week') return day === weekday
  if (often === 'month') {
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
    return date.getUTCDate() === Math.min(monthDay, last)
  }
  return true
}

/**
 * Turns a time on the local clock into a real moment. When the clock jumps
 * forward and the time does not exist, it is the same distance after the jump.
 * When the clock goes back and it comes twice, it is the first of the two.
 */
export function momentOf({ year, month, day, hour, minute }: LocalTime, timeZone: string): number {
  const wanted = Date.UTC(year, month - 1, day, hour, minute)
  const before = wanted - offset(wanted - DAY, timeZone)
  const after = wanted - offset(wanted + DAY, timeZone)
  for (const at of [before, after].sort((a, b) => a - b)) {
    if (at + offset(at, timeZone) === wanted) return at
  }
  return before
}

/** How far the local clock is ahead of UTC at this moment. */
function offset(at: number, timeZone: string): number {
  const { year, month, day, hour, minute } = localTime(at, timeZone)
  return Date.UTC(year, month - 1, day, hour, minute) - Math.floor(at / MINUTE) * MINUTE
}

const formats = new Map<string, Intl.DateTimeFormat>()

export function localTime(at: number, timeZone: string): LocalTime {
  let format = formats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    formats.set(timeZone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, Number(part.value)]))
  return { year: parts['year']!, month: parts['month']!, day: parts['day']!, hour: parts['hour']!, minute: parts['minute']! }
}

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}

const two = (n: number) => String(n).padStart(2, '0')

/** A moment in the words that later steps can use. */
export function spokenTime(at: number, timeZone: string): { date: string; time: string; weekday: string; timeZone: string; at: string } {
  const { year, month, day, hour, minute } = localTime(at, timeZone)
  return {
    date: `${year}-${two(month)}-${two(day)}`,
    time: `${two(hour)}:${two(minute)}`,
    weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]!,
    timeZone,
    at: new Date(at).toISOString(),
  }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/**
 * Reads a date as apps and people write it: 2027-01-10, 2027-01-10T09:30,
 * 10 January 2027, or seconds since 1970. Without a time zone in it, it is meant
 * in `timeZone`. `hasTime` tells whether there was a time in it at all. Null if
 * it is not clear, such as 03/04/2027, where nobody knows which one is the month.
 */
export function readDate(given: string, timeZone: string): { at: number; hasTime: boolean } | null {
  const text = given.trim()
  if (/^\d{10}(\d{3})?$/.test(text)) return { at: Number(text) * (text.length === 10 ? 1000 : 1), hasTime: true }

  const time = /[T\s,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?\s*(z|gmt|utc|[+-]\d{2}:?\d{2})?$/i.exec(text)
  const day = (time ? text.slice(0, time.index) : text).replace(/^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+/i, '')
  const numbers = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(day)
  const words = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]+)\.?,?[\s-]+(\d{4})$/i.exec(day)
  const american = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(day)
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1
  const [y, m, d] = numbers
    ? [Number(numbers[1]), Number(numbers[2]), Number(numbers[3])]
    : words
      ? [Number(words[3]), month(words[2]!), Number(words[1])]
      : american
        ? [Number(american[3]), month(american[1]!), Number(american[2])]
        : [0, 0, 0]
  // 31 February would quietly become a day in March.
  const real = new Date(Date.UTC(y!, m! - 1, d))
  if (m! < 1 || real.getUTCMonth() !== m! - 1 || real.getUTCDate() !== d) return null

  let hour = Number(time?.[1] ?? 0)
  const half = time?.[4]?.toLowerCase()
  if (half) hour = (hour % 12) + (half === 'pm' ? 12 : 0)
  const minute = Number(time?.[2] ?? 0)
  const seconds = Number(time?.[3] ?? 0) * 1000
  if (hour > 23 || minute > 59 || seconds > 59_000) return null
  const zone = time?.[5]?.toLowerCase()
  const local = { year: y!, month: m!, day: d!, hour, minute }
  if (zone === undefined) return { at: momentOf(local, timeZone) + seconds, hasTime: time !== null }
  const shift = /^([+-])(\d{2}):?(\d{2})$/.exec(zone)
  const ahead = shift ? (Number(shift[2]) * 60 + Number(shift[3])) * MINUTE * (shift[1] === '-' ? -1 : 1) : 0
  return { at: Date.UTC(y!, m! - 1, d, hour, minute) + seconds - ahead, hasTime: true }
}
