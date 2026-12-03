import { expect, test } from 'bun:test'
import { buildCascaderIndex, searchCascaderDeep } from '../ui/reui/cascader/cascader-lib'
import { PLACES } from './_places'

const index = buildCascaderIndex(PLACES)

test('search finds a city at any depth, ignoring case', () => {
  expect(searchCascaderDeep(index, 'MALMÖ').map(n => n.value)).toContain('se.malmö')
  expect(searchCascaderDeep(index, 'TOKYO').map(n => n.value)).toEqual(['jp.tokyo'])
})

test('search matches keywords and can stay within a branch', () => {
  expect(searchCascaderDeep(index, 'danmark').map(n => n.value)).toEqual(['dk'])
  expect(searchCascaderDeep(index, 'a', { within: 'jp' }).every(n => n.value.startsWith('jp.'))).toBe(true)
})
