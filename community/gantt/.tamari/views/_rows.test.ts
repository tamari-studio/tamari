import { expect, test } from 'bun:test'
import { flattenResources } from '../ui/reui/gantt/gantt-lib'
import { samplePlan } from './_plan'

const { resources, events } = samplePlan()

test('the rows read as three phases with their tasks under them', () => {
  const rows = flattenResources(resources)
  expect(rows.filter(r => r.depth === 0).map(r => r.resource.title)).toEqual(['Discover', 'Build', 'Launch'])
  expect(rows.filter(r => r.depth === 1)).toHaveLength(events.length)
})

test('progress is a percentage', () => {
  for (const event of events) expect(event.progress! >= 0 && event.progress! <= 100).toBe(true)
})
