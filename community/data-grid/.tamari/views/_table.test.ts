import { expect, test } from 'bun:test'
import { dataGridFeatures } from '../ui/reui/data-grid/data-grid'
import { CONTACTS } from './_contacts'

test('the grid registers the sorting, paging and resizing the page uses', () => {
  for (const key of ['rowSortingFeature', 'rowPaginationFeature', 'columnResizingFeature', 'sortedRowModel', 'paginatedRowModel']) expect(key in dataGridFeatures).toBe(true)
})

test('the sample fills more than one page of ten', () => {
  expect(CONTACTS.length).toBeGreaterThan(10)
})
