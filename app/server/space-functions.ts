// Public and cron functions of a space (docs/spaces.md, "Public functions" and "Cron functions";
// the build finds them, app/build/space-functions.ts).
//
//   GET|POST /api/public/<space slug>/<name>[/<path>]   PUBLIC: no sign-in. Runs the export <name>
//                                                       of one of the space's *.public.ts files.
//   GET|POST /api/cron/<folder>/<module>                `Authorization: Bearer $CRON_SECRET` (what
//                                                       Vercel's cron sends). Runs a *.cron.ts job.
//
// Both run as the space itself: the space's connector env and the shared spaces account
// (TAMARI_DTO_ACCESS_TOKEN), never a member. No caller is set, so `requireCaller()` throws.
//
// Threat model for public functions. Anyone on the internet can call one, as often as they like, and
// a draft never has one (the build leaves drafts out). The shell keeps the call small and the app
// origin safe; what the function does with its input is the space's job (verify a signed token
// before you write anything, as an unsubscribe link does):
//   • the request body is capped (PUBLIC_BODY_MAX) and read only for POST;
//   • only harmless request headers reach the function: never Cookie, Authorization (a member's
//     apiFetch would carry their token), the client's IP address or the proxy's own headers;
//   • each call has a deadline (PUBLIC_TIMEOUT_MS), and one space has at most PUBLIC_IN_FLIGHT calls
//     waiting for an answer per server instance (a slot is freed at the deadline), so a flood or a
//     hung upstream can't take the whole API with it. Rate limiting per address belongs in
//     front of the app (Vercel Firewall, a reverse proxy);
//   • the response may set only Content-Type, Cache-Control and Location (3xx only, a path or an
//     http(s) URL), and always gets a sandbox CSP: an HTML answer runs no script and can't read the
//     app's storage, though it is served from the app's address;
//   • an error says nothing to the caller beyond "failed"; the detail goes to the server log.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import type { CronRun, PublicRequest, PublicResponse } from '../../packages/functions/index'
import type { Catalog, CronJob, SpaceFunctions } from '../lib/types'
import type { AuthEnv } from './auth'
import { connectorEnvForSpace } from './connectors'
import { hostedDtoToken } from './dto-session'
import { withEnv } from './env'
import { withCallContext, type CallOrigin } from './connector-tokens'
import { spaceCallEnv, spaceErrorMessage, type ServerModules } from './rpc'

export const PUBLIC_BODY_MAX = 64 * 1024
export const PUBLIC_RESPONSE_MAX = 1024 * 1024
export const PUBLIC_TIMEOUT_MS = 10_000
export const PUBLIC_IN_FLIGHT = 16
// Under the 60 s vercel.json gives the API function.
export const CRON_TIMEOUT_MS = 55_000

// The shapes space code sees (packages/functions, @tamari/functions).
export type { CronRun, PublicRequest, PublicResponse }

// Headers a public function sees. Anything else is left out, except `x-*` headers that aren't the
// platform's (webhook signatures such as x-hub-signature-256).
const PASSED_HEADERS = new Set(['accept', 'accept-language', 'content-type', 'content-length', 'user-agent', 'origin', 'referer', 'if-none-match', 'if-modified-since'])
const HIDDEN_X = /^x-(forwarded|real-ip|vercel|middleware|matched-path|miso|tamari|client-ip|cluster-client-ip)/

export function publicHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  headers.forEach((value, key) => {
    const name = key.toLowerCase()
    if (PASSED_HEADERS.has(name) || (name.startsWith('x-') && !HIDDEN_X.test(name))) out[name] = value
  })
  return out
}

// The sandbox (no allow-scripts, no allow-same-origin) is what keeps space HTML away from the app:
// it runs as an opaque origin, so it can't read the members' sign-in. allow-forms keeps a plain
// confirm button working (an unsubscribe page POSTs to its own address, as RFC 8058's one-click
// needs a GET that changes nothing), and form-action 'self' keeps that form on this app: 'self'
// is the response URL's origin (CSP3 self-origin), also in a sandboxed document. vercel.json sends
// the same policy for /api/public/ (csp.test.ts keeps the two equal), so it holds whichever
// header Vercel keeps.
export const PUBLIC_CSP = "sandbox allow-forms; default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

export class PublicFunctionError extends Error {}

// A path on this app, or an absolute http(s) address. Browsers drop tabs and newlines inside a URL
// (`/\t/evil.example` becomes `//evil.example`), so any control character is refused, and a path
// must still be on this origin once a URL parser has read it.
export function safeLocation(value: string): boolean {
  if (/[\x00-\x1f\x7f\\]/.test(value)) return false
  try {
    if (value.startsWith('/')) return new URL(value, 'https://x.invalid').origin === 'https://x.invalid' && !value.startsWith('//')
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && /^https?:\/\//i.test(value)
  } catch {
    return false
  }
}

const RESPONSE_KEYS = new Set(['status', 'headers', 'body'])
const HEADER_KEYS = new Set(['content-type', 'cache-control', 'location'])

/** The HTTP response for what a public function returned; throws PublicFunctionError when it can't be one. */
export function toHttpResponse(result: unknown): Response {
  const security = {
    'Content-Security-Policy': PUBLIC_CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }
  if (result === undefined) return new Response(null, { status: 204, headers: { ...security, 'Cache-Control': 'no-store' } })
  if (typeof result !== 'object' || result === null || Array.isArray(result) || Object.keys(result).some(k => !RESPONSE_KEYS.has(k))) {
    throw new PublicFunctionError('returned something other than { status, headers, body }')
  }
  const { status = 200, headers = {}, body } = result as PublicResponse
  if (!Number.isInteger(status) || status < 200 || status > 599) throw new PublicFunctionError(`status ${String(status)} is not between 200 and 599`)
  if (typeof headers !== 'object' || headers === null) throw new PublicFunctionError('headers is not an object')
  const out: Record<string, string> = { 'Cache-Control': 'no-store' }
  for (const [rawKey, value] of Object.entries(headers)) {
    const key = rawKey.toLowerCase()
    if (!HEADER_KEYS.has(key)) throw new PublicFunctionError(`header "${rawKey}" isn't allowed (only Content-Type, Cache-Control and Location)`)
    if (typeof value !== 'string' || value.length > 2048 || /[\r\n\0]/.test(value)) throw new PublicFunctionError(`header "${rawKey}" has a value that can't be sent`)
    if (key === 'location') {
      if (status < 300 || status > 399) throw new PublicFunctionError('Location needs a 3xx status')
      if (!safeLocation(value)) throw new PublicFunctionError('Location must be a path on this app or an http(s) address')
    }
    out[key === 'content-type' ? 'Content-Type' : key === 'cache-control' ? 'Cache-Control' : 'Location'] = value
  }
  let payload: string | Uint8Array | null
  let type: string
  if (body === undefined || body === null) [payload, type] = [null, 'text/plain; charset=utf-8']
  else if (typeof body === 'string') [payload, type] = [body, 'text/plain; charset=utf-8']
  else if (body instanceof Uint8Array) [payload, type] = [body, 'application/octet-stream']
  else if (body instanceof ArrayBuffer) [payload, type] = [new Uint8Array(body), 'application/octet-stream']
  else {
    const json = JSON.stringify(body)
    if (json === undefined) throw new PublicFunctionError('body is not text, bytes or JSON')
    ;[payload, type] = [json, 'application/json; charset=utf-8']
  }
  const size = payload === null ? 0 : typeof payload === 'string' ? Buffer.byteLength(payload) : payload.byteLength
  if (size > PUBLIC_RESPONSE_MAX) throw new PublicFunctionError(`body is larger than ${PUBLIC_RESPONSE_MAX} bytes`)
  if (payload !== null && !out['Content-Type']) out['Content-Type'] = type
  return new Response(payload as BodyInit | null, { status, headers: { ...out, ...security } })
}

/** The body as text, or null when it is larger than `max` (read no further than that). */
export async function readCapped(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > max) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

class Timeout extends Error {}

/** `run()` or a Timeout after `ms`. The call itself goes on (nothing can stop it); `settled` says when it ends. */
function withDeadline<T>(ms: number, run: () => Promise<T>): { result: Promise<T>; settled: Promise<unknown> } {
  const call = run()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Timeout()), ms)
  })
  const result = Promise.race([call, deadline]).finally(() => clearTimeout(timer))
  return { result, settled: call.then(() => {}, () => {}) }
}

/** Runs `fn` inside the space's own env: its connectors, the spaces account, and no caller. */
async function asSpace<T>(space: { spaceId: string; folder: string }, origin: Extract<CallOrigin, 'cron' | 'public'>, fn: () => Promise<T>): Promise<T> {
  const [connectorEnv, dtoToken] = await Promise.all([connectorEnvForSpace(space.spaceId), hostedDtoToken()])
  // No member; a cron job may act for a member who lent this space a connector (connector-tokens.ts).
  return withCallContext({ callerId: null, spaceId: space.spaceId, codeSpaceId: space.spaceId, origin }, () =>
    withEnv(spaceCallEnv({ connectorEnv, spaceId: space.spaceId, folder: space.folder, dtoToken, caller: null }), fn)
  )
}

/** Constant-time check of an Authorization header against `Bearer <secret>`. */
export function bearerMatches(header: string | undefined, secret: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${secret}`))
}

export type CronResult = { job: string; ok: boolean; ms: number; result?: unknown; error?: string }

/** Runs one cron job as its space. Never throws: the result says how it went. */
export async function runCronJob(job: CronJob, modules: ServerModules, trigger: CronRun['trigger'], timeoutMs = CRON_TIMEOUT_MS): Promise<CronResult> {
  const name = `${job.folder}/${job.moduleKey}`
  const started = Date.now()
  try {
    const load = modules[name]
    if (!load) throw new Error(`No cron module ${name}.cron.ts in this build.`)
    const run: CronRun = { job: name, at: new Date(started).toISOString(), trigger }
    const { result } = withDeadline(timeoutMs, () =>
      asSpace(job, 'cron', async () => {
        const target = (await load()).default
        if (typeof target !== 'function') throw new Error(`${name}.cron.ts has no default export function.`)
        return (target as (run: CronRun) => unknown)(run)
      })
    )
    const value = await result
    // What the job returns lands in the cron log and the response: kept small and JSON.
    const json = value === undefined ? undefined : JSON.stringify(value)
    return { job: name, ok: true, ms: Date.now() - started, ...(json !== undefined ? { result: json.length > 2000 ? `${json.slice(0, 2000)}…` : JSON.parse(json) } : {}) }
  } catch (err) {
    const error = err instanceof Timeout ? `did not finish within ${Math.round(timeoutMs / 1000)} s` : spaceErrorMessage(err)
    console.error(`cron ${name} failed:`, err instanceof Timeout ? error : err)
    return { job: name, ok: false, ms: Date.now() - started, error }
  }
}

export type SpaceFunctionRoutes = {
  catalog: Catalog
  functions: SpaceFunctions
  publicModules: ServerModules
  cronModules: ServerModules
  // Test seams: the deployment's CRON_SECRET otherwise, read per request, and the limits above.
  cronSecret?: () => string | undefined
  publicTimeoutMs?: number
  publicInFlight?: number
}

/** Registered before the app's sign-in: neither route has a member. */
export function registerSpaceFunctionRoutes(app: Hono<AuthEnv>, options: SpaceFunctionRoutes): void {
  const { catalog, functions, publicModules, cronModules } = options
  const timeoutMs = options.publicTimeoutMs ?? PUBLIC_TIMEOUT_MS
  const maxInFlight = options.publicInFlight ?? PUBLIC_IN_FLIGHT
  const inFlight = new Map<string, number>()
  const notFound = (c: Context) => c.text('Not found.', 404, { 'Cache-Control': 'no-store' })

  const handlePublic = async (c: Context) => {
    const slug = c.req.param('slug')
    const name = c.req.param('name')
    // Live spaces only (the build left drafts out); an old slug keeps old links working.
    const live = catalog.spaces.filter(s => !s.draft)
    const space = live.find(s => s.slug === slug) ?? live.find(s => s.previousSlugs.includes(slug ?? ''))
    const fn = space && functions.public.find(f => f.folder === space.folder && f.name === name)
    if (!space || !fn) return notFound(c)
    const load = publicModules[`${fn.folder}/${fn.moduleKey}`]
    if (!load) return notFound(c)

    // The slot is taken before the body is read (a slow upload holds one too) and given back once:
    // when the call ends or its deadline passes, whichever is first, so hung calls can't lock the
    // space out. Past its deadline a call may still run on in the background.
    const busy = inFlight.get(space.id) ?? 0
    if (busy >= maxInFlight) return c.text('Too many requests. Try again in a moment.', 429, { 'Cache-Control': 'no-store', 'Retry-After': '5' })
    inFlight.set(space.id, busy + 1)
    let freed = false
    const free = () => {
      if (freed) return
      freed = true
      const left = (inFlight.get(space.id) ?? 1) - 1
      if (left > 0) inFlight.set(space.id, left)
      else inFlight.delete(space.id)
    }
    const label = `${fn.folder}/${fn.moduleKey}.${fn.name}`
    try {
      const method = c.req.method === 'POST' ? 'POST' : 'GET'
      const body = method === 'POST' ? await readCapped(c.req.raw, PUBLIC_BODY_MAX) : ''
      if (body === null) return c.text('Request too large.', 413, { 'Cache-Control': 'no-store' })
      // ['', 'api', 'public', slug, name, ...rest]
      let path = ''
      try {
        path = c.req.path.split('/').slice(5).map(decodeURIComponent).join('/')
      } catch {
        return notFound(c)
      }
      const request: PublicRequest = { method, path, query: c.req.query(), headers: publicHeaders(c.req.raw.headers), body }
      const { result, settled } = withDeadline(timeoutMs, () =>
        asSpace(fn, 'public', async () => {
          const target = (await load())[fn.name]
          if (typeof target !== 'function') throw new PublicFunctionError('is not a function')
          return (target as (req: PublicRequest) => unknown)(request)
        })
      )
      void settled.then(free)
      return toHttpResponse(await result)
    } catch (err) {
      if (err instanceof Timeout) {
        console.error(`public ${label} did not answer within ${timeoutMs} ms`)
        return c.text('The function took too long.', 504, { 'Cache-Control': 'no-store' })
      }
      // The caller is anonymous: the detail stays in the log.
      console.error(`public ${label} failed:`, err instanceof PublicFunctionError ? err.message : err)
      return c.text('The function failed.', 500, { 'Cache-Control': 'no-store' })
    } finally {
      free()
    }
  }
  app.on(['GET', 'POST'], ['/api/public/:slug/:name', '/api/public/:slug/:name/*'], handlePublic)
  app.all('/api/public/*', c => (['GET', 'POST'].includes(c.req.method) ? notFound(c) : c.text('Use GET or POST.', 405, { Allow: 'GET, POST' })))

  const handleCron = async (c: Context) => {
    const secret = (options.cronSecret ?? (() => process.env.CRON_SECRET))()?.trim()
    if (!secret) return c.json({ error: 'CRON_SECRET is not set on this server, so cron functions are off.' }, 503)
    if (!bearerMatches(c.req.header('authorization'), secret)) return c.json({ error: 'Unauthorized' }, 401)
    const path = c.req.path
    const job = functions.cron.find(j => j.path === path)
    if (!job) return c.json({ error: 'No such cron function.' }, 404)
    // Vercel's cron says who it is; anything else with the secret is someone running it by hand.
    const trigger = (c.req.header('user-agent') ?? '').startsWith('vercel-cron') ? 'vercel' : 'manual'
    const result = await runCronJob(job, cronModules, trigger)
    return c.json(result, result.ok ? 200 : 500, { 'Cache-Control': 'no-store' })
  }
  app.on(['GET', 'POST'], '/api/cron/*', handleCron)
}
