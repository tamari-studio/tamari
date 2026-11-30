import { afterEach, expect, spyOn, test } from 'bun:test'
import type { MiddlewareHandler } from 'hono'

import type { MemberTier } from '../lib/types'
import { createApp } from './app'
import type { AuthEnv } from './auth'

function appAs(tier: MemberTier) {
  const signedIn: MiddlewareHandler<AuthEnv> = async (c, next) => {
    c.set('user', { id: 'u1', email: null, name: null, avatarUrl: null, tier, status: 'active', token: 'tok' })
    await next()
  }
  return createApp({ catalog: { spaces: [], applets: [] }, modules: {}, commit: null, builtAt: '', requireUser: signedIn })
}

const json = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test("members and managers can't create a connector, nor change or delete a shared one", async () => {
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    const body = url.includes('/rpc/') ? [] : { id: 'c1', kind: 'airtable', name: 'Airtable', config: {}, scope: 'shared', created_by: null, disabled_space_ids: [], created_at: '', updated_at: '' }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch)
  try {
    for (const tier of ['member', 'manager'] as const) {
      const app = appAs(tier)
      expect((await app.request('/api/connectors', json('POST', { kind: 'custom', name: 'x' }))).status).toBe(403)
      expect((await app.request('/api/connectors/c1', json('PATCH', { name: 'y' }))).status).toBe(403)
      expect((await app.request('/api/connectors/c1', { method: 'DELETE' })).status).toBe(403)
    }
  } finally {
    fetchSpy.mockRestore()
  }
})

test('a member changes and deletes their own personal connector', async () => {
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  const writes: string[] = []
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const method = init?.method ?? 'GET'
    if (method !== 'GET' && !url.includes('/rpc/')) writes.push(method)
    const row = { id: 'c1', kind: 'gmail', name: 'ada@example.com', config: {}, scope: 'personal', created_by: 'u1', disabled_space_ids: [], created_at: '', updated_at: '' }
    const body = url.includes('/rpc/') ? [] : method === 'DELETE' ? [{ id: 'c1' }] : row
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch)
  try {
    const app = appAs('member')
    expect((await app.request('/api/connectors/c1', json('PATCH', { name: 'Mine' }))).status).toBe(200)
    expect((await app.request('/api/connectors/c1', { method: 'DELETE' })).status).toBe(200)
  } finally {
    fetchSpy.mockRestore()
  }
  expect(writes).toEqual(['PATCH', 'DELETE'])
})

// Restore in place: replacing `process.env` would drop the per-call env proxy (app/server/env.ts).
const saved = { ...process.env }
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

test('an admin gets past the check', async () => {
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  // An unknown kind is refused before anything reaches Supabase.
  expect((await appAs('admin').request('/api/connectors', json('POST', { kind: 'nope', name: 'x' }))).status).toBe(400)
})
