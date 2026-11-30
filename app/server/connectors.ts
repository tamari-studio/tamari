// Connectors live once in miso.connectors and reach every space unless a space
// opts out. Metadata goes through the caller's own client (row level security);
// secret values only ever go through the service account and Vault.
import { CONNECTOR_KINDS, connectorEnv, isConnectorEnabledForSpace, isReservedEnvKey, isValidEnvKey, secretKeysFor } from '../lib/connectors'
import type { Connector, ConnectorConfig, ConnectorInput, ConnectorKind, ConnectorPatch, ConnectorScope } from '../lib/types'
import { vaultClient, type Db } from './supabase'
import { APP_NAME } from '../lib/brand'
import { providerClient } from './connectors-oauth'

type ConnectorRow = {
  id: string
  kind: ConnectorKind
  name: string
  config: ConnectorConfig | null
  scope: ConnectorScope | null
  created_by: string | null
  disabled_space_ids: string[] | null
  created_at: string
  updated_at: string
}

const COLUMNS = 'id, kind, name, config, scope, created_by, disabled_space_ids, created_at, updated_at'

export class InputError extends Error {}

// The vault account's client; tests swap in one that talks to a fake Supabase.
let serviceClient: () => Promise<Db> = vaultClient
export function setConnectorsServiceForTest(client: (() => Promise<Db>) | null): void {
  serviceClient = client ?? vaultClient
  invalidateEnvCache()
}

function toConnector(row: ConnectorRow, setKeys: string[], grantedSpaceIds: string[] = []): Connector {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    config: row.config ?? {},
    scope: row.scope ?? 'shared',
    disabledSpaceIds: row.disabled_space_ids ?? [],
    grantedSpaceIds: (row.scope ?? 'shared') === 'personal' ? grantedSpaceIds : [],
    setKeys,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function cleanConfig(kind: ConnectorKind, config: ConnectorConfig | undefined): ConnectorConfig {
  const out: ConnectorConfig = {}
  if (CONNECTOR_KINDS[kind].needsUrl) {
    const url = config?.url?.trim()
    if (!url || !/^https:\/\//.test(url)) throw new InputError('A Supabase connector needs an https:// URL.')
    out.url = url
  }
  if (kind === 'custom') {
    const keys = [...new Set((config?.envKeys ?? []).map(k => k.trim()).filter(Boolean))]
    const bad = keys.filter(k => !isValidEnvKey(k))
    if (bad.length) throw new InputError(`Not valid env var names: ${bad.join(', ')}`)
    const reserved = keys.filter(isReservedEnvKey)
    if (reserved.length) throw new InputError(`${APP_NAME} reserves ${reserved.join(', ')} for itself, so a connector can't set ${reserved.length === 1 ? 'it' : 'them'}.`)
    if (keys.length === 0) throw new InputError('A custom connector needs at least one env var name.')
    out.envKeys = keys
  }
  // A non-string here would throw in gmailAccountLabel on every server function call.
  if (typeof config?.connectedAccount === 'string' && config.connectedAccount) out.connectedAccount = config.connectedAccount
  return out
}

function cleanSecrets(kind: ConnectorKind, config: ConnectorConfig, secrets: Record<string, string> | undefined) {
  if (!secrets) return undefined
  const allowed = new Set(secretKeysFor(kind, config))
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(secrets)) {
    if (!allowed.has(key)) throw new InputError(`${key} isn't a key this connector stores.`)
    if (typeof value !== 'string') throw new InputError(`${key} must be text.`)
    out[key] = value.trim()
  }
  return out
}

function cleanSpaceIds(ids: unknown): string[] | undefined {
  if (ids === undefined) return undefined
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) {
    throw new InputError('disabledSpaceIds must be a list of space ids.')
  }
  return [...new Set(ids)]
}

async function secretKeys(db: Db): Promise<Map<string, string[]>> {
  const { data, error } = await db.rpc('connector_secret_keys')
  if (error) throw new Error(`connector keys: ${error.message}`)
  return new Map(((data ?? []) as { connector_id: string; keys: string[] }[]).map(r => [r.connector_id, r.keys]))
}

// Shared connectors' values only (20261130000100_connector_scope: connector_secrets() never returns a personal one).
async function storedSecrets(): Promise<Map<string, Record<string, string>>> {
  const service = await serviceClient()
  const { data, error } = await service.rpc('connector_secrets')
  if (error) throw new Error(`connector secrets: ${error.message}`)
  return bagsById(data)
}

// One member's personal connectors' values.
async function personalSecrets(ownerId: string): Promise<Map<string, Record<string, string>>> {
  const service = await serviceClient()
  const { data, error } = await service.rpc('personal_connector_secrets', { p_owner: ownerId })
  if (error) throw new Error(`personal connector secrets: ${error.message}`)
  return bagsById(data)
}

function bagsById(data: unknown): Map<string, Record<string, string>> {
  return new Map(
    ((data ?? []) as { connector_id: string; secret: Record<string, string> | null }[]).map(r => [
      r.connector_id,
      r.secret ?? {}
    ])
  )
}

async function writeSecrets(connector: Pick<ConnectorRow, 'id' | 'scope' | 'created_by'>, patch: Record<string, string>): Promise<void> {
  const id = connector.id
  // set_connector_secret replaces the whole bag, so start from what is stored now.
  const stored = connector.scope === 'personal' && connector.created_by ? await personalSecrets(connector.created_by) : await storedSecrets()
  const current = stored.get(id) ?? {}
  const next: Record<string, string> = { ...current }
  for (const [key, value] of Object.entries(patch)) {
    if (value) next[key] = value
    else delete next[key]
  }
  const service = await serviceClient()
  const { error } = await service.rpc('set_connector_secret', { p_connector: id, p_secret: next })
  if (error) throw new Error(`saving connector secret: ${error.message}`)
  invalidateEnvCache()
}

// The spaces each of the caller's own personal connectors is granted to (row level security shows
// only their own). A database without 20261201000000_connector_grants has none.
async function grantsOf(db: Db): Promise<Map<string, string[]>> {
  const { data, error } = await db.from('connector_grants').select('connector_id, space_id')
  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01') return new Map()
    throw new Error(`connector grants: ${error.message}`)
  }
  const out = new Map<string, string[]>()
  for (const row of Array.isArray(data) ? (data as { connector_id: string; space_id: string }[]) : []) {
    out.set(row.connector_id, [...(out.get(row.connector_id) ?? []), row.space_id])
  }
  return out
}

export async function listConnectors(db: Db): Promise<Connector[]> {
  const [{ data, error }, keys, grants] = await Promise.all([
    db.from('connectors').select(COLUMNS).order('created_at').order('id'),
    secretKeys(db),
    grantsOf(db)
  ])
  if (error) throw new Error(`connectors: ${error.message}`)
  return ((data ?? []) as ConnectorRow[]).map(row => toConnector(row, keys.get(row.id) ?? [], grants.get(row.id)))
}

export async function getConnector(db: Db, id: string): Promise<Connector | null> {
  const [{ data, error }, keys, grants] = await Promise.all([
    db.from('connectors').select(COLUMNS).eq('id', id).maybeSingle<ConnectorRow>(),
    secretKeys(db),
    grantsOf(db)
  ])
  if (error) throw new Error(`connector: ${error.message}`)
  return data ? toConnector(data, keys.get(id) ?? [], grants.get(id)) : null
}

// Adds and removes the caller's grants of one personal connector (row level security: its owner only).
async function writeGrants(db: Db, current: Connector, wanted: string[]): Promise<void> {
  if (current.scope !== 'personal') throw new InputError('Only a connection just for you can be lent to a space: a shared one already reaches every space.')
  const add = wanted.filter(id => !current.grantedSpaceIds.includes(id))
  const drop = current.grantedSpaceIds.filter(id => !wanted.includes(id))
  if (add.length) {
    const { error } = await db.from('connector_grants').insert(add.map(space_id => ({ connector_id: current.id, space_id })))
    if (error) throw new Error(`granting the connector: ${error.message}`)
  }
  if (drop.length) {
    const { error } = await db.from('connector_grants').delete().eq('connector_id', current.id).in('space_id', drop)
    if (error) throw new Error(`taking the grant back: ${error.message}`)
  }
}

export async function createConnector(db: Db, input: ConnectorInput): Promise<Connector> {
  if (!Object.hasOwn(CONNECTOR_KINDS, input.kind)) throw new InputError(`Unknown connector kind "${input.kind}".`)
  const name = input.name?.trim()
  if (!name) throw new InputError('Give the connector a name.')
  const config = cleanConfig(input.kind, input.config)
  const secrets = cleanSecrets(input.kind, config, input.secrets)
  const { data, error } = await db
    .from('connectors')
    .insert({ kind: input.kind, name, config, disabled_space_ids: cleanSpaceIds(input.disabledSpaceIds) ?? [] })
    .select(COLUMNS)
    .single<ConnectorRow>()
  if (error) throw new Error(`creating connector: ${error.message}`)
  if (secrets && Object.values(secrets).some(Boolean)) {
    try {
      await writeSecrets(data, secrets)
    } catch (err) {
      // Don't leave a connector behind that looks set up but has no values.
      await db.from('connectors').delete().eq('id', data.id)
      throw err
    }
  }
  invalidateEnvCache()
  return (await getConnector(db, data.id)) ?? toConnector(data, [])
}

export async function updateConnector(db: Db, id: string, patch: ConnectorPatch): Promise<Connector | null> {
  const current = await getConnector(db, id)
  if (!current) return null
  const update: Record<string, unknown> = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new InputError('Give the connector a name.')
    update.name = name
  }
  const config = patch.config !== undefined ? cleanConfig(current.kind, { ...current.config, ...patch.config }) : current.config
  if (patch.config !== undefined) update.config = config
  const disabled = cleanSpaceIds(patch.disabledSpaceIds)
  if (disabled !== undefined) update.disabled_space_ids = disabled
  const granted = cleanSpaceIds(patch.grantedSpaceIds)
  if (granted !== undefined && current.scope !== 'personal') {
    throw new InputError('Only a connection just for you can be lent to a space: a shared one already reaches every space.')
  }
  // Checked before anything is saved, so a refused key leaves the connector as it was.
  const secrets = cleanSecrets(current.kind, config, patch.secrets)
  if (Object.keys(update).length > 0) {
    const { error } = await db.from('connectors').update(update).eq('id', id)
    if (error) throw new Error(`updating connector: ${error.message}`)
  }
  if (granted !== undefined) await writeGrants(db, current, granted)
  if (secrets && Object.keys(secrets).length > 0) {
    const { data: row, error } = await db.from('connectors').select('id, scope, created_by').eq('id', id).single<Pick<ConnectorRow, 'id' | 'scope' | 'created_by'>>()
    if (error) throw new Error(`connector: ${error.message}`)
    await writeSecrets(row, secrets)
  }
  invalidateEnvCache()
  return getConnector(db, id)
}

export async function deleteConnector(db: Db, id: string): Promise<boolean> {
  const { data, error } = await db.from('connectors').delete().eq('id', id).select('id')
  if (error) throw new Error(`deleting connector: ${error.message}`)
  invalidateEnvCache()
  return (data ?? []).length > 0
}

// --- Env for server code ------------------------------------------------------

type ResolvedConnector = { name: string; disabledSpaceIds: string[]; env: Record<string, string> }

const ENV_TTL_MS = 30_000
type CacheEntry = { at: number; connectors: Promise<ResolvedConnector[]> }
let envCache: CacheEntry | null = null

function invalidateEnvCache(): void {
  envCache = null
}

// For the OAuth callback (connectors-oauth.ts), which saves through its own store.
export const invalidateConnectorEnv = invalidateEnvCache

// A failed load is dropped (only if it is still the cached one), so the next call tries again.
function cached(get: () => CacheEntry | null | undefined, set: (entry: CacheEntry | null) => void, load: () => Promise<ResolvedConnector[]>): Promise<ResolvedConnector[]> {
  const entry = get()
  if (entry && Date.now() - entry.at <= ENV_TTL_MS) return entry.connectors
  const connectors = load()
  set({ at: Date.now(), connectors })
  connectors.catch(() => {
    if (get()?.connectors === connectors) set(null)
  })
  return connectors
}

// A connector made by signing in never reaches env: space code gets short-lived access tokens
// through connectorToken() (connector-tokens.ts), never a refresh token or the deployment's client
// secret. Personal connectors only ever come from signing in (20261130000100_connector_scope), and a
// Gmail bag that holds the deployment's own Google client (as sign-ins before this shell stored it)
// came from one too. Only a mailbox an admin pasted with its own client reaches env.
export function reachesEnv(
  row: Pick<ConnectorRow, 'kind' | 'scope'>,
  bag: Record<string, string>,
  deploymentGoogleClientId: string | null = providerClient('Google', process.env)?.clientId ?? null
): boolean {
  if ((row.scope ?? 'shared') === 'personal') return false
  if (row.kind === 'gmail' && deploymentGoogleClientId && bag.GMAIL_OAUTH_CLIENT_ID === deploymentGoogleClientId) return false
  return true
}

function resolve(rows: ConnectorRow[], secrets: Map<string, Record<string, string>>): ResolvedConnector[] {
  return rows.map(row => {
    const bag = secrets.get(row.id) ?? {}
    return {
      name: row.name,
      disabledSpaceIds: row.disabled_space_ids ?? [],
      env: reachesEnv(row, bag) ? connectorEnv({ kind: row.kind, name: row.name, config: row.config ?? {} }, bag) : {}
    }
  })
}

async function loadResolvedConnectors(): Promise<ResolvedConnector[]> {
  const service = await serviceClient()
  const [{ data, error }, secrets] = await Promise.all([
    // The vault account sees every row (20261130000100_connector_scope); a personal one never reaches anyone else's call.
    service.from('connectors').select(COLUMNS).eq('scope', 'shared').order('created_at').order('id'),
    storedSecrets()
  ])
  if (error) throw new Error(`connectors: ${error.message}`)
  return resolve((data ?? []) as ConnectorRow[], secrets)
}

// The env one space's server code gets from connectors. The server's own env
// always wins: a connector can never replace a key the deployment is
// configured with (SUPABASE_URL, the service logins…) — otherwise anyone who
// can edit a connector could point server code, and the credentials it signs
// in with, at a host of their choosing. Keys only a turned-off connector
// provides come back as `undefined`, so a value another space's call left
// behind can't leak in. Later connectors win on a clash, like local Tamari: rows
// are ordered by created_at, then id, so two rows imported in the same instant
// always resolve the same way (local Tamari sorts identically). Shared connectors only, and no
// sign-in connector's values (reachesEnv).
export async function resolveConnectorEnv(
  spaceId: string,
  baseEnv: Record<string, string | undefined> = process.env
): Promise<Record<string, string | undefined>> {
  const connectors = await cached(
    () => envCache,
    entry => {
      envCache = entry
    },
    loadResolvedConnectors
  )
  const env: Record<string, string | undefined> = {}
  for (const connector of connectors) {
    if (!isConnectorEnabledForSpace(connector, spaceId)) {
      for (const key of Object.keys(connector.env)) {
        if (!(key in env) && baseEnv[key] === undefined) env[key] = undefined
      }
    }
  }
  const givenBy: Record<string, string[]> = {}
  for (const connector of connectors) {
    if (!isConnectorEnabledForSpace(connector, spaceId)) continue
    for (const [key, value] of Object.entries(connector.env)) {
      if (isReservedEnvKey(key)) warnReserved(key)
      else if (baseEnv[key] === undefined) {
        env[key] = value
        ;(givenBy[key] ??= []).push(connector.name)
      }
    }
  }
  warnClashes(spaceId, givenBy)
  return env
}

// The name rpc.ts calls. A separate binding, so a test that stubs it (rpc-caller.test.ts) leaves
// resolveConnectorEnv itself testable in the same run.
export const connectorEnvForSpace = resolveConnectorEnv

// A reserved name a connector holds anyway (set before the list grew, or
// written around the form): dropped, and logged once by name, never value.
const warnedReserved = new Set<string>()

function warnReserved(key: string): void {
  if (warnedReserved.has(key)) return
  warnedReserved.add(key)
  console.warn(`[connectors] ignoring ${JSON.stringify(key)} from a connector: ${APP_NAME} reserves that name.`)
}

// Two enabled connectors giving one space the same env name: the later one
// wins, which is easy to get wrong without noticing. Warned once per space and
// clash, with key and connector names only, never a value (local Tamari warns
// the same way).
const warnedClashes = new Set<string>()

function warnClashes(spaceId: string, givenBy: Record<string, string[]>): void {
  for (const [key, names] of Object.entries(givenBy)) {
    if (names.length < 2) continue
    const signature = [spaceId, key, ...names].join('\0')
    if (warnedClashes.has(signature)) continue
    warnedClashes.add(signature)
    console.warn(
      `[connectors] ${key} comes from ${names.length} connectors in space ${spaceId}: ` +
        `${names.map(n => `"${n}"`).join(', ')}; the last one wins.`
    )
  }
}
