// Local mode: the app runs for one person on their own machine with no database (Tamari Desktop,
// or `TAMARI_LOCAL=1 bun run dev`). This file is the one place that answers "where does the shell's
// state live": app.ts hands it the app, and it registers its own handlers in front of the ones that
// reach Supabase.
//
// What is on, and where it comes from:
//   - who is asking: nobody signs in. The person at this machine is the workspace's owner
//     (LOCAL_OWNER). Tamari Desktop gives its window a token for the run (TAMARI_LOCAL_TOKEN) and
//     every request must carry it; any request must come from a page of this server itself
//     (fromThisMachine), so another site open in a browser can't call it.
//   - spaces, views, widgets: the build's catalog, as always.
//   - tabs, widgets on a grid, the organisation's name and look: shell.json (local-state.ts).
//   - space server functions run, with no connector values; `@tamari/store` keeps its records in
//     store.sqlite (packages/store/local.ts).
//   - everything else (members, connectors, usage, feedback, history, proposals, MCP) answers 503
//     with `needsDatabase`, and the pages show "Connect a database" instead of calling.
//
// Security: local mode is an option only app/serve.ts passes (localSwitch), never the Vercel entry
// (api/server.ts), and localSwitch refuses on Vercel, on a server that doesn't bind to loopback, and
// when a database is already configured. local.test.ts pins all three.
//
// A database that arrives later (Tamari Desktop starts or reaches one in the background and writes
// database.json into the local folder): this process takes its keys, the local owner stops existing
// for everything but /api/local/*, and the page signs in and carries on (docs in desktop/README.md).
import { timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { getCookie } from 'hono/cookie'
import type { Catalog, ClientConfig, LocalStatus, SpaceTheme, TabRef, WidgetPlacement } from '../lib/types'
import { APP_NAME } from '../lib/brand'
import { LEGACY_TOKEN_COOKIE, TOKEN_COOKIE, type AuthEnv, type AuthedUser } from './auth'
import type { ReadCallerShows } from './borrow'
import { InputError } from './connectors'
import { draftRefElsewhere, DRAFT_ELSEWHERE } from './drafts'
import { ForbiddenError } from './members'
import { parseOrgName } from './org-name'
import type { SpaceAccessStore } from './space-access'
import * as shell from './local-state'

export type LocalMode = {
  /** The workspace's local folder: shell.json, store.sqlite and (from the launcher) database.json. */
  dir: string
  /** What every request must carry. Null only under `bun run dev`, where the origin check stands alone. */
  token: string | null
  /** Who the person at this machine is, for the name in the corner. */
  email?: string | null
}

type Env = Record<string, string | undefined>

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const ON = new Set(['1', 'on', 'true'])

/**
 * Whether this server may run in local mode, and with what. Null means no, whatever a request
 * says: nothing but the environment the server started with decides it.
 */
export function localSwitch(env: Env, hostname: string | undefined): LocalMode | null {
  if (!ON.has(env.TAMARI_LOCAL ?? '')) return null
  // A deployment is never local: its address is public and its people sign in.
  if (env.VERCEL || env.VERCEL_ENV || env.VERCEL_URL) return null
  // Only on this machine's own loopback address (the Compose install binds 0.0.0.0).
  if (!LOOPBACK.has(hostname ?? '127.0.0.1')) return null
  // A database set up front is the normal app: sign-in and row level security decide.
  if (env.SUPABASE_URL) return null
  if (!env.TAMARI_LOCAL_DIR) return null
  return { dir: env.TAMARI_LOCAL_DIR, token: env.TAMARI_LOCAL_TOKEN || null, email: env.TAMARI_DESKTOP_EMAIL || null }
}

export const LOCAL_OWNER_ID = '00000000-0000-4000-8000-000000000001'
export const NEEDS_DATABASE = 'This needs a database, and this workspace runs without one.'

// The one local owner there can be in a process. Told apart by identity, never by a field a
// request could set: only the gate below puts it on a request.
const owners = new WeakSet<object>()
export const isLocalOwner = (user: unknown): boolean => typeof user === 'object' && user !== null && owners.has(user)

/** What a space function call gets in local mode, read by rpc.ts for calls the local owner makes. */
let localCall: { storeFile: string } | null = null
export const localCallFor = (caller: unknown): { storeFile: string } | null => (isLocalOwner(caller) ? localCall : null)

export type DatabaseFile = {
  state: 'none' | 'starting' | 'ready' | 'failed'
  /** What the launcher is doing now, for the indicator. */
  step?: string
  /** Why it failed, or why there is none. */
  message?: string
  /** The database is this workspace's own (a local stack), not a project shared with others. */
  own?: boolean
  /** This workspace had a database before it could run without one: its data lives there. */
  had?: boolean
  env?: { SUPABASE_URL?: string; SUPABASE_PUBLISHABLE_KEY?: string; SUPABASE_SECRET_KEY?: string }
}

const sameText = (a: string, b: string): boolean => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

/** A request made by a page this server served, on this machine: not one another site sent a browser to make. */
export function fromThisMachine(request: { url: string; header: (name: string) => string | undefined }): boolean {
  const url = new URL(request.url)
  // The Host a browser used. A name that only resolves here (DNS rebinding) is not ours.
  if (!LOOPBACK.has(url.hostname)) return false
  const origin = request.header('origin')
  if (origin && origin !== url.origin) return false
  const site = request.header('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return false
  return true
}

// Routes app.ts already has that need no database: they run as they are for the local owner.
const AS_IS = [/^\/api\/(catalog|me|data-map|samples|shell-update)$/, /^\/api\/(rpc|files|desktop)\//]
// Routes this file answers itself.
const OWN = [
  /^\/api\/local\//,
  /^\/api\/(workspace|settings|space-access|welcome|activity|usage)$/,
  /^\/api\/settings\/(theme|name)$/,
  /^\/api\/spaces\/[^/]+\/(tabs|tabs\/order|layout|widgets\/move)$/,
  /^\/api\/tabs\/[^/]+(\/move)?$/
]
// Public in every mode, and no database behind them.
const PUBLIC = [/^\/api\/samples\/[^/]+\/[^/]+\/image$/]

const TABS_MAX = 500
const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0

async function jsonBody<T>(c: Context): Promise<Partial<T>> {
  const body = await c.req.json().catch(() => null)
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new InputError('Send a JSON object.')
  return body as Partial<T>
}

export type Local = ReturnType<typeof createLocal>

export function createLocal(mode: LocalMode, catalog: Catalog, options: { commit: string | null; builtAt: string }) {
  const stateFile = join(mode.dir, 'shell.json')
  const databaseFile = join(mode.dir, 'database.json')
  const owner: AuthedUser = { id: LOCAL_OWNER_ID, email: mode.email ?? null, name: null, avatarUrl: null, tier: 'owner', status: 'active', token: '' }
  owners.add(owner)
  localCall = { storeFile: join(mode.dir, 'store.sqlite') }

  // --- The database's state, from the launcher's file ---------------------------------

  let database: DatabaseFile = { state: 'none' }
  let databaseRead = { at: 0, mtime: -1 }
  function readDatabase(): DatabaseFile {
    const now = Date.now()
    if (now - databaseRead.at < 250) return database
    databaseRead.at = now
    try {
      const mtime = existsSync(databaseFile) ? statSync(databaseFile).mtimeMs : 0
      if (mtime === databaseRead.mtime) return database
      databaseRead.mtime = mtime
      database = mtime ? (JSON.parse(readFileSync(databaseFile, 'utf8')) as DatabaseFile) : { state: 'none' }
    } catch {
      // Half-written by the launcher: the next read gets it.
      databaseRead.mtime = -1
    }
    return database
  }

  /** The database is this process's now: its keys are in the environment, as if it had started with them. */
  function connected(): boolean {
    if (process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY) return true
    const file = readDatabase()
    const env = file.state === 'ready' ? file.env : undefined
    if (!env?.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SECRET_KEY) return false
    process.env.SUPABASE_URL = env.SUPABASE_URL
    process.env.SUPABASE_PUBLISHABLE_KEY = env.SUPABASE_PUBLISHABLE_KEY
    process.env.SUPABASE_SECRET_KEY = env.SUPABASE_SECRET_KEY
    console.log('tamari: the database is connected')
    return true
  }

  // --- The shell's state ---------------------------------------------------------------

  let state: shell.LocalState | null = null
  function load(): shell.LocalState {
    if (!state) {
      // A workspace that had a database before this file existed keeps its data there.
      state = shell.readState(stateFile, readDatabase().had === true ? 'database' : 'local')
    }
    if (shell.seed(state, catalog)) shell.writeState(stateFile, state)
    return state
  }
  /** Runs a change on the state and saves it. */
  function change<T>(run: (state: shell.LocalState) => T): T {
    const current = load()
    const result = run(current)
    shell.writeState(stateFile, current)
    return result
  }

  function status(): LocalStatus {
    const file = readDatabase()
    const isConnected = connected()
    return {
      database: isConnected ? 'ready' : file.state === 'ready' ? 'starting' : file.state,
      step: file.step ?? null,
      message: file.message ?? null,
      home: load().home
    }
  }

  // --- Who is asking -------------------------------------------------------------------

  function presented(c: Context): string | null {
    const bearer = c.req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
    return bearer || getCookie(c, TOKEN_COOKIE) || getCookie(c, LEGACY_TOKEN_COOKIE) || null
  }

  function isLocalRequest(c: Context): boolean {
    const token = presented(c)
    // With a token set, only it counts. Without one (`bun run dev`), only a request with no token at all.
    const tokenOk = mode.token ? token !== null && sameText(token, mode.token) : token === null
    return tokenOk && fromThisMachine({ url: c.req.url, header: name => c.req.header(name) })
  }

  /** In front of every /api route: decides whether the local owner is asking, and what they may reach. */
  const gate: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const path = c.req.path
    const isConnected = connected()
    if (path === '/api/config' || path === '/api/health' || path === '/api/sign-in-domain') return next()
    if (!isLocalRequest(c)) {
      // With a database, everyone else is a person who signs in, as in any install.
      if (isConnected || PUBLIC.some(p => p.test(path))) return next()
      return c.json({ error: `Open this workspace from ${APP_NAME} Desktop.`, local: true }, 401)
    }
    if (OWN[0]!.test(path)) {
      c.set('user', owner)
      return next()
    }
    // The page still runs as the local owner while the database is already there: it signs in now.
    if (isConnected) return mode.token ? c.json({ error: 'The database just connected. Try again.', databaseReady: true }, 409) : next()
    if (![...AS_IS, ...OWN, ...PUBLIC].some(p => p.test(path))) return c.json({ error: NEEDS_DATABASE, needsDatabase: true }, 503)
    c.set('user', owner)
    return next()
  }

  /** Sign-in for everyone but the local owner, whom the gate already let in. */
  const auth = (real: MiddlewareHandler<AuthEnv>): MiddlewareHandler<AuthEnv> => (c, next) => (isLocalOwner(c.get('user')) ? next() : real(c, next))

  // --- What app.ts's own routes read through a store -------------------------------------

  const spaceAccessStore: SpaceAccessStore = {
    list: async () => [],
    set: async () => {
      throw new ForbiddenError(NEEDS_DATABASE)
    },
    reset: async () => {
      throw new ForbiddenError(NEEDS_DATABASE)
    }
  }

  // What a space shows, for a view of one folder calling as another space (borrow.ts).
  const readCallerShows: ReadCallerShows = async spaceId => {
    const workspace = shell.workspaceOf(load(), catalog)
    const space = workspace.spaces.find(s => s.id === spaceId)
    if (!space) return null
    return {
      tabRefs: workspace.tabs.filter(t => t.spaceId === spaceId).map(t => t.ref),
      widgetRefs: workspace.layouts.find(l => l.spaceId === spaceId)?.widgets.map(w => w.ref) ?? [],
      ...(space.parentId ? { parentId: space.parentId } : {})
    }
  }

  // --- Routes --------------------------------------------------------------------------

  /** Before sign-in: what the page needs to start, which in local mode is no Supabase at all. */
  function registerPublic(app: Hono<AuthEnv>): void {
    app.get('/api/config', c => {
      const isConnected = connected()
      const config: ClientConfig = {
        supabaseUrl: isConnected ? (process.env.SUPABASE_PUBLIC_URL || process.env.SUPABASE_URL)! : '',
        supabasePublishableKey: isConnected ? process.env.SUPABASE_PUBLISHABLE_KEY! : '',
        commit: options.commit,
        builtAt: options.builtAt,
        appName: APP_NAME,
        local: status()
      }
      // Never cached: it changes when the database connects.
      return c.json(config, 200, { 'Cache-Control': 'no-store' })
    })
    app.get('/api/health', (c, next) => (connected() ? next() : c.json({ ok: true }, 200, { 'Cache-Control': 'no-store' })))
    app.get('/api/sign-in-domain', (c, next) => (connected() ? next() : c.json({ domain: null })))
  }

  function registerRoutes(app: Hono<AuthEnv>): void {
    const viewRefs = new Set(catalog.applets.filter(a => a.kind === 'view').map(a => `view:${a.ref}`))
    const widgetRefs = new Set(catalog.applets.filter(a => a.kind === 'widget').map(a => a.ref))
    // Every handler here is the local owner's only: anyone else falls through to app.ts's own route.
    type Handler = (c: Context<AuthEnv>) => Response | Promise<Response>
    const mine = (handler: Handler): MiddlewareHandler<AuthEnv> => async (c, next) => (isLocalOwner(c.get('user')) ? handler(c) : next())
    const id = (c: Context<AuthEnv>): string => c.req.param('id') ?? ''
    const spaceIds = () => new Set(shell.workspaceOf(load(), catalog).spaces.map(s => s.id))
    const knownSpace = (id: string) => {
      if (!spaceIds().has(id)) throw new InputError('There is no such space.')
      return id
    }
    const guarded = async (c: Context<AuthEnv>, run: () => Response | Promise<Response>) => {
      try {
        return await run()
      } catch (err) {
        if (err instanceof shell.LocalNotFound) return c.json({ error: err.message }, 404)
        throw err
      }
    }

    app.get('/api/local/status', c => c.json(status(), 200, { 'Cache-Control': 'no-store' }))

    app.get('/api/workspace', mine(c => c.json(shell.workspaceOf(load(), catalog))))
    app.get('/api/settings', mine(c => c.json(load().settings)))
    app.get('/api/space-access', mine(c => c.json([])))
    // Nobody to welcome: the person at this machine is already in.
    app.get('/api/welcome', mine(c => c.json({ needed: false, name: owner.name, departments: [], newTeam: false, samples: false, position: false })))
    // Counted per member in a database; with one person and none there is nothing to count.
    app.post('/api/activity', mine(c => c.body(null, 204)))
    app.post('/api/usage', mine(c => c.body(null, 204)))

    app.put(
      '/api/settings/theme',
      mine(async c => {
        const body = await jsonBody<SpaceTheme>(c)
        const theme: SpaceTheme = {}
        for (const key of ['font', 'color', 'radius'] as const) {
          const value = body[key]
          if (value === undefined) continue
          if (typeof value !== 'string' || !/^[a-z][a-z-]{0,23}$/.test(value)) throw new InputError(`That ${key} isn't one of the presets.`)
          theme[key] = value
        }
        return c.json(change(s => shell.setTheme(s, theme)))
      })
    )
    app.put(
      '/api/settings/name',
      mine(async c => {
        const name = parseOrgName(await jsonBody<{ name: string | null }>(c))
        return c.json(change(s => shell.setName(s, name)))
      })
    )

    app.post(
      '/api/spaces/:id/tabs',
      mine(async c => {
        const spaceId = knownSpace(id(c))
        const { ref, params } = await jsonBody<{ ref: TabRef; params?: Record<string, unknown> }>(c)
        if (!isString(ref) || (ref !== 'widgets' && !viewRefs.has(ref))) throw new InputError(`There's no view ${ref} in this build.`)
        if (draftRefElsewhere(catalog, ref, spaceId)) throw new ForbiddenError(DRAFT_ELSEWHERE)
        if (params !== undefined && (typeof params !== 'object' || params === null || Array.isArray(params))) throw new InputError('Send the params as an object.')
        return c.json(change(s => ({ ...shell.openTab(s, spaceId, ref, params) })))
      })
    )
    app.patch(
      '/api/tabs/:id',
      mine(c =>
        guarded(c, async () => {
          const body = await jsonBody<{ params?: Record<string, unknown> | null }>(c)
          return c.json(change(s => ({ ...shell.setTabParams(s, id(c), body.params ?? null) })))
        })
      )
    )
    app.delete(
      '/api/tabs/:id',
      mine(c => {
        change(s => shell.closeTab(s, id(c)))
        return c.json({ ok: true })
      })
    )
    app.post(
      '/api/tabs/:id/move',
      mine(c =>
        guarded(c, async () => {
          const { spaceId } = await jsonBody<{ spaceId: string }>(c)
          if (!isString(spaceId)) throw new InputError('Say which space to move the tab to.')
          knownSpace(spaceId)
          const tab = load().tabs.find(t => t.id === id(c))
          if (tab && draftRefElsewhere(catalog, tab.ref, spaceId)) throw new ForbiddenError(DRAFT_ELSEWHERE)
          return c.json(change(s => ({ ...shell.moveTab(s, id(c), spaceId) })))
        })
      )
    )
    app.put(
      '/api/spaces/:id/tabs/order',
      mine(async c => {
        const { ids } = await jsonBody<{ ids: string[] }>(c)
        if (!Array.isArray(ids) || ids.length > TABS_MAX || !ids.every(isString) || new Set(ids).size !== ids.length) {
          throw new InputError('Send the tab ids of this space in their new order.')
        }
        const spaceId = knownSpace(id(c))
        change(s => shell.orderTabs(s, spaceId, ids))
        return c.json({ ok: true })
      })
    )
    app.put(
      '/api/spaces/:id/layout',
      mine(async c => {
        const body = await jsonBody<{ widgets?: WidgetPlacement[]; activeTab?: string | null }>(c)
        const spaceId = knownSpace(id(c))
        const next: { widgets?: WidgetPlacement[]; activeTab?: string | null } = {}
        if (body.widgets !== undefined) {
          if (!Array.isArray(body.widgets) || body.widgets.length > TABS_MAX) throw new InputError('Send the widgets as a list.')
          // As app.ts: a widget whose file is gone is dropped, and only the order and size are kept.
          const widgets = (body.widgets as unknown[]).filter((w): w is WidgetPlacement => typeof w === 'object' && w !== null && widgetRefs.has((w as WidgetPlacement).ref))
          if (widgets.some(w => draftRefElsewhere(catalog, w.ref, spaceId))) throw new ForbiddenError(DRAFT_ELSEWHERE)
          const int = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n < 1000 ? n : undefined)
          next.widgets = widgets.map(w => {
            const size = { w: int(w.w), h: int(w.h) }
            const grid = int(w.grid)
            return { ref: w.ref, ...(size.w && size.h ? size : {}), ...(grid ? { grid } : {}) }
          })
        }
        if (body.activeTab !== undefined) {
          if (body.activeTab !== null && typeof body.activeTab !== 'string') throw new InputError('Send the active tab as text.')
          next.activeTab = body.activeTab
        }
        return c.json(change(s => ({ ...shell.setLayout(s, spaceId, next) })))
      })
    )
    app.post(
      '/api/spaces/:id/widgets/move',
      mine(async c => {
        const from = knownSpace(id(c))
        const { ref, spaceId: to } = await jsonBody<{ ref: string; spaceId: string }>(c)
        if (!isString(ref) || !widgetRefs.has(ref)) throw new InputError(`Unknown widget ${ref}.`)
        if (!isString(to)) throw new InputError('Say which space to move the widget to.')
        knownSpace(to)
        if (draftRefElsewhere(catalog, ref, to)) throw new ForbiddenError(DRAFT_ELSEWHERE)
        change(s => shell.moveWidget(s, from, to, ref))
        return c.json({ ok: true })
      })
    )
    // One of this file's addresses with a method it has no handler for: not app.ts's route, which would reach for a database.
    app.all('/api/*', (c, next) => (isLocalOwner(c.get('user')) && OWN.some(p => p.test(c.req.path)) ? c.json({ error: 'Not found' }, 404) : next()))
  }

  return { mode, gate, auth, registerPublic, registerRoutes, spaceAccessStore, readCallerShows, status, connected, load, change, databaseFile: () => readDatabase(), storeFile: localCall.storeFile }
}
