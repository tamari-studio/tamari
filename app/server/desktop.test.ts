import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import type { AuthEnv, AuthedUser } from './auth'
import { desktopSidecar, registerDesktopRoutes } from './desktop'

const ENV = { TAMARI_DESKTOP_URL: 'http://127.0.0.1:4567', TAMARI_DESKTOP_TOKEN: 'tok' }

function appAs(tier: AuthedUser['tier'], env: Record<string, string | undefined> = ENV, email = 'o@x.test') {
  const calls: { url: string; init: RequestInit }[] = []
  const app = new Hono<AuthEnv>()
  app.use('*', async (c, next) => {
    c.set('user', { id: 'u', email, name: null, avatarUrl: null, tier, status: 'active', token: 't' })
    await next()
  })
  registerDesktopRoutes(app, env, (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch)
  return { app, calls }
}

describe('desktop relay', () => {
  test('only a loopback sidecar address counts', () => {
    expect(desktopSidecar(ENV)).toEqual({ url: 'http://127.0.0.1:4567', token: 'tok' })
    expect(desktopSidecar({ ...ENV, TAMARI_DESKTOP_URL: 'http://evil.test:4567' })).toBeNull()
    expect(desktopSidecar({})).toBeNull()
  })

  test('relays the owner to the sidecar with its token', async () => {
    const { app, calls } = appAs('owner')
    const res = await app.request('http://127.0.0.1/api/desktop/chats/c1/send', { method: 'POST', body: '{"text":"hi"}' })
    expect(res.status).toBe(200)
    expect(calls[0]!.url).toBe('http://127.0.0.1:4567/chats/c1/send')
    expect((calls[0]!.init.headers as Record<string, string>)['x-tamari-desktop-token']).toBe('tok')
    expect(calls[0]!.init.body).toBe('{"text":"hi"}')
  })

  test('relays a files read with its query', async () => {
    const { app, calls } = appAs('owner')
    expect((await app.request('http://127.0.0.1/api/desktop/files/doc?path=Notes%2Fplan')).status).toBe(200)
    expect(calls[0]!.url).toBe('http://127.0.0.1:4567/files/doc?path=Notes%2Fplan')
    expect((await app.request('http://127.0.0.1/api/desktop/files/other')).status).toBe(404)
  })

  test('relays the workspace switcher', async () => {
    const { app, calls } = appAs('owner')
    expect((await app.request('http://127.0.0.1/api/desktop/workspaces')).status).toBe(200)
    expect(calls[0]!.url).toBe('http://127.0.0.1:4567/workspaces')
    expect((await app.request('http://127.0.0.1/api/desktop/workspaces/x')).status).toBe(404)
  })

  test("this Mac's user gets in without being an owner", async () => {
    const env = { ...ENV, TAMARI_DESKTOP_EMAIL: 'Me@X.test' }
    expect((await appAs('member', env, 'me@x.test').app.request('http://127.0.0.1/api/desktop/info')).status).toBe(200)
    expect((await appAs('member', env, 'other@x.test').app.request('http://127.0.0.1/api/desktop/info')).status).toBe(403)
  })

  test('refuses others, other hosts, unknown paths and hosted installs', async () => {
    expect((await appAs('admin').app.request('http://127.0.0.1/api/desktop/info')).status).toBe(403)
    expect((await appAs('owner').app.request('http://tamari.example.com/api/desktop/info')).status).toBe(403)
    expect((await appAs('owner').app.request('http://127.0.0.1/api/desktop/chats/../../etc')).status).toBe(404)
    expect((await appAs('owner', {}).app.request('http://127.0.0.1/api/desktop/info')).status).toBe(404)
  })
})
