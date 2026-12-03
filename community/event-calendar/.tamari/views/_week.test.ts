import { expect, test } from 'bun:test'
import { sampleWeek } from './_week'

const events = sampleWeek(new Date(2026, 0, 14)) // a Wednesday

test('every event ends after it starts and has a unique id', () => {
  for (const event of events) expect(event.end.getTime()).toBeGreaterThan(event.start.getTime())
  expect(new Set(events.map(e => e.id)).size).toBe(events.length)
})

test('the week starts on the Monday before today', () => {
  expect(events.find(e => e.id === 'planning')!.start).toEqual(new Date(2026, 0, 12, 10))
})
