import { expect, test } from 'bun:test'
import { findCascaderDataIssues } from '../ui/reui/cascader/cascader-lib'
import { PLACES } from './_places'

test('the sample tree has no duplicate values and no cycles', () => {
  const issues = findCascaderDataIssues(PLACES)
  expect(issues.duplicates).toEqual([])
  expect(issues.cycles).toEqual([])
})

test('every region has countries and every country has cities', () => {
  for (const region of PLACES.filter(p => p.children)) {
    expect(region.children!.length).toBeGreaterThan(0)
    for (const country of region.children!) expect(country.children?.length).toBeGreaterThan(0)
  }
})
