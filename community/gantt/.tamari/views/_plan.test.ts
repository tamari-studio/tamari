import { expect, test } from 'bun:test'
import { findResource } from '../ui/reui/gantt/gantt-lib'
import { samplePlan } from './_plan'

const { resources, events } = samplePlan(new Date(2026, 0, 15))

test('every bar sits on a row that exists and ends after it starts', () => {
  for (const event of events) {
    expect(findResource(resources, event.resourceId!)).not.toBeNull()
    expect(event.end.getTime()).toBeGreaterThan(event.start.getTime())
  }
})

test('the plan is placed around the day it is made', () => {
  const brief = events.find(e => e.id === 'brief')!
  expect(brief.start).toEqual(new Date(2026, 0, 8))
  expect(brief.end).toEqual(new Date(2026, 0, 11))
})
