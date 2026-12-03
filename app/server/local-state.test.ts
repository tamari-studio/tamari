import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Catalog } from '../lib/types'
import * as shell from './local-state'

const catalog: Catalog = {
  spaces: [
    { id: 'ops', slug: 'operations', folder: 'ops', previousSlugs: [], position: 0, name: 'Ops', theme: {} },
    { id: 'notes', slug: 'notes', folder: 'notes', previousSlugs: [], position: 1, name: 'Notes', theme: {} }
  ],
  applets: [
    { ref: 'ops/board', folder: 'ops', name: 'board', kind: 'view', file: 'board.tsx', title: 'Board', requiredEnv: [] },
    { ref: 'ops/list', folder: 'ops', name: 'list', kind: 'view', file: 'list.tsx', title: 'List', requiredEnv: [] },
    { ref: 'ops/count', folder: 'ops', name: 'count', kind: 'widget', file: 'count.widget.tsx', title: 'Count', requiredEnv: [] }
  ]
}

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tamari-local-state-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const seeded = (home: shell.LocalState['home'] = 'local') => {
  const state = shell.emptyState(home)
  shell.seed(state, catalog)
  return state
}

test('a new space starts with its widgets tab, its widgets on the grid and its first view, once', () => {
  const state = seeded()
  const workspace = shell.workspaceOf(state, catalog)
  expect(workspace.spaces.map(s => s.id)).toEqual(['ops', 'notes'])
  expect(workspace.tabs.filter(t => t.spaceId === 'ops').map(t => t.ref)).toEqual(['widgets', 'view:ops/board'])
  expect(workspace.tabs.filter(t => t.spaceId === 'notes')).toEqual([])
  expect(workspace.layouts).toEqual([{ spaceId: 'ops', widgets: [{ ref: 'ops/count' }], activeTab: null }])
  // Closing a starting tab stays closed: seeding happens once per space.
  shell.closeTab(state, workspace.tabs[0]!.id)
  expect(shell.seed(state, catalog)).toBe(false)
  expect(state.tabs.map(t => t.ref)).toEqual(['view:ops/board'])
})

test('the state survives a restart, and a file that can not be read is kept aside', () => {
  const file = join(temp(), 'shell.json')
  const state = seeded()
  shell.openTab(state, 'ops', 'view:ops/list', { q: 'x' })
  shell.setName(state, 'Acme')
  shell.writeState(file, state)
  const again = shell.readState(file, 'database')
  expect(again.home).toBe('local')
  expect(again.tabs.map(t => t.ref)).toEqual(['widgets', 'view:ops/board', 'view:ops/list'])
  expect(again.settings.name).toBe('Acme')

  writeFileSync(file, '{ not json')
  expect(shell.readState(file, 'local').tabs).toEqual([])
  expect(existsSync(file)).toBe(false)
  expect(readdirSync(join(file, '..')).some(name => name.startsWith('shell.json.unreadable-'))).toBe(true)
})

test('opening a tab twice gives the same tab; moving one to a space that has it just closes it', () => {
  const state = seeded()
  const first = shell.openTab(state, 'notes', 'view:ops/list')
  expect(shell.openTab(state, 'notes', 'view:ops/list', { a: 1 }).id).toBe(first.id)
  expect(first.params).toEqual({ a: 1 })
  const board = state.tabs.find(t => t.spaceId === 'ops' && t.ref === 'view:ops/board')!
  expect(shell.moveTab(state, board.id, 'notes').spaceId).toBe('notes')
  const list = shell.openTab(state, 'ops', 'view:ops/list')
  expect(shell.moveTab(state, list.id, 'notes').id).toBe(first.id)
  expect(state.tabs.filter(t => t.spaceId === 'ops').map(t => t.ref)).toEqual(['widgets'])
  expect(() => shell.setTabParams(state, 'nope', null)).toThrow(shell.LocalNotFound)
})

test('ordering tabs skips ids of other spaces, and a moved widget gives its new space a widgets tab', () => {
  const state = seeded()
  const [widgets, board] = state.tabs
  shell.orderTabs(state, 'ops', [board!.id, 'someone-elses', widgets!.id])
  expect(shell.workspaceOf(state, catalog).tabs.map(t => t.ref)).toEqual(['view:ops/board', 'widgets'])
  shell.setLayout(state, 'ops', { widgets: [{ ref: 'ops/count', w: 4, h: 2 }] })
  shell.moveWidget(state, 'ops', 'notes', 'ops/count')
  expect(state.layouts.find(l => l.spaceId === 'ops')!.widgets).toEqual([])
  expect(state.layouts.find(l => l.spaceId === 'notes')!.widgets).toEqual([{ ref: 'ops/count', w: 4, h: 2 }])
  expect(state.tabs.some(t => t.spaceId === 'notes' && t.ref === 'widgets')).toBe(true)
})

test('a local home keeps no replay list: everything in it is copied when a database first connects', () => {
  const state = seeded('local')
  shell.openTab(state, 'notes', 'view:ops/list')
  shell.setName(state, 'Acme')
  expect(state.pending).toEqual([])
  const ops = shell.allAsOps(state, false)
  expect(ops.filter(o => o.op === 'openTab').length).toBe(3)
  expect(ops.some(o => o.op === 'order' && o.spaceId === 'ops')).toBe(true)
  expect(ops).toContainEqual({ op: 'name', name: 'Acme' })
  // Into a database shared with others, nothing that would replace what is there.
  expect(shell.allAsOps(state, true).every(o => o.op === 'openTab' || o.op === 'layout')).toBe(true)
})

test('with a database as home, changes wait in a short list until they are replayed', () => {
  const state = seeded('database')
  // No copy of the database yet: the tabs shown are a guess, so only an opened tab is kept.
  shell.setLayout(state, 'ops', { widgets: [] })
  shell.openTab(state, 'notes', 'view:ops/list')
  expect(state.pending).toEqual([{ op: 'openTab', spaceId: 'notes', ref: 'view:ops/list', params: null }])
  // Nothing replaces the copy while a change still waits.
  expect(shell.snapshot(state, { workspace: { spaces: [], tabs: [], layouts: [] } })).toBe(false)

  state.pending = []
  const workspace = shell.workspaceOf(state, catalog)
  expect(shell.snapshot(state, { workspace: { ...workspace, spaces: workspace.spaces.map(s => (s.id === 'ops' ? { ...s, name: 'Operations', symbol: 'rocket' } : s)) } })).toBe(true)
  expect(shell.workspaceOf(state, catalog).spaces[0]).toMatchObject({ id: 'ops', name: 'Operations', symbol: 'rocket' })

  // One change per thing: the later one wins.
  shell.setLayout(state, 'ops', { widgets: [{ ref: 'ops/count' }] })
  shell.setLayout(state, 'ops', { activeTab: 'widgets' })
  shell.setName(state, 'A')
  shell.setName(state, 'B')
  const tab = shell.openTab(state, 'notes', 'view:ops/board')
  shell.setTabParams(state, tab.id, { page: 2 })
  shell.closeTab(state, tab.id)
  expect(state.pending).toEqual([
    { op: 'layout', spaceId: 'ops', widgets: [{ ref: 'ops/count' }], activeTab: 'widgets' },
    { op: 'name', name: 'B' },
    { op: 'closeTab', spaceId: 'notes', ref: 'view:ops/board' }
  ])
})
