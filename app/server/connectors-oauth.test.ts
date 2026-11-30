import { expect, test } from 'bun:test'
import type { MiddlewareHandler } from 'hono'

import type { MemberTier } from '../lib/types'
import { createApp } from './app'
import type { AuthEnv } from './auth'
import {
  availableSignInKinds,
  cleanReturnPath,
  CONNECT_COOKIE,
  newConnectState,
  pkceChallenge,
  pkceVerifier,
  providerClient,
  publicBaseUrl,
  signConnectState,
  STATE_TTL_MS,
  stateSecret,
  verifyConnectState,
  type ConnectStore
} from './connectors-oauth'

const SECRET = 'state-secret-for-tests'
const NOW = 1_800_000_000_000
const BASE = 'https://tamari.test'
const ENV = {
  GOOGLE_OAUTH_CLIENT_ID: 'google-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'google-secret',
  CONNECTOR_STATE_SECRET: SECRET,
  PUBLIC_APP_URL: BASE,
  AIRTABLE_OAUTH_CLIENT_ID: 'airtable-id',
  AIRTABLE_OAUTH_CLIENT_SECRET: 'airtable-secret'
}

type Saved = Parameters<ConnectStore['save']>[0]

function setup(options: { tier?: MemberTier; env?: Record<string, string>; fetch?: (url: string, init?: RequestInit) => Promise<Response> } = {}) {
  const env = options.env ?? ENV
  const saved: Saved[] = []
  let savedEnvFlushes = 0
  const signedIn: MiddlewareHandler<AuthEnv> = async (c, next) => {
    c.set('user', { id: 'u1', email: 'ada@example.com', name: null, avatarUrl: null, tier: options.tier ?? 'member', status: 'active', token: 'tok' })
    await next()
  }
  const app = createApp({
    catalog: { spaces: [], applets: [] },
    modules: {},
    commit: null,
    builtAt: '',
    requireUser: signedIn,
    connect: {
      env: () => env,
      seesSpace: async (_user, spaceId) => spaceId !== 'hidden-space',
      now: () => NOW,
      fetch: options.fetch ?? (async () => new Response('{}', { status: 500 })),
      store: {
        save: async input => {
          saved.push(input)
          return { id: 'c1', name: 'x' }
        }
      },
      onSaved: () => {
        savedEnvFlushes++
      }
    }
  })
  return { app, saved, flushes: () => savedEnvFlushes }
}

const start = (app: ReturnType<typeof setup>['app'], body: unknown) =>
  app.request('/api/connectors/oauth/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// --- configuration --------------------------------------------------------------------------

test('a provider is on once its client id and secret are set; the older names still work', () => {
  expect(availableSignInKinds(ENV)).toEqual(['gmail', 'google-calendar', 'google-drive', 'airtable-oauth'])
  expect(availableSignInKinds({ AIRTABLE_OAUTH_CLIENT_ID: 'a', AIRTABLE_OAUTH_CLIENT_SECRET: 'b', SUPABASE_SECRET_KEY: 'sb' })).toEqual(['airtable-oauth'])
  expect(availableSignInKinds({ GOOGLE_OAUTH_CLIENT_ID: 'a', SUPABASE_SECRET_KEY: 'sb' })).toEqual([])
  // Nothing to sign the state with: nothing is offered.
  expect(availableSignInKinds({ GOOGLE_OAUTH_CLIENT_ID: 'a', GOOGLE_OAUTH_CLIENT_SECRET: 'b' })).toEqual([])
  expect(providerClient('Google', { GMAIL_WEB_OAUTH_CLIENT_ID: 'old-id', GMAIL_WEB_OAUTH_CLIENT_SECRET: 'old-secret' })).toEqual({ clientId: 'old-id', clientSecret: 'old-secret' })
  expect(providerClient('Google', { GOOGLE_OAUTH_CLIENT_ID: 'new', GOOGLE_OAUTH_CLIENT_SECRET: 's', GMAIL_WEB_OAUTH_CLIENT_ID: 'old' })?.clientId).toBe('new')
  expect(stateSecret({ MAIL_TOKEN_SECRET: 'm' })).toBe('m')
  const derived = stateSecret({ SUPABASE_SECRET_KEY: 'sb_secret_x' })
  expect(derived).toBeString()
  expect(derived).not.toContain('sb_secret_x')
  expect(publicBaseUrl({ MAIL_PUBLIC_BASE_URL: 'https://old.example/' }, 'https://req.example/api/x')).toBe('https://old.example')
  expect(publicBaseUrl({ PUBLIC_APP_URL: 'http://evil.example' }, 'https://req.example/api/x')).toBe('https://req.example')
  expect(publicBaseUrl({}, 'http://localhost:13380/api/x')).toBe('http://localhost:13380')
})

test('GET /api/connectors/sign-in lists the kinds this server can sign in to', async () => {
  const res = await setup({ env: { AIRTABLE_OAUTH_CLIENT_ID: 'a', AIRTABLE_OAUTH_CLIENT_SECRET: 'b', CONNECTOR_STATE_SECRET: SECRET } }).app.request('/api/connectors/sign-in')
  expect(await res.json()).toEqual({ kinds: ['airtable-oauth'] })
})

// --- signed state ---------------------------------------------------------------------------

test('a state round-trips, and a changed, expired or foreign one is refused', () => {
  const state = newConnectState({ uid: 'u1', kind: 'airtable-oauth', scope: 'shared' }, NOW)
  const token = signConnectState(state, SECRET)
  expect(verifyConnectState(token, SECRET, NOW)).toEqual(state)
  expect(verifyConnectState(token, 'other-secret', NOW)).toBeNull()
  expect(verifyConnectState(token, SECRET, NOW + STATE_TTL_MS + 1)).toBeNull()
  const [payload, sig] = token.split('.')
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, 'base64url').toString()), s: 'personal' })).toString('base64url')
  expect(verifyConnectState(`${forged}.${sig}`, SECRET, NOW)).toBeNull()
  expect(verifyConnectState('garbage', SECRET, NOW)).toBeNull()
})

test('the PKCE verifier comes from the nonce and the secret, and is long enough for Airtable', () => {
  const verifier = pkceVerifier('nonce-1', SECRET)
  expect(verifier).toBe(pkceVerifier('nonce-1', SECRET))
  expect(verifier).not.toBe(pkceVerifier('nonce-2', SECRET))
  expect(verifier.length).toBeGreaterThanOrEqual(43)
  expect(pkceChallenge(verifier)).not.toBe(verifier)
})

test('a return page is a path on this app, never another site', () => {
  expect(cleanReturnPath('/my-day/my-day/calendar')).toBe('/my-day/my-day/calendar')
  expect(cleanReturnPath('/connectors?tab=1')).toBe('/connectors?tab=1')
  for (const bad of ['//evil.example', 'https://evil.example/', '/\\evil.example', 'connectors', '/api/connectors/oauth/callback', '/a b', '', 7, `/${'x'.repeat(400)}`]) {
    expect(cleanReturnPath(bad)).toBeNull()
  }
})

// --- start ----------------------------------------------------------------------------------

test('a member connects just for themself; only admins connect for everyone', async () => {
  const member = setup({ tier: 'member' })
  expect((await start(member.app, { kind: 'airtable-oauth', scope: 'shared' })).status).toBe(403)
  const res = await start(member.app, { kind: 'gmail', scope: 'personal' })
  expect(res.status).toBe(200)
  const url = new URL(((await res.json()) as { url: string }).url)
  expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
  expect(url.searchParams.get('client_id')).toBe('google-id')
  expect(url.searchParams.get('redirect_uri')).toBe(`${BASE}/api/connectors/oauth/callback`)
  expect(url.searchParams.get('access_type')).toBe('offline')
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  expect(url.searchParams.get('login_hint')).toBe('ada@example.com')
  const state = verifyConnectState(url.searchParams.get('state')!, SECRET, NOW)
  expect(state).toMatchObject({ uid: 'u1', kind: 'gmail', scope: 'personal', returnTo: '/connectors' })
  expect(url.searchParams.get('code_challenge')).toBe(pkceChallenge(pkceVerifier(state!.nonce, SECRET)))

  expect(res.headers.get('set-cookie')).toContain(`${CONNECT_COOKIE}=${state!.nonce}`)

  const admin = setup({ tier: 'admin' })
  expect((await start(admin.app, { kind: 'airtable-oauth', scope: 'shared' })).status).toBe(200)
  // A calendar is always just for the member.
  expect((await start(admin.app, { kind: 'google-calendar', scope: 'shared' })).status).toBe(400)
})

test("a space's page starts a sign-in and gets the browser back to itself", async () => {
  const { app } = setup()
  const res = await start(app, { kind: 'google-calendar', scope: 'personal', returnTo: '/my-day/my-day/calendar' })
  expect(res.status).toBe(200)
  const url = new URL(((await res.json()) as { url: string }).url)
  expect(verifyConnectState(url.searchParams.get('state')!, SECRET, NOW)?.returnTo).toBe('/my-day/my-day/calendar')
  expect((await start(app, { kind: 'google-calendar', scope: 'personal', returnTo: 'https://evil.example/' })).status).toBe(400)
})

test('a kind without sign-in, a missing scope or a missing client is refused', async () => {
  const { app } = setup({ tier: 'admin' })
  expect((await start(app, { kind: 'tito', scope: 'shared' })).status).toBe(400)
  expect((await start(app, { kind: 'gmail' })).status).toBe(400)
  const bare = setup({ tier: 'admin', env: { CONNECTOR_STATE_SECRET: SECRET } })
  const res = await start(bare.app, { kind: 'airtable-oauth', scope: 'shared' })
  expect(res.status).toBe(503)
  expect(((await res.json()) as { error: string }).error).toContain("Signing in to Airtable isn't set up")
})

// --- callback -------------------------------------------------------------------------------

// The browser that started the sign-in holds its nonce in a cookie; pass null for another browser.
const callback = (app: ReturnType<typeof setup>['app'], query: Record<string, string>, nonce: string | null = null) =>
  app.request(`/api/connectors/oauth/callback?${new URLSearchParams(query)}`, { headers: nonce ? { cookie: `${CONNECT_COOKIE}=${nonce}` } : {} })

const landing = (res: Response, path = '/connectors') => {
  expect(res.status).toBe(302)
  const url = new URL(res.headers.get('location')!)
  expect(url.origin + url.pathname).toBe(`${BASE}${path}`)
  return Object.fromEntries(url.searchParams)
}

test('Airtable: the code is exchanged with Basic auth and the derived verifier, and the connection saved', async () => {
  const state = newConnectState({ uid: 'u1', kind: 'airtable-oauth', scope: 'shared' }, NOW)
  const calls: { url: string; init?: RequestInit }[] = []
  const { app, saved, flushes } = setup({
    fetch: async (url, init) => {
      calls.push({ url, init })
      if (url === 'https://airtable.com/oauth2/v1/token') {
        return json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'data.records:read schema.bases:read user.email:read' })
      }
      if (url === 'https://api.airtable.com/v0/meta/whoami') return json({ id: 'usr1', email: 'Team@Example.com' })
      return json({}, 404)
    }
  })
  const res = await callback(app, { code: 'the-code', state: signConnectState(state, SECRET) }, state.nonce)
  expect(landing(res)).toEqual({ connector: 'connected', kind: 'airtable-oauth' })

  const token = calls[0]!
  expect(new Headers(token.init?.headers).get('authorization')).toBe(`Basic ${Buffer.from('airtable-id:airtable-secret').toString('base64')}`)
  const body = new URLSearchParams(String(token.init?.body))
  expect(body.get('code')).toBe('the-code')
  expect(body.get('code_verifier')).toBe(pkceVerifier(state.nonce, SECRET))
  expect(body.get('client_secret')).toBeNull()
  expect(new Headers(calls[1]!.init?.headers).get('authorization')).toBe('Bearer at')

  expect(saved).toEqual([
    {
      kind: 'airtable-oauth',
      scope: 'shared',
      ownerId: 'u1',
      account: 'team@example.com',
      secret: { refresh_token: 'rt', access_token: 'at', expires_at: String(NOW + 3_600_000), scope: 'data.records:read schema.bases:read user.email:read' },
      grantSpaceId: null
    }
  ])
  expect(flushes()).toBe(1)
})

test('Gmail: stores the refresh token under the name a pasted mailbox uses, and no client', async () => {
  const state = newConnectState({ uid: 'u1', kind: 'gmail', scope: 'personal' }, NOW)
  const { app, saved } = setup({
    fetch: async (url, init) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        expect(new URLSearchParams(String(init?.body)).get('client_secret')).toBe('google-secret')
        return json({
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 3599,
          scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send openid email'
        })
      }
      return json({ email: 'ada@example.com', email_verified: true })
    }
  })
  expect(landing(await callback(app, { code: 'c', state: signConnectState(state, SECRET) }, state.nonce))).toEqual({ connector: 'connected', kind: 'gmail' })
  expect(saved[0]).toMatchObject({ kind: 'gmail', scope: 'personal', account: 'ada@example.com' })
  // Never the deployment's client: only the tokens.
  expect(saved[0]!.secret).toEqual({
    GMAIL_REFRESH_TOKEN: 'rt',
    access_token: 'at',
    expires_at: String(NOW + 3_599_000),
    scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send openid email'
  })
})

test("a calendar must be the member's own Google account, and lands back on the page that started it", async () => {
  const google = (email: string) =>
    setup({
      fetch: async url =>
        url === 'https://oauth2.googleapis.com/token'
          ? json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'https://www.googleapis.com/auth/calendar.readonly openid email' })
          : json({ email })
    })
  const raw = newConnectState({ uid: 'u1', email: 'ada@example.com', kind: 'google-calendar', scope: 'personal', returnTo: '/my-day/my-day/calendar' }, NOW)
  const state = signConnectState(raw, SECRET)
  const other = google('ada.private@gmail.com')
  expect(landing(await callback(other.app, { code: 'c', state }, raw.nonce), '/my-day/my-day/calendar')).toEqual({
    connector: 'error',
    kind: 'google-calendar',
    reason: 'email_mismatch'
  })
  expect(other.saved).toEqual([])
  const own = google('ada@example.com')
  expect(landing(await callback(own.app, { code: 'c', state }, raw.nonce), '/my-day/my-day/calendar')).toEqual({ connector: 'connected', kind: 'google-calendar' })
  expect(own.saved[0]).toMatchObject({ kind: 'google-calendar', scope: 'personal', ownerId: 'u1' })
})

test('an unticked permission, a missing refresh token, a bad state or a cancel saves nothing', async () => {
  const google = (scope: string, refresh = true) =>
    setup({
      fetch: async url =>
        url === 'https://oauth2.googleapis.com/token' ? json({ access_token: 'at', ...(refresh ? { refresh_token: 'rt' } : {}), scope }) : json({ email: 'ada@example.com' })
    })
  const raw = newConnectState({ uid: 'u1', kind: 'gmail', scope: 'personal' }, NOW)
  const state = signConnectState(raw, SECRET)

  const unticked = google('https://www.googleapis.com/auth/gmail.readonly openid email')
  expect(landing(await callback(unticked.app, { code: 'c', state }, raw.nonce))).toMatchObject({ connector: 'error', reason: 'missing_scopes' })
  expect(unticked.saved).toEqual([])

  const drive = setup({ fetch: async () => json({ access_token: 'at', scope: 'https://www.googleapis.com/auth/drive.readonly' }) })
  const driveRaw = newConnectState({ uid: 'u1', kind: 'google-drive', scope: 'personal' }, NOW)
  expect(landing(await callback(drive.app, { code: 'c', state: signConnectState(driveRaw, SECRET) }, driveRaw.nonce))).toMatchObject({ reason: 'no_refresh_token' })

  const any = setup()
  expect(landing(await callback(any.app, { code: 'c', state: `${state}x` }, raw.nonce))).toMatchObject({ reason: 'bad_state' })
  // Another browser (the link sent to a colleague) can't finish someone's sign-in.
  expect(landing(await callback(any.app, { code: 'c', state }))).toMatchObject({ reason: 'bad_state' })
  expect(landing(await callback(any.app, { code: 'c', state }, 'someone-elses-nonce'))).toMatchObject({ reason: 'bad_state' })
  expect(landing(await callback(any.app, { error: 'access_denied', state }))).toMatchObject({ reason: 'denied', kind: 'gmail' })
  expect(any.flushes()).toBe(0)
  expect(landing(await callback(any.app, {}))).toMatchObject({ reason: 'bad_request' })
  expect(any.saved).toEqual([])
})

test('a sign-in started from a space can lend the new personal connector to that space', async () => {
  const google = setup({
    fetch: async url =>
      url === 'https://oauth2.googleapis.com/token'
        ? json({ access_token: 'at', refresh_token: 'rt', scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send openid email' })
        : json({ email: 'ada@example.com' })
  })
  const res = await start(google.app, { kind: 'gmail', scope: 'personal', grantSpaceId: 'magic-button', returnTo: '/magic-button/magic-button/event' })
  const state = verifyConnectState(new URL(((await res.json()) as { url: string }).url).searchParams.get('state')!, SECRET, NOW)!
  expect(state.grantSpaceId).toBe('magic-button')
  await callback(google.app, { code: 'c', state: signConnectState(state, SECRET) }, state.nonce)
  expect(google.saved[0]).toMatchObject({ kind: 'gmail', scope: 'personal', grantSpaceId: 'magic-button' })

  const admin = setup({ tier: 'admin' })
  // A shared connector already reaches every space; and a space id is a plain id.
  expect((await start(admin.app, { kind: 'airtable-oauth', scope: 'shared', grantSpaceId: 'magic-button' })).status).toBe(400)
  expect((await start(admin.app, { kind: 'gmail', scope: 'personal', grantSpaceId: '../x' })).status).toBe(400)
  // Only a space the member can open.
  expect((await start(google.app, { kind: 'gmail', scope: 'personal', grantSpaceId: 'hidden-space' })).status).toBe(403)
})
