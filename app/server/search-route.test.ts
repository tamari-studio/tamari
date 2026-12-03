import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import type { MiddlewareHandler } from 'hono'

import type { Catalog, MemberTier } from '../lib/types'
import type { AuthEnv } from './auth'
import * as realConnectors from './connectors'
import * as realDtoSession from './dto-session'
import type { ServerModules } from './rpc'
import { memorySpaceAccessStore } from './space-access-testing'

// Running the Vault space's function would otherwise reach Supabase for connector values and the
// brokered token (as rpc-route-caller.test.ts). Only those two functions are replaced.
mock.module('./connectors', () => ({ ...realConnectors, connectorEnvForSpace: async () => ({}) }))
mock.module('./dto-session', () => ({ ...realDtoSession, hostedDtoToken: async () => 'brokered-token' }))

const { createApp } = await import('./app')

const catalog: Catalog = {
  spaces: [
    { id: 'sp-data', slug: 'data', folder: 'dto', previousSlugs: [], position: 0, name: 'Data', theme: {} },
    { id: 'sp-kpis', slug: 'kpis', folder: 'management', previousSlugs: [], position: 1, name: 'KPIs', theme: {}, minTier: 'manager' },
    { id: 'sp-vault', slug: 'vault', folder: 'vault', previousSlugs: [], position: 2, name: 'Vault', theme: {}, minTier: 'manager' }
  ],
  applets: []
}

let vaultCalls = 0
const modules: ServerModules = {
  'vault/lib/notes': async () => ({
    listNotes: async () => {
      vaultCalls++
      return { configured: true, repo: 'acme/secret-vault', notes: [{ path: 'Finance/Team salaries.md', title: 'Team salaries' }], truncated: false }
    }
  })
}

// Restore in place: replacing `process.env` would drop the per-call env proxy (app/server/env.ts).
const saved = { ...process.env }
// PostgREST, as far as this route reaches it: one record matches every search.
let requests: string[] = []
let fetchSpy: ReturnType<typeof spyOn>
beforeEach(() => {
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  requests = []
  vaultCalls = 0
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL) => {
    const url = decodeURIComponent(String(input instanceof Request ? input.url : input))
    requests.push(url)
    const rows = url.includes('/rest/v1/records')
      ? [{ collection: 'people', key: 'p1', data: { name: 'Anna', team: 'Sales', salary: 'team salaries are in the sheet' }, space_id: 'sp-data', updated_at: '2026-12-01T10:00:00Z' }]
      : []
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch)
})
afterEach(() => {
  fetchSpy.mockRestore()
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

function appAs(tier: MemberTier, signedOut = false) {
  const signedIn: MiddlewareHandler<AuthEnv> = async (c, next) => {
    if (signedOut) return c.json({ error: 'Sign in.' }, 401)
    c.set('user', { id: 'u1', email: null, name: null, avatarUrl: null, tier, status: 'active', token: 'tok' })
    await next()
  }
  const store = memorySpaceAccessStore([])
  return createApp({ catalog, modules, commit: null, builtAt: '', requireUser: signedIn, spaceAccessStore: () => store })
}

const recordsRead = () => requests.find(url => url.includes('/rest/v1/records'))

test('a search reads records as the member, without the spaces they do not see, each word as a prefix', async () => {
  const res = await appAs('member').request('/api/search?q=team%20sal')
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  const read = recordsRead()
  expect(read).toContain("search=fts(simple).'team':*+&+'sal':*")
  expect(read).toContain('or=(space_id.is.null,space_id.not.in.("sp-kpis","sp-vault"))')
  expect(read).toContain('limit=6')
  const found = (await res.json()) as { records: unknown[]; notes: unknown[] }
  expect(found.records).toEqual([
    { collection: 'people', key: 'p1', spaceId: 'sp-data', updatedAt: '2026-12-01T10:00:00Z', title: 'Anna', snippet: 'team: Sales' }
  ])
  // The Vault space is for managers: a member gets none of its notes and its code doesn't run.
  expect(found.notes).toEqual([])
  expect(vaultCalls).toBe(0)
})

test('someone who sees the Vault space also gets its notes, by name', async () => {
  const res = await appAs('manager').request('/api/search?q=salaries&limit=3')
  expect(res.status).toBe(200)
  expect(recordsRead()).not.toContain('or=')
  expect(recordsRead()).toContain('limit=3')
  const text = await res.text()
  expect((JSON.parse(text) as { notes: unknown[] }).notes).toEqual([{ path: 'Finance/Team salaries.md', title: 'Team salaries' }])
  expect(text).not.toContain('secret-vault')
})

test('the search checks its input and asks the database nothing when it is refused', async () => {
  const app = appAs('member')
  for (const query of ['', '?q=', '?q=a', '?q=%20a%20', `?q=${'a'.repeat(201)}`, '?q=acme&limit=0', '?q=acme&limit=21', '?q=acme&limit=2.5', '?q=acme&limit=x']) {
    const res = await app.request(`/api/search${query}`)
    expect(res.status).toBe(400)
    expect(typeof ((await res.json()) as { error?: unknown }).error).toBe('string')
  }
  expect(recordsRead()).toBeUndefined()
})

test('a query cannot add its own operators or filters', async () => {
  await appAs('member').request(`/api/search?q=${encodeURIComponent("x'):* | 'a")}`)
  expect(recordsRead()).toContain("search=fts(simple).'x+):*':*+&+'a':*")
  expect(recordsRead()).toContain('or=(space_id.is.null,space_id.not.in.("sp-kpis","sp-vault"))')
})

test('the search needs a sign-in', async () => {
  expect((await appAs('member', true).request('/api/search?q=acme')).status).toBe(401)
  expect(requests).toEqual([])
})

test('one record of a collection is read by its key, under the same filter', async () => {
  const res = await appAs('member').request(`/api/records/people?key=${encodeURIComponent('deal/42')}`)
  expect(res.status).toBe(200)
  expect(recordsRead()).toContain('key=eq.deal/42')
  expect(recordsRead()).toContain('collection=eq.people')
  expect(recordsRead()).toContain('or=(space_id.is.null,space_id.not.in.("sp-kpis","sp-vault"))')
  expect((await appAs('member').request('/api/records/people?key=')).status).toBe(400)
  expect((await appAs('member').request(`/api/records/people?key=${'k'.repeat(1001)}`)).status).toBe(400)
})
