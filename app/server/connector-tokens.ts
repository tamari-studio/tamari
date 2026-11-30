// A fresh access token for a sign-in connector, for the space code of one server-function call.
//
// Space code asks with connectorToken(kind) from @tamari/caller (packages/caller). That package can't
// import app/, so the shell puts one function on globalThis under CONNECTOR_TOKEN_HOOK, and the
// function reads who is calling from the call context rpc.ts sets (withCallContext), not from
// process.env: space code can write process.env inside its call, but it can't reach this context.
//
// Which connector: the caller's own personal one of that kind (the newest), else a shared one; one
// turned off for the calling space is skipped. A caller who has a personal one never falls back to a
// shared one (turned off here: not_connected; signed out: reconnect). Nobody else's personal connector is ever
// read. A google-calendar caller with neither falls back to a calendar connected before personal
// connectors existed (app.member_calendar, 20261130000000_member_calendar).
//
// A named member (connectorToken(kind, { member })): only that member's personal connectors they
// granted to the calling space (miso.connector_grants, 20261201000000_connector_grants), and only in
// the space's own cron jobs (CallOrigin), and under the space whose folder holds the code
// (codeSpaceId). This is how a cron job sends mail a member approved, through that member's Gmail.
//
// Refresh: a stored access token that is good for at least another minute is handed out as it is.
// Otherwise the shell refreshes it with the deployment's client (the mailbox's own client for a
// pasted Gmail), saves the new access token (and a rotated refresh token, as Airtable sends) in the
// connector's Vault bag, and hands it out. When the provider no longer accepts the refresh token
// (invalid_grant), the stored tokens are removed, so the Connectors page asks for a new sign-in,
// and the answer is { status: 'reconnect' }. The refresh token itself never reaches space code.
//
// Refreshes of one connector share one request within an instance. Two instances can still refresh
// at once; for a provider that rotates refresh tokens, the loser re-reads the bag before it gives up.
import { AsyncLocalStorage } from 'node:async_hooks'
import { invalidateConnectorEnv } from './connectors'
import { isOAuthKind, PROVIDERS, providerClient, refreshAccessToken, type FetchLike, type OAuthClient, type OAuthKind } from './connectors-oauth'
import { vaultClient, type Db } from './supabase'
import { CONNECTOR_KINDS, isConnectorEnabledForSpace } from '../lib/connectors'
import type { ConnectorScope } from '../lib/types'

/** The global packages/caller looks for. A contract between the two: keep the names in step. */
export const CONNECTOR_TOKEN_HOOK = Symbol.for('miso.connectorToken')
export const CONNECTOR_GRANTS_HOOK = Symbol.for('miso.connectorGrants')

export type ConnectorAccess =
  | { status: 'connected'; accessToken: string; expiresAt: number | null; account: string | null; scope: ConnectorScope }
  | { status: 'not_connected' }
  | { status: 'reconnect' }

/** Kept a minute short of the provider's expiry, so a token never runs out mid-request. */
export const EXPIRY_MARGIN_MS = 60_000

// --- Call context ----------------------------------------------------------------------------

// Where a call comes from. Only 'cron' (the space's own scheduled job) may use another member's
// granted connector. A member's call ('member', from the browser or their AI) acts only as that
// member: otherwise anyone who can call the space's server function could send mail as whoever lent
// it. A draft's or a public function's code never can.
export type CallOrigin = 'member' | 'draft' | 'cron' | 'public'
export type CallContext = {
  callerId: string | null
  // The space the call runs as (its connectors, and which of them are turned off): for a borrowed
  // view or a subspace, the displaying one.
  spaceId: string
  // The space whose folder holds the code that runs. Grants are looked up here, never under a
  // borrowing or displaying space, so a subspace or a borrowed view doesn't inherit them.
  codeSpaceId: string | null
  origin: CallOrigin
}
const callContext = new AsyncLocalStorage<CallContext>()

export function withCallContext<T>(context: CallContext, run: () => Promise<T>): Promise<T> {
  return callContext.run(context, run)
}

// --- Store ----------------------------------------------------------------------------------

export type ConnectorGrant = { member: string; account: string | null }

type Row = { id: string; scope: ConnectorScope; config: { connectedAccount?: string } | null; disabled_space_ids: string[] | null }
type Bag = Record<string, string>

export type TokenStore = {
  /** The caller's own personal connectors of one kind (newest first), then the shared ones. */
  candidates(kind: OAuthKind, callerId: string): Promise<Row[]>
  /** One member's personal connectors of one kind that they granted to the space (newest first). */
  granted(kind: OAuthKind, memberId: string, spaceId: string): Promise<Row[]>
  /** Who granted the space a personal connector of one kind. */
  grants(kind: OAuthKind, spaceId: string): Promise<ConnectorGrant[]>
  bag(row: Row, callerId: string): Promise<Bag | null>
  saveBag(id: string, bag: Bag): Promise<void>
  /** app.member_calendar's refresh token, or null. */
  legacyCalendar(callerId: string): Promise<string | null>
  clearLegacyCalendar(callerId: string): Promise<void>
}

const ROW_COLUMNS = 'id, scope, config, disabled_space_ids'

async function grantedIds(service: Db, spaceId: string): Promise<string[]> {
  const { data, error } = await service.from('connector_grants').select('connector_id').eq('space_id', spaceId)
  if (error) throw new Error(`connector grants: ${error.message}`)
  return ((data ?? []) as { connector_id: string }[]).map(r => r.connector_id)
}

export function supabaseTokenStore(getClient: () => Promise<Db> = vaultClient): TokenStore {
  const bags = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await (await getClient()).rpc(fn, args)
    if (error) throw new Error(`${fn}: ${error.message}`)
    return new Map(((data ?? []) as { connector_id: string; secret: Bag | null }[]).map(r => [r.connector_id, r.secret ?? {}]))
  }
  return {
    async candidates(kind, callerId) {
      const service = await getClient()
      const [personal, shared] = await Promise.all([
        service.from('connectors').select(ROW_COLUMNS).eq('kind', kind).eq('scope', 'personal').eq('created_by', callerId).order('updated_at', { ascending: false }),
        service.from('connectors').select(ROW_COLUMNS).eq('kind', kind).eq('scope', 'shared').order('created_at')
      ])
      if (personal.error) throw new Error(`connectors: ${personal.error.message}`)
      if (shared.error) throw new Error(`connectors: ${shared.error.message}`)
      return [...((personal.data ?? []) as Row[]), ...((shared.data ?? []) as Row[])]
    },
    async granted(kind, memberId, spaceId) {
      const service = await getClient()
      const ids = await grantedIds(service, spaceId)
      if (!ids.length) return []
      const { data, error } = await service
        .from('connectors')
        .select(ROW_COLUMNS)
        .eq('kind', kind)
        .eq('scope', 'personal')
        .eq('created_by', memberId)
        .in('id', ids)
        .order('updated_at', { ascending: false })
      if (error) throw new Error(`connectors: ${error.message}`)
      return (data ?? []) as Row[]
    },
    async grants(kind, spaceId) {
      const service = await getClient()
      const ids = await grantedIds(service, spaceId)
      if (!ids.length) return []
      const { data, error } = await service
        .from('connectors')
        .select('created_by, config')
        .eq('kind', kind)
        .eq('scope', 'personal')
        .in('id', ids)
        .order('created_at')
      if (error) throw new Error(`connectors: ${error.message}`)
      const out = new Map<string, ConnectorGrant>()
      for (const row of (data ?? []) as { created_by: string | null; config: Row['config'] }[]) {
        if (row.created_by && !out.has(row.created_by)) out.set(row.created_by, { member: row.created_by, account: row.config?.connectedAccount ?? null })
      }
      return [...out.values()]
    },
    async bag(row, callerId) {
      const all = row.scope === 'personal' ? await bags('personal_connector_secrets', { p_owner: callerId }) : await bags('connector_secrets', {})
      return all.get(row.id) ?? null
    },
    async saveBag(id, bag) {
      const { error } = await (await getClient()).rpc('set_connector_secret', { p_connector: id, p_secret: bag })
      if (error) throw new Error(`saving connector secret: ${error.message}`)
    },
    async legacyCalendar(callerId) {
      const { data, error } = await (await getClient()).rpc('member_calendar_secret', { p_user_id: callerId })
      // A database without 20261130000000_member_calendar has no legacy calendars.
      if (error?.code === 'PGRST202' || error?.code === '42883') return null
      if (error) throw new Error(`member_calendar_secret: ${error.message}`)
      return typeof data === 'string' && data ? data : null
    },
    async clearLegacyCalendar(callerId) {
      const { error } = await (await getClient()).rpc('clear_member_calendar', { p_user_id: callerId })
      if (error) throw new Error(`clear_member_calendar: ${error.message}`)
    }
  }
}

// --- Resolving a token ----------------------------------------------------------------------

export type TokenDeps = {
  store: TokenStore
  env: () => Record<string, string | undefined>
  fetch: FetchLike
  now: () => number
  /** The connectors' per-call env cache, dropped after a bag changes. */
  onSaved: () => void
}

export function defaultTokenDeps(overrides: Partial<TokenDeps> = {}): TokenDeps {
  return {
    store: supabaseTokenStore(),
    env: () => process.env,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    onSaved: invalidateConnectorEnv,
    ...overrides
  }
}

const refreshKeyOf = (kind: OAuthKind) => CONNECTOR_KINDS[kind].signIn!.refreshKey

// A pasted Gmail mailbox brings its own client; everything else uses the deployment's.
function clientFor(kind: OAuthKind, bag: Bag, env: Record<string, string | undefined>): OAuthClient | null {
  if (kind === 'gmail' && bag.GMAIL_OAUTH_CLIENT_ID && bag.GMAIL_OAUTH_CLIENT_SECRET) {
    return { clientId: bag.GMAIL_OAUTH_CLIENT_ID, clientSecret: bag.GMAIL_OAUTH_CLIENT_SECRET }
  }
  return providerClient(PROVIDERS[kind].provider, env)
}

function notSetUp(kind: OAuthKind): Error {
  return new Error(`Signing in to ${PROVIDERS[kind].provider} isn't set up on this server, so ${CONNECTOR_KINDS[kind].label} can't be used. Ask an owner to finish the setup.`)
}

function stillGood(bag: Bag, now: number): number | null {
  const expiresAt = Number(bag.expires_at)
  return bag.access_token && Number.isFinite(expiresAt) && expiresAt - EXPIRY_MARGIN_MS > now ? expiresAt : null
}

const inFlight = new Map<string, Promise<ConnectorAccess>>()

async function refreshConnector(kind: OAuthKind, row: Row, bag: Bag, callerId: string, d: TokenDeps): Promise<ConnectorAccess> {
  const refreshKey = refreshKeyOf(kind)
  const client = clientFor(kind, bag, d.env())
  if (!client) throw notSetUp(kind)
  const account = row.config?.connectedAccount ?? null
  const result = await refreshAccessToken(PROVIDERS[kind], { refreshToken: bag[refreshKey]!, client, fetch: d.fetch })
  const now = d.now()
  if (result.ok) {
    const expiresAt = result.expiresIn ? now + result.expiresIn * 1000 : null
    const next: Bag = { ...bag, access_token: result.accessToken }
    if (expiresAt) next.expires_at = String(expiresAt)
    else delete next.expires_at
    if (result.refreshToken) next[refreshKey] = result.refreshToken
    if (result.scope) next.scope = result.scope
    try {
      await d.store.saveBag(row.id, next)
      d.onSaved()
    } catch (err) {
      // The token works; it just has to be refreshed again next time. Not so for a rotated refresh
      // token, which is lost: the next refresh then asks for a new sign-in.
      console.error(`connector token: saving ${kind} ${row.id} failed${result.refreshToken ? ' (rotated refresh token lost)' : ''}:`, err instanceof Error ? err.message : err)
    }
    return { status: 'connected', accessToken: result.accessToken, expiresAt, account, scope: row.scope }
  }
  if (!result.revoked) {
    throw new Error(`${PROVIDERS[kind].provider} didn't renew the access to ${CONNECTOR_KINDS[kind].label} (${result.status || 'no answer'}). Try again in a moment.`)
  }
  // Another instance may have rotated the refresh token meanwhile: then its access token is good.
  const latest = await d.store.bag(row, callerId)
  if (latest && latest[refreshKey] && latest[refreshKey] !== bag[refreshKey]) {
    const expiresAt = stillGood(latest, now)
    if (expiresAt) return { status: 'connected', accessToken: latest.access_token!, expiresAt, account, scope: row.scope }
  }
  const cleared: Bag = { ...(latest ?? bag) }
  for (const key of [refreshKey, 'access_token', 'expires_at']) delete cleared[key]
  await d.store.saveBag(row.id, cleared)
  d.onSaved()
  return { status: 'reconnect' }
}

async function legacyCalendarToken(callerId: string, d: TokenDeps): Promise<ConnectorAccess> {
  const refreshToken = await d.store.legacyCalendar(callerId)
  if (!refreshToken) return { status: 'not_connected' }
  const client = providerClient('Google', d.env())
  if (!client) throw notSetUp('google-calendar')
  const result = await refreshAccessToken(PROVIDERS['google-calendar'], { refreshToken, client, fetch: d.fetch })
  if (result.ok) {
    return { status: 'connected', accessToken: result.accessToken, expiresAt: result.expiresIn ? d.now() + result.expiresIn * 1000 : null, account: null, scope: 'personal' }
  }
  if (!result.revoked) throw new Error(`Google didn't renew the access to Google Calendar (${result.status || 'no answer'}). Try again in a moment.`)
  await d.store.clearLegacyCalendar(callerId)
  return { status: 'reconnect' }
}

/**
 * The access for one member, one kind, in one space. Without `granted`, `callerId` is the member
 * making the call: their own personal connector, then a shared one. With `granted`, `callerId` is
 * the member the space names: only their personal connectors they granted to this space. Throws only
 * for a setup or network problem.
 */
export async function connectorTokenFor(input: { callerId: string; spaceId: string; kind: string; granted?: boolean }, d: TokenDeps): Promise<ConnectorAccess> {
  const { callerId, spaceId, kind } = input
  if (!isOAuthKind(kind)) throw new Error(`connectorToken: "${kind}" isn't a connector you sign in to. Use one of gmail, google-calendar, google-drive, airtable-oauth.`)
  // A named member (granted): only their personal connectors lent to this space. Otherwise the
  // caller's own: a member who has one of this kind gets only theirs (turned off for this space, or
  // needing a new sign-in, is that answer), never a shared one in its place.
  const found = input.granted ? await d.store.granted(kind, callerId, spaceId) : await d.store.candidates(kind, callerId)
  const own = found.filter(row => row.scope === 'personal')
  const rows = (own.length ? own : found).filter(row => isConnectorEnabledForSpace({ disabledSpaceIds: row.disabled_space_ids ?? [] }, spaceId))
  const refreshKey = refreshKeyOf(kind)
  let signedOut = false
  for (const row of rows) {
    const bag = await d.store.bag(row, callerId)
    if (!bag?.[refreshKey]) {
      signedOut = true
      continue
    }
    const expiresAt = stillGood(bag, d.now())
    if (expiresAt) return { status: 'connected', accessToken: bag.access_token!, expiresAt, account: row.config?.connectedAccount ?? null, scope: row.scope }
    let pending = inFlight.get(row.id)
    if (!pending) {
      pending = refreshConnector(kind, row, bag, callerId, d).finally(() => inFlight.delete(row.id))
      inFlight.set(row.id, pending)
    }
    const access = await pending
    if (access.status === 'connected') return access
    signedOut = true
  }
  if (found.length === 0 && kind === 'google-calendar' && !input.granted) return legacyCalendarToken(callerId, d)
  return signedOut ? { status: 'reconnect' } : { status: 'not_connected' }
}

// --- The hook space code calls ----------------------------------------------------------------

let hookDeps: TokenDeps | null = null

/** Tests swap the store, env, fetch and clock; null puts the real ones back. */
export function setConnectorTokenDepsForTest(deps: TokenDeps | null): void {
  hookDeps = deps
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function currentContext(what: string): CallContext {
  const context = callContext.getStore()
  if (!context) throw new Error(`${what} only works inside a server or cron function the app runs. Call it inside the function body, not at the top of the module.`)
  return context
}

// A member other than the caller: only in the space's own cron jobs.
function mayUseGrants(context: CallContext, what: string): string {
  if (context.origin !== 'cron') {
    const where = { member: "a server function a member calls (it acts only as that member)", draft: 'a draft', public: 'a public function' }[context.origin]
    throw new Error(`${what} for another member only works in the space's cron functions, not in ${where}.`)
  }
  if (!context.codeSpaceId) throw new Error(`${what}: this cron function belongs to no space.`)
  return context.codeSpaceId
}

/** connectorToken(kind) and connectorToken(kind, { member }) from @tamari/caller. */
export async function connectorTokenForCall(kind: unknown, options?: unknown): Promise<ConnectorAccess> {
  const context = currentContext('connectorToken()')
  const deps = hookDeps ?? (hookDeps = defaultTokenDeps())
  const member = options && typeof options === 'object' ? (options as { member?: unknown }).member : undefined
  if (member !== undefined && member !== context.callerId) {
    const codeSpaceId = mayUseGrants(context, 'connectorToken()')
    if (typeof member !== 'string' || !UUID.test(member)) throw new Error('connectorToken(): member must be a member id (a uuid).')
    return connectorTokenFor({ callerId: member, spaceId: codeSpaceId, kind: String(kind), granted: true }, deps)
  }
  if (context.origin === 'public') throw new Error('connectorToken() has no member in a public function.')
  if (!context.callerId) throw new Error('connectorToken() needs a signed-in member, or { member } in a cron function.')
  return connectorTokenFor({ callerId: context.callerId, spaceId: context.spaceId, kind: String(kind) }, deps)
}

/** connectorGrants(kind) from @tamari/caller: who granted this space a connector of that kind. */
export async function connectorGrantsForCall(kind: unknown): Promise<ConnectorGrant[]> {
  const context = currentContext('connectorGrants()')
  const codeSpaceId = mayUseGrants(context, 'connectorGrants()')
  if (!isOAuthKind(kind)) throw new Error(`connectorGrants: "${String(kind)}" isn't a connector you sign in to.`)
  return (hookDeps ?? (hookDeps = defaultTokenDeps())).store.grants(kind, codeSpaceId)
}

;(globalThis as Record<symbol, unknown>)[CONNECTOR_TOKEN_HOOK] = connectorTokenForCall
;(globalThis as Record<symbol, unknown>)[CONNECTOR_GRANTS_HOOK] = connectorGrantsForCall
