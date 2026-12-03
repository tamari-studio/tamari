// Sample events for the calendar: one working week around `today`, with a recurring stand-up.
// Colours mark the kind of event and stay the same everywhere. Replace it with your own events.
import { addDays, setHours, setMinutes, startOfDay, startOfWeek } from 'date-fns'
import type { CalendarEvent } from '../ui/reui/event-calendar/event-calendar-types'

export const KINDS = {
  meeting: 'var(--color-blue-500)',
  focus: 'var(--color-emerald-500)',
  external: 'var(--color-violet-500)',
  away: 'var(--color-amber-500)'
} as const

const at = (day: Date, hour: number, minute = 0) => setMinutes(setHours(day, hour), minute)

export function sampleWeek(today: Date = new Date()): CalendarEvent[] {
  const monday = startOfWeek(startOfDay(today), { weekStartsOn: 1 })
  const day = (n: number) => addDays(monday, n)
  return [
    { id: 'standup', title: 'Stand-up', start: at(day(0), 9), end: at(day(0), 9, 15), color: KINDS.meeting, recurrence: { freq: 'weekly', byWeekday: ['MO', 'TU', 'WE', 'TH', 'FR'] } },
    { id: 'planning', title: 'Sprint planning', start: at(day(0), 10), end: at(day(0), 11, 30), color: KINDS.meeting },
    { id: 'focus-tue', title: 'Focus time', start: at(day(1), 13), end: at(day(1), 16), color: KINDS.focus },
    { id: 'customer', title: 'Customer call', start: at(day(2), 14), end: at(day(2), 15), color: KINDS.external },
    { id: 'review', title: 'Design review', start: at(day(3), 11), end: at(day(3), 12), color: KINDS.meeting },
    { id: 'offsite', title: 'Team offsite', start: day(3), end: day(5), allDay: true, color: KINDS.away },
    { id: 'demo', title: 'Friday demo', start: at(day(4), 15), end: at(day(4), 16), color: KINDS.meeting }
  ]
}
