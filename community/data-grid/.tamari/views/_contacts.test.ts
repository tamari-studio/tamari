import { expect, test } from 'bun:test'
import { CONTACTS } from './_contacts'

test('ids are unique, so sorting and paging keep rows apart', () => {
  expect(new Set(CONTACTS.map(c => c.id)).size).toBe(CONTACTS.length)
})

test('every address is at example.com', () => {
  for (const c of CONTACTS) expect(c.email).toMatch(/^[a-z]+@example\.com$/)
})
