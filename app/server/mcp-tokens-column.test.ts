// Settings on a database the shell reached before migration 20261124000000 (no edits_spaces yet)
// or before 20261202000100 (no edits_data yet).
import { expect, test } from 'bun:test'

import { InputError } from './connectors'
import { DATA_NOT_SET_UP, supabaseAiTokenStore } from './mcp-tokens'
import type { Db } from './supabase'

// A client whose table lacks the columns in `absent`: naming one fails as PostgREST does, and the
// request saves nothing.
function oldDatabase(absent = ['edits_spaces', 'edits_data']) {
  const rows: Record<string, unknown>[] = []
  const query = (result: () => { data: unknown; error: unknown }) => {
    const q: Record<string, unknown> = {}
    for (const name of ['order', 'eq', 'returns']) q[name] = () => q
    q.single = async () => {
      const r = result()
      return Array.isArray(r.data) ? { ...r, data: r.data[0] } : r
    }
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok)
    return q
  }
  const missing = { data: null, error: { code: '42703', message: 'column does not exist' } }
  const names = (cols: string) => absent.some(name => cols.includes(name))
  const client = {
    from: () => ({
      select: (cols: string) => query(() => (names(cols) ? missing : { data: rows, error: null })),
      insert: (row: Record<string, unknown>) => ({
        select: (cols: string) =>
          query(() => {
            if (names(cols) || absent.some(name => name in row)) return missing
            rows.push({ id: `t${rows.length + 1}`, name: row.name, created_at: 'now', last_used_at: null, ...row })
            return { data: rows[rows.length - 1], error: null }
          })
      })
    })
  }
  return { db: client as unknown as Db, rows }
}

test('the list works without the column: tokens read only, and the switch is not offered', async () => {
  const store = supabaseAiTokenStore(oldDatabase().db)
  expect(await store.list()).toEqual({ available: true, editsAvailable: false, dataAvailable: false, tokens: [] })
})

test('a read-only token is still made; one that may change spaces is refused with the reason', async () => {
  const { db, rows } = oldDatabase()
  const store = supabaseAiTokenStore(db)
  await expect(store.create('Claude', 'a'.repeat(64), true, false)).rejects.toThrow(InputError)
  await expect(store.create('Claude', 'a'.repeat(64), false, true)).rejects.toThrow(DATA_NOT_SET_UP)
  const made = await store.create('Claude', 'b'.repeat(64), false, false)
  expect(made).toEqual({ id: 't1', name: 'Claude', createdAt: 'now', lastUsedAt: null, editsSpaces: false, editsData: false })
  // Saved once, however many times reading it back was tried.
  expect(rows.length).toBe(1)
})

test('a database with edits_spaces but without edits_data: spaces tokens work, data tokens are refused', async () => {
  const { db, rows } = oldDatabase(['edits_data'])
  const store = supabaseAiTokenStore(db)
  expect(await store.list()).toEqual({ available: true, editsAvailable: true, dataAvailable: false, tokens: [] })
  await expect(store.create('Claude', 'a'.repeat(64), true, true)).rejects.toThrow(DATA_NOT_SET_UP)
  expect(rows.length).toBe(0)
  expect(await store.create('Claude', 'b'.repeat(64), true, false)).toEqual({ id: 't1', name: 'Claude', createdAt: 'now', lastUsedAt: null, editsSpaces: true, editsData: false })
})

test('with both columns a token keeps both switches', async () => {
  const { db } = oldDatabase([])
  const store = supabaseAiTokenStore(db)
  expect((await store.create('Claude', 'c'.repeat(64), false, true))?.editsData).toBe(true)
  expect(await store.list()).toMatchObject({ editsAvailable: true, dataAvailable: true, tokens: [{ editsSpaces: false, editsData: true }] })
})
