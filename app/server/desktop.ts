// Tamari Desktop (desktop/launcher.ts) runs an agent chat and the workspace switch next to this
// server, on a loopback port it names in TAMARI_DESKTOP_URL with a token for that run. These routes
// relay to it for the person this Mac belongs to (the email the launcher signed in, TAMARI_DESKTOP_EMAIL)
// or an owner: the agent works on the files of the machine Tamari runs on.
// Without those variables (hosted, `bun run dev`) the routes answer 404 and the app hides the chat.
import type { Hono } from 'hono'
import { hasAtLeast } from '../vendor/dto-core/tier'
import type { AuthEnv } from './auth'

type Env = Record<string, string | undefined>

/** The sidecar's address and token, when this server runs inside Tamari Desktop. */
export function desktopSidecar(env: Env = process.env): { url: string; token: string } | null {
  const url = env.TAMARI_DESKTOP_URL
  const token = env.TAMARI_DESKTOP_TOKEN
  if (!url || !token || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) return null
  return { url, token }
}

// What the page may ask for: GET /chats, GET /chats/:id, GET /chats/:id/events, POST /chats/:id/(send|stop),
// POST /switch, POST /reopen, GET|POST /env (Connectors → Workspace database), GET|POST /workspaces (the switcher), and the files folder: GET /files,
// GET /files/(doc|editable)?path=, POST /files/(previews|save).
const PATH = /^\/(chats(\/[a-z0-9][a-z0-9-]{0,63}(\/(events|send|stop))?)?|files(\/(doc|editable|previews|save))?|switch|reopen|env|info|workspaces)$/

export function registerDesktopRoutes(app: Hono<AuthEnv>, env: Env = process.env, fetchImpl: typeof fetch = fetch): void {
  app.all('/api/desktop/*', async c => {
    const sidecar = desktopSidecar(env)
    if (!sidecar) return c.json({ error: 'This runs only in Tamari Desktop.' }, 404)
    const user = c.get('user')
    const macUser = env.TAMARI_DESKTOP_EMAIL?.toLowerCase()
    const isMacUser = Boolean(macUser && user.email?.toLowerCase() === macUser)
    if (!isMacUser && !hasAtLeast(user.tier, user.status, 'owner')) return c.json({ error: "Only this computer's user or an owner can use the agent here." }, 403)
    // Loopback only: a page from anywhere else never reaches the owner's machine through here.
    if (!['127.0.0.1', 'localhost'].includes(new URL(c.req.url).hostname)) return c.json({ error: 'Not on this computer.' }, 403)
    const path = c.req.path.slice('/api/desktop'.length)
    if (!PATH.test(path)) return c.json({ error: 'Not found' }, 404)
    const res = await fetchImpl(sidecar.url + path + new URL(c.req.url).search, {
      method: c.req.method,
      headers: { 'x-tamari-desktop-token': sidecar.token, 'content-type': 'application/json' },
      body: c.req.method === 'POST' ? await c.req.text() : undefined,
      signal: c.req.raw.signal
    })
    return new Response(res.body, {
      status: res.status,
      headers: { 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' }
    })
  })
}
