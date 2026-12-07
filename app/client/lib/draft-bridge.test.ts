import { expect, test } from 'bun:test'
import { AUTHOR_ONLY, OWN_FOLDER_ONLY, readFrameRequest } from './draft-bridge'

const mine = { folder: 'notes--draft-ab12cd', own: true }
const theirs = { folder: 'notes--draft-ab12cd', own: false }
const rpc = (over: Record<string, unknown> = {}) => ({ type: 'rpc', id: 1, folder: mine.folder, module: 'data/items', fn: 'list', body: '[]', ...over })

test('a server function call is made for the draft\'s own folder only, at a path the shell builds', () => {
  expect(readFrameRequest(rpc(), mine)).toEqual({ type: 'rpc', id: 1, path: 'notes--draft-ab12cd/data/items/list', body: '[]' })
  expect(readFrameRequest(rpc({ folder: 'finance' }), mine)).toEqual({ type: 'refused', id: 1, message: OWN_FOLDER_ONLY })
  expect(readFrameRequest(rpc({ folder: undefined }), mine)).toEqual({ type: 'refused', id: 1, message: OWN_FOLDER_ONLY })
})

test('a path that would leave the folder, or isn\'t a module and a function, is dropped', () => {
  for (const over of [
    { module: '../finance/data' },
    { module: 'data/..' },
    { module: '' },
    { module: 'data//items' },
    { module: 'data?x=1' },
    { module: 'data', fn: '../../me' },
    { module: 'data', fn: 'list#' },
    { module: 'data', fn: 7 },
    { module: ['data'] },
    { body: { args: [] } },
    { body: 'x'.repeat(1024 * 1024 + 1) },
    { id: '1' },
    { id: 1.5 }
  ]) {
    expect(readFrameRequest(rpc(over), mine)).toBeNull()
  }
})

test('in someone else\'s draft nothing is done as the person looking', () => {
  expect(readFrameRequest(rpc(), theirs)).toEqual({ type: 'refused', id: 1, message: AUTHOR_ONLY })
  expect(readFrameRequest({ type: 'focusTab', tab: 'view:list' }, theirs)).toBeNull()
  expect(readFrameRequest({ type: 'sendChatMessage', message: 'hi' }, theirs)).toBeNull()
  // The frame's own state still gets through: it decides only what the shell draws around it.
  expect(readFrameRequest({ type: 'shown' }, theirs)).toEqual({ type: 'shown' })
})

test('focusTab and sendChatMessage carry text and plain params, nothing else', () => {
  expect(readFrameRequest({ type: 'focusTab', tab: 'view:list', params: { id: 'a', n: [1, 2] }, extra: 1 }, mine)).toEqual({ type: 'focusTab', tab: 'view:list', params: { id: 'a', n: [1, 2] } })
  expect(readFrameRequest({ type: 'focusTab', tab: 'view:list' }, mine)).toEqual({ type: 'focusTab', tab: 'view:list' })
  expect(readFrameRequest({ type: 'focusTab', tab: 7 }, mine)).toBeNull()
  expect(readFrameRequest({ type: 'focusTab', tab: 'view:list', params: [1] }, mine)).toBeNull()
  expect(readFrameRequest({ type: 'focusTab', tab: 'view:list', params: new Map() }, mine)).toBeNull()
  expect(readFrameRequest({ type: 'focusTab', tab: 'view:list', params: { n: 1n } }, mine)).toBeNull()
  expect(readFrameRequest({ type: 'focusTab', tab: 'view:list', params: { big: 'x'.repeat(30_000) } }, mine)).toBeNull()
  expect(readFrameRequest({ type: 'sendChatMessage', message: 'hi' }, mine)).toEqual({ type: 'sendChatMessage', message: 'hi' })
  expect(readFrameRequest({ type: 'sendChatMessage', message: { toString: () => 'hi' } }, mine)).toBeNull()
})

test('anything that isn\'t a known message is dropped', () => {
  for (const data of [null, undefined, 'rpc', 7, [], {}, { type: 'apiFetch', path: '/api/me' }, { type: 'load', code: 'x' }, { type: 'rpc-result', id: 1 }, { type: ['rpc'] }]) {
    expect(readFrameRequest(data, mine)).toBeNull()
  }
  expect(readFrameRequest({ type: 'failed', message: 'x'.repeat(900) }, mine)).toEqual({ type: 'failed', message: 'x'.repeat(500) })
  expect(readFrameRequest({ type: 'failed', message: { html: '<b>' } }, mine)).toEqual({ type: 'failed', message: '' })
})
