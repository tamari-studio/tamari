import { expect, test } from 'bun:test'
import { samplePlan } from './_plan'

const { events } = samplePlan(new Date(2026, 0, 15))
const byId = new Map(events.map(e => [e.id, e]))

test('every dependency names a bar in the plan', () => {
  for (const event of events) for (const id of event.dependencies ?? []) expect(byId.has(id)).toBe(true)
})

test('no bar starts before the bars it waits on have started', () => {
  for (const event of events) for (const id of event.dependencies ?? []) expect(event.start.getTime()).toBeGreaterThanOrEqual(byId.get(id)!.start.getTime())
})
