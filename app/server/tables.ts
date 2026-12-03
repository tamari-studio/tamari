// Tables people make in the app without code (app/lib/tables.ts has the model and the checks).
// The shell serves them itself, so every space has them, also one without a folder, and an org
// repo gets them with the shell's tag.
//
// Everything is read and written as the signed-in member (userClient), never as a service
// account: row level security on miso.records (miso.sees_space) decides, the routes refuse a
// hidden space before that (the same rule as every other route here), and the change history
// records the member. A subspace's table is saved on its parent, as the store does for space
// code, because a subspace has no access rule of its own.
import type { Context, Hono } from 'hono'
import type { Tab } from '../lib/types'
import {
  MAX_ROWS,
  TABLES_COLLECTION,
  TableError,
  coerceValues,
  newRowKey,
  newTableId,
  parseColumns,
  parseRowKey,
  parseTableId,
  parseTableName,
  readRowValues,
  readTableDef,
  rowsCollection,
  tableRef,
  type Column,
  type RowValues,
  type TableData,
  type TableDef,
  type TableInfo,
  type TableRow
} from '../lib/tables'
import type { AuthEnv, AuthedUser } from './auth'
import { InputError } from './connectors'
import type { Db } from './supabase'

export type StoredRow = { key: string; data: unknown; spaceId: string | null; updatedAt: string }

// What the routes need from the database, so tests can run them over a store in memory.
export type TablesStore = {
  /** The space, if the caller can read it. */
  space(id: string): Promise<{ id: string; parentId: string | null } | null>
  get(collection: string, key: string): Promise<StoredRow | null>
  /** By key, oldest first, MAX_ROWS at most. `spaceId` narrows to records saved on that space. */
  list(collection: string, spaceId?: string): Promise<StoredRow[]>
  count(collection: string, spaceId: string): Promise<number>
  put(collection: string, key: string, data: unknown, spaceId: string): Promise<StoredRow>
  putMany(collection: string, rows: { key: string; data: unknown }[], spaceId: string): Promise<void>
  /** Only a record saved on `spaceId`: a table's routes never reach a row saved on another space. */
  remove(collection: string, key: string, spaceId: string): Promise<void>
  removeAll(collection: string, spaceId: string): Promise<void>
  /** The space's tab for `ref`, made at the end of the strip when it isn't there. */
  openTab(spaceId: string, ref: string, params: Record<string, unknown>): Promise<Tab>
  /** New params on every tab for `ref` the caller can reach (a renamed table). */
  setTabParams(ref: string, params: Record<string, unknown>): Promise<void>
  closeTabs(ref: string): Promise<void>
}

type RecordRow = { key: string; data: unknown; space_id: string | null; updated_at: string }
type TabRow = { id: string; space_id: string; ref: Tab['ref']; position: number; params: Record<string, unknown> | null }

const COLUMNS = 'key, data, space_id, updated_at'
const toStored = (r: RecordRow): StoredRow => ({ key: r.key, data: r.data, spaceId: r.space_id, updatedAt: r.updated_at })
const toTab = (r: TabRow): Tab => ({ id: r.id, spaceId: r.space_id, ref: r.ref, position: r.position, params: r.params })

function fail(what: string, message: string): never {
  throw new Error(`tables: ${what}: ${message}`)
}

export function supabaseTablesStore(db: Db): TablesStore {
  return {
    async space(id) {
      const { data, error } = await db.from('spaces').select('id, parent_id').eq('id', id).maybeSingle<{ id: string; parent_id: string | null }>()
      if (error) fail('reading the space', error.message)
      return data ? { id: data.id, parentId: data.parent_id } : null
    },
    async get(collection, key) {
      const { data, error } = await db.from('records').select(COLUMNS).eq('collection', collection).eq('key', key).maybeSingle<RecordRow>()
      if (error) fail(`reading ${collection}/${key}`, error.message)
      return data ? toStored(data) : null
    },
    async list(collection, spaceId) {
      let query = db.from('records').select(COLUMNS).eq('collection', collection)
      if (spaceId !== undefined) query = query.eq('space_id', spaceId)
      const { data, error } = await query.order('key', { ascending: true }).limit(MAX_ROWS)
      if (error) fail(`listing ${collection}`, error.message)
      return ((data ?? []) as RecordRow[]).map(toStored)
    },
    async count(collection, spaceId) {
      const { count, error } = await db.from('records').select('key', { count: 'exact', head: true }).eq('collection', collection).eq('space_id', spaceId)
      if (error) fail(`counting ${collection}`, error.message)
      return count ?? 0
    },
    async put(collection, key, data, spaceId) {
      const { data: row, error } = await db
        .from('records')
        .upsert({ collection, key, data, space_id: spaceId }, { onConflict: 'collection,key' })
        .select(COLUMNS)
        .single<RecordRow>()
      if (error) fail(`saving ${collection}/${key}`, error.message)
      return toStored(row)
    },
    async putMany(collection, rows, spaceId) {
      if (rows.length === 0) return
      const { error } = await db
        .from('records')
        .upsert(rows.map(r => ({ collection, key: r.key, data: r.data, space_id: spaceId })), { onConflict: 'collection,key' })
      if (error) fail(`saving ${collection}`, error.message)
    },
    async remove(collection, key, spaceId) {
      const { error } = await db.from('records').delete().eq('collection', collection).eq('key', key).eq('space_id', spaceId)
      if (error) fail(`deleting ${collection}/${key}`, error.message)
    },
    async removeAll(collection, spaceId) {
      const { error } = await db.from('records').delete().eq('collection', collection).eq('space_id', spaceId)
      if (error) fail(`deleting ${collection}`, error.message)
    },
    // As POST /api/spaces/:id/tabs in app.ts does it: the next position, and the tab a second
    // request made in the same moment when the insert finds it taken.
    async openTab(spaceId, ref, params) {
      const find = () => db.from('tabs').select('*').eq('space_id', spaceId).eq('ref', ref).maybeSingle<TabRow>()
      const { data: existing, error: findError } = await find()
      if (findError) fail('reading the tab', findError.message)
      if (existing) return toTab(existing)
      const { data: last } = await db.from('tabs').select('position').eq('space_id', spaceId).order('position', { ascending: false }).limit(1)
      const position = ((last?.[0]?.position as number | undefined) ?? -1) + 1
      const { data, error } = await db.from('tabs').insert({ space_id: spaceId, ref, position, params }).select('*').single<TabRow>()
      if (error?.code === '23505') {
        const { data: made } = await find()
        if (made) return toTab(made)
      }
      if (error) fail('opening the tab', error.message)
      return toTab(data as TabRow)
    },
    async setTabParams(ref, params) {
      const { error } = await db.from('tabs').update({ params }).eq('ref', ref)
      if (error) fail('renaming the tab', error.message)
    },
    async closeTabs(ref) {
      const { error } = await db.from('tabs').delete().eq('ref', ref)
      if (error) fail('closing the tab', error.message)
    }
  }
}

export type TableRouteOptions = {
  /** Throws ForbiddenError when the caller doesn't see one of the spaces (app.ts guardSpace). */
  guardSpace: (user: AuthedUser, ...spaceIds: string[]) => Promise<void>
  store: (user: AuthedUser) => TablesStore
  // Test seams.
  now?: () => number
  random?: () => number
}

const GONE = "This table doesn't exist any more, or it belongs to a space you don't see."
const NO_SPACE = "That space doesn't exist, or you don't see it."
const FULL = `A table holds ${MAX_ROWS.toLocaleString('en')} rows at most for now. Delete rows you no longer need, or make a second table.`

class NotFound extends Error {}

// An emptied cell is left out of the record, not saved as null.
const filled = (values: RowValues): RowValues => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null))
const toInfo = (id: string, def: TableDef, row: StoredRow): TableInfo => ({ id, ...def, spaceId: row.spaceId as string, updatedAt: row.updatedAt })
const toRow = (columns: readonly Column[], row: StoredRow): TableRow => ({ key: row.key, values: readRowValues(columns, row.data), updatedAt: row.updatedAt })

export function registerTableRoutes(app: Hono<AuthEnv>, options: TableRouteOptions): void {
  const { guardSpace } = options
  const now = options.now ?? Date.now
  const random = options.random ?? Math.random

  // Runs a route: what the person typed wrong is a 400 in their words, a table or space that
  // isn't there (or isn't theirs to see, by row level security) a 404.
  async function answer<T>(c: Context<AuthEnv>, run: () => Promise<T>): Promise<Response> {
    try {
      return c.json((await run()) as object)
    } catch (err) {
      if (err instanceof TableError) throw new InputError(err.message)
      if (err instanceof NotFound) return c.json({ error: err.message }, 404)
      throw err
    }
  }

  async function body(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown>> {
    const value = await c.req.json().catch(() => null)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new InputError('Send a JSON object.')
    return value as Record<string, unknown>
  }

  // The space a table of `spaceId` is saved on: the space itself, or a subspace's parent.
  async function spaceOf(user: AuthedUser, store: TablesStore, spaceId: string): Promise<{ home: string; savedOn: string }> {
    const space = await store.space(spaceId)
    if (!space) throw new NotFound(NO_SPACE)
    await guardSpace(user, space.id, ...(space.parentId ? [space.parentId] : []))
    return { home: space.id, savedOn: space.parentId ?? space.id }
  }

  // The table, only for someone who sees the space it is saved on and the space it was made in.
  async function tableOf(user: AuthedUser, store: TablesStore, rawId: unknown): Promise<{ id: string; def: TableDef; spaceId: string; row: StoredRow }> {
    const id = parseTableId(rawId)
    const row = await store.get(TABLES_COLLECTION, id)
    const def = row ? readTableDef(row.data) : null
    if (!row || !def || !row.spaceId) throw new NotFound(GONE)
    await guardSpace(user, row.spaceId, def.home)
    return { id, def, spaceId: row.spaceId, row }
  }

  // The tables made in this space, by name: the + menu lists the ones whose tab is closed.
  app.get('/api/spaces/:id/tables', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const { home, savedOn } = await spaceOf(user, store, c.req.param('id'))
      const tables: TableInfo[] = []
      for (const row of await store.list(TABLES_COLLECTION, savedOn)) {
        const def = readTableDef(row.data)
        if (def && def.home === home) tables.push(toInfo(row.key, def, row))
      }
      return tables.sort((a, b) => a.name.localeCompare(b.name))
    })
  )

  // A new table with one text column, and its tab.
  app.post('/api/spaces/:id/tables', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const name = parseTableName((await body(c)).name)
      const { home, savedOn } = await spaceOf(user, store, c.req.param('id'))
      const id = newTableId(name, random)
      const def: TableDef = { name, home, columns: parseColumns([{ name: 'Name', type: 'text' }]) }
      const row = await store.put(TABLES_COLLECTION, id, def, savedOn)
      const tab = await store.openTab(home, tableRef(id), { name })
      return { table: toInfo(id, def, row), tab }
    })
  )

  // Opens a table's tab again in the space it was made in (it was closed, not deleted).
  app.post('/api/tables/:id/tab', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const { id, def } = await tableOf(user, store, c.req.param('id'))
      return store.openTab(def.home, tableRef(id), { name: def.name })
    })
  )

  app.get('/api/tables/:id', c =>
    answer(c, async (): Promise<TableData> => {
      const user = c.get('user')
      const store = options.store(user)
      const { id, def, row, spaceId } = await tableOf(user, store, c.req.param('id'))
      // Only rows saved on the table's own space: a row someone put in this collection on another
      // space is not this table's.
      const rows = await store.list(rowsCollection(id), spaceId)
      return { table: toInfo(id, def, row), rows: rows.map(r => toRow(def.columns, r)) }
    })
  )

  // A new name, or the whole list of columns (added, renamed, reordered, removed). A removed
  // column's values are taken out of the rows, so nothing the table no longer shows stays readable.
  app.patch('/api/tables/:id', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const input = await body(c)
      const { id, def, spaceId } = await tableOf(user, store, c.req.param('id'))
      if (input.name === undefined && input.columns === undefined) throw new InputError('Nothing to change.')
      const next: TableDef = {
        name: input.name === undefined ? def.name : parseTableName(input.name),
        home: def.home,
        columns: input.columns === undefined ? def.columns : parseColumns(input.columns, def.columns)
      }
      const kept = new Set(next.columns.map(col => col.id))
      const removed = def.columns.filter(col => !kept.has(col.id))
      if (removed.length) {
        const changed = (await store.list(rowsCollection(id), spaceId))
          .filter(r => typeof r.data === 'object' && r.data !== null && removed.some(col => col.id in (r.data as object)))
          .map(r => ({ key: r.key, data: readRowValues(next.columns, r.data) }))
        // Rows first: if this fails, the column is still there and removing it again finishes the job.
        await store.putMany(rowsCollection(id), changed, spaceId)
      }
      const row = await store.put(TABLES_COLLECTION, id, next, spaceId)
      if (next.name !== def.name) await store.setTabParams(tableRef(id), { name: next.name })
      return toInfo(id, next, row)
    })
  )

  // The rows, the definition and the tab. Rows first, so a delete that stops halfway can be run again.
  app.delete('/api/tables/:id', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const { id, spaceId } = await tableOf(user, store, c.req.param('id'))
      await store.removeAll(rowsCollection(id), spaceId)
      await store.remove(TABLES_COLLECTION, id, spaceId)
      await store.closeTabs(tableRef(id))
      return { ok: true }
    })
  )

  app.post('/api/tables/:id/rows', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const input = await body(c)
      const { id, def, spaceId } = await tableOf(user, store, c.req.param('id'))
      const values = filled(input.values === undefined ? {} : coerceValues(def.columns, input.values))
      if ((await store.count(rowsCollection(id), spaceId)) >= MAX_ROWS) throw new InputError(FULL)
      return toRow(def.columns, await store.put(rowsCollection(id), newRowKey(now(), random), values, spaceId))
    })
  )

  // The cells sent, laid over the row as it is saved: a save of one cell never undoes a teammate's
  // save of another. Two saves of the same row in the same instant can still lose one.
  app.patch('/api/tables/:id/rows/:key', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const input = await body(c)
      const { id, def, spaceId } = await tableOf(user, store, c.req.param('id'))
      const key = parseRowKey(c.req.param('key'))
      const values = coerceValues(def.columns, input.values)
      const current = await store.get(rowsCollection(id), key)
      if (!current || current.spaceId !== spaceId) throw new NotFound('This row was deleted. Reload the table.')
      const merged = filled({ ...readRowValues(def.columns, current.data), ...values })
      return toRow(def.columns, await store.put(rowsCollection(id), key, merged, spaceId))
    })
  )

  app.delete('/api/tables/:id/rows/:key', c =>
    answer(c, async () => {
      const user = c.get('user')
      const store = options.store(user)
      const { id, spaceId } = await tableOf(user, store, c.req.param('id'))
      await store.remove(rowsCollection(id), parseRowKey(c.req.param('key')), spaceId)
      return { ok: true }
    })
  )
}
