import { expect, test } from 'bun:test'
import { createFilterGroup, createFilterQuery, createFilterRule } from '../ui/reui/filters/filters-query'
import { DEALS } from './_deals'
import { matchRows } from './_match'

const names = (query: Parameters<typeof matchRows>[1]) => matchRows(DEALS, query).map(d => d.name)
let n = 0
const rule = (path: string, operator: string, value?: unknown, negated = false) => createFilterRule({ id: `r${++n}`, path: [path], operator, value, negated })

test('an empty query keeps every row', () => {
  expect(matchRows(DEALS, createFilterQuery())).toHaveLength(DEALS.length)
})

test('text, select and number rules', () => {
  expect(names(createFilterQuery([rule('name', 'contains', 'APP')]))).toEqual(['Harbor patient app'])
  expect(names(createFilterQuery([rule('stage', 'is', 'Won'), rule('value', 'gt', 20000)]))).toEqual(['Northwind website', 'Harbor patient app'])
  expect(names(createFilterQuery([rule('value', 'between', [5000, 7500])]))).toEqual(['Paper Crane rebrand', 'Greenroom ticketing'])
})

test('multiselect rules and negation', () => {
  expect(names(createFilterQuery([rule('tags', 'has_all_of', ['web', 'mobile'])]))).toEqual(['Greenroom ticketing'])
  expect(matchRows(DEALS, createFilterQuery([rule('owner', 'is', 'Jonas', true)])).every(d => d.owner !== 'Jonas')).toBe(true)
})

test('an "or" group inside an "and" root', () => {
  const either = createFilterGroup({ id: 'g1', combinator: 'or', rules: [rule('owner', 'is', 'Priya'), rule('owner', 'is', 'Mateo')] })
  expect(names(createFilterQuery([either, rule('stage', 'is', 'Talking')]))).toEqual(['Lumen launch campaign', 'Atlas robot fleet UI'])
})

test('an unfinished rule filters nothing', () => {
  expect(matchRows(DEALS, createFilterQuery([rule('stage', '')]))).toHaveLength(DEALS.length)
})
