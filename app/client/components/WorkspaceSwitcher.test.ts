import { expect, test } from 'bun:test'
import { askedAt } from './WorkspaceSwitcher'

test('each ask to open a workspace is later than the one before, also within one millisecond', () => {
  const first = askedAt(1_000)
  expect(first).toBeGreaterThanOrEqual(1_000)
  // The same millisecond, and a clock that went back: still rising, so the app keeps the newest ask.
  expect(askedAt(1_000)).toBe(first + 1)
  expect(askedAt(500)).toBe(first + 2)
  expect(askedAt(first + 60_000)).toBe(first + 60_000)
  expect(Number.isInteger(askedAt())).toBe(true)
})
