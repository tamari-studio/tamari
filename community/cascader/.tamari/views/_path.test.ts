import { expect, test } from 'bun:test'
import { buildCascaderIndex, getCascaderPath } from '../ui/reui/cascader/cascader-lib'
import { PLACES } from './_places'

const labels = (value: string) => getCascaderPath(buildCascaderIndex(PLACES), value).map(node => node.label)

test('a city reads as region / country / city, as the trigger shows it', () => {
  expect(labels('dk.copenhagen')).toEqual(['Europe', 'Denmark', 'Copenhagen'])
})

test('a top-level leaf is one label, an unknown value none', () => {
  expect(labels('remote')).toEqual(['Remote'])
  expect(labels('nowhere')).toEqual([])
})
