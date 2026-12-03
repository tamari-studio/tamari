// What the tables store asks the database for, as the signed-in member. Row level security is the
// database's part (supabase/migrations/20261022000000_hidden_spaces.sql, "members use records they
// see"); here: every read and write names its collection, and every write carries the space.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'

import { tableRef } from '../lib/tables'
import { planRefRepairs } from './moved-refs'
import { userClient } from './supabase'
import { supabaseTablesStore } from './tables'

const saved = { ...process.env }
let requests: { method: string; url: string; auth: string | null; body: unknown }[] = []
let fetchSpy: ReturnType<typeof spyOn>
beforeEach(() => {
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  requests = []
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = decodeURIComponent(String(input instanceof Request ? input.url : input))
    const headers = new Headers(init?.headers)
    requests.push({ method: init?.method ?? 'GET', url, auth: headers.get('authorization'), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
    const row = { key: 'k', data: {}, space_id: 'sp-ops', updated_at: '2026-12-01T10:00:00Z' }
    const single = (headers.get('accept') ?? '').includes('vnd.pgrst.object')
    return new Response(JSON.stringify(single ? row : [row]), { status: 200, headers: { 'content-type': 'application/json', 'content-range': '0-0/1' } })
  }) as typeof fetch)
})
afterEach(() => {
  fetchSpy.mockRestore()
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

const store = () => supabaseTablesStore(userClient('member-token'))

test('rows are saved as the member, on the space, by collection and key', async () => {
  await store().put('table.suppliers-abc123', 'r-1', { name: 'Acme' }, 'sp-ops')
  await store().putMany('table.suppliers-abc123', [{ key: 'r-2', data: {} }], 'sp-ops')
  expect(requests).toHaveLength(2)
  for (const request of requests) {
    expect(request.method).toBe('POST')
    expect(request.url).toContain('/rest/v1/records')
    expect(request.url).toContain('on_conflict=collection,key')
    expect(request.auth).toBe('Bearer member-token')
  }
  expect(requests[0]!.body).toEqual({ collection: 'table.suppliers-abc123', key: 'r-1', data: { name: 'Acme' }, space_id: 'sp-ops' })
  expect(requests[1]!.body).toEqual([{ collection: 'table.suppliers-abc123', key: 'r-2', data: {}, space_id: 'sp-ops' }])
})

test('nothing is written for an empty batch', async () => {
  await store().putMany('table.suppliers-abc123', [], 'sp-ops')
  expect(requests).toEqual([])
})

test('reads, counts and deletes never leave their collection, and deletes never leave the space', async () => {
  await store().get('tables', 'suppliers-abc123')
  await store().list('tables', 'sp-ops')
  await store().list('table.suppliers-abc123')
  await store().count('table.suppliers-abc123', 'sp-ops')
  await store().remove('table.suppliers-abc123', 'r-1', 'sp-ops')
  await store().removeAll('table.suppliers-abc123', 'sp-ops')
  expect(requests.map(r => r.method)).toEqual(['GET', 'GET', 'GET', 'HEAD', 'DELETE', 'DELETE'])
  expect(requests[0]!.url).toContain('collection=eq.tables&key=eq.suppliers-abc123')
  expect(requests[1]!.url).toContain('collection=eq.tables&space_id=eq.sp-ops')
  expect(requests[1]!.url).toContain('order=key.asc&limit=1000')
  expect(requests[2]!.url).not.toContain('space_id=eq.')
  expect(requests[4]!.url).toContain('collection=eq.table.suppliers-abc123&key=eq.r-1&space_id=eq.sp-ops')
  expect(requests[5]!.url).toContain('collection=eq.table.suppliers-abc123&space_id=eq.sp-ops')
  expect(requests[3]!.url).toContain('space_id=eq.sp-ops')
  for (const request of requests) expect(request.url).toMatch(/collection=eq\.(tables|table\.suppliers-abc123)(&|$)/)
})

test('a renamed or deleted table changes only tabs with its own ref', async () => {
  const ref = tableRef('suppliers-abc123')
  await store().setTabParams(ref, { name: 'Vendors' })
  await store().closeTabs(ref)
  expect(requests.map(r => r.method)).toEqual(['PATCH', 'DELETE'])
  for (const request of requests) expect(request.url).toContain('/rest/v1/tabs?ref=eq.view:_table/suppliers-abc123')
  expect(requests[0]!.body).toEqual({ params: { name: 'Vendors' } })
})

test("the repair of moved views leaves a table's tab alone", () => {
  // A table tab's ref names no view in the build, like a view whose folder was renamed. The
  // repair (moved-refs.ts) must not rewrite or delete it, even next to a view of the same name.
  const applets = [{ ref: 'ops/suppliers', folder: 'ops', name: 'suppliers', kind: 'view' as const, file: '', title: 'Suppliers', requiredEnv: [] }]
  const spaces = [{ id: 'sp-ops', folder: 'ops' }]
  const tabs = [
    { id: 't1', space_id: 'sp-ops', ref: tableRef('suppliers-abc123'), position: 0 },
    { id: 't2', space_id: 'sp-ops', ref: 'view:ops/suppliers' as const, position: 1 }
  ]
  const layouts = [{ space_id: 'sp-ops', widgets: [], active_tab: null }]
  expect(planRefRepairs(applets, spaces, tabs, layouts)).toEqual({ tabs: [], deleteTabs: [], layouts: [], widgetTabs: [] })
})
