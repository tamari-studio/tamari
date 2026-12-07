// Serves a finished build locally the way Vercel does: dist/ as static files
// with an index.html fallback, and /api/* through the bundled API. Run it
// through `bun run dev` (which builds and restarts it on changes) or
// `bun run start` (serve the last build as is). Bun loads .env from the repo root.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { FRAME_DIR, FRAME_HEADERS } from './lib/draft-frame'
import { localSwitch } from './server/local'
import { publicSupabaseUrl } from './server/supabase'
import { staticFile } from './static-file'

const ROOT = join(import.meta.dir, '..')
const DIST = join(ROOT, 'dist')
const port = Number(process.env.PORT ?? 13380)

const entry = join(ROOT, 'api', '_generated', 'server-entry.js')
if (!existsSync(entry) || !existsSync(join(DIST, 'index.html'))) {
  console.error('tamari: no build yet — run `bun run build` (or `bun run dev`).')
  process.exit(1)
}
const { createTamariApp, startTamariCrons } = (await import(entry)) as {
  createTamariApp: (root?: string, local?: ReturnType<typeof localSwitch> & {}) => { fetch: (r: Request) => Response | Promise<Response> }
  // Absent from a build older than cron functions.
  startTamariCrons?: () => { stop: () => void }
}
const hostname = process.env.HOST ?? '127.0.0.1'
// Local mode (server/local.ts): no database and no sign-in, for the person at this machine. Tamari
// Desktop's launcher asks for it; so does `TAMARI_LOCAL=1 bun run dev` with no SUPABASE_URL set.
// Decided here, once, from what the server started with: no request can turn it on.
const local = localSwitch({ ...process.env, TAMARI_LOCAL_DIR: process.env.TAMARI_LOCAL_DIR || join(ROOT, '.tamari-local') }, hostname)
// The window's token is this server's alone: space code runs in this process.
delete process.env.TAMARI_LOCAL_TOKEN
const app = createTamariApp(ROOT, local ?? undefined)
if (local) console.log(`tamari: local mode, no database (state in ${local.dir})`)

// Space cron functions (server/space-cron.ts): with --cron (the Compose install) or TAMARI_CRON=1 (MISO_CRON before the rename).
// Off under `bun run dev` by default, so a laptop doesn't run a team's jobs (and send their mail).
const cronOn = process.argv.includes('--cron') || ['1', 'on'].includes(process.env.TAMARI_CRON ?? process.env.MISO_CRON ?? '')
const crons = cronOn ? startTamariCrons?.() : undefined

// The same policy as vercel.json, except that connect-src names this app's Supabase instead of any
// https host: a local Supabase is http, a hosted one https, and the origin is known here.
function connectSources(): string {
  // In local mode the database comes later, if at all: the launcher names where it will be, because
  // a page that is already open keeps the policy it was served with.
  if (local) {
    const later = (process.env.TAMARI_LOCAL_CONNECT ?? '').split(' ').filter(origin => /^https?:\/\/[a-z0-9.:-]+$/.test(origin))
    return later.flatMap(origin => [origin, origin.replace(/^http/, 'ws')]).join(' ')
  }
  try {
    const url = new URL(publicSupabaseUrl())
    return `${url.origin} ${url.origin.replace(/^http/, 'ws')}`
  } catch {
    return 'https: wss:'
  }
}
const CSP = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; media-src 'self' blob: data:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' ${connectSources()}; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
const secure = (res: Response): Response => {
  res.headers.set('Content-Security-Policy', CSP)
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('X-Frame-Options', 'DENY')
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  return res
}

// --reuse-port (cli/selfhost.ts only): the next server starts on this port before this one stops,
// so a rebuild drops no request. Not in dev: there a second server on the port must fail loudly.
const reusePort = process.argv.includes('--reuse-port')

const server = Bun.serve({
  port,
  hostname,
  reusePort,
  idleTimeout: 120,
  fetch(req) {
    const { pathname } = new URL(req.url)
    if (pathname.startsWith('/api/')) return app.fetch(req)
    const file = staticFile(DIST, pathname)
    // A draft's sandbox frame gets its own policy, not the app's (lib/draft-frame.ts).
    if (file && pathname.startsWith(`/${FRAME_DIR}/`)) {
      for (const [key, value] of Object.entries(FRAME_HEADERS)) file.headers.set(key, value)
      return file
    }
    if (file) return secure(file)
    // A file of another build (a page older than the deploy asking for its view): a 404 the
    // stale-build check recognises, as on Vercel (vercel.json), not index.html as JavaScript.
    if (pathname.startsWith('/assets/')) return new Response('Not found', { status: 404 })
    return secure(new Response(Bun.file(join(DIST, 'index.html')), { headers: { 'Cache-Control': 'no-cache' } }))
  }
})

console.log(`tamari: hosted app on http://localhost:${port}`)

if (reusePort) {
  // The next server already listens: take no new requests, finish the ones in flight, then go.
  process.on('SIGTERM', () => {
    crons?.stop()
    setTimeout(() => process.exit(0), 30_000).unref()
    void server.stop().then(() => process.exit(0))
  })
}
