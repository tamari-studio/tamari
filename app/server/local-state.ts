// What the shell remembers for a workspace that runs without a database (server/local.ts): the open
// tabs, each space's widgets, and the organisation's name and look, in one JSON file in the
// workspace's local folder (`shell.json`). The spaces themselves come from the build's catalog.
//
// `home` says where this workspace's data lives:
//   'local'     it has never had a database. This file (and store.sqlite, packages/store/local.ts)
//               is the data. When a database connects for the first time, all of it is copied in
//               once (server/local-merge.ts) and the home becomes 'database'.
//   'database'  it has one. This file is then a copy of what the database held when it was last
//               read (`snapshotAt`), so the interface can show before the database is up, plus the
//               changes made meanwhile (`pending`), which are replayed when it connects.
// Until the first copy arrives (home 'database', no snapshot) the tabs shown are the starting ones,
// so only opening a tab is kept for the replay: a layout made from a guess must not replace the real one.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Catalog, OrgSettings, Space, SpaceLayout, SpaceTheme, Tab, TabRef, WidgetPlacement, Workspace } from '../lib/types'

export type LocalOp =
  | { op: 'openTab'; spaceId: string; ref: string; params?: Record<string, unknown> | null }
  | { op: 'closeTab'; spaceId: string; ref: string }
  | { op: 'tabParams'; spaceId: string; ref: string; params: Record<string, unknown> | null }
  | { op: 'order'; spaceId: string; refs: string[] }
  | { op: 'layout'; spaceId: string; widgets?: WidgetPlacement[]; activeTab?: string | null }
  | { op: 'theme'; theme: SpaceTheme }
  | { op: 'name'; name: string | null }

export type LocalState = {
  version: 1
  home: 'local' | 'database'
  // Spaces as the database last had them (names and symbols edited in the app, spaces made there).
  spaces: Space[]
  tabs: Tab[]
  layouts: SpaceLayout[]
  settings: OrgSettings
  // Catalog spaces that already got their starting tabs here.
  seeded: string[]
  pending: LocalOp[]
  snapshotAt: string | null
}

export class LocalNotFound extends Error {}

export const emptyState = (home: LocalState['home']): LocalState => ({
  version: 1,
  home,
  spaces: [],
  tabs: [],
  layouts: [],
  settings: { theme: {}, name: null },
  seeded: [],
  pending: [],
  snapshotAt: null
})

/** The file's state, or a new one with `home` when there is none (or it can't be read). */
export function readState(file: string, home: LocalState['home']): LocalState {
  if (!existsSync(file)) return emptyState(home)
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<LocalState>
    if (raw.version !== 1 || (raw.home !== 'local' && raw.home !== 'database')) throw new Error('not a shell state file')
    return { ...emptyState(raw.home), ...raw } as LocalState
  } catch (err) {
    // Never start over on top of it: the unreadable file is kept next to the new one.
    const aside = `${file}.unreadable-${Date.now()}`
    renameSync(file, aside)
    console.error(`tamari: ${file} could not be read (${err instanceof Error ? err.message : err}); kept as ${aside}`)
    return emptyState(home)
  }
}

/** Written whole and renamed into place, so a crash never leaves half a file. */
export function writeState(file: string, state: LocalState): void {
  mkdirSync(dirname(file), { recursive: true })
  const next = `${file}.next`
  writeFileSync(next, JSON.stringify(state, null, 2), { mode: 0o600 })
  renameSync(next, file)
}

const catalogSpace = (catalog: Catalog, s: Catalog['spaces'][number]): Space => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  folder: s.folder,
  previousSlugs: s.previousSlugs,
  position: s.position,
  theme: s.theme ?? {},
  icon: s.icon ?? null,
  symbol: null,
  // A draft copy shows under the space it copies, as in the database (miso.sync_spaces).
  parentId: s.draftOf ? (catalog.spaces.find(p => p.folder === s.draftOf && !p.draft)?.id ?? null) : null
})

/**
 * Gives every catalog space this file hasn't seen its starting tabs: the widgets tab when it has
 * widgets (with all of them on the grid) and its first view. What the database does for a new space
 * (app.ts, syncCatalogSpaces). True when something was added.
 */
export function seed(state: LocalState, catalog: Catalog): boolean {
  let changed = false
  for (const space of catalog.spaces) {
    if (state.seeded.includes(space.id)) continue
    state.seeded.push(space.id)
    changed = true
    // A space the database already told us about keeps what it had.
    if (state.tabs.some(t => t.spaceId === space.id) || state.layouts.some(l => l.spaceId === space.id)) continue
    const firstView = catalog.applets.find(a => a.folder === space.folder && a.kind === 'view')
    const widgets = catalog.applets.filter(a => a.folder === space.folder && a.kind === 'widget')
    const refs = [...(widgets.length ? ['widgets'] : []), ...(firstView ? [`view:${firstView.ref}`] : [])] as TabRef[]
    refs.forEach((ref, position) => state.tabs.push({ id: crypto.randomUUID(), spaceId: space.id, ref, position, params: null }))
    if (widgets.length) state.layouts.push({ spaceId: space.id, widgets: widgets.map(w => ({ ref: w.ref })), activeTab: null })
  }
  return changed
}

/** The workspace as the shell shows it: the catalog's spaces (with what the database last said about them) and this file's tabs and layouts. */
export function workspaceOf(state: LocalState, catalog: Catalog): Workspace {
  const known = new Map(state.spaces.map(s => [s.id, s]))
  const listed = new Set(catalog.spaces.map(s => s.id))
  const spaces = [
    ...catalog.spaces.map(s => {
      const from = known.get(s.id)
      return from ? { ...catalogSpace(catalog, s), name: from.name, symbol: from.symbol } : catalogSpace(catalog, s)
    }),
    // Spaces made in the app (no folder) and subspaces, which only the database knows.
    ...state.spaces.filter(s => !listed.has(s.id) && s.folder === null)
  ].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
  const ids = new Set(spaces.map(s => s.id))
  return {
    spaces,
    tabs: state.tabs.filter(t => ids.has(t.spaceId)).sort((a, b) => a.position - b.position),
    layouts: state.layouts.filter(l => ids.has(l.spaceId))
  }
}

const sameTab = (a: { spaceId: string; ref: string }, b: { spaceId: string; ref: string }) => a.spaceId === b.spaceId && a.ref === b.ref

// One pending change per thing: a later one replaces an earlier one of the same kind, so the list
// stays as long as the workspace is big, however long it runs without a database.
function record(state: LocalState, op: LocalOp): void {
  // A local home has no replay list: everything in the file is copied when a database first connects.
  if (state.home === 'local') return
  if (!state.snapshotAt && op.op !== 'openTab') return
  const replaces = (old: LocalOp): boolean => {
    if (op.op === 'openTab' || op.op === 'closeTab') return (old.op === 'openTab' || old.op === 'closeTab' || old.op === 'tabParams') && sameTab(old, op)
    if (op.op === 'tabParams') return old.op === 'tabParams' && sameTab(old, op)
    if (op.op === 'order' || op.op === 'layout') return old.op === op.op && old.spaceId === op.spaceId
    return old.op === op.op
  }
  let next = op
  if (op.op === 'layout') {
    const before = state.pending.find((old): old is Extract<LocalOp, { op: 'layout' }> => old.op === 'layout' && old.spaceId === op.spaceId)
    if (before) next = { ...before, ...op }
  }
  if (op.op === 'tabParams') {
    // Still to be opened in the database: the params ride on the open.
    const open = state.pending.find((old): old is Extract<LocalOp, { op: 'openTab' }> => old.op === 'openTab' && sameTab(old, op))
    if (open) {
      open.params = op.params
      return
    }
  }
  state.pending = [...state.pending.filter(old => !replaces(old)), next]
}

const tabById = (state: LocalState, id: string): Tab => {
  const tab = state.tabs.find(t => t.id === id)
  if (!tab) throw new LocalNotFound('No such tab.')
  return tab
}

const lastPosition = (state: LocalState, spaceId: string): number => Math.max(-1, ...state.tabs.filter(t => t.spaceId === spaceId).map(t => t.position))

export function openTab(state: LocalState, spaceId: string, ref: TabRef, params?: Record<string, unknown>): Tab {
  const existing = state.tabs.find(t => t.spaceId === spaceId && t.ref === ref)
  if (existing) {
    if (params !== undefined) {
      existing.params = params
      record(state, { op: 'tabParams', spaceId, ref, params })
    }
    return existing
  }
  const tab: Tab = { id: crypto.randomUUID(), spaceId, ref, position: lastPosition(state, spaceId) + 1, params: params ?? null }
  state.tabs.push(tab)
  record(state, { op: 'openTab', spaceId, ref, params: params ?? null })
  return tab
}

export function setTabParams(state: LocalState, id: string, params: Record<string, unknown> | null): Tab {
  const tab = tabById(state, id)
  tab.params = params
  record(state, { op: 'tabParams', spaceId: tab.spaceId, ref: tab.ref, params })
  return tab
}

export function closeTab(state: LocalState, id: string): void {
  const tab = state.tabs.find(t => t.id === id)
  if (!tab) return
  state.tabs = state.tabs.filter(t => t !== tab)
  record(state, { op: 'closeTab', spaceId: tab.spaceId, ref: tab.ref })
}

/** Moves a tab to another space; when that space already has the view open, the moved one just closes. */
export function moveTab(state: LocalState, id: string, spaceId: string): Tab {
  const tab = tabById(state, id)
  if (tab.spaceId === spaceId) return tab
  const there = state.tabs.find(t => t.spaceId === spaceId && t.ref === tab.ref)
  closeTab(state, id)
  return there ?? openTab(state, spaceId, tab.ref, tab.params ?? undefined)
}

export function orderTabs(state: LocalState, spaceId: string, ids: string[]): void {
  const own = new Map(state.tabs.filter(t => t.spaceId === spaceId).map(t => [t.id, t]))
  ids.forEach((id, position) => {
    const tab = own.get(id)
    if (tab) tab.position = position
  })
  const refs = state.tabs.filter(t => t.spaceId === spaceId).sort((a, b) => a.position - b.position).map(t => t.ref)
  record(state, { op: 'order', spaceId, refs })
}

export function setLayout(state: LocalState, spaceId: string, change: { widgets?: WidgetPlacement[]; activeTab?: string | null }): SpaceLayout {
  let layout = state.layouts.find(l => l.spaceId === spaceId)
  if (!layout) state.layouts.push((layout = { spaceId, widgets: [], activeTab: null }))
  if (change.widgets !== undefined) layout.widgets = change.widgets
  if (change.activeTab !== undefined) layout.activeTab = change.activeTab
  record(state, { op: 'layout', spaceId, ...change })
  return layout
}

/** Takes a widget off one space's grid and puts it at the end of another's, which gets a widgets tab. */
export function moveWidget(state: LocalState, from: string, to: string, ref: string): void {
  const source = state.layouts.find(l => l.spaceId === from)
  const placed = source?.widgets.find(w => w.ref === ref)
  if (source && placed) setLayout(state, from, { widgets: source.widgets.filter(w => w.ref !== ref) })
  const target = state.layouts.find(l => l.spaceId === to)?.widgets ?? []
  if (!target.some(w => w.ref === ref)) setLayout(state, to, { widgets: [...target, placed ?? { ref }] })
  if (!state.tabs.some(t => t.spaceId === to && t.ref === 'widgets')) {
    state.tabs.push({ id: crypto.randomUUID(), spaceId: to, ref: 'widgets', position: -1, params: null })
    record(state, { op: 'openTab', spaceId: to, ref: 'widgets' })
  }
}

export function setTheme(state: LocalState, theme: SpaceTheme): OrgSettings {
  state.settings = { ...state.settings, theme }
  record(state, { op: 'theme', theme })
  return state.settings
}

export function setName(state: LocalState, name: string | null): OrgSettings {
  state.settings = { ...state.settings, name }
  record(state, { op: 'name', name })
  return state.settings
}

/**
 * Everything a local home holds, as changes to make in a database it is copied into: every tab, each
 * space's tab order and widgets, the name and the look. `additive` (a database that isn't this
 * workspace's own) leaves out what would replace something there: the order and the organisation's settings.
 */
export function allAsOps(state: LocalState, additive: boolean): LocalOp[] {
  const ops: LocalOp[] = []
  const bySpace = new Map<string, Tab[]>()
  for (const tab of [...state.tabs].sort((a, b) => a.position - b.position)) bySpace.set(tab.spaceId, [...(bySpace.get(tab.spaceId) ?? []), tab])
  for (const [spaceId, tabs] of bySpace) {
    for (const tab of tabs) ops.push({ op: 'openTab', spaceId, ref: tab.ref, params: tab.params })
    if (!additive) ops.push({ op: 'order', spaceId, refs: tabs.map(t => t.ref) })
  }
  for (const layout of state.layouts) ops.push({ op: 'layout', spaceId: layout.spaceId, widgets: layout.widgets })
  if (!additive) {
    if (Object.keys(state.settings.theme).length) ops.push({ op: 'theme', theme: state.settings.theme })
    if (state.settings.name) ops.push({ op: 'name', name: state.settings.name })
  }
  return ops
}

/** Replaces the copy with what the database holds now. Only when nothing waits to be replayed. */
export function snapshot(state: LocalState, from: { workspace?: Workspace; settings?: OrgSettings }, now = new Date()): boolean {
  if (state.home !== 'database' || state.pending.length) return false
  if (from.workspace) {
    state.spaces = from.workspace.spaces
    state.tabs = from.workspace.tabs
    state.layouts = from.workspace.layouts
    // The database seeded them itself: nothing here is "new" any more.
    state.seeded = [...new Set([...state.seeded, ...from.workspace.spaces.map(s => s.id)])]
    state.snapshotAt = now.toISOString()
  }
  if (from.settings) state.settings = from.settings
  return true
}
