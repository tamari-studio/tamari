import { expect, test } from 'bun:test'
import { cronMatches, firesMoreThanDaily, parseCron } from './cron'
import { missingCrons, withSpaceCrons } from './vercel-crons'

const at = (iso: string) => new Date(iso)

test('a daily schedule matches its minute only (UTC)', () => {
  const daily = parseCron('0 7 * * *')
  expect(cronMatches(daily, at('2026-12-01T07:00:00Z'))).toBe(true)
  expect(cronMatches(daily, at('2026-12-01T07:00:59Z'))).toBe(true)
  expect(cronMatches(daily, at('2026-12-01T07:01:00Z'))).toBe(false)
  expect(cronMatches(daily, at('2026-12-01T08:00:00Z'))).toBe(false)
  expect(firesMoreThanDaily(daily)).toBe(false)
})

test('steps, ranges and lists', () => {
  const s = parseCron('*/15 8-18 * * 1-5')
  expect([...s.minutes]).toEqual([0, 15, 30, 45])
  expect(s.hours.size).toBe(11)
  // 2026-12-01 is a Tuesday, 2026-12-05 a Saturday.
  expect(cronMatches(s, at('2026-12-01T09:30:00Z'))).toBe(true)
  expect(cronMatches(s, at('2026-12-05T09:30:00Z'))).toBe(false)
  expect(firesMoreThanDaily(s)).toBe(true)
  expect([...parseCron('5,10 0 1 1,7 *').months]).toEqual([1, 7])
  expect([...parseCron('5/20 * * * *').minutes]).toEqual([5, 25, 45])
})

test('7 is Sunday, and both day fields restricted means either', () => {
  expect(cronMatches(parseCron('0 0 * * 7'), at('2026-12-06T00:00:00Z'))).toBe(true)
  const either = parseCron('0 0 1 * 1')
  expect(cronMatches(either, at('2026-12-01T00:00:00Z'))).toBe(true) // the 1st, a Tuesday
  expect(cronMatches(either, at('2026-12-07T00:00:00Z'))).toBe(true) // a Monday
  expect(cronMatches(either, at('2026-12-08T00:00:00Z'))).toBe(false)
})

test('what Vercel refuses is refused here, with a reason', () => {
  expect(() => parseCron('0 7 * *')).toThrow('5 fields')
  expect(() => parseCron('60 * * * *')).toThrow('outside the minute field')
  expect(() => parseCron('0 7 * * MON')).toThrow('not a number')
  expect(() => parseCron('*/0 * * * *')).toThrow('step of 0')
  expect(() => parseCron('0 9-5 * * *')).toThrow('backwards')
  expect(() => parseCron('0 7 L * *')).toThrow()
})

test('vercel.json gets exactly the space crons, and keeps any other cron', () => {
  const job = { folder: 'mail', spaceId: 'sp', moduleKey: 'lib/tick', schedule: '0 7 * * *', path: '/api/cron/mail/lib/tick' }
  const before = { framework: null, crons: [{ path: '/api/cron/gone/old', schedule: '0 1 * * *' }, { path: '/api/other', schedule: '0 2 * * *' }] }
  const after = withSpaceCrons(before, [job])
  expect(after.crons).toEqual([{ path: '/api/other', schedule: '0 2 * * *' }, { path: job.path, schedule: job.schedule }])
  expect(after.framework).toBeNull()
  expect(missingCrons(after, [job])).toEqual([])
  expect(missingCrons(before, [job])).toEqual([job])
  expect('crons' in withSpaceCrons({ crons: [] }, [])).toBe(false)
})
