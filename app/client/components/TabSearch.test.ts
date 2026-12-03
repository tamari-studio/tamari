import { describe, expect, test } from 'bun:test'
import type { RecordResult } from '../../lib/search'
import type { FileEntry } from '../lib/files'
import { matchesQuery, paletteGroups, rankMatch } from './TabSearch'

describe('paletteGroups', () => {
  const tab = (key: string, title: string, spaceName: string) => ({ key, title, spaceName })
  const items = [tab('t1', 'Pipeline', 'Partners'), tab('t2', 'Acme', 'Clients'), tab('t3', 'Acme renewals', 'Clients'), tab('t4', 'Widgets', 'Acme')]
  const actions = [
    { key: 'agent', title: 'Chat with the agent' },
    { key: 'ws', title: 'Switch to Acme' }
  ]
  const record = (key: string, title: string): RecordResult => ({ collection: 'companies', key, spaceId: 'sp1', updatedAt: '2026-12-01T10:00:00Z', title, snippet: '' })
  const data = { records: [record('r1', 'Acme Corp'), record('r2', 'Acme Ltd')], notes: [{ path: 'Clients/Acme.md', title: 'Acme' }] }
  const file = (path: string, kind: FileEntry['kind'], modified: string): FileEntry => ({ path, title: path.split('/').pop()!, kind, modified })
  const files = [file('Acme offer', 'doc', '2026-11-01 10:00'), file('Clients/Acme', 'folder', '2026-12-01 10:00'), file('Acme board', 'board', '2026-12-02 10:00'), file('Budget', 'md', '2026-12-02 10:00')]
  type Groups = ReturnType<typeof paletteGroups<(typeof items)[number], (typeof actions)[number]>>
  const shape = (groups: Groups) => groups.map(g => [g.id, g.label, g.results.map(r => r.key)])

  test('with nothing typed it is the switcher: actions, then every tab, and no data', () => {
    expect(shape(paletteGroups({ query: '  ', items, actions, data, files }))).toEqual([
      ['switcher', null, ['action-agent', 'action-ws', 'tab-t1', 'tab-t2', 'tab-t3', 'tab-t4']]
    ])
    expect(paletteGroups({ query: '', items: [], actions: [], data: null, files: [] })).toEqual([])
  })

  test('typing lists data first: records, notes, files, then tabs and actions', () => {
    expect(shape(paletteGroups({ query: 'acme r', items, actions, data, files: [] }))).toEqual([
      ['records', 'Records', ['record-companies/r1', 'record-companies/r2']],
      ['notes', 'Notes', ['note-Clients/Acme.md']],
      ['tabs', 'Tabs', ['tab-t3']]
    ])
  })

  test('a tab named exactly what was typed stays on top of the data', () => {
    expect(shape(paletteGroups({ query: 'Acme', items, actions, data, files }))).toEqual([
      ['exact', null, ['tab-t2']],
      ['records', 'Records', ['record-companies/r1', 'record-companies/r2']],
      ['notes', 'Notes', ['note-Clients/Acme.md']],
      // Folders and documents Tamari opens, newest first; not a board.
      ['files', 'Files', ['file-Clients/Acme', 'file-Acme offer']],
      // Tab-name matches before space-name matches.
      ['tabs', 'Tabs', ['tab-t3', 'tab-t4']],
      ['actions', 'Actions', ['action-ws']]
    ])
  })

  test('before the data has answered, and when it finds nothing, the tabs and actions still list', () => {
    const local = [
      ['exact', null, ['tab-t2']],
      ['tabs', 'Tabs', ['tab-t3', 'tab-t4']],
      ['actions', 'Actions', ['action-ws']]
    ]
    expect(shape(paletteGroups({ query: 'acme', items, actions, data: null, files: [] }))).toEqual(local)
    expect(shape(paletteGroups({ query: 'acme', items, actions, data: { records: [], notes: [] }, files: [] }))).toEqual(local)
    expect(paletteGroups({ query: 'zzz', items, actions, data: { records: [], notes: [] }, files })).toEqual([])
  })

  test('each local group is cut: eight tabs, four files', () => {
    const many = Array.from({ length: 20 }, (_, i) => tab(`m${i}`, `Report ${i}`, 'Reports'))
    const manyFiles = Array.from({ length: 9 }, (_, i) => file(`Report ${i}`, 'doc', `2026-12-0${i + 1} 10:00`))
    const groups = paletteGroups({ query: 'report', items: many, actions: [], data: null, files: manyFiles })
    expect(groups.map(g => [g.id, g.results.length])).toEqual([
      ['files', 4],
      ['tabs', 8]
    ])
    expect(groups[0]!.results[0]!.key).toBe('file-Report 8')
  })

  test('two records with the same key in different collections are different rows', () => {
    const same = { records: [record('1', 'Anna'), { ...record('1', 'Anna'), collection: 'people' }], notes: [] }
    const keys = paletteGroups({ query: 'anna', items: [], actions: [], data: same, files: [] })[0]!.results.map(r => r.key)
    expect(new Set(keys).size).toBe(2)
  })
})

describe('matchesQuery', () => {
  test('an empty query matches everything', () => {
    expect(matchesQuery('', 'Floorplan', 'Floorplan')).toBe(true)
  })
  test('matches the tab title or the space name, ignoring case', () => {
    expect(matchesQuery('floor', 'Floorplan', 'Events')).toBe(true)
    expect(matchesQuery('EVENTS', 'Floorplan', 'Events')).toBe(true)
  })
  test('every word has to match somewhere', () => {
    expect(matchesQuery('floor events', 'Floorplan', 'Events')).toBe(true)
    expect(matchesQuery('floor budget', 'Floorplan', 'Events')).toBe(false)
  })
})

describe('rankMatch', () => {
  test('the tab named exactly that comes first, then tab-name matches, then space-name matches', () => {
    expect(rankMatch('Data', 'Data', 'DTO')).toBe(0)
    expect(rankMatch('data', 'Data duplicates', 'DTO')).toBe(1)
    expect(rankMatch('data', 'Partners', 'Data')).toBe(2)
  })
  test('words split across tab and space still match, after tab-only matches', () => {
    expect(rankMatch('pipeline partners', 'Pipeline', 'Partners')).toBe(2)
  })
  test('no match is null', () => {
    expect(rankMatch('budget', 'Floorplan', 'Events')).toBeNull()
  })
})
