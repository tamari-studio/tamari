import { expect, mock, test } from 'bun:test'
import { Hono, type MiddlewareHandler } from 'hono'

import type { Catalog, SpaceFunctions } from '../lib/types'
import * as realConnectors from './connectors'
import * as realDtoSession from './dto-session'

// Only the two calls that would reach Supabase are replaced, as in rpc-env-allowlist.test.ts.
mock.module('./connectors', () => ({
  ...realConnectors,
  connectorEnvForSpace: async (spaceId: string) => ({ MAIL_TOKEN_SECRET: `secret-of-${spaceId}` })
}))
mock.module('./dto-session', () => ({ ...realDtoSession, hostedDtoToken: async () => 'spaces-account-token' }))

const { createApp } = await import('./app')
const { registerSpaceFunctionRoutes, safeLocation, toHttpResponse, publicHeaders, PUBLIC_BODY_MAX, PUBLIC_CSP } = await import('./space-functions')
const { cronTicker } = await import('./space-cron')
import type { AuthEnv } from './auth'
import type { PublicRequest } from './space-functions'

const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='), c => c.charCodeAt(0))

const catalog: Catalog = {
  spaces: [
    { id: 'sp-mail', slug: 'outreach', folder: 'mail', previousSlugs: ['old-mail'], position: 0, name: 'Mail', theme: {} },
    { id: 'sp-draft', slug: 'draft', folder: 'mail--draft-abc123', previousSlugs: [], position: 1, name: 'Draft', theme: {}, draft: true, draftOf: 'mail' }
  ],
  applets: []
}

const functions: SpaceFunctions = {
  public: ['open', 'echo', 'env', 'go', 'bad', 'boom', 'page', 'nothing'].map(name => ({ folder: 'mail', spaceId: 'sp-mail', moduleKey: 'lib/track', name })),
  cron: [{ folder: 'mail', spaceId: 'sp-mail', moduleKey: 'lib/tick', schedule: '0 7 * * *', path: '/api/cron/mail/lib/tick' }]
}

const publicModules = {
  'mail/lib/track': async () => ({
    open: async () => ({ headers: { 'content-type': 'image/gif' }, body: GIF }),
    echo: async (req: PublicRequest) => ({ body: req }),
    env: async () => ({
      body: {
        secret: process.env.MAIL_TOKEN_SECRET ?? null,
        caller: process.env.TAMARI_CALLER_ID ?? null,
        cron: process.env.CRON_SECRET ?? null,
        space: process.env.MISO_SPACE_ID ?? null,
        dto: process.env.MISO_DTO_ACCESS_TOKEN ?? null
      }
    }),
    go: async (req: PublicRequest) => ({ status: 302, headers: { Location: `https://example.org/${req.path}` } }),
    bad: async () => ({ headers: { 'set-cookie': 'x=1' } }),
    boom: async () => {
      throw new Error('relation "secret_table" does not exist')
    },
    page: async () => ({ headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<h1>Unsubscribe</h1>' }),
    nothing: async () => undefined
  })
}

let ran = 0
const cronModules = {
  'mail/lib/tick': async () => ({
    default: async (run: { job: string; trigger: string }) => {
      ran++
      return { sent: 3, job: run.job, trigger: run.trigger, caller: process.env.TAMARI_CALLER_ID ?? null, secret: process.env.MAIL_TOKEN_SECRET }
    }
  })
}

// Nobody signs in: the sign-in middleware refuses everything it sees.
const refuse: MiddlewareHandler<AuthEnv> = async c => c.json({ error: 'sign in' }, 401)

const app = createApp({ catalog, modules: {}, functions, publicModules, cronModules, cronSecret: () => 'cron-s3cret', commit: null, builtAt: '', requireUser: refuse })

test('a public function answers without sign-in, with bytes and its own content type', async () => {
  const res = await app.request('/api/public/outreach/open/some.token')
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('image/gif')
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('content-security-policy')).toBe(PUBLIC_CSP)
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(GIF)
})

test('the request: method, path after the name, query, a safe subset of headers, the body', async () => {
  const res = await app.request('/api/public/outreach/echo/a%2Fb/c?x=1&y=2', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Bearer member-jwt',
      cookie: 'sb=1',
      'x-forwarded-for': '203.0.113.9',
      'x-hub-signature-256': 'sha256=abc',
      'x-miso-space': 'sp-other'
    },
    body: 'List-Unsubscribe=One-Click'
  })
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
  const req = (await res.json()) as PublicRequest
  expect(req.method).toBe('POST')
  expect(req.path).toBe('a/b/c')
  expect(req.query).toEqual({ x: '1', y: '2' })
  expect(req.body).toBe('List-Unsubscribe=One-Click')
  expect(req.headers['content-type']).toBe('application/x-www-form-urlencoded')
  expect(req.headers['x-hub-signature-256']).toBe('sha256=abc')
  for (const hidden of ['authorization', 'cookie', 'x-forwarded-for', 'x-miso-space']) expect(req.headers[hidden]).toBeUndefined()
})

test('it runs as the space: its connectors and the spaces account, never a caller or a deployment secret', async () => {
  process.env.CRON_SECRET = 'deploy-only'
  try {
    const res = await app.request('/api/public/outreach/env')
    expect(await res.json()).toEqual({ secret: 'secret-of-sp-mail', caller: null, cron: null, space: 'sp-mail', dto: 'spaces-account-token' })
  } finally {
    delete process.env.CRON_SECRET
  }
})

test('an old slug still works; drafts, unknown names and other methods do not', async () => {
  expect((await app.request('/api/public/old-mail/open/t')).status).toBe(200)
  expect((await app.request('/api/public/draft/open/t')).status).toBe(404)
  expect((await app.request('/api/public/outreach/missing')).status).toBe(404)
  expect((await app.request('/api/public/nowhere/open')).status).toBe(404)
  expect((await app.request('/api/public/outreach')).status).toBe(404)
  expect((await app.request('/api/public/outreach/open', { method: 'PUT' })).status).toBe(405)
  // The rest of the API still asks for sign-in.
  expect((await app.request('/api/catalog')).status).toBe(401)
})

test('redirects, HTML in a sandbox, 204, and what a function may not do', async () => {
  const go = await app.request('/api/public/outreach/go/x')
  expect(go.status).toBe(302)
  expect(go.headers.get('location')).toBe('https://example.org/x')
  const page = await app.request('/api/public/outreach/page')
  expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8')
  expect(page.headers.get('content-security-policy')).toContain('sandbox')
  expect((await app.request('/api/public/outreach/nothing')).status).toBe(204)
  const bad = await app.request('/api/public/outreach/bad')
  expect(bad.status).toBe(500)
  expect(bad.headers.get('set-cookie')).toBeNull()
  const boom = await app.request('/api/public/outreach/boom')
  expect(boom.status).toBe(500)
  expect(await boom.text()).toBe('The function failed.')
})

test('a body over the cap is refused before the function runs', async () => {
  const res = await app.request('/api/public/outreach/echo', { method: 'POST', body: 'x'.repeat(PUBLIC_BODY_MAX + 1) })
  expect(res.status).toBe(413)
})

test('a slow function gets a 504, a space has a cap on calls in flight, and the deadline frees the slot', async () => {
  let release = () => {}
  const hold = new Promise<void>(r => (release = r))
  const small = new Hono<AuthEnv>()
  registerSpaceFunctionRoutes(small, {
    catalog,
    functions: { public: [{ folder: 'mail', spaceId: 'sp-mail', moduleKey: 'slow', name: 'wait' }], cron: [] },
    publicModules: { 'mail/slow': async () => ({ wait: async () => hold.then(() => ({ body: 'late' })) }) },
    cronModules: {},
    publicTimeoutMs: 30,
    publicInFlight: 1
  })
  const first = small.request('/api/public/outreach/wait')
  // While the first waits, the space is full, also for a request whose body is still coming.
  expect((await small.request('/api/public/outreach/wait')).status).toBe(429)
  expect((await small.request('/api/public/outreach/wait', { method: 'POST', body: 'x' })).status).toBe(429)
  expect((await first).status).toBe(504)
  // The hung call runs on, but its slot is free again.
  release()
  expect((await small.request('/api/public/outreach/wait')).status).toBe(200)
  expect((await small.request('/api/public/outreach/wait')).status).toBe(200)
})

test('the current slug wins over an old one another space still lists', async () => {
  const twoSpaces = new Hono<AuthEnv>()
  registerSpaceFunctionRoutes(twoSpaces, {
    catalog: {
      spaces: [
        { id: 'sp-old', slug: 'renamed', folder: 'old', previousSlugs: ['mail'], position: 0, name: 'Old', theme: {} },
        { id: 'sp-new', slug: 'mail', folder: 'new', previousSlugs: [], position: 1, name: 'New', theme: {} }
      ],
      applets: []
    },
    functions: { public: ['old', 'new'].map(folder => ({ folder, spaceId: `sp-${folder}`, moduleKey: 'lib/who', name: 'who' })), cron: [] },
    publicModules: { 'old/lib/who': async () => ({ who: async () => ({ body: 'old' }) }), 'new/lib/who': async () => ({ who: async () => ({ body: 'new' }) }) },
    cronModules: {}
  })
  expect(await (await twoSpaces.request('/api/public/mail/who')).text()).toBe('new')
})

test('toHttpResponse checks status, Location and the shape', () => {
  expect(() => toHttpResponse({ status: 101 })).toThrow('between 200 and 599')
  expect(() => toHttpResponse({ status: 200, headers: { location: '/x' } })).toThrow('3xx')
  for (const location of ['//evil.example', '/\t/evil.example', '/\n/evil.example', '/\\evil.example', '\\/evil.example', ' /x', 'javascript:alert(1)', 'data:text/html,x', 'https:evil.example', 'mailto:a@b.c', '/x\x7f']) {
    expect(safeLocation(location)).toBe(false)
    expect(() => toHttpResponse({ status: 302, headers: { location } })).toThrow()
  }
  expect(toHttpResponse({ status: 302, headers: { location: 'https://example.org/a?b=1' } }).headers.get('location')).toBe('https://example.org/a?b=1')
  expect(() => toHttpResponse({ headers: { 'content-type': 'text/plain\r\nx: y' } })).toThrow("can't be sent")
  expect(() => toHttpResponse({ ok: true })).toThrow('{ status, headers, body }')
  expect(() => toHttpResponse({ body: 'x'.repeat(1024 * 1024 + 1) })).toThrow('larger than')
  expect(toHttpResponse({ status: 303, headers: { location: '/done' } }).headers.get('location')).toBe('/done')
  expect(publicHeaders(new Headers({ 'X-Vercel-Id': 'a', 'X-Real-IP': 'b', Accept: 'image/*' }))).toEqual({ accept: 'image/*' })
})

test('a cron function runs only with CRON_SECRET, as the space', async () => {
  expect((await app.request('/api/cron/mail/lib/tick')).status).toBe(401)
  expect((await app.request('/api/cron/mail/lib/tick', { headers: { authorization: 'Bearer wrong' } })).status).toBe(401)
  expect(ran).toBe(0)
  const res = await app.request('/api/cron/mail/lib/tick', { headers: { authorization: 'Bearer cron-s3cret', 'user-agent': 'vercel-cron/1.0' } })
  expect(res.status).toBe(200)
  const body = (await res.json()) as { ok: boolean; result: Record<string, unknown> }
  expect(body.ok).toBe(true)
  expect(body.result).toEqual({ sent: 3, job: 'mail/lib/tick', trigger: 'vercel', caller: null, secret: 'secret-of-sp-mail' })
  expect(ran).toBe(1)
  expect((await app.request('/api/cron/mail/lib/other', { headers: { authorization: 'Bearer cron-s3cret' } })).status).toBe(404)
})

test('without CRON_SECRET the cron route is off', async () => {
  const off = createApp({ catalog, modules: {}, functions, publicModules, cronModules, cronSecret: () => undefined, commit: null, builtAt: '', requireUser: refuse })
  expect((await off.request('/api/cron/mail/lib/tick', { headers: { authorization: 'Bearer ' } })).status).toBe(503)
})

test('the scheduler runs a due job once, and skips it while it still runs', async () => {
  const lines: string[] = []
  let finish = () => {}
  const runs: string[] = []
  const tick = cronTicker(
    functions.cron,
    async job => {
      runs.push(job.path)
      await new Promise<void>(r => (finish = r))
      return { job: job.path, ok: true, ms: 1 }
    },
    line => lines.push(line)
  )
  expect(tick(new Date('2026-12-01T06:59:00Z'))).toEqual([])
  expect(tick(new Date('2026-12-01T07:00:00Z')).length).toBe(1)
  expect(tick(new Date('2026-12-01T07:00:00Z'))).toEqual([])
  expect(lines.some(l => l.includes('still running'))).toBe(true)
  finish()
  await Bun.sleep(1)
  expect(tick(new Date('2026-12-02T07:00:00Z')).length).toBe(1)
  expect(runs.length).toBe(2)
})
