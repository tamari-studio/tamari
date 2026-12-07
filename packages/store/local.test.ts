import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collection } from './index'

const KEYS = ['TAMARI_LOCAL_STORE', 'TAMARI_CALLER_ID', 'TAMARI_SPACE_ID', 'SUPABASE_URL'] as const
const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const k of KEYS) ((saved[k] = process.env[k]), delete process.env[k])
  process.env.TAMARI_LOCAL_STORE = join(mkdtempSync(join(tmpdir(), 'store-')), 'store.sqlite')
  process.env.TAMARI_CALLER_ID = 'owner-1'
})
afterEach(() => {
  for (const k of KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])
})

test('without a database, records and their history live in the SQLite file', async () => {
  const clients = collection<{ name: string }>('clients')
  expect(await clients.list()).toEqual([])
  await clients.put('a', { name: 'Acme' })
  await clients.putMany([{ key: 'b', data: { name: 'Bolt' } }, { key: 'ab', data: { name: 'Abba' } }])
  await clients.put('a', { name: 'Acme Inc' })
  expect((await clients.get('a'))?.data).toEqual({ name: 'Acme Inc' })
  expect((await clients.list({ order: 'key' })).map(r => r.key)).toEqual(['a', 'ab', 'b'])
  expect((await clients.list({ prefix: 'a', order: 'key-desc' })).map(r => r.key)).toEqual(['ab', 'a'])
  expect((await clients.list({ limit: 1 }))[0]?.key).toBe('a')
  // Collections don't see each other.
  expect(await collection('other').list()).toEqual([])

  await clients.remove('a')
  expect(await clients.get('a')).toBeNull()
  const versions = await clients.history('a')
  expect(versions.map(v => [v.version, v.action, v.data.name, v.who?.id])).toEqual([
    [3, 'delete', 'Acme Inc', 'owner-1'],
    [2, 'update', 'Acme Inc', 'owner-1'],
    [1, 'insert', 'Acme', 'owner-1']
  ])
  expect((await clients.restore('a', 1)).data).toEqual({ name: 'Acme' })
  expect((await clients.history('a'))[0]).toMatchObject({ version: 4, action: 'insert' })
  expect(clients.restore('a', 0)).rejects.toThrow(/not a version number/)
  expect(clients.restore('a', 99)).rejects.toThrow(/no version 99/)
})
