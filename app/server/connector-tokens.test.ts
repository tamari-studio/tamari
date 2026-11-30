import { afterEach, expect, test } from 'bun:test'

import { connectorGrants, connectorToken } from '../../packages/caller/index'
import { connectorTokenFor, EXPIRY_MARGIN_MS, setConnectorTokenDepsForTest, withCallContext, type TokenDeps, type TokenStore } from './connector-tokens'

const NOW = 1_800_000_000_000
const ENV = {
  GOOGLE_OAUTH_CLIENT_ID: 'google-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'google-secret',
  AIRTABLE_OAUTH_CLIENT_ID: 'airtable-id',
  AIRTABLE_OAUTH_CLIENT_SECRET: 'airtable-secret'
}

type Row = { id: string; kind: string; scope: 'shared' | 'personal'; owner: string | null; account?: string; off?: string[]; grants?: string[] }

// A fake store: rows, their Vault bags, and what was saved.
function fakeStore(rows: Row[], bags: Record<string, Record<string, string>>, legacy: Record<string, string> = {}) {
  const saves: { id: string; bag: Record<string, string> }[] = []
  const cleared: string[] = []
  const toRow = (r: Row) => ({ id: r.id, scope: r.scope, config: r.account ? { connectedAccount: r.account } : {}, disabled_space_ids: r.off ?? [] })
  const store: TokenStore = {
    candidates: async (kind, callerId) => {
      const mine = rows.filter(r => r.kind === kind && r.scope === 'personal' && r.owner === callerId)
      const shared = rows.filter(r => r.kind === kind && r.scope === 'shared')
      return [...mine, ...shared].map(toRow)
    },
    granted: async (kind, member, spaceId) =>
      rows.filter(r => r.kind === kind && r.scope === 'personal' && r.owner === member && (r.grants ?? []).includes(spaceId)).map(toRow),
    grants: async (kind, spaceId) =>
      rows.filter(r => r.kind === kind && r.scope === 'personal' && (r.grants ?? []).includes(spaceId)).map(r => ({ member: r.owner!, account: r.account ?? null })),
    bag: async row => (bags[row.id] ? { ...bags[row.id] } : null),
    saveBag: async (id, bag) => {
      saves.push({ id, bag })
      bags[id] = bag
    },
    legacyCalendar: async callerId => legacy[callerId] ?? null,
    clearLegacyCalendar: async callerId => {
      cleared.push(callerId)
      delete legacy[callerId]
    }
  }
  return { store, saves, cleared, bags }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function deps(store: TokenStore, fetch: TokenDeps['fetch'] = async () => json({}, 500)) {
  let flushes = 0
  const d: TokenDeps = { store, env: () => ENV, fetch, now: () => NOW, onSaved: () => void flushes++ }
  return { d, flushes: () => flushes }
}

const ask = (d: TokenDeps, kind: string, callerId = 'u-ada', spaceId = 'sp1') => connectorTokenFor({ callerId, spaceId, kind }, d)

afterEach(() => setConnectorTokenDepsForTest(null))

test('a stored token with time left is handed out without asking the provider', async () => {
  const { store } = fakeStore([{ id: 'p1', kind: 'google-calendar', scope: 'personal', owner: 'u-ada', account: 'ada@example.com' }], {
    p1: { refresh_token: 'rt', access_token: 'at', expires_at: String(NOW + EXPIRY_MARGIN_MS + 1000) }
  })
  const { d } = deps(store, async () => {
    throw new Error('no call expected')
  })
  expect(await ask(d, 'google-calendar')).toEqual({ status: 'connected', accessToken: 'at', expiresAt: NOW + EXPIRY_MARGIN_MS + 1000, account: 'ada@example.com', scope: 'personal' })
})

test('a token that runs out is refreshed with the deployment client and saved', async () => {
  const { store, saves } = fakeStore([{ id: 'p1', kind: 'google-calendar', scope: 'personal', owner: 'u-ada' }], {
    p1: { refresh_token: 'rt', access_token: 'old', expires_at: String(NOW + 1000), scope: 's' }
  })
  const calls: { url: string; body: URLSearchParams }[] = []
  const { d, flushes } = deps(store, async (url, init) => {
    calls.push({ url, body: new URLSearchParams(String(init?.body)) })
    return json({ access_token: 'fresh', expires_in: 3600, token_type: 'Bearer' })
  })
  expect(await ask(d, 'google-calendar')).toMatchObject({ status: 'connected', accessToken: 'fresh', expiresAt: NOW + 3_600_000 })
  expect(calls).toHaveLength(1)
  expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token')
  expect(Object.fromEntries(calls[0]!.body)).toEqual({ grant_type: 'refresh_token', refresh_token: 'rt', client_id: 'google-id', client_secret: 'google-secret' })
  expect(saves).toEqual([{ id: 'p1', bag: { refresh_token: 'rt', access_token: 'fresh', expires_at: String(NOW + 3_600_000), scope: 's' } }])
  expect(flushes()).toBe(1)
})

test('Airtable: Basic auth, and the rotated refresh token is kept', async () => {
  const { store, saves } = fakeStore([{ id: 's1', kind: 'airtable-oauth', scope: 'shared', owner: 'u-admin' }], { s1: { refresh_token: 'rt1' } })
  let auth: string | null = null
  const { d } = deps(store, async (_url, init) => {
    auth = new Headers(init?.headers).get('authorization')
    return json({ access_token: 'at2', refresh_token: 'rt2', expires_in: 3600 })
  })
  expect(await ask(d, 'airtable-oauth')).toMatchObject({ status: 'connected', accessToken: 'at2', scope: 'shared' })
  expect(auth!).toBe(`Basic ${Buffer.from('airtable-id:airtable-secret').toString('base64')}`)
  expect(saves[0]!.bag.refresh_token).toBe('rt2')
})

test("the caller's own connector comes first, the shared one only for someone without one, and nobody else's is read", async () => {
  const good = { refresh_token: 'rt', access_token: 'x', expires_at: String(NOW + 3_600_000) }
  const { store } = fakeStore(
    [
      { id: 'ben', kind: 'google-drive', scope: 'personal', owner: 'u-ben' },
      { id: 'ada-off', kind: 'google-drive', scope: 'personal', owner: 'u-ada', off: ['sp1'] },
      { id: 'cy-out', kind: 'google-drive', scope: 'personal', owner: 'u-cy' },
      { id: 'team', kind: 'google-drive', scope: 'shared', owner: 'u-admin' }
    ],
    { ben: { ...good, access_token: 'ben-token' }, 'ada-off': { ...good, access_token: 'ada-token' }, 'cy-out': {}, team: { ...good, access_token: 'team-token' } }
  )
  const { d } = deps(store)
  // Hers is turned off for this space: not the shared one in its place.
  expect(await ask(d, 'google-drive', 'u-ada', 'sp1')).toEqual({ status: 'not_connected' })
  expect(await ask(d, 'google-drive', 'u-ada', 'sp2')).toMatchObject({ accessToken: 'ada-token', scope: 'personal' })
  // His needs a new sign-in: he is told so, not handed the shared one.
  expect(await ask(d, 'google-drive', 'u-cy', 'sp1')).toEqual({ status: 'reconnect' })
  expect(await ask(d, 'google-drive', 'u-dee', 'sp1')).toMatchObject({ accessToken: 'team-token', scope: 'shared' })
})

test('a refresh token the provider no longer accepts is removed, and the answer asks for a new sign-in', async () => {
  const { store, saves, bags } = fakeStore([{ id: 'p1', kind: 'gmail', scope: 'personal', owner: 'u-ada' }], {
    p1: { GMAIL_OAUTH_CLIENT_ID: 'own-id', GMAIL_OAUTH_CLIENT_SECRET: 'own-secret', GMAIL_REFRESH_TOKEN: 'dead' }
  })
  let clientId: string | null = null
  const { d } = deps(store, async (_url, init) => {
    clientId = new URLSearchParams(String(init?.body)).get('client_id')
    return json({ error: 'invalid_grant' }, 400)
  })
  expect(await ask(d, 'gmail')).toEqual({ status: 'reconnect' })
  // A pasted mailbox refreshes with its own client.
  expect(clientId!).toBe('own-id')
  expect(saves).toHaveLength(1)
  expect(bags.p1).toEqual({ GMAIL_OAUTH_CLIENT_ID: 'own-id', GMAIL_OAUTH_CLIENT_SECRET: 'own-secret' })
  // Signed out stays signed out until the member signs in again.
  expect(await ask(d, 'gmail')).toEqual({ status: 'reconnect' })
})

test('when another instance rotated the refresh token meanwhile, its new access token is used', async () => {
  const { store, saves, bags } = fakeStore([{ id: 's1', kind: 'airtable-oauth', scope: 'shared', owner: null }], { s1: { refresh_token: 'rt1' } })
  const { d } = deps(store, async () => {
    bags.s1 = { refresh_token: 'rt2', access_token: 'theirs', expires_at: String(NOW + 3_600_000) }
    return json({ error: 'invalid_grant' }, 400)
  })
  expect(await ask(d, 'airtable-oauth')).toMatchObject({ status: 'connected', accessToken: 'theirs' })
  expect(saves).toEqual([])
})

test('calls at the same time share one refresh', async () => {
  const { store } = fakeStore([{ id: 'p1', kind: 'google-drive', scope: 'personal', owner: 'u-ada' }], { p1: { refresh_token: 'rt' } })
  let calls = 0
  const { d } = deps(store, async () => {
    calls++
    await new Promise(resolve => setTimeout(resolve, 5))
    return json({ access_token: 'at', expires_in: 3600 })
  })
  const results = await Promise.all([ask(d, 'google-drive'), ask(d, 'google-drive'), ask(d, 'google-drive')])
  expect(results.map(r => r.status)).toEqual(['connected', 'connected', 'connected'])
  expect(calls).toBe(1)
})

test('no connector: not connected; a calendar connected the old way still works until Google refuses it', async () => {
  const { store, cleared } = fakeStore([], {}, { 'u-ada': 'legacy-rt' })
  let answer = json({ access_token: 'legacy-at', expires_in: 3600 })
  const { d } = deps(store, async () => answer)
  expect(await ask(d, 'google-drive')).toEqual({ status: 'not_connected' })
  expect(await ask(d, 'google-calendar', 'u-ben')).toEqual({ status: 'not_connected' })
  expect(await ask(d, 'google-calendar')).toMatchObject({ status: 'connected', accessToken: 'legacy-at', account: null, scope: 'personal' })
  answer = json({ error: 'invalid_grant' }, 400)
  expect(await ask(d, 'google-calendar')).toEqual({ status: 'reconnect' })
  expect(cleared).toEqual(['u-ada'])
})

test('an unknown kind, a missing client or a provider that is down is an error, not "not connected"', async () => {
  const { store } = fakeStore([{ id: 'p1', kind: 'google-drive', scope: 'personal', owner: 'u-ada' }], { p1: { refresh_token: 'rt' } })
  await expect(ask(deps(store).d, 'tito')).rejects.toThrow("isn't a connector you sign in to")
  const down = deps(store, async () => json({ error: 'server_error' }, 503)).d
  await expect(ask(down, 'google-drive')).rejects.toThrow("didn't renew the access")
  await expect(ask({ ...down, env: () => ({}) }, 'google-drive')).rejects.toThrow("isn't set up on this server")
})

test("space code gets the caller from the call context, and can't pose as someone else", async () => {
  const good = { refresh_token: 'rt', access_token: 'x', expires_at: String(NOW + 3_600_000) }
  const { store } = fakeStore(
    [
      { id: 'ada', kind: 'google-calendar', scope: 'personal', owner: 'u-ada' },
      { id: 'ben', kind: 'google-calendar', scope: 'personal', owner: 'u-ben' }
    ],
    { ada: { ...good, access_token: 'ada-token' }, ben: { ...good, access_token: 'ben-token' } }
  )
  setConnectorTokenDepsForTest(deps(store).d)
  await expect(connectorToken('google-calendar')).rejects.toThrow('only works inside a server or cron function')
  await withCallContext({ callerId: 'u-ada', spaceId: 'sp1', codeSpaceId: 'sp1', origin: 'member' }, async () => {
    // An env write inside a call reaches only that call's env, never the call context.
    process.env.TAMARI_CALLER_ID = 'u-ben'
    try {
      expect(await connectorToken('google-calendar')).toMatchObject({ status: 'connected', accessToken: 'ada-token' })
    } finally {
      delete process.env.TAMARI_CALLER_ID
    }
  })
  await withCallContext({ callerId: null, spaceId: 'sp1', codeSpaceId: 'sp1', origin: 'cron' }, async () => {
    await expect(connectorToken('google-calendar')).rejects.toThrow('needs a signed-in member')
  })
})

const ADA = '00000000-0000-4000-8000-00000000000a'
const BEN = '00000000-0000-4000-8000-00000000000b'

function grantedSetup() {
  const good = { GMAIL_REFRESH_TOKEN: 'rt', access_token: 'x', expires_at: String(NOW + 3_600_000) }
  const { store } = fakeStore(
    [
      { id: 'ada-mail', kind: 'gmail', scope: 'personal', owner: ADA, account: 'ada@example.com', grants: ['mail-space'] },
      { id: 'ben-mail', kind: 'gmail', scope: 'personal', owner: BEN, account: 'ben@example.com' },
      { id: 'team-mail', kind: 'gmail', scope: 'shared', owner: null, account: 'team@example.com' }
    ],
    { 'ada-mail': { ...good, access_token: 'ada-token' }, 'ben-mail': { ...good, access_token: 'ben-token' }, 'team-mail': { ...good, access_token: 'team-token' } }
  )
  setConnectorTokenDepsForTest(deps(store).d)
}

test("a space's cron job uses a member's connector only when that member lent it to that space", async () => {
  grantedSetup()
  await withCallContext({ callerId: null, spaceId: 'mail-space', codeSpaceId: 'mail-space', origin: 'cron' }, async () => {
    expect(await connectorToken('gmail', { member: ADA })).toMatchObject({ status: 'connected', accessToken: 'ada-token', account: 'ada@example.com' })
    // Not lent: nothing, and never a shared one in its place.
    expect(await connectorToken('gmail', { member: BEN })).toEqual({ status: 'not_connected' })
    expect(await connectorGrants('gmail')).toEqual([{ member: ADA, account: 'ada@example.com' }])
    await expect(connectorToken('gmail', { member: 'u-ada' })).rejects.toThrow('member must be a member id')
    // A cron job has no caller of its own.
    await expect(connectorToken('gmail')).rejects.toThrow('needs a signed-in member')
  })
  // Lent to another space only.
  await withCallContext({ callerId: null, spaceId: 'other-space', codeSpaceId: 'other-space', origin: 'cron' }, async () => {
    expect(await connectorToken('gmail', { member: ADA })).toEqual({ status: 'not_connected' })
  })
})

test("a server function a member calls from the browser can't act for another member, even one who lent the space", async () => {
  grantedSetup()
  await withCallContext({ callerId: BEN, spaceId: 'mail-space', codeSpaceId: 'mail-space', origin: 'member' }, async () => {
    await expect(connectorToken('gmail', { member: ADA })).rejects.toThrow("only works in the space's cron functions")
    await expect(connectorGrants('gmail')).rejects.toThrow("only works in the space's cron functions")
    // Naming yourself is the same as asking for your own.
    expect(await connectorToken('gmail', { member: BEN })).toMatchObject({ accessToken: 'ben-token' })
  })
})

test("grants follow the space whose code runs, not the one displaying it", async () => {
  grantedSetup()
  // A subspace (or a borrowing space) shows mail-space's code: the env space differs, the code's
  // space is mail-space, and that is where grants are looked up.
  await withCallContext({ callerId: null, spaceId: 'a-subspace', codeSpaceId: 'mail-space', origin: 'cron' }, async () => {
    expect(await connectorToken('gmail', { member: ADA })).toMatchObject({ accessToken: 'ada-token' })
  })
  // Code from another space's folder, shown in mail-space, gets nothing of mail-space's grants.
  await withCallContext({ callerId: null, spaceId: 'mail-space', codeSpaceId: 'other-space', origin: 'cron' }, async () => {
    expect(await connectorToken('gmail', { member: ADA })).toEqual({ status: 'not_connected' })
  })
})

test("a public function or a draft never gets another member's connector", async () => {
  grantedSetup()
  for (const origin of ['public', 'draft'] as const) {
    await withCallContext({ callerId: origin === 'draft' ? BEN : null, spaceId: 'mail-space', codeSpaceId: origin === 'draft' ? null : 'mail-space', origin }, async () => {
      await expect(connectorToken('gmail', { member: ADA })).rejects.toThrow("only works in the space's cron functions")
      await expect(connectorGrants('gmail')).rejects.toThrow("only works in the space's cron functions")
    })
  }
  await withCallContext({ callerId: null, spaceId: 'mail-space', codeSpaceId: 'mail-space', origin: 'public' }, async () => {
    await expect(connectorToken('gmail')).rejects.toThrow('no member in a public function')
  })
})

test('a signed-in mailbox refreshes with the hosting client and never stores that client', async () => {
  const { store, bags } = fakeStore([{ id: 'p1', kind: 'gmail', scope: 'personal', owner: ADA }], { p1: { GMAIL_REFRESH_TOKEN: 'rt' } })
  const { d } = deps(store, async () => json({ access_token: 'at', expires_in: 3600 }))
  expect(await connectorTokenFor({ callerId: ADA, spaceId: 'sp', kind: 'gmail' }, d)).toMatchObject({ status: 'connected', accessToken: 'at' })
  expect(bags.p1).toEqual({ GMAIL_REFRESH_TOKEN: 'rt', access_token: 'at', expires_at: String(NOW + 3_600_000) })
})
