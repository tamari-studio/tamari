import { expect, test } from 'bun:test'

import { createSearcher, highlightParts, searchQuery, type SearchState } from './search'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// A server whose answers the test hands out by hand.
function harness(delayMs = 5) {
  const calls: { query: string; signal: AbortSignal; answer(data: string[]): void; fail(message: string): void }[] = []
  const states: SearchState<string[]>[] = []
  const searcher = createSearcher<string[]>(
    (query, signal) =>
      new Promise((resolve, reject) => {
        calls.push({ query, signal, answer: resolve, fail: message => reject(new Error(message)) })
      }),
    state => states.push(state),
    delayMs
  )
  return { calls, states, searcher, last: () => states.at(-1)! }
}

test('a query is trimmed, and one too short to search is none', () => {
  expect(searchQuery('  acme   corp ')).toBe('acme corp')
  expect(searchQuery('a')).toBe('')
  expect(searchQuery('   ')).toBe('')
  expect(searchQuery('x'.repeat(300))).toHaveLength(200)
})

test('a burst of keystrokes is one request, for what was typed last', async () => {
  const { calls, searcher, last } = harness()
  for (const typed of ['ac', 'acm', 'acme']) searcher.search(typed)
  expect(calls).toHaveLength(0)
  expect(last()).toMatchObject({ loading: true, data: null })
  await wait(20)
  expect(calls.map(c => c.query)).toEqual(['acme'])
  calls[0]!.answer(['Acme Corp'])
  await wait(0)
  expect(last()).toEqual({ data: ['Acme Corp'], answered: 'acme', loading: false, error: null })
})

test('an answer to an older query is cancelled and never shown, even when it arrives last', async () => {
  const { calls, searcher, states, last } = harness()
  searcher.search('acme')
  await wait(20)
  searcher.search('acme corp')
  // The request in flight is aborted as soon as the query changes.
  expect(calls[0]!.signal.aborted).toBe(true)
  await wait(20)
  expect(calls.map(c => c.query)).toEqual(['acme', 'acme corp'])
  calls[1]!.answer(['Acme Corp'])
  await wait(0)
  calls[0]!.answer(['Acme Corp', 'Acme Ltd', 'Acme Inc'])
  await wait(0)
  expect(last()).toEqual({ data: ['Acme Corp'], answered: 'acme corp', loading: false, error: null })
  expect(states.some(s => s.data?.length === 3)).toBe(false)
})

test('the last results stay while the next ones load', async () => {
  const { calls, searcher, last } = harness()
  searcher.search('acme')
  await wait(20)
  calls[0]!.answer(['Acme Corp'])
  await wait(0)
  searcher.search('acme c')
  expect(last()).toEqual({ data: ['Acme Corp'], answered: 'acme', loading: true, error: null })
})

test('clearing the query cancels and empties; the same query again asks nothing new', async () => {
  const { calls, searcher, last } = harness()
  searcher.search('acme')
  searcher.search(' acme ')
  await wait(20)
  expect(calls).toHaveLength(1)
  searcher.search('a')
  expect(calls[0]!.signal.aborted).toBe(true)
  expect(last()).toEqual({ data: null, answered: '', loading: false, error: null })
  calls[0]!.answer(['late'])
  await wait(20)
  expect(last().data).toBeNull()
  expect(calls).toHaveLength(1)
})

test('going back to a query already answered shows it at once, without a request', async () => {
  const { calls, searcher, last } = harness()
  searcher.search('acme')
  await wait(20)
  calls[0]!.answer(['Acme Corp'])
  await wait(0)
  searcher.search('acmex')
  searcher.search('acme')
  expect(last()).toEqual({ data: ['Acme Corp'], answered: 'acme', loading: false, error: null })
  await wait(20)
  expect(calls).toHaveLength(1)
})

test('a failure is told, keeps the last results, and can be tried again', async () => {
  const { calls, searcher, last } = harness()
  searcher.search('acme')
  await wait(20)
  calls[0]!.answer(['Acme Corp'])
  await wait(0)
  searcher.search('acme corp')
  await wait(20)
  calls[1]!.fail('Something went wrong on our side.')
  await wait(0)
  expect(last()).toEqual({ data: ['Acme Corp'], answered: 'acme', loading: false, error: 'Something went wrong on our side.' })
  searcher.retry()
  expect(last()).toMatchObject({ loading: true, error: null })
  expect(calls.map(c => c.query)).toEqual(['acme', 'acme corp', 'acme corp'])
  calls[2]!.answer([])
  await wait(0)
  expect(last()).toEqual({ data: [], answered: 'acme corp', loading: false, error: null })
})

test('after stop nothing more is emitted', async () => {
  const { calls, searcher, states } = harness()
  searcher.search('acme')
  await wait(20)
  const before = states.length
  searcher.stop()
  calls[0]!.answer(['late'])
  await wait(0)
  expect(states).toHaveLength(before)
})

test('the words of the query are marked where they appear, whatever their case', () => {
  expect(highlightParts('Acme Corp, Aarhus', 'acme aar')).toEqual([
    { text: 'Acme', match: true },
    { text: ' Corp, ', match: false },
    { text: 'Aar', match: true },
    { text: 'hus', match: false }
  ])
  expect(highlightParts('Acme', '')).toEqual([{ text: 'Acme', match: false }])
  expect(highlightParts('Acme', 'budget')).toEqual([{ text: 'Acme', match: false }])
  // The longer word wins where two start at the same place.
  expect(highlightParts('acme', 'ac acme')).toEqual([{ text: 'acme', match: true }])
  expect(highlightParts('a -- b', '--')).toEqual([{ text: 'a -- b', match: false }])
})
