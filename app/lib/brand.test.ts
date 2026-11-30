import { expect, test } from 'bun:test'

import { APP_NAME, APP_NAME_MAX, DEFAULT_APP_NAME, escapeHtml, inlineAppName, mcpServerName, parseAppName, setAppName, WORDMARK } from './brand'

test('the app name is plain text on one line, capped, and the default when unset', () => {
  expect(parseAppName(undefined)).toBe(DEFAULT_APP_NAME)
  expect(parseAppName('   ')).toBe(DEFAULT_APP_NAME)
  expect(parseAppName(42)).toBe(DEFAULT_APP_NAME)
  expect(parseAppName('  miso  ')).toBe('miso')
  expect(parseAppName('Acme\nWorkspace\u0000\t ')).toBe('Acme Workspace')
  expect(parseAppName('x'.repeat(100))).toHaveLength(APP_NAME_MAX)
  // Cut by character, not by UTF-16 unit, so an emoji at the edge isn't split in half.
  expect(Array.from(parseAppName('é'.repeat(30) + '😀'.repeat(30)))).toHaveLength(APP_NAME_MAX)
})

test('setAppName changes the name every importer reads', () => {
  const before = APP_NAME
  try {
    setAppName('Acme <b>')
    expect(APP_NAME).toBe('Acme <b>')
    expect(WORDMARK).toBe('Acme <b>')
    expect(escapeHtml(WORDMARK)).toBe('Acme &#60;b&#62;')
  } finally {
    setAppName(before)
  }
})

test('the MCP server name is the app name in lower case letters, digits and dashes', () => {
  expect(mcpServerName('Tamari')).toBe('tamari')
  expect(mcpServerName('Acme Workspace')).toBe('acme-workspace')
  expect(mcpServerName('Café & Co.')).toBe('cafe-co')
  expect(mcpServerName('東京')).toBe('tamari')
})

test("the inline config carries the name only when the build's environment sets it", () => {
  expect(inlineAppName({ APP_NAME: ' Acme ' })).toEqual({ appName: 'Acme' })
  expect(inlineAppName({})).toEqual({})
  expect(inlineAppName({ APP_NAME: '  ' })).toEqual({})
})
