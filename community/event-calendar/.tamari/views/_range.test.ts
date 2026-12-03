import { expect, test } from 'bun:test'
import { getViewDateRange, rangesIntersect, spansMultipleDays } from '../ui/reui/event-calendar/event-calendar-lib'
import { sampleWeek } from './_week'

const today = new Date(2026, 0, 14)
const opts = { timeZone: 'UTC', weekStartsOn: 1 as const, dayCount: 3, agendaDayCount: 30, fixedWeeks: false }

test('the week view on today shows every sample event', () => {
  const { visibleRange } = getViewDateRange('week', today, opts)
  for (const event of sampleWeek(today)) expect(rangesIntersect(visibleRange, event)).toBe(true)
})

test('only the offsite spans more than one day', () => {
  expect(sampleWeek(today).filter(e => spansMultipleDays(e, 'UTC')).map(e => e.id)).toEqual(['offsite'])
})
