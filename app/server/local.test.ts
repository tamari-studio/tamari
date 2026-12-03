// Local mode: what it serves without a database, and the pins that keep it off everywhere else.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Catalog, ClientConfig, Workspace } from '../lib/types'
import { createApp } from './app'
import { fromThisMachine, LOCAL_OWNER_ID, localSwitch, NEEDS_DATABASE } from './local'

const catalog: Catalog = {
  spaces: [
    { id: 'ops', slug: 'operations', folder: 'ops', previousSlugs: [], position: 0, name: 'Ops', theme: {} },
    { id: 'notes', slug: 'notes', folder: 'notes', previousSlugs: [], position: 1, name: 'Notes', theme: {} }
  ],
  applets: [
    { ref: 'ops/board', folder: 'ops', name: 'board', kind: 'view', file: 'board.tsx', title: 'Board', requiredEnv: [] },
    { ref: 'ops/list', folder: 'ops', name: 'list', kind: 'view', file: 'list.tsx', title: 'List', requiredEnv: [] },
    { ref: 'ops/count', folder: 'ops', name: 'count', kind: 'widget', file: 'count.widget.tsx', title: 'Count', requiredEnv: [] }
  ]
}

const TOKEN = 'local-token-for-this-run'
const ORIGIN = 'http://127.0.0.1:13900'
// Restore in place: replacing `process.env` would drop the per-call env proxy (app/server/env.ts).
const saved = { ...process.env }
let dir: string
let fetchSpy: ReturnType<typeof spyOn>
let seen: { TAMARI_LOCAL_STORE?: string; SUPABASE_URL?: string; caller?: string } = {}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tamari-local-'))
  for (const key of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_PUBLIC_URL']) delete process.env[key]
  seen = {}
  // Nothing in local mode may reach for a database.
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: RequestInfo | URL) => {
    throw new Error(`unexpected request to ${String(input instanceof Request ? input.url : input)}`)
  }) as unknown as typeof fetch)
})
afterEach(() => {
  fetchSpy.mockRestore()
  rmSync(dir, { recursive: true, force: true })
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

const localApp = (token: string | null = TOKEN) =>
  createApp({
    catalog,
    modules: {
      'ops/data': async () => ({
        whoAmI: async () => {
          seen = { TAMARI_LOCAL_STORE: process.env.TAMARI_LOCAL_STORE, SUPABASE_URL: process.env.SUPABASE_URL, caller: process.env.TAMARI_CALLER_ID }
          return 'ok'
        }
      })
    },
    commit: null,
    builtAt: 'now',
    local: { dir, token, email: 'me@example.com' }
  })

const ask = (app: ReturnType<typeof createApp>, path: string, init: { method?: string; body?: unknown; token?: string | null; headers?: Record<string, string>; origin?: string } = {}) =>
  app.request(`${init.origin ?? ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.token === null ? {} : { Authorization: `Bearer ${init.token ?? TOKEN}` }),
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...init.headers
    },
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body)
  })

// --- The switch -----------------------------------------------------------------------

test('local mode is on only for a loopback server that was asked for it and has no database', () => {
  const env = { TAMARI_LOCAL: '1', TAMARI_LOCAL_DIR: '/x', TAMARI_LOCAL_TOKEN: 't' }
  expect(localSwitch(env, '127.0.0.1')).toEqual({ dir: '/x', token: 't', email: null })
  expect(localSwitch(env, undefined)?.dir).toBe('/x')
  // Not asked for.
  expect(localSwitch({ TAMARI_LOCAL_DIR: '/x' }, '127.0.0.1')).toBeNull()
  expect(localSwitch({ ...env, TAMARI_LOCAL: '0' }, '127.0.0.1')).toBeNull()
  // A hosted deployment, whatever else is set.
  expect(localSwitch({ ...env, VERCEL: '1' }, '127.0.0.1')).toBeNull()
  expect(localSwitch({ ...env, VERCEL_ENV: 'production' }, '127.0.0.1')).toBeNull()
  expect(localSwitch({ ...env, VERCEL_URL: 'x.vercel.app' }, undefined)).toBeNull()
  // A server other machines reach (the Compose install binds 0.0.0.0).
  expect(localSwitch(env, '0.0.0.0')).toBeNull()
  expect(localSwitch(env, '192.168.1.20')).toBeNull()
  // A database is configured: people sign in.
  expect(localSwitch({ ...env, SUPABASE_URL: 'https://proj.supabase.co' }, '127.0.0.1')).toBeNull()
})

test('the Vercel entry never passes local mode, and the entry the build writes only takes it as an argument', () => {
  const root = join(import.meta.dir, '..', '..')
  const vercel = readFileSync(join(root, 'api', 'server.ts'), 'utf8')
  expect(vercel).toContain("createTamariApp(join(import.meta.dir, '_generated', 'files'))")
  expect(vercel).not.toMatch(/local/i)
  // serve.ts is the one caller of localSwitch outside this folder's tests.
  expect(readFileSync(join(root, 'app', 'serve.ts'), 'utf8')).toContain('localSwitch(')
  const hits = [...new Bun.Glob('{app,api,cli,packages}/**/*.{ts,tsx}').scanSync({ cwd: root })].filter(
    file => !file.includes('_generated') && !file.endsWith('.test.ts') && /\blocalSwitch\(/.test(readFileSync(join(root, file), 'utf8'))
  )
  expect(hits.sort()).toEqual(['app/serve.ts', 'app/server/local.ts'])
})

test('without the option there is no local owner, whatever the environment or the request says', async () => {
  process.env.TAMARI_LOCAL = '1'
  process.env.TAMARI_LOCAL_DIR = dir
  process.env.TAMARI_LOCAL_TOKEN = TOKEN
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  const app = createApp({ catalog, modules: {}, commit: null, builtAt: 'now' })
  // No token at all: asked to sign in, before anything is read.
  for (const path of ['/api/me', '/api/workspace', '/api/local/status', '/api/catalog']) {
    expect((await ask(app, path, { token: null })).status).toBe(401)
  }
  // The local token is just a bad session there: Supabase is asked, and says no.
  fetchSpy.mockImplementation((async () => new Response(JSON.stringify({ message: 'invalid JWT' }), { status: 401, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch)
  expect((await ask(app, '/api/me', { headers: { 'x-tamari-local': '1' } })).status).toBe(401)
  const config = (await (await ask(app, '/api/config', { token: null })).json()) as ClientConfig
  expect(config.local).toBeUndefined()
  expect(config.supabaseUrl).toBe('https://proj.supabase.test')
})

test('a request is from this machine only on a loopback host and from the page itself', () => {
  const from = (url: string, headers: Record<string, string> = {}) => fromThisMachine({ url, header: name => headers[name] })
  expect(from('http://127.0.0.1:13900/api/me')).toBe(true)
  expect(from('http://localhost:13380/api/me', { origin: 'http://localhost:13380', 'sec-fetch-site': 'same-origin' })).toBe(true)
  // Another site in the same browser, sending the person's browser here.
  expect(from('http://127.0.0.1:13900/api/rpc/x/y/z', { origin: 'https://evil.example' })).toBe(false)
  expect(from('http://127.0.0.1:13900/api/files/x.png', { 'sec-fetch-site': 'cross-site' })).toBe(false)
  expect(from('http://127.0.0.1:13900/api/me', { origin: 'http://127.0.0.1:9999', 'sec-fetch-site': 'same-site' })).toBe(false)
  // A name that resolves to this machine (DNS rebinding).
  expect(from('http://rebind.example:13900/api/me')).toBe(false)
})

// --- Who gets in ------------------------------------------------------------------------

test('the owner is the request with the token; without it nothing answers', async () => {
  const app = localApp()
  const me = await ask(app, '/api/me')
  expect(me.status).toBe(200)
  expect(await me.json()).toEqual({ id: LOCAL_OWNER_ID, email: 'me@example.com', name: null, avatarUrl: null, tier: 'owner', status: 'active' })
  expect((await ask(app, '/api/me', { token: null })).status).toBe(401)
  expect((await ask(app, '/api/me', { token: 'another-token' })).status).toBe(401)
  expect((await ask(app, '/api/workspace', { token: null })).status).toBe(401)
  // The token from another site's page, or under another host name, is refused too.
  expect((await ask(app, '/api/me', { headers: { Origin: 'https://evil.example' } })).status).toBe(401)
  expect((await ask(app, '/api/me', { origin: 'http://rebind.example:13900' })).status).toBe(401)
  // <img> tags send it as the cookie the page mirrors it into.
  expect((await ask(app, '/api/me', { token: null, headers: { Cookie: `tamari_token=${TOKEN}` } })).status).toBe(200)
  expect(fetchSpy).not.toHaveBeenCalled()
})

test('under `bun run dev` (no token) the origin check stands alone', async () => {
  const app = localApp(null)
  expect((await ask(app, '/api/me', { token: null })).status).toBe(200)
  expect((await ask(app, '/api/me', { token: null, headers: { Origin: 'https://evil.example' } })).status).toBe(401)
  expect((await ask(app, '/api/me', { token: 'anything' })).status).toBe(401)
})

test('the page learns it runs without a database from the config, which is never cached', async () => {
  const res = await ask(localApp(), '/api/config', { token: null })
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(await res.json()).toMatchObject({ supabaseUrl: '', supabasePublishableKey: '', local: { database: 'none', home: 'local' } })
  expect(await (await ask(localApp(), '/api/health', { token: null })).json()).toEqual({ ok: true })
})

test("the launcher's file says a database is on its way, and whether the workspace's data lives there", async () => {
  writeFileSync(join(dir, 'database.json'), JSON.stringify({ state: 'starting', step: 'Starting the database', had: true }))
  const status = await (await ask(localApp(), '/api/local/status')).json()
  expect(status).toEqual({ database: 'starting', step: 'Starting the database', message: null, home: 'database' })
})

// --- What works -------------------------------------------------------------------------

test('the workspace shows the spaces, and tabs, widgets and settings persist across a restart', async () => {
  const app = localApp()
  const first = (await (await ask(app, '/api/workspace')).json()) as Workspace
  expect(first.spaces.map(s => s.slug)).toEqual(['operations', 'notes'])
  expect(first.tabs.map(t => t.ref)).toEqual(['widgets', 'view:ops/board'])

  const opened = await ask(app, '/api/spaces/notes/tabs', { method: 'POST', body: { ref: 'view:ops/list', params: { q: 1 } } })
  expect(opened.status).toBe(200)
  const tab = (await opened.json()) as { id: string }
  expect((await ask(app, `/api/tabs/${tab.id}`, { method: 'PATCH', body: { params: { q: 2 } } })).status).toBe(200)
  expect((await ask(app, '/api/spaces/ops/tabs/order', { method: 'PUT', body: { ids: [first.tabs[1]!.id, first.tabs[0]!.id] } })).status).toBe(200)
  // A widget this build doesn't have is dropped; odd sizes are too.
  const layout = await ask(app, '/api/spaces/ops/layout', { method: 'PUT', body: { widgets: [{ ref: 'ops/count', w: 4, h: 2, x: 9 }, { ref: 'gone/widget' }] } })
  expect(await layout.json()).toEqual({ spaceId: 'ops', widgets: [{ ref: 'ops/count', w: 4, h: 2 }], activeTab: null })
  expect((await ask(app, '/api/settings/name', { method: 'PUT', body: { name: 'Acme' } })).status).toBe(200)
  expect((await ask(app, '/api/settings/theme', { method: 'PUT', body: { color: 'forest' } })).status).toBe(200)

  // A new process on the same folder.
  const again = localApp()
  const workspace = (await (await ask(again, '/api/workspace')).json()) as Workspace
  expect(workspace.tabs.filter(t => t.spaceId === 'ops').map(t => t.ref)).toEqual(['view:ops/board', 'widgets'])
  expect(workspace.tabs.find(t => t.spaceId === 'notes')).toMatchObject({ ref: 'view:ops/list', params: { q: 2 } })
  expect(workspace.layouts.find(l => l.spaceId === 'ops')!.widgets).toEqual([{ ref: 'ops/count', w: 4, h: 2 }])
  expect(await (await ask(again, '/api/settings')).json()).toEqual({ theme: { color: 'forest' }, name: 'Acme' })

  expect((await ask(again, `/api/tabs/${tab.id}`, { method: 'DELETE' })).status).toBe(200)
  expect((await ask(again, '/api/tabs/nope', { method: 'PATCH', body: { params: null } })).status).toBe(404)
  expect(fetchSpy).not.toHaveBeenCalled()
})

test('what a route is sent is checked as with a database', async () => {
  const app = localApp()
  expect((await ask(app, '/api/spaces/ops/tabs', { method: 'POST', body: { ref: 'view:nope/x' } })).status).toBe(400)
  expect((await ask(app, '/api/spaces/nowhere/tabs', { method: 'POST', body: { ref: 'widgets' } })).status).toBe(400)
  expect((await ask(app, '/api/spaces/ops/tabs/order', { method: 'PUT', body: { ids: ['a', 'a'] } })).status).toBe(400)
  expect((await ask(app, '/api/spaces/ops/layout', { method: 'PUT', body: { widgets: 'all' } })).status).toBe(400)
  expect((await ask(app, '/api/spaces/ops/widgets/move', { method: 'POST', body: { ref: 'nope', spaceId: 'notes' } })).status).toBe(400)
  expect((await ask(app, '/api/settings/theme', { method: 'PUT', body: { color: 'RED; drop' } })).status).toBe(400)
  expect((await ask(app, '/api/spaces/ops/tabs', { method: 'POST', body: '[1]' })).status).toBe(400)
  // One of local mode's addresses with a method it has no handler for never falls through to the database's route.
  expect((await ask(app, '/api/welcome', { method: 'POST', body: { name: 'x' } })).status).toBe(404)
})

test('the catalog, the first-run check and the heartbeats answer without a database', async () => {
  const app = localApp()
  expect(((await (await ask(app, '/api/catalog')).json()) as Catalog).spaces.length).toBe(2)
  expect(await (await ask(app, '/api/space-access')).json()).toEqual([])
  expect(await (await ask(app, '/api/welcome')).json()).toMatchObject({ needed: false })
  expect((await ask(app, '/api/activity', { method: 'POST' })).status).toBe(204)
  expect((await ask(app, '/api/usage', { method: 'POST', body: { events: [] } })).status).toBe(204)
  expect(fetchSpy).not.toHaveBeenCalled()
})

test('a space function runs as the local owner, with the store in a file and no database in its env', async () => {
  const app = localApp()
  const res = await ask(app, '/api/rpc/ops/data/whoAmI', { method: 'POST', body: '[[]]', headers: { 'Content-Type': 'text/plain' } })
  expect(res.status).toBe(200)
  expect(seen).toEqual({ TAMARI_LOCAL_STORE: join(dir, 'store.sqlite'), SUPABASE_URL: undefined, caller: LOCAL_OWNER_ID })
  expect(fetchSpy).not.toHaveBeenCalled()
})

test('everything that lives in a database says so, and never tries', async () => {
  const app = localApp()
  for (const [method, path] of [
    ['GET', '/api/members'],
    ['GET', '/api/connectors'],
    ['POST', '/api/connectors'],
    ['GET', '/api/usage/report'],
    ['GET', '/api/history'],
    ['GET', '/api/feedback/mine'],
    ['POST', '/api/feedback'],
    ['GET', '/api/invitations'],
    ['GET', '/api/departments'],
    ['GET', '/api/space-access/spaces'],
    ['PATCH', '/api/spaces/ops'],
    ['POST', '/api/spaces'],
    ['POST', '/api/mcp'],
    ['GET', '/api/proposals']
  ] as const) {
    const res = await ask(app, path, { method, body: method === 'GET' ? undefined : {} })
    expect([path, res.status]).toEqual([path, 503])
    expect(await res.json()).toEqual({ error: NEEDS_DATABASE, needsDatabase: true })
  }
  expect(fetchSpy).not.toHaveBeenCalled()
})
