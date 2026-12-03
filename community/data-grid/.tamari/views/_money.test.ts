import { expect, test } from 'bun:test'
import { formatMoney } from './_contacts'

test('deal values read as whole euros', () => {
  expect(formatMoney(24000)).toBe('€24,000')
  expect(formatMoney(0)).toBe('€0')
})
