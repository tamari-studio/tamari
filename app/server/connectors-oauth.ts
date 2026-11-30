// Connect a service by signing in. A member selects Connect, signs in at Google or Airtable, and
// lands back where they started with the connection saved: no client ids, secrets or tokens to
// paste. Space code then gets a fresh access token with connectorToken() from @tamari/caller
// (connector-tokens.ts), never the refresh token.
//
//   GET  /api/connectors/sign-in          requireUser -> {kinds} that can connect by signing in here
//   POST /api/connectors/oauth/start      requireUser {kind, scope, returnTo?, grantSpaceId?} -> {url} for the consent page
//   GET  /api/connectors/oauth/callback   PUBLIC; the signed state and the browser's cookie are the proof
//
// Each sign-in is tied to the browser that started it: start sets an HttpOnly cookie holding the
// state's nonce, and the callback refuses a state whose nonce the browser doesn't hold. Without it a
// member could start a connect and send the provider's link to a colleague, whose account would
// then be saved as the sender's connector. PKCE (S256) guards the code itself; its verifier is
// derived from the nonce with the server's secret, so it is never stored or sent to the browser.
//
// Scope (20261130000100_connector_scope): 'shared' reaches every member's spaces (admins and owners
// only), 'personal' only the member who connected it. The signed state carries who asked, for which
// kind, scope and return page, so nothing in the callback's query can change them.
//
// The OAuth clients are the deployment's own, from its environment (OAUTH_ENV below). A provider
// whose client id or secret is missing is off: its kinds aren't offered and start answers 503. Each
// client needs `<public URL>/api/connectors/oauth/callback` registered as a redirect URI.
//
// What is stored (one Vault bag per connector, miso.set_connector_secret):
//  * gmail: GMAIL_REFRESH_TOKEN (a pasted mailbox's name for it), access_token, expires_at, scope.
//  * google-calendar, google-drive, airtable-oauth: refresh_token, access_token, expires_at, scope.
//  Never the deployment's client, and none of it reaches space env (connectors.ts, reachesEnv).
//
// Nothing here logs a code, a token or a secret.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { AuthEnv, AuthedUser } from './auth'
import { userClient, vaultClient, type Db } from './supabase'
import { CONNECTOR_KINDS, type SignInProvider } from '../lib/connectors'
import type { ConnectorScope } from '../lib/types'
import { hasAtLeast } from '../vendor/dto-core/tier'

export const CONNECTOR_CALLBACK_PATH = '/api/connectors/oauth/callback'
/** Where the browser lands when the start named no page of its own. */
export const CONNECTORS_RETURN_PATH = '/connectors'
export const CONNECT_COOKIE = 'miso_connect'

const STATE_PURPOSE = 'connector-state.v1.'
const PKCE_PURPOSE = 'connector-pkce.v1.'
export const STATE_TTL_MS = 10 * 60_000
const MAX_RETURN_PATH = 300

// The environment each setting is read from, first name that has a value wins. The second names
// are older names an existing install may still set, so its env keeps working.
export const OAUTH_ENV = {
  googleClientId: ['GOOGLE_OAUTH_CLIENT_ID', 'GMAIL_WEB_OAUTH_CLIENT_ID'],
  googleClientSecret: ['GOOGLE_OAUTH_CLIENT_SECRET', 'GMAIL_WEB_OAUTH_CLIENT_SECRET'],
  airtableClientId: ['AIRTABLE_OAUTH_CLIENT_ID'],
  airtableClientSecret: ['AIRTABLE_OAUTH_CLIENT_SECRET'],
  // Signs the state. Optional: without it, one is derived from SUPABASE_SECRET_KEY.
  stateSecret: ['CONNECTOR_STATE_SECRET', 'MAIL_TOKEN_SECRET'],
  // The app's address the provider sends the browser back to. Optional: without it, the address
  // the request came in on.
  publicUrl: ['PUBLIC_APP_URL', 'MAIL_PUBLIC_BASE_URL']
} as const

type Env = Record<string, string | undefined>

function first(env: Env, names: readonly string[]): string | null {
  for (const name of names) {
    const value = env[name]?.trim()
    if (value) return value
  }
  return null
}

export type OAuthClient = { clientId: string; clientSecret: string }

export function providerClient(provider: SignInProvider, env: Env): OAuthClient | null {
  const [idNames, secretNames] =
    provider === 'Google' ? [OAUTH_ENV.googleClientId, OAUTH_ENV.googleClientSecret] : [OAUTH_ENV.airtableClientId, OAUTH_ENV.airtableClientSecret]
  const clientId = first(env, idNames)
  const clientSecret = first(env, secretNames)
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

/** The key that signs states: its own setting, or derived from the Supabase secret key. */
export function stateSecret(env: Env): string | null {
  const own = first(env, OAUTH_ENV.stateSecret)
  if (own) return own
  const base = env.SUPABASE_SECRET_KEY?.trim()
  return base ? createHmac('sha256', base).update('tamari connector state v1').digest('base64url') : null
}

// https only, except localhost for development. Anything else is ignored, so a typo can't send
// members' browsers somewhere else.
export function publicBaseUrl(env: Env, requestUrl: string): string {
  const parse = (raw: string | null) => {
    if (!raw) return null
    try {
      const url = new URL(raw)
      const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
      return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.origin : null
    } catch {
      return null
    }
  }
  return parse(first(env, OAUTH_ENV.publicUrl)) ?? new URL(requestUrl).origin
}

// --- Providers -----------------------------------------------------------------------------

export type TokenSet = { refreshToken: string; accessToken: string; expiresIn: number | null; scope: string }

export type OAuthProvider = {
  kind: OAuthKind
  provider: SignInProvider
  authorizeUrl: string
  tokenUrl: string
  scopes: string[]
  /** How the token request authenticates the client. */
  clientAuth: 'body' | 'basic'
  extraAuthParams?: Record<string, string>
  /** Scopes the person must not untick on the consent screen. */
  requiredScopes?: string[]
  /** The connected account's address, read with the fresh access token. */
  accountUrl: string
  accountField: string
  /** The Vault bag for one connection. */
  bag: (tokens: TokenSet, client: OAuthClient, now: number) => Record<string, string>
  /** The account must be the member's own sign-in address (a calendar shows the member's own). */
  ownAccountOnly?: boolean
}

export const OAUTH_KINDS = ['gmail', 'google-calendar', 'google-drive', 'airtable-oauth'] as const
export type OAuthKind = (typeof OAUTH_KINDS)[number]

export function isOAuthKind(kind: unknown): kind is OAuthKind {
  return typeof kind === 'string' && (OAUTH_KINDS as readonly string[]).includes(kind)
}

// Google: offline + consent, so every connect returns a refresh token (a reconnect would get none otherwise).
const GOOGLE = {
  provider: 'Google',
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  clientAuth: 'body',
  extraAuthParams: { access_type: 'offline', prompt: 'consent' },
  accountUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
  accountField: 'email'
} as const

export const standardBag = (tokens: TokenSet, _client: OAuthClient, now: number): Record<string, string> => ({
  refresh_token: tokens.refreshToken,
  access_token: tokens.accessToken,
  ...(tokens.expiresIn ? { expires_at: String(now + tokens.expiresIn * 1000) } : {}),
  ...(tokens.scope ? { scope: tokens.scope } : {})
})

const GMAIL_READONLY = 'https://www.googleapis.com/auth/gmail.readonly'
const GMAIL_SEND = 'https://www.googleapis.com/auth/gmail.send'
const DRIVE_READONLY = 'https://www.googleapis.com/auth/drive.readonly'
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'

export const PROVIDERS: Record<OAuthKind, OAuthProvider> = {
  gmail: {
    kind: 'gmail',
    ...GOOGLE,
    scopes: [GMAIL_READONLY, GMAIL_SEND, 'openid', 'email'],
    requiredScopes: [GMAIL_READONLY, GMAIL_SEND],
    // The same refresh key a pasted mailbox has, but never the deployment's client: it refreshes
    // with that client (connector-tokens.ts), and space code only ever sees access tokens.
    bag: (tokens, client, now) => {
      const { refresh_token, ...rest } = standardBag(tokens, client, now)
      return { GMAIL_REFRESH_TOKEN: refresh_token!, ...rest }
    }
  },
  'google-calendar': {
    kind: 'google-calendar',
    ...GOOGLE,
    scopes: [CALENDAR_SCOPE, 'openid', 'email'],
    requiredScopes: [CALENDAR_SCOPE],
    bag: standardBag,
    ownAccountOnly: true
  },
  'google-drive': {
    kind: 'google-drive',
    ...GOOGLE,
    scopes: [DRIVE_READONLY, 'openid', 'email'],
    requiredScopes: [DRIVE_READONLY],
    bag: standardBag
  },
  // PKCE S256 is mandatory, a client with a secret uses Basic auth, refresh tokens rotate.
  'airtable-oauth': {
    kind: 'airtable-oauth',
    provider: 'Airtable',
    authorizeUrl: 'https://airtable.com/oauth2/v1/authorize',
    tokenUrl: 'https://airtable.com/oauth2/v1/token',
    scopes: ['data.records:read', 'schema.bases:read', 'user.email:read'],
    clientAuth: 'basic',
    accountUrl: 'https://api.airtable.com/v0/meta/whoami',
    accountField: 'email',
    bag: standardBag
  }
}

/** The sign-in kinds this deployment has a client for. The rest are hidden. */
export function availableSignInKinds(env: Env): OAuthKind[] {
  if (!stateSecret(env)) return []
  return OAUTH_KINDS.filter(kind => providerClient(PROVIDERS[kind].provider, env))
}

// --- HTTP -----------------------------------------------------------------------------------

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
export const REQUEST_TIMEOUT_MS = 10_000

// The deadline covers the whole exchange, body included, so a provider that sends headers and then
// stalls can't hold the function until the platform kills it.
export async function fetchWithTimeout(fetchImpl: FetchLike, url: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`request timed out after ${timeoutMs} ms`))
    }, timeoutMs)
  })
  const exchange = (async () => {
    const res = await fetchImpl(url, { ...init, signal: controller.signal })
    const body = [101, 204, 205, 304].includes(res.status) ? null : await res.arrayBuffer()
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
  })()
  try {
    return await Promise.race([exchange, deadline])
  } finally {
    clearTimeout(timer)
    deadline.catch(() => {})
    exchange.catch(() => {})
  }
}

/** Parsed JSON object, or null when the body is empty, not JSON, or not an object. */
export async function readJsonObject(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await res.json()
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function tokenRequest(provider: OAuthProvider, client: OAuthClient, params: Record<string, string>): RequestInit {
  const body = new URLSearchParams({ ...params, client_id: client.clientId })
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (provider.clientAuth === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`
  } else {
    body.set('client_secret', client.clientSecret)
  }
  return { method: 'POST', headers, body: body.toString() }
}

export type RefreshResult =
  | { ok: true; accessToken: string; expiresIn: number | null; refreshToken: string | null; scope: string | null }
  // invalid_grant: the provider no longer accepts the refresh token (withdrawn, expired, rotated away).
  | { ok: false; revoked: boolean; status: number }

/** A new access token for a stored refresh token. Never throws for a provider's answer. */
export async function refreshAccessToken(provider: OAuthProvider, input: { refreshToken: string; client: OAuthClient; fetch: FetchLike }): Promise<RefreshResult> {
  let res: Response
  let json: Record<string, unknown> | null
  try {
    res = await fetchWithTimeout(input.fetch, provider.tokenUrl, tokenRequest(provider, input.client, { grant_type: 'refresh_token', refresh_token: input.refreshToken }))
    json = await readJsonObject(res)
  } catch (err) {
    console.error(`connector token: ${provider.kind} refresh failed: ${err instanceof Error ? err.message : 'unknown error'}`)
    return { ok: false, revoked: false, status: 0 }
  }
  const accessToken = typeof json?.access_token === 'string' ? json.access_token : ''
  if (!res.ok || !accessToken) {
    const code = typeof json?.error === 'string' ? json.error : ''
    console.error(`connector token: ${provider.kind} refresh answered ${res.status} ${code}`.trim())
    return { ok: false, revoked: code === 'invalid_grant', status: res.status }
  }
  return {
    ok: true,
    accessToken,
    expiresIn: typeof json?.expires_in === 'number' && Number.isFinite(json.expires_in) ? json.expires_in : null,
    // Airtable rotates refresh tokens; Google keeps the old one and sends none.
    refreshToken: typeof json?.refresh_token === 'string' && json.refresh_token ? json.refresh_token : null,
    scope: typeof json?.scope === 'string' ? json.scope : null
  }
}

// --- Signed state and PKCE ------------------------------------------------------------------

export type ConnectState = {
  /** Supabase auth user id of the member who asked. */
  uid: string
  /** Their sign-in address, lower-cased ('' when the account has none). */
  email: string
  kind: OAuthKind
  scope: ConnectorScope
  /** The app path to land on afterwards. */
  returnTo: string
  /** A space the member lends the new personal connector to (miso.connector_grants), or null. */
  grantSpaceId: string | null
  /** Epoch ms after which the state is dead. */
  exp: number
  nonce: string
}

function mac(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(STATE_PURPOSE + payload).digest()
}

const SPACE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/
export const isSpaceId = (value: unknown): value is string => typeof value === 'string' && SPACE_ID.test(value)

/** A path on this app (`/x/y?z`), or null. Never another origin, `//host` or a backslash trick. */
export function cleanReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > MAX_RETURN_PATH) return null
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value)) return null
  try {
    const url = new URL(value, 'https://app.invalid')
    if (url.origin !== 'https://app.invalid' || url.pathname.startsWith('/api/')) return null
    return `${url.pathname}${url.search}`
  } catch {
    return null
  }
}

export function newConnectState(
  input: { uid: string; email?: string | null; kind: OAuthKind; scope: ConnectorScope; returnTo?: string | null; grantSpaceId?: string | null },
  now: number
): ConnectState {
  return {
    uid: input.uid,
    email: (input.email ?? '').trim().toLowerCase(),
    kind: input.kind,
    scope: input.scope,
    returnTo: input.returnTo ?? CONNECTORS_RETURN_PATH,
    grantSpaceId: input.grantSpaceId ?? null,
    exp: now + STATE_TTL_MS,
    nonce: randomBytes(16).toString('base64url')
  }
}

/** `<payload>.<signature>`, both base64url. */
export function signConnectState(state: ConnectState, secret: string): string {
  if (!secret) throw new Error('A state secret is required.')
  const payload = Buffer.from(
    JSON.stringify({ u: state.uid, e: state.email, k: state.kind, s: state.scope, r: state.returnTo, g: state.grantSpaceId, x: state.exp, n: state.nonce }),
    'utf8'
  ).toString('base64url')
  return `${payload}.${mac(payload, secret).toString('base64url')}`
}

/** The state when it is ours, untouched and not expired; otherwise null. Never throws. */
export function verifyConnectState(token: string, secret: string, now: number): ConnectState | null {
  try {
    if (!secret || typeof token !== 'string' || token.length > 2048) return null
    const parts = token.split('.')
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null
    const [payload, sig] = parts
    const expected = mac(payload, secret)
    const given = Buffer.from(sig, 'base64url')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
    if (given.toString('base64url') !== sig) return null
    const data: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (!data || typeof data !== 'object') return null
    const { u, e, k, s, r, g, x, n } = data as Record<string, unknown>
    if (typeof u !== 'string' || !u || typeof n !== 'string' || !n || typeof e !== 'string') return null
    if (!isOAuthKind(k)) return null
    if (s !== 'shared' && s !== 'personal') return null
    const returnTo = cleanReturnPath(r)
    if (!returnTo) return null
    if (g !== null && g !== undefined && !(isSpaceId(g) && s === 'personal')) return null
    if (typeof x !== 'number' || !Number.isFinite(x) || x <= now || x > now + STATE_TTL_MS) return null
    return { uid: u, email: e, kind: k, scope: s, returnTo, grantSpaceId: isSpaceId(g) ? g : null, exp: x, nonce: n }
  } catch {
    return null
  }
}

/**
 * The PKCE verifier for one state: derived from its nonce with the server's secret, so it never
 * travels through the browser or the provider, and needs no storage between the two requests.
 */
export function pkceVerifier(nonce: string, secret: string): string {
  return createHmac('sha256', secret).update(PKCE_PURPOSE + nonce).digest('base64url')
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

export function buildConnectUrl(
  provider: OAuthProvider,
  input: { clientId: string; redirectUri: string; state: string; challenge: string; loginHint?: string | null }
): string {
  const url = new URL(provider.authorizeUrl)
  url.searchParams.set('client_id', input.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', provider.scopes.join(' '))
  url.searchParams.set('state', input.state)
  url.searchParams.set('code_challenge', input.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  for (const [key, value] of Object.entries(provider.extraAuthParams ?? {})) url.searchParams.set(key, value)
  if (input.loginHint && provider.provider === 'Google') url.searchParams.set('login_hint', input.loginHint)
  return url.toString()
}

// --- Code exchange --------------------------------------------------------------------------

export type ConnectFailure = 'exchange_failed' | 'missing_scopes' | 'no_refresh_token' | 'no_account' | 'email_mismatch'

export async function exchangeConnectCode(
  provider: OAuthProvider,
  input: { code: string; verifier: string; redirectUri: string; client: OAuthClient; fetch: FetchLike }
): Promise<{ ok: true; tokens: TokenSet } | { ok: false; error: ConnectFailure }> {
  let json: Record<string, unknown> | null
  try {
    const res = await fetchWithTimeout(
      input.fetch,
      provider.tokenUrl,
      tokenRequest(provider, input.client, { grant_type: 'authorization_code', code: input.code, redirect_uri: input.redirectUri, code_verifier: input.verifier })
    )
    json = await readJsonObject(res)
    if (!res.ok || !json) {
      // The provider's error code only (invalid_client after a rotated secret, invalid_grant…), never the body.
      console.error(`connector connect: ${provider.kind} token exchange answered ${res.status} ${typeof json?.error === 'string' ? json.error : ''}`.trim())
      return { ok: false, error: 'exchange_failed' }
    }
  } catch (err) {
    console.error(`connector connect: ${provider.kind} token exchange failed: ${err instanceof Error ? err.message : 'unknown error'}`)
    return { ok: false, error: 'exchange_failed' }
  }
  const accessToken = typeof json.access_token === 'string' ? json.access_token : ''
  const refreshToken = typeof json.refresh_token === 'string' ? json.refresh_token : ''
  if (!accessToken) return { ok: false, error: 'exchange_failed' }
  // Google and Airtable both say what was granted; a reply that doesn't can't prove the required scopes.
  const scope = typeof json.scope === 'string' ? json.scope : ''
  const granted = new Set(scope.split(/\s+/))
  if ((provider.requiredScopes ?? []).some(s => !granted.has(s))) return { ok: false, error: 'missing_scopes' }
  if (!refreshToken) return { ok: false, error: 'no_refresh_token' }
  const expiresIn = typeof json.expires_in === 'number' && Number.isFinite(json.expires_in) ? json.expires_in : null
  return { ok: true, tokens: { refreshToken, accessToken, expiresIn, scope } }
}

export async function lookupConnectAccount(provider: OAuthProvider, accessToken: string, fetchImpl: FetchLike): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(fetchImpl, provider.accountUrl, { headers: { Authorization: `Bearer ${accessToken}` } })
    if (!res.ok) return null
    const value = (await readJsonObject(res))?.[provider.accountField]
    return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : null
  } catch {
    return null
  }
}

// --- Saving the connection ------------------------------------------------------------------

export type ConnectStore = {
  /** Saves one connection; a reconnect of the same account (same kind, scope and owner) replaces its values. */
  save(input: { kind: OAuthKind; scope: ConnectorScope; ownerId: string; account: string; secret: Record<string, string>; grantSpaceId?: string | null }): Promise<{ id: string; name: string }>
}

/** The connector's display name: the mailbox for Gmail, the account in brackets otherwise. */
export function connectionName(kind: OAuthKind, account: string): string {
  return kind === 'gmail' ? account : `${CONNECTOR_KINDS[kind].label} (${account})`
}

export function createConnectStore(getClient: () => Promise<Db> = vaultClient): ConnectStore {
  return {
    async save({ kind, scope, ownerId, account, secret, grantSpaceId }) {
      const service = await getClient()
      // The member asked, in the signed state, to lend it to that space.
      const grant = async (id: string) => {
        if (!grantSpaceId || scope !== 'personal') return
        const { error } = await service.from('connector_grants').upsert({ connector_id: id, space_id: grantSpaceId }, { onConflict: 'connector_id,space_id', ignoreDuplicates: true })
        if (error) throw new Error(`granting the connector: ${error.message}`)
      }
      let query = service.from('connectors').select('id, name').eq('kind', kind).eq('scope', scope).eq('config->>connectedAccount', account)
      if (scope === 'personal') query = query.eq('created_by', ownerId)
      const { data: existing, error: findError } = await query.order('created_at').limit(1)
      if (findError) throw new Error(`finding the connector: ${findError.message}`)
      const found = (existing ?? [])[0] as { id: string; name: string } | undefined
      if (found) {
        const { error } = await service.rpc('set_connector_secret', { p_connector: found.id, p_secret: secret })
        if (error) throw new Error(`saving connector secret: ${error.message}`)
        await grant(found.id)
        return found
      }
      const name = connectionName(kind, account)
      const { data, error } = await service
        .from('connectors')
        .insert({ kind, name, scope, created_by: ownerId, config: { connectedAccount: account } })
        .select('id, name')
        .single<{ id: string; name: string }>()
      if (error) throw new Error(`creating connector: ${error.message}`)
      const { error: secretError } = await service.rpc('set_connector_secret', { p_connector: data.id, p_secret: secret })
      if (secretError) {
        // Don't leave a connector behind that looks connected but has no values.
        await service.from('connectors').delete().eq('id', data.id)
        throw new Error(`saving connector secret: ${secretError.message}`)
      }
      await grant(data.id)
      return data
    }
  }
}

// --- The two steps -------------------------------------------------------------------------

export type ConnectDeps = {
  env: () => Env
  /** Whether the member sees a space (miso.sees_space as them): a sign-in may only lend to one they see. */
  seesSpace: (user: Member, spaceId: string) => Promise<boolean>
  fetch: FetchLike
  now: () => number
  store: ConnectStore
  /** Called once a connection is saved, so the per-call env picks it up. */
  onSaved: () => void
}

export function defaultConnectDeps(overrides: Partial<ConnectDeps> = {}): ConnectDeps {
  return {
    env: () => process.env,
    seesSpace: async (user, spaceId) => {
      const { data, error } = await userClient(user.token).rpc('sees_space', { p_space: spaceId })
      if (error) throw new Error(`sees_space: ${error.message}`)
      return data === true
    },
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    store: createConnectStore(),
    onSaved: () => {},
    ...overrides
  }
}

type Member = Pick<AuthedUser, 'id' | 'email' | 'tier' | 'status' | 'token'>

const redirectUriFor = (base: string) => `${base}${CONNECTOR_CALLBACK_PATH}`

/**
 * Step 1: checks the member may connect `kind` with `scope`, and answers the provider's consent
 * URL. Sets the cookie that ties the callback to this browser.
 */
export async function startConnect(c: Context, d: ConnectDeps, user: Member, input: { kind?: unknown; scope?: unknown; returnTo?: unknown; grantSpaceId?: unknown }): Promise<Response> {
  const { kind, scope } = input
  if (!isOAuthKind(kind)) return c.json({ error: `${typeof kind === 'string' && kind ? kind : 'That kind'} can't be connected by signing in.` }, 400)
  if (scope !== 'shared' && scope !== 'personal') return c.json({ error: 'Choose who can use the connection: shared or personal.' }, 400)
  const info = CONNECTOR_KINDS[kind]
  if (scope === 'shared' && info.signIn?.personalOnly) return c.json({ error: `${info.label} is always just for you.` }, 400)
  if (scope === 'shared' && !hasAtLeast(user.tier, user.status, 'admin')) {
    return c.json({ error: 'Only admins and owners can connect a service for everyone. Connect it just for you instead.' }, 403)
  }
  const returnTo = input.returnTo === undefined || input.returnTo === null ? CONNECTORS_RETURN_PATH : cleanReturnPath(input.returnTo)
  if (!returnTo) return c.json({ error: 'returnTo must be a path on this app, such as /connectors.' }, 400)
  const grantSpaceId = input.grantSpaceId === undefined || input.grantSpaceId === null ? null : input.grantSpaceId
  if (grantSpaceId !== null && !(isSpaceId(grantSpaceId) && scope === 'personal')) {
    return c.json({ error: 'grantSpaceId must be a space id, and only a connection just for you can be lent to a space.' }, 400)
  }
  if (grantSpaceId !== null && !(await d.seesSpace(user, grantSpaceId))) {
    return c.json({ error: "You can only lend a connection to a space you can open." }, 403)
  }
  const provider = PROVIDERS[kind]
  if (provider.ownAccountOnly && !user.email) {
    return c.json({ error: `Your account has no email address to connect ${info.label} with.` }, 400)
  }
  const env = d.env()
  const client = providerClient(provider.provider, env)
  const secret = stateSecret(env)
  if (!client || !secret) {
    return c.json({ error: `Signing in to ${provider.provider} isn't set up on this server. Ask an owner to finish the setup.` }, 503)
  }
  const base = publicBaseUrl(env, c.req.url)
  const state = newConnectState({ uid: user.id, email: user.email, kind, scope, returnTo, grantSpaceId }, d.now())
  const url = buildConnectUrl(provider, {
    clientId: client.clientId,
    redirectUri: redirectUriFor(base),
    state: signConnectState(state, secret),
    challenge: pkceChallenge(pkceVerifier(state.nonce, secret)),
    loginHint: user.email
  })
  setCookie(c, CONNECT_COOKIE, state.nonce, {
    httpOnly: true,
    secure: base.startsWith('https://'),
    sameSite: 'Lax',
    path: '/api',
    maxAge: STATE_TTL_MS / 1000
  })
  c.header('Cache-Control', 'no-store')
  return c.json({ url })
}

/**
 * Step 2, the public callback: verifies the state and the browser's cookie, exchanges the code,
 * checks the account and saves the connection, then sends the browser back to the page the start
 * named, with `?connector=connected|error&kind=<kind>[&reason=<code>]`. Every failure is a redirect
 * with a fixed reason code.
 */
export async function finishConnect(c: Context, d: ConnectDeps): Promise<Response> {
  const env = d.env()
  const secret = stateSecret(env)
  const base = publicBaseUrl(env, c.req.url)
  const query = c.req.query()
  const cookie = getCookie(c, CONNECT_COOKIE)
  deleteCookie(c, CONNECT_COOKIE, { path: '/api' })
  const state = secret && query.state ? verifyConnectState(query.state, secret, d.now()) : null
  const back = (result: 'connected' | { error: string }) => {
    const target = new URL(state?.returnTo ?? CONNECTORS_RETURN_PATH, base)
    target.searchParams.set('connector', result === 'connected' ? 'connected' : 'error')
    if (state) target.searchParams.set('kind', state.kind)
    if (result !== 'connected') target.searchParams.set('reason', result.error)
    c.header('Cache-Control', 'no-store')
    return c.redirect(target.toString(), 302)
  }
  if (!secret) return back({ error: 'not_configured' })
  if (query.error) return back({ error: query.error === 'access_denied' ? 'denied' : 'provider_error' })
  if (!query.code || !query.state) return back({ error: 'bad_request' })
  // The nonce cookie proves this browser started this sign-in, and makes the state single-use.
  if (!state || !cookie || cookie !== state.nonce) return back({ error: 'bad_state' })
  const provider = PROVIDERS[state.kind]
  const client = providerClient(provider.provider, env)
  if (!client) return back({ error: 'not_configured' })
  const exchanged = await exchangeConnectCode(provider, {
    code: query.code,
    verifier: pkceVerifier(state.nonce, secret),
    redirectUri: redirectUriFor(base),
    client,
    fetch: d.fetch
  })
  if (!exchanged.ok) return back({ error: exchanged.error })
  const account = await lookupConnectAccount(provider, exchanged.tokens.accessToken, d.fetch)
  if (!account) return back({ error: 'no_account' })
  if (provider.ownAccountOnly && account !== state.email) return back({ error: 'email_mismatch' })
  try {
    await d.store.save({ kind: state.kind, scope: state.scope, ownerId: state.uid, account, secret: provider.bag(exchanged.tokens, client, d.now()), grantSpaceId: state.grantSpaceId })
  } catch (err) {
    console.error('connector connect: storing the connection failed:', err instanceof Error ? err.message : 'unknown error')
    return back({ error: 'store_failed' })
  }
  d.onSaved()
  return back('connected')
}

// --- Routes ---------------------------------------------------------------------------------

export type ConnectRoutesDeps = ConnectDeps & { requireUser: MiddlewareHandler<AuthEnv> }

/** Registers before the sign-in middleware: the callback is public, the other two guard themselves. */
export function registerConnectRoutes(app: Hono<AuthEnv>, deps: Pick<ConnectRoutesDeps, 'requireUser'> & Partial<ConnectRoutesDeps>): void {
  const d = defaultConnectDeps(deps)
  app.get('/api/connectors/sign-in', deps.requireUser, c => c.json({ kinds: availableSignInKinds(d.env()) }, 200, { 'Cache-Control': 'private, no-store' }))
  app.post('/api/connectors/oauth/start', deps.requireUser, async c => {
    const input = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>)
    return startConnect(c, d, c.get('user'), input && typeof input === 'object' ? input : {})
  })
  // PUBLIC: the provider redirects here without an Authorization header.
  app.get(CONNECTOR_CALLBACK_PATH, c => finishConnect(c, d))
}
