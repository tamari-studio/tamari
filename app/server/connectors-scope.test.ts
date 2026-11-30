import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'

import { resolveConnectorEnv, setConnectorsServiceForTest } from './connectors'
import { userClient } from './supabase'

// A fake Supabase behind fetch: the vault account sees every row, as in 20261130000100_connector_scope, and the two
// secret functions return what the database does (shared only, or one owner's personal ones).
const ROWS = [
  { id: 's1', kind: 'tito', name: 'Tito', config: {}, scope: 'shared', created_by: 'u-admin', disabled_space_ids: [], created_at: '1', updated_at: '1' },
  { id: 'p1', kind: 'gmail', name: 'ada@example.com', config: { connectedAccount: 'ada@example.com' }, scope: 'personal', created_by: 'u-ada', disabled_space_ids: [], created_at: '2', updated_at: '2' },
  { id: 'p2', kind: 'google-calendar', name: 'Cal', config: { connectedAccount: 'ben@example.com' }, scope: 'personal', created_by: 'u-ben', disabled_space_ids: [], created_at: '3', updated_at: '3' },
  // A shared mailbox signed in before this shell, with the deployment's client copied into its bag.
  { id: 's2', kind: 'gmail', name: 'team@example.com', config: { connectedAccount: 'team@example.com' }, scope: 'shared', created_by: 'u-admin', disabled_space_ids: [], created_at: '4', updated_at: '4' },
  { id: 's3', kind: 'airtable-oauth', name: 'Airtable', config: {}, scope: 'shared', created_by: 'u-admin', disabled_space_ids: [], created_at: '5', updated_at: '5' },
  // A mailbox an admin pasted with its own client.
  { id: 's4', kind: 'gmail', name: 'partners', config: {}, scope: 'shared', created_by: 'u-admin', disabled_space_ids: [], created_at: '6', updated_at: '6' }
]
const SECRETS: Record<string, Record<string, string>> = {
  s1: { TITO_TOKEN: 'tito-token' },
  p1: { GMAIL_REFRESH_TOKEN: 'ada-refresh', access_token: 'ada-at' },
  p2: { refresh_token: 'ben-refresh', access_token: 'ben-at' },
  s2: { GMAIL_OAUTH_CLIENT_ID: 'deploy-id', GMAIL_OAUTH_CLIENT_SECRET: 'deploy-secret', GMAIL_REFRESH_TOKEN: 'team-refresh' },
  s3: { refresh_token: 'airtable-refresh', access_token: 'airtable-at' },
  s4: { GMAIL_OAUTH_CLIENT_ID: 'own-id', GMAIL_OAUTH_CLIENT_SECRET: 'own-secret', GMAIL_REFRESH_TOKEN: 'partners-refresh' }
}

const saved = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_PUBLISHABLE_KEY }
let fetchSpy: ReturnType<typeof spyOn>

beforeAll(() => {
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  setConnectorsServiceForTest(async () => userClient('vault-token'))
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    const bags = (ids: string[]) => ids.map(id => ({ connector_id: id, secret: SECRETS[id] }))
    if (url.pathname.endsWith('/rpc/connector_secrets')) return reply(bags(ROWS.filter(r => r.scope === 'shared').map(r => r.id)))
    if (url.pathname.endsWith('/rpc/personal_connector_secrets')) {
      const owner = (JSON.parse(String(init?.body)) as { p_owner: string }).p_owner
      return reply(bags(ROWS.filter(r => r.scope === 'personal' && r.created_by === owner).map(r => r.id)))
    }
    // PostgREST filters: scope=eq.<v>, created_by=eq.<v>.
    const eq = (key: string) => url.searchParams.get(key)?.replace(/^eq\./, '')
    return reply(ROWS.filter(r => (!eq('scope') || r.scope === eq('scope')) && (!eq('created_by') || r.created_by === eq('created_by'))))
  }) as typeof fetch)
})

afterAll(() => {
  fetchSpy.mockRestore()
  setConnectorsServiceForTest(null)
  process.env.SUPABASE_URL = saved.url
  process.env.SUPABASE_PUBLISHABLE_KEY = saved.key
})

test("a space's env never holds a sign-in connector's refresh token or the deployment's client secret", async () => {
  const before = process.env.GOOGLE_OAUTH_CLIENT_ID
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'deploy-id'
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'deploy-secret'
  try {
    const env = await resolveConnectorEnv('sp1', {})
    expect(env).toEqual({
      TITO_TOKEN: 'tito-token',
      GMAIL_PARTNERS_OAUTH_CLIENT_ID: 'own-id',
      GMAIL_PARTNERS_OAUTH_CLIENT_SECRET: 'own-secret',
      GMAIL_PARTNERS_REFRESH_TOKEN: 'partners-refresh'
    })
    for (const secret of ['ada-refresh', 'ben-refresh', 'team-refresh', 'airtable-refresh', 'deploy-secret', 'ada-at', 'airtable-at']) {
      expect(Object.values(env)).not.toContain(secret)
    }
  } finally {
    if (before === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID
    else process.env.GOOGLE_OAUTH_CLIENT_ID = before
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET
  }
})
