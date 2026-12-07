// The store for a workspace without a database (local mode, app/server/local.ts): the same records
// and history as `miso.records` and `miso.change_history`, kept in one SQLite file in the
// workspace's local folder. The shell names the file in TAMARI_LOCAL_STORE for the local owner's calls.
import { Database } from 'bun:sqlite'
import type { HistoryOptions, ListOptions, RecordVersion, StoredRecord } from './index'

type Row = { key: string; data: string; space_id: string | null; created_at: string; updated_at: string }
type VersionRow = { version: number; at: string; actor: string | null; action: RecordVersion<unknown>['action']; data: string }

const HISTORY_MAX = 200
// Strictly increasing, so "newest first" holds for writes in the same millisecond.
let last = 0
const now = () => new Date((last = Math.max(Date.now(), last + 1))).toISOString()
const open = new Map<string, Database>()

function db(file: string): Database {
  let d = open.get(file)
  if (!d) {
    d = new Database(file, { create: true })
    d.exec('PRAGMA journal_mode = WAL')
    d.exec(`CREATE TABLE IF NOT EXISTS records (
      collection TEXT NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL, space_id TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (collection, key))`)
    d.exec(`CREATE TABLE IF NOT EXISTS change_history (
      collection TEXT NOT NULL, key TEXT NOT NULL, version INTEGER NOT NULL, at TEXT NOT NULL,
      actor TEXT, action TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (collection, key, version))`)
    open.set(file, d)
  }
  return d
}

const toRecord = <T>(row: Row): StoredRecord<T> => ({ key: row.key, data: JSON.parse(row.data) as T, space: row.space_id, createdAt: row.created_at, updatedAt: row.updated_at })

export function localCollection<T>(file: string, name: string, space: string | null, caller: string | null) {
  const d = db(file)
  const select = 'SELECT key, data, space_id, created_at, updated_at FROM records'

  // Like the database's trigger: every put and remove writes the next version of the key.
  function record(key: string, action: RecordVersion<T>['action'], data: string, at: string) {
    const { next } = d.query('SELECT COALESCE(MAX(version), 0) + 1 AS next FROM change_history WHERE collection = ? AND key = ?').get(name, key) as { next: number }
    d.query('INSERT INTO change_history VALUES (?, ?, ?, ?, ?, ?, ?)').run(name, key, next, at, caller, action, data)
  }

  const putOne = (key: string, value: T, at: string) => {
    const data = JSON.stringify(value)
    const had = d.query('SELECT 1 FROM records WHERE collection = ? AND key = ?').get(name, key)
    d.query(
      `INSERT INTO records VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (collection, key) DO UPDATE SET data = excluded.data, space_id = excluded.space_id, updated_at = excluded.updated_at`
    ).run(name, key, data, space, at, at)
    record(key, had ? 'update' : 'insert', data, at)
  }

  const get = (key: string): StoredRecord<T> | null => {
    const row = d.query(`${select} WHERE collection = ? AND key = ?`).get(name, key) as Row | null
    return row ? toRecord<T>(row) : null
  }

  const put = async (key: string, value: T): Promise<StoredRecord<T>> => {
    d.transaction(() => putOne(key, value, now()))()
    return get(key)!
  }

  return {
    async get(key: string) {
      return get(key)
    },

    async list(list: ListOptions = {}): Promise<StoredRecord<T>[]> {
      const order = list.order ?? 'newest'
      const by = { newest: 'updated_at DESC', oldest: 'updated_at ASC', key: 'key ASC', 'key-desc': 'key DESC' }[order]
      const prefix = list.prefix ? `${list.prefix.replace(/[\\%_]/g, '\\$&')}%` : '%'
      const rows = d.query(`${select} WHERE collection = ? AND key LIKE ? ESCAPE '\\' ORDER BY ${by} LIMIT ?`).all(name, prefix, list.limit ?? 1000) as Row[]
      return rows.map(row => toRecord<T>(row))
    },

    put,

    async putMany(entries: { key: string; data: T }[]): Promise<number> {
      const at = now()
      d.transaction(() => entries.forEach(e => putOne(e.key, e.data, at)))()
      return entries.length
    },

    async remove(key: string): Promise<void> {
      d.transaction(() => {
        const row = d.query('SELECT data FROM records WHERE collection = ? AND key = ?').get(name, key) as { data: string } | null
        if (!row) return
        d.query('DELETE FROM records WHERE collection = ? AND key = ?').run(name, key)
        record(key, 'delete', row.data, now())
      })()
    },

    async history(key: string, history: HistoryOptions = {}): Promise<RecordVersion<T>[]> {
      const limit = Math.min(Math.max(Math.trunc(history.limit ?? 50) || 50, 1), HISTORY_MAX)
      const rows = d.query('SELECT version, at, actor, action, data FROM change_history WHERE collection = ? AND key = ? ORDER BY version DESC LIMIT ?').all(name, key, limit) as VersionRow[]
      // One person works here, and they have no name in the store.
      return rows.map(r => ({ version: r.version, at: r.at, who: r.actor ? { id: r.actor, name: null, automatic: false } : null, action: r.action, data: JSON.parse(r.data) as T }))
    },

    async restore(key: string, version: number): Promise<StoredRecord<T>> {
      const row = d.query('SELECT data FROM change_history WHERE collection = ? AND key = ? AND version = ?').get(name, key, version) as { data: string } | null
      if (!row) throw new Error(`[@tamari/store] restore ${name}/${key}: there is no version ${version}.`)
      return put(key, JSON.parse(row.data) as T)
    }
  }
}
