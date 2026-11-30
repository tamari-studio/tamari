/**
 * The verified member behind a server-function call.
 *
 *   import { callerEmail, requireCaller } from '@tamari/caller'
 *   const { email } = requireCaller()
 *
 * The hosted app authenticates every request and puts the member's email and
 * user id into the call's env as TAMARI_CALLER_EMAIL / TAMARI_CALLER_ID (and
 * MISO_CALLER_EMAIL / MISO_CALLER_ID, their old names; see app/server/rpc.ts). Connectors can't set
 * `TAMARI_*` or `MISO_*` names, so a value here can
 * only have come from the app. The member's access token is never passed on.
 *
 * Server-side only — call it from a `*.server.ts` file. Outside the hosted app
 * (local Tamari) nobody is signed in, so the helpers return null and
 * `requireCaller()` throws.
 *
 * Call it inside the function body, never at module top level (modules are
 * cached and the caller is scoped per call).
 *
 * Identity is for attribution only: writes still run as the spaces account (TAMARI_SPACES_EMAIL)
 * and row-level security does not see the caller.
 */

export const CALLER_EMAIL_ENV = 'TAMARI_CALLER_EMAIL'
export const CALLER_ID_ENV = 'TAMARI_CALLER_ID'

// The old name is read when the new one is not set (a shell from before the rename sets only it).
function read(key: string): string | null {
  const value = process.env[key] || process.env[key.replace(/^TAMARI_/, 'MISO_')]
  return value ? value : null
}

export function callerEmail(): string | null {
  return read(CALLER_EMAIL_ENV)
}

export function callerId(): string | null {
  return read(CALLER_ID_ENV)
}

export function requireCaller(): { email: string; id: string } {
  const email = callerEmail()
  const id = callerId()
  if (!email || !id) throw new Error('This action needs a signed-in member')
  return { email, id }
}

/** The connectors a member connects by signing in at the provider (the Connectors page). */
export type SignInConnectorKind = 'google-calendar' | 'google-drive' | 'gmail' | 'airtable-oauth'

export type ConnectorAccess =
  /** A token good for at least another minute. Send it as `Authorization: Bearer <accessToken>`. */
  | { status: 'connected'; accessToken: string; expiresAt: number | null; account: string | null; scope: 'shared' | 'personal' }
  /** The caller has no connector of this kind (or it is turned off for this space). */
  | { status: 'not_connected' }
  /** They signed in once, but the provider no longer accepts it: they sign in again. */
  | { status: 'reconnect' }

// Installed by the hosted app (app/server/connector-tokens.ts). Keep the two names in step.
const CONNECTOR_TOKEN_HOOK = Symbol.for('miso.connectorToken')

/**
 * A fresh access token for a connector of one sign-in kind.
 *
 * Without `member`: the caller's own connector.
 *
 *   import { connectorToken } from '@tamari/caller'
 *   const access = await connectorToken('google-calendar')
 *   if (access.status !== 'connected') return { connected: false, reconnect: access.status === 'reconnect' }
 *   await fetch(url, { headers: { Authorization: `Bearer ${access.accessToken}` } })
 *
 * The caller's own personal connector comes first, then a shared one; nobody else's personal one
 * is ever used.
 *
 * With `{ member }` (a member id, from callerId() when they did something): that member's personal
 * connector, only when they lent it to this space on the Connectors page (or when they connected it
 * from this space with grantSpaceId). For work that runs without them, such as a cron job that sends
 * the mail they approved:
 *
 *   const access = await connectorToken('gmail', { member: campaign.approvedBy })
 *
 * Only in this space's cron functions: a server function a member calls acts only as that member,
 * and it, a public function or a draft gets an error. Not lent, or taken back: { status: 'not_connected' }.
 *
 * The app refreshes the token when it runs out and keeps the refresh token to itself. Call it inside
 * a function's body. Throws when there is no member to act for, outside the hosted app, or when the
 * provider can't be reached.
 */
export async function connectorToken(kind: SignInConnectorKind, options?: { member?: string }): Promise<ConnectorAccess> {
  const hook = (globalThis as Record<symbol, unknown>)[CONNECTOR_TOKEN_HOOK]
  if (typeof hook !== 'function') throw new Error('connectorToken() only works in the hosted app.')
  return (hook as (kind: string, options?: { member?: string }) => Promise<ConnectorAccess>)(kind, options)
}

const CONNECTOR_GRANTS_HOOK = Symbol.for('miso.connectorGrants')

/**
 * The members who lent this space a personal connector of one kind, with the account it signs in
 * as: who a cron job can act for. Only in this space's cron functions.
 */
export async function connectorGrants(kind: SignInConnectorKind): Promise<{ member: string; account: string | null }[]> {
  const hook = (globalThis as Record<symbol, unknown>)[CONNECTOR_GRANTS_HOOK]
  if (typeof hook !== 'function') throw new Error('connectorGrants() only works in the hosted app.')
  return (hook as (kind: string) => Promise<{ member: string; account: string | null }[]>)(kind)
}
