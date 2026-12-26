const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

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
    const at = moment(date, rule)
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
function moment(date: Date, { hour, minute, timeZone }: Rule): number {
  const wanted = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute)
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
