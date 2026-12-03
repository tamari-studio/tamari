import { expect, test } from 'bun:test'
import type { MiddlewareHandler } from 'hono'

import { MAX_ROWS, type TableData, type TableInfo, type TableRow } from '../lib/tables'
import type { Catalog, MemberTier, SpaceAccessRule, Tab } from '../lib/types'
import { createApp } from './app'
import type { AuthEnv } from './auth'
import { memorySpaceAccessStore } from './space-access-testing'
import type { StoredRow, TablesStore } from './tables'

const catalog: Catalog = {
  spaces: [
    { id: 'sp-ops', slug: 'ops', folder: 'ops', previousSlugs: [], position: 0, name: 'Ops', theme: {} },
    { id: 'sp-board', slug: 'board', folder: 'board', previousSlugs: [], position: 1, name: 'Board', theme: {}, minTier: 'admin' }
  ],
  applets: []
}

// A space an admin added in the app (no folder), and a subspace of each catalog space.
const NO_CODE = `space-${'a'.repeat(32)}`
const SPACES = [
  { id: 'sp-ops', parentId: null },
  { id: 'sp-board', parentId: null },
  { id: NO_CODE, parentId: null },
  { id: 'sub-hiring', parentId: 'sp-ops' },
  { id: 'sub-pay', parentId: 'sp-board' }
]

// miso.records and miso.tabs in memory. It enforces nothing: what a member may reach is the
// routes' job here, and row level security's in the database.
function memoryStore() {
  const records = new Map<string, StoredRow & { collection: string }>()
  const tabs: Tab[] = []
  let clock = 0
  const id = (collection: string, key: string) => `${collection}\n${key}`
  const store: TablesStore = {
    async space(spaceId) {
      return SPACES.find(s => s.id === spaceId) ?? null
    },
    async get(collection, key) {
      return records.get(id(collection, key)) ?? null
    },
    async list(collection, spaceId) {
      return [...records.values()]
        .filter(r => r.collection === collection && (spaceId === undefined || r.spaceId === spaceId))
        .sort((a, b) => (a.key < b.key ? -1 : 1))
    },
    async count(collection, spaceId) {
      return [...records.values()].filter(r => r.collection === collection && r.spaceId === spaceId).length
    },
    async put(collection, key, data, spaceId) {
      const row = { collection, key, data, spaceId, updatedAt: new Date(++clock * 1000).toISOString() }
      records.set(id(collection, key), row)
      return row
    },
    async putMany(collection, rows, spaceId) {
      for (const r of rows) await store.put(collection, r.key, r.data, spaceId)
    },
    async remove(collection, key, spaceId) {
      if (records.get(id(collection, key))?.spaceId === spaceId) records.delete(id(collection, key))
    },
    async removeAll(collection, spaceId) {
      for (const [k, r] of records) if (r.collection === collection && r.spaceId === spaceId) records.delete(k)
    },
    async openTab(spaceId, ref, params) {
      const existing = tabs.find(t => t.spaceId === spaceId && t.ref === ref)
      if (existing) return existing
      const tab: Tab = { id: `tab-${tabs.length + 1}`, spaceId, ref: ref as Tab['ref'], position: tabs.filter(t => t.spaceId === spaceId).length, params }
      tabs.push(tab)
      return tab
    },
    async setTabParams(ref, params) {
      for (const tab of tabs) if (tab.ref === ref) tab.params = params
    },
    async closeTabs(ref) {
      for (let i = tabs.length - 1; i >= 0; i--) if (tabs[i]!.ref === ref) tabs.splice(i, 1)
    }
  }
  return { store, records, tabs }
}

type Memory = ReturnType<typeof memoryStore>

function appAs(tier: MemberTier, memory: Memory, rules: SpaceAccessRule[] = []) {
  const signedIn: MiddlewareHandler<AuthEnv> = async (c, next) => {
    c.set('user', { id: 'u1', email: null, name: null, avatarUrl: null, tier, status: 'active', token: 'tok' })
    await next()
  }
  const access = memorySpaceAccessStore(rules)
  return createApp({ catalog, modules: {}, commit: null, builtAt: '', requireUser: signedIn, spaceAccessStore: () => access, tablesStore: () => memory.store })
}

const send = (method: string, body?: unknown) => ({ method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error

async function makeTable(app: ReturnType<typeof appAs>, spaceId = 'sp-ops', name = 'Suppliers') {
  const res = await app.request(`/api/spaces/${spaceId}/tables`, send('POST', { name }))
  expect(res.status).toBe(200)
  return (await res.json()) as { table: TableInfo; tab: Tab }
}

const stored = (memory: Memory) => [...memory.records.values()].map(r => `${r.collection}/${r.key} on ${r.spaceId}`)

test('a new table is a record in `tables` on the space, with one text column and its own tab', async () => {
  const memory = memoryStore()
  const { table, tab } = await makeTable(appAs('member', memory), 'sp-ops', '  Our suppliers ')
  expect(table).toMatchObject({ name: 'Our suppliers', home: 'sp-ops', spaceId: 'sp-ops', columns: [{ id: 'name', name: 'Name', type: 'text' }] })
  expect(table.id).toMatch(/^our-suppliers-[a-z0-9]{6}$/)
  expect(tab).toMatchObject({ spaceId: 'sp-ops', ref: `view:_table/${table.id}`, params: { name: 'Our suppliers' } })
  expect(stored(memory)).toEqual([`tables/${table.id} on sp-ops`])
})

test('a table works in a space without code, and a subspace saves its table on its parent', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const plain = await makeTable(app, NO_CODE, 'Venues')
  expect(plain.table).toMatchObject({ home: NO_CODE, spaceId: NO_CODE })
  const sub = await makeTable(app, 'sub-hiring', 'Candidates')
  expect(sub.table).toMatchObject({ home: 'sub-hiring', spaceId: 'sp-ops' })
  expect(sub.tab.spaceId).toBe('sub-hiring')
  await makeTable(app, 'sp-ops', 'Suppliers')

  // Each space lists the tables made in it, not its parent's or its subspace's.
  const names = async (spaceId: string) => ((await (await app.request(`/api/spaces/${spaceId}/tables`)).json()) as TableInfo[]).map(t => t.name)
  expect(await names('sub-hiring')).toEqual(['Candidates'])
  expect(await names('sp-ops')).toEqual(['Suppliers'])
  expect(await names(NO_CODE)).toEqual(['Venues'])
})

test('making a table checks the name and the space', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  for (const body of [{}, { name: '' }, { name: '   ' }, { name: 7 }, { name: 'x'.repeat(81) }]) {
    expect((await app.request('/api/spaces/sp-ops/tables', send('POST', body))).status).toBe(400)
  }
  expect((await app.request('/api/spaces/sp-ops/tables', { method: 'POST', body: '[1]' })).status).toBe(400)
  expect((await app.request('/api/spaces/sp-nowhere/tables', send('POST', { name: 'A' }))).status).toBe(404)
  expect(memory.records.size).toBe(0)
  expect(memory.tabs).toEqual([])
})

test('rows are added, edited cell by cell and deleted, each value coerced to its column', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app)
  const base = `/api/tables/${table.id}`
  const columns = [...table.columns, { name: 'Rating', type: 'number' }, { name: 'Active', type: 'checkbox' }, { name: 'Stage', type: 'choice', options: ['New', 'Signed'] }, { name: 'Site', type: 'link' }, { name: 'Since', type: 'date' }]
  const patched = (await (await app.request(base, send('PATCH', { columns }))).json()) as TableInfo
  expect(patched.columns.map(c => c.id)).toEqual(['name', 'rating', 'active', 'stage', 'site', 'since'])

  const added = (await (await app.request(`${base}/rows`, send('POST', { values: { name: 'Acme', rating: '4,5', site: 'acme.com' } }))).json()) as TableRow
  expect(added.values).toEqual({ name: 'Acme', rating: 4.5, site: 'https://acme.com' })
  expect(added.key).toMatch(/^r-[a-z0-9]{9}-[a-z0-9]{4}$/)
  const empty = (await (await app.request(`${base}/rows`, send('POST', {}))).json()) as TableRow
  expect(empty.values).toEqual({})

  // One cell: the others stay as they were saved.
  const edited = (await (await app.request(`${base}/rows/${added.key}`, send('PATCH', { values: { stage: 'signed', active: true, since: '2026-03-31' } }))).json()) as TableRow
  expect(edited.values).toEqual({ name: 'Acme', rating: 4.5, site: 'https://acme.com', stage: 'Signed', active: true, since: '2026-03-31' })
  const cleared = (await (await app.request(`${base}/rows/${added.key}`, send('PATCH', { values: { rating: '' } }))).json()) as TableRow
  expect(cleared.values).toEqual({ name: 'Acme', site: 'https://acme.com', stage: 'Signed', active: true, since: '2026-03-31' })
  expect(memory.records.get(`table.${table.id}\n${added.key}`)!.data).toEqual(cleared.values)

  const read = (await (await app.request(base)).json()) as TableData
  expect(read.rows.map(r => r.key).sort()).toEqual([added.key, empty.key].sort())
  expect(memory.records.get(`table.${table.id}\n${added.key}`)).toMatchObject({ spaceId: 'sp-ops' })

  expect((await app.request(`${base}/rows/${empty.key}`, send('DELETE'))).status).toBe(200)
  expect(((await (await app.request(base)).json()) as TableData).rows.map(r => r.key)).toEqual([added.key])
})

test('a row save refuses values that do not fit, columns the table lacks and keys that are not rows', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app)
  const base = `/api/tables/${table.id}`
  await app.request(base, send('PATCH', { columns: [...table.columns, { name: 'Rating', type: 'number' }, { name: 'Since', type: 'date' }] }))
  const row = (await (await app.request(`${base}/rows`, send('POST', { values: { name: 'Acme' } }))).json()) as TableRow

  const bad = await app.request(`${base}/rows/${row.key}`, send('PATCH', { values: { rating: 'lots' } }))
  expect(bad.status).toBe(400)
  expect(await errorOf(bad)).toBe('Rating needs a number, and "lots" isn\'t one.')
  for (const values of [{ since: '31/03/2026' }, { secret: 'x' }, { name: { a: 1 } }, 'name', null, [1]]) {
    expect((await app.request(`${base}/rows/${row.key}`, send('PATCH', { values }))).status).toBe(400)
    expect((await app.request(`${base}/rows`, send('POST', { values }))).status).toBe(400)
  }
  expect((await app.request(`${base}/rows/${row.key}`, send('PATCH', {}))).status).toBe(400)
  // A key that isn't a row key never reaches the store; a row that is gone is a 404.
  expect((await app.request(`${base}/rows/..%2Ftables`, send('PATCH', { values: { name: 'x' } }))).status).toBe(400)
  expect((await app.request(`${base}/rows/NOPE`, send('DELETE'))).status).toBe(400)
  expect((await app.request(`${base}/rows/r-000000000-zzzz`, send('PATCH', { values: { name: 'x' } }))).status).toBe(404)
  expect(memory.records.get(`table.${table.id}\n${row.key}`)!.data).toEqual({ name: 'Acme' })
  expect(memory.records.size).toBe(2)
})

test('a table id that is not one is refused, and one that names nothing is a 404', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  await memory.store.put('tables', 'not-a-table', { some: 'other record' }, 'sp-ops')
  for (const [method, path, body] of [
    ['GET', '', undefined],
    ['PATCH', '', { name: 'A' }],
    ['DELETE', '', undefined],
    ['POST', '/rows', {}],
    ['POST', '/tab', {}],
    ['PATCH', '/rows/r-000000000-zzzz', { values: {} }],
    ['DELETE', '/rows/r-000000000-zzzz', undefined]
  ] as const) {
    expect((await app.request(`/api/tables/Bad%20Id${path}`, send(method, body))).status).toBe(400)
    expect((await app.request(`/api/tables/missing-abc123${path}`, send(method, body))).status).toBe(404)
    // A record in `tables` that isn't a table definition (another space's own collection of that name).
    expect((await app.request(`/api/tables/not-a-table${path}`, send(method, body))).status).toBe(404)
  }
  expect(memory.records.size).toBe(1)
})

test('columns are renamed and reordered without touching rows, and a removed column takes its values with it', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app)
  const base = `/api/tables/${table.id}`
  await app.request(base, send('PATCH', { columns: [...table.columns, { name: 'Rating', type: 'number' }, { name: 'Notes', type: 'text' }] }))
  const a = (await (await app.request(`${base}/rows`, send('POST', { values: { name: 'Acme', rating: 4, notes: 'private' } }))).json()) as TableRow
  const b = (await (await app.request(`${base}/rows`, send('POST', { values: { name: 'Beta' } }))).json()) as TableRow
  const before = memory.records.get(`table.${table.id}\n${b.key}`)!.updatedAt

  const next = (await (await app.request(base, send('PATCH', { columns: [{ id: 'rating', name: 'Score' }, { id: 'name', name: 'Supplier' }] }))).json()) as TableInfo
  expect(next.columns).toEqual([
    { id: 'rating', name: 'Score', type: 'number' },
    { id: 'name', name: 'Supplier', type: 'text' }
  ])
  expect(memory.records.get(`table.${table.id}\n${a.key}`)!.data).toEqual({ name: 'Acme', rating: 4 })
  // A row that held nothing in the removed column is not saved again (no needless version).
  expect(memory.records.get(`table.${table.id}\n${b.key}`)!.updatedAt).toBe(before)

  for (const columns of ['x', [{ name: '' }], [{ id: 'name', name: 'Supplier', type: 'number' }], [{ name: 'A', type: 'text' }, { name: 'a', type: 'text' }], [{ name: 'S', type: 'choice' }]]) {
    expect((await app.request(base, send('PATCH', { columns }))).status).toBe(400)
  }
  expect((await app.request(base, send('PATCH', {}))).status).toBe(400)
  expect(((await (await app.request(base)).json()) as TableData).table.columns).toEqual(next.columns)
})

test('renaming a table renames its tab, and the name is checked', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app)
  const renamed = (await (await app.request(`/api/tables/${table.id}`, send('PATCH', { name: ' Vendors ' }))).json()) as TableInfo
  expect(renamed).toMatchObject({ id: table.id, name: 'Vendors', columns: table.columns })
  expect(memory.tabs[0]!.params).toEqual({ name: 'Vendors' })
  expect((await app.request(`/api/tables/${table.id}`, send('PATCH', { name: '' }))).status).toBe(400)
  expect((await app.request(`/api/tables/${table.id}`, send('PATCH', { name: 5 }))).status).toBe(400)
})

test('a full table takes no more rows', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app)
  await memory.store.putMany(`table.${table.id}`, Array.from({ length: MAX_ROWS }, (_, i) => ({ key: `r-${String(i).padStart(9, '0')}-aaaa`, data: {} })), 'sp-ops')
  const res = await app.request(`/api/tables/${table.id}/rows`, send('POST', {}))
  expect(res.status).toBe(400)
  expect(await errorOf(res)).toContain('1,000 rows at most')
})

test('deleting a table deletes its rows, its definition and its tab, and nothing of another table', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app)
  const other = await makeTable(app, 'sp-ops', 'Venues')
  await app.request(`/api/tables/${table.id}/rows`, send('POST', { values: { name: 'Acme' } }))
  await app.request(`/api/tables/${other.table.id}/rows`, send('POST', { values: { name: 'Hall' } }))

  expect((await app.request(`/api/tables/${table.id}`, send('DELETE'))).status).toBe(200)
  expect(stored(memory).map(s => s.split('/')[0]).sort()).toEqual([`table.${other.table.id}`, 'tables'])
  expect(memory.tabs.map(t => t.ref)).toEqual([`view:_table/${other.table.id}`])
  expect((await app.request(`/api/tables/${table.id}`)).status).toBe(404)
})

test('a closed table tab opens again in the space the table was made in', async () => {
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app, 'sub-hiring', 'Candidates')
  await memory.store.closeTabs(`view:_table/${table.id}`)
  const tab = (await (await app.request(`/api/tables/${table.id}/tab`, send('POST', {}))).json()) as Tab
  expect(tab).toMatchObject({ spaceId: 'sub-hiring', ref: `view:_table/${table.id}`, params: { name: 'Candidates' } })
  expect(memory.tabs).toHaveLength(1)
})

// --- The access rule: no table without the space ---------------------------------------------

// Every table route, tried on a table of `tableId` and on space `spaceId`.
async function everyRoute(app: ReturnType<typeof appAs>, spaceId: string, tableId: string, rowKey: string): Promise<number[]> {
  const calls: [string, string, unknown?][] = [
    ['GET', `/api/spaces/${spaceId}/tables`],
    ['POST', `/api/spaces/${spaceId}/tables`, { name: 'Sneaky' }],
    ['GET', `/api/tables/${tableId}`],
    ['PATCH', `/api/tables/${tableId}`, { name: 'Renamed' }],
    ['PATCH', `/api/tables/${tableId}`, { columns: [] }],
    ['POST', `/api/tables/${tableId}/tab`, {}],
    ['POST', `/api/tables/${tableId}/rows`, { values: { name: 'x' } }],
    ['PATCH', `/api/tables/${tableId}/rows/${rowKey}`, { values: { name: 'x' } }],
    ['DELETE', `/api/tables/${tableId}/rows/${rowKey}`],
    ['DELETE', `/api/tables/${tableId}`]
  ]
  const statuses: number[] = []
  for (const [method, path, body] of calls) statuses.push((await app.request(path, send(method, body))).status)
  return statuses
}

async function seeded(spaceId: string) {
  const memory = memoryStore()
  const { table } = await makeTable(appAs('owner', memory), spaceId, 'Salaries')
  const row = (await (await appAs('owner', memory).request(`/api/tables/${table.id}/rows`, send('POST', { values: { name: 'CEO' } }))).json()) as TableRow
  const snapshot = () => JSON.stringify([[...memory.records.values()], memory.tabs])
  return { memory, table, row, snapshot }
}

test("a member reads and writes nothing of a table in a space their role doesn't see", async () => {
  const { memory, table, row, snapshot } = await seeded('sp-board')
  const before = snapshot()
  expect(await everyRoute(appAs('member', memory), 'sp-board', table.id, row.key)).toEqual(Array(10).fill(403))
  expect(snapshot()).toBe(before)
  // An admin sees the space (minTier admin) and gets through.
  expect((await appAs('admin', memory).request(`/api/tables/${table.id}`)).status).toBe(200)
})

test('a rule on the Space access page closes a table to everyone the rule leaves out, also in a space without code', async () => {
  for (const spaceId of ['sp-ops', NO_CODE]) {
    const { memory, table, row, snapshot } = await seeded(spaceId)
    const rules: SpaceAccessRule[] = [{ spaceId, tiers: ['admin'], departments: [], people: [], members: [] }]
    const before = snapshot()
    expect(await everyRoute(appAs('member', memory, rules), spaceId, table.id, row.key)).toEqual(Array(10).fill(403))
    expect(snapshot()).toBe(before)
    expect((await appAs('member', memory).request(`/api/tables/${table.id}`)).status).toBe(200)
  }
})

test("a subspace's table is closed to someone who doesn't see the parent space", async () => {
  const { memory, table, row, snapshot } = await seeded('sub-pay')
  expect(table).toMatchObject({ home: 'sub-pay', spaceId: 'sp-board' })
  const before = snapshot()
  expect(await everyRoute(appAs('member', memory), 'sub-pay', table.id, row.key)).toEqual(Array(10).fill(403))
  expect(snapshot()).toBe(before)
})

test('a table saved on one space but claiming another as home needs both', async () => {
  // Someone who writes miso.records directly could save a definition on a space they see with
  // `home` set to one they don't: the routes still ask for both.
  const memory = memoryStore()
  await memory.store.put('tables', 'odd-abc123', { name: 'Odd', home: 'sp-board', columns: [] }, 'sp-ops')
  expect((await appAs('member', memory).request('/api/tables/odd-abc123')).status).toBe(403)
  expect((await appAs('member', memory).request('/api/tables/odd-abc123/tab', send('POST', {}))).status).toBe(403)
  expect(memory.tabs).toEqual([])
})

test("a table never reaches rows saved on another space, whatever its collection holds", async () => {
  // The store here enforces nothing, so this is the routes' own doing: rows in a table's
  // collection that are saved on another space are not read, changed, counted or deleted.
  const memory = memoryStore()
  const app = appAs('member', memory)
  const { table } = await makeTable(app)
  const mine = (await (await app.request(`/api/tables/${table.id}/rows`, send('POST', { values: { name: 'Acme' } }))).json()) as TableRow
  const foreign = 'r-000000000-zzzz'
  await memory.store.put(`table.${table.id}`, foreign, { name: 'Board only' }, 'sp-board')

  expect(((await (await app.request(`/api/tables/${table.id}`)).json()) as TableData).rows.map(r => r.key)).toEqual([mine.key])
  expect((await app.request(`/api/tables/${table.id}/rows/${foreign}`, send('PATCH', { values: { name: 'x' } }))).status).toBe(404)
  await app.request(`/api/tables/${table.id}/rows/${foreign}`, send('DELETE'))
  await app.request(`/api/tables/${table.id}`, send('PATCH', { columns: [] }))
  await app.request(`/api/tables/${table.id}`, send('DELETE'))
  expect(stored(memory)).toEqual([`table.${table.id}/${foreign} on sp-board`])
  expect(memory.records.get(`table.${table.id}\n${foreign}`)!.data).toEqual({ name: 'Board only' })
})
