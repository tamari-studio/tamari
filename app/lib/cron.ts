// Cron schedules for space cron functions (`*.cron.ts`, docs/spaces.md "Cron functions"): the five
// fields Vercel accepts (minute hour day-of-month month day-of-week, in UTC), with `*`, numbers,
// ranges `a-b`, lists `a,b` and steps `*/n` or `a-b/n`. No names (MON, JAN) and no `L`, `W`, `#` or
// `?`, because Vercel refuses them too; a schedule that works here deploys there.
//
// Used by the build (to check a schedule), by `miso vercel prepare` (to write vercel.json) and by the
// in-process scheduler of a long-running server (app/server/space-cron.ts).

export type CronSchedule = {
  source: string
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  // Standard cron: when both day fields are restricted, a day matches if either does.
  daysRestricted: boolean
  weekdaysRestricted: boolean
}

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 }
] as const

function parseField(text: string, field: (typeof FIELDS)[number]): Set<number> {
  const out = new Set<number>()
  const number = (s: string): number => {
    if (!/^\d+$/.test(s)) throw new Error(`"${s}" in the ${field.name} field is not a number`)
    const n = Number(s)
    if (n < field.min || n > field.max) throw new Error(`${n} is outside the ${field.name} field (${field.min}-${field.max})`)
    return n
  }
  for (const part of text.split(',')) {
    const [range, stepText, extra] = part.split('/')
    if (extra !== undefined || range === undefined || range === '') throw new Error(`"${part}" in the ${field.name} field is not valid`)
    const step = stepText === undefined ? 1 : number(stepText)
    if (step < 1) throw new Error(`a step of 0 in the ${field.name} field never matches`)
    let from: number
    let to: number
    if (range === '*') [from, to] = [field.min, field.max]
    else if (range.includes('-')) {
      const [a, b] = range.split('-')
      from = number(a ?? '')
      to = number(b ?? '')
      if (from > to) throw new Error(`the range ${range} in the ${field.name} field runs backwards`)
    } else {
      from = number(range)
      to = stepText === undefined ? from : field.max
    }
    for (let n = from; n <= to; n += step) out.add(n)
  }
  return out
}

/** Throws a sentence that says what is wrong. */
export function parseCron(source: string): CronSchedule {
  const parts = source.trim().split(/\s+/)
  if (parts.length !== 5) throw new Error(`"${source}" needs 5 fields (minute hour day-of-month month day-of-week), not ${parts.length}`)
  const [minutes, hours, days, months, weekdays] = parts.map((part, i) => parseField(part, FIELDS[i]!)) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>]
  // 7 is Sunday too.
  if (weekdays.delete(7)) weekdays.add(0)
  return { source, minutes, hours, days, months, weekdays, daysRestricted: parts[2] !== '*', weekdaysRestricted: parts[4] !== '*' }
}

/** Whether the schedule fires in the UTC minute that `at` falls in. */
export function cronMatches(schedule: CronSchedule, at: Date): boolean {
  if (!schedule.minutes.has(at.getUTCMinutes()) || !schedule.hours.has(at.getUTCHours()) || !schedule.months.has(at.getUTCMonth() + 1)) return false
  const day = schedule.days.has(at.getUTCDate())
  const weekday = schedule.weekdays.has(at.getUTCDay())
  if (schedule.daysRestricted && schedule.weekdaysRestricted) return day || weekday
  return day && weekday
}

/** More than once a day: a Vercel Hobby project refuses such a cron at deploy time. */
export function firesMoreThanDaily(schedule: CronSchedule): boolean {
  return schedule.minutes.size * schedule.hours.size > 1
}
