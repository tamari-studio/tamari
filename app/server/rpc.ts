// Runs a space's server function: the hosted twin of local Tamari's function
// workers. The browser stub (app/build/plugins.ts) posts devalue-encoded args
// to /api/rpc/<folder>/<module>/<fn>; this looks the module up in the registry
// the build generated, and calls the export inside the calling space's env.
import { parse, stringify } from 'devalue'
import { connectorEnvForSpace } from './connectors'
import { withCallContext } from './connector-tokens'
import { hostedDtoToken } from './dto-session'
import { withEnv } from './env'
import { bothEnv, legacyEnvName } from '../lib/legacy'
import { VAULT_ENV_KEYS } from './supabase'
import { CALLER_EMAIL_ENV, CALLER_ID_ENV } from './caller'
import { ACCESS_TOKEN_ENV, SECRET_KEY_ENV } from '../vendor/dto-core/session'
import { localCallFor } from './local'

export type ServerModules = Record<string, () => Promise<Record<string, unknown>>>

export class RpcError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

const MAX_BODY_BYTES = 1024 * 1024
const MAX_ERROR_CHARS = 500

export function spaceErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return (message || 'The server function failed.').slice(0, MAX_ERROR_CHARS)
}

export function spaceCallEnv(options: {
  connectorEnv: Record<string, string | undefined>
  spaceId: string
  folder: string
  dtoToken: string | null
  // Local mode (server/local.ts): the file `@tamari/store` keeps its records in.
  localStore?: string
  // The verified member behind the call (id and email only, never their
  // access token). Absent when nobody is signed in.
  caller?: { id: string; email: string | null } | null
}): Record<string, string | undefined> {
  return {
    ...options.connectorEnv,
    // Space code never sees the vault login or the Supabase secret key: only
    // the API itself holds them.
    ...Object.fromEntries(VAULT_ENV_KEYS.flatMap(key => [[key, undefined], [legacyEnvName(key), undefined]])),
    [SECRET_KEY_ENV]: undefined,
    ...(options.dtoToken ? bothEnv(ACCESS_TOKEN_ENV, options.dtoToken) : {}),
    // Set after the connector values and masked when absent, so a connector
    // (or the server's own process env) can never pose as the caller.
    ...bothEnv(CALLER_ID_ENV, options.caller?.id),
    ...bothEnv(CALLER_EMAIL_ENV, options.caller?.email ?? undefined),
    ...bothEnv('TAMARI_SPACE_ID', options.spaceId),
    ...bothEnv('TAMARI_SPACE_FOLDER', options.folder),
    ...bothEnv('TAMARI_HOSTED', '1'),
    // Set last and masked when absent, so no connector can point the store at a file.
    TAMARI_LOCAL_STORE: options.localStore
  }
}

export async function callServerFunction(options: {
  modules: ServerModules
  folder: string
  moduleKey: string
  fn: string
  spaceId: string
  body: string
  // The authenticated member; only id and email reach the function's env.
  caller?: { id: string; email: string | null } | null
  // Required, so no call site forgets it: 'draft' for a draft's call (connector-tokens.ts).
  origin: 'member' | 'draft'
  // The space whose folder holds the module (not a borrowing or displaying one), or null.
  codeSpaceId: string | null
}): Promise<string> {
  const { modules, folder, moduleKey, fn, spaceId, body, caller } = options
  if (body.length > MAX_BODY_BYTES) throw new RpcError('Arguments are larger than 1 MB.', 413)
  const load = modules[`${folder}/${moduleKey}`]
  if (!load) throw new RpcError(`No server module ${folder}/${moduleKey}.server.ts in this build.`, 404)

  let args: unknown
  try {
    args = body ? parse(body) : []
  } catch {
    throw new RpcError('Arguments are not valid devalue.', 400)
  }
  if (!Array.isArray(args)) throw new RpcError('Arguments must be a list.', 400)

  // Independent; on a cold instance each mints its own session. Shared connectors only: a personal
  // (signed-in) one reaches space code through connectorToken(), never through env.
  // The local owner's call (no database): no connector values and no session, and the store in a file.
  const local = localCallFor(caller)
  const [connectorEnv, dtoToken] = local ? [{}, null] : await Promise.all([connectorEnvForSpace(spaceId), hostedDtoToken()])
  const env = spaceCallEnv({
    connectorEnv,
    spaceId,
    folder,
    dtoToken,
    localStore: local?.storeFile,
    caller: caller ? { id: caller.id, email: caller.email } : null
  })
  // The call context is what connectorToken() (connector-tokens.ts) trusts for who is calling:
  // space code can change its own process.env, but not this.
  return withCallContext({ callerId: caller?.id ?? null, spaceId, codeSpaceId: options.codeSpaceId, origin: options.origin }, () =>
    withEnv(env, async () => {
    const mod = await load()
    const target = mod[fn]
    if (typeof target !== 'function') {
      throw new RpcError(`${folder}/${moduleKey}.server.ts has no function "${fn}".`, 404)
    }
    let result: unknown
    try {
      result = await (target as (...a: unknown[]) => Promise<unknown>)(...args)
    } catch (err) {
      // The space's own words reach the person (README, "Server functions"); the shell's plumbing
      // around the call (module load, env, connectors) stays behind the generic 500.
      console.error(`${folder}/${moduleKey}.${fn} threw:`, err)
      throw new RpcError(spaceErrorMessage(err), 500)
    }
    return stringify(result)
    })
  )
}
