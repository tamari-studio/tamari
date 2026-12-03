import { expect, test } from 'bun:test'
import { countFilterRules, createFilterQuery, createFilterRule, flattenFilterConditions } from '../ui/reui/filters/filters-query'

test('a query is plain JSON that survives a round trip, for saving a view', () => {
  const query = createFilterQuery([createFilterRule({ id: 'r1', path: ['stage'], operator: 'is', value: 'Won' })])
  const back = JSON.parse(JSON.stringify(query))
  expect(back).toEqual(query)
  expect(countFilterRules(back)).toBe(1)
  expect(flattenFilterConditions(back)).toEqual([{ path: ['stage'], field: 'stage', operator: 'is', values: ['Won'], negated: false }])
})
