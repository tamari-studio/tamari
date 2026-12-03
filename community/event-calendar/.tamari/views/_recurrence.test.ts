import { expect, test } from 'bun:test'
import { addDays, startOfWeek } from 'date-fns'
import { expandRecurrence } from '../ui/reui/event-calendar/event-calendar-recurrence'
import { sampleWeek } from './_week'

test('the stand-up happens on each weekday and not at the weekend', () => {
  const today = new Date(2026, 0, 14)
  const standup = sampleWeek(today).find(e => e.id === 'standup')!
  const monday = startOfWeek(today, { weekStartsOn: 1 })
  const days = expandRecurrence(standup, { start: monday, end: addDays(monday, 7) }, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).map(o => o.start.getDay())
  expect(days).toEqual([1, 2, 3, 4, 5])
})
