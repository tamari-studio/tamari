/**
 * The shapes of a space's public and cron functions (docs/spaces.md, "Public functions" and
 * "Cron functions"). Types only, so `import type` them:
 *
 *   // .miso/lib/track.public.ts: GET|POST /api/public/<space slug>/open[/<path>]
 *   import type { PublicRequest, PublicResponse } from '@tamari/functions'
 *   export async function open(req: PublicRequest): Promise<PublicResponse> { … }
 *
 *   // .miso/lib/tick.cron.ts
 *   import type { CronRun } from '@tamari/functions'
 *   export const schedule = '0 7 * * *'
 *   export default async function (run: CronRun) { … }
 *
 * Both run as the space (its connectors, the spaces account), never as a member: `requireCaller()`
 * from @miso/caller throws in them.
 */

/** What a public function gets. Header names are lower case. */
export type PublicRequest = {
  method: 'GET' | 'POST'
  /** The address after the function's name, without the leading slash: '' or 'a/b'. */
  path: string
  /** The first value of each query parameter. */
  query: Record<string, string>
  /**
   * Accept, Accept-Language, Content-Type, Content-Length, User-Agent, Origin, Referer,
   * If-None-Match, If-Modified-Since and `x-*` headers other than the platform's. Never Cookie,
   * Authorization or the client's IP address.
   */
  headers: Record<string, string>
  /** The raw body as text, at most 64 KB; '' for a GET. */
  body: string
}

/** What a public function returns; returning nothing answers 204. */
export type PublicResponse = {
  /** 200 to 599; 200 when left out. */
  status?: number
  /** Only these. Location only with a 3xx status, as a path (`/…`) or an http(s) address. Cache-Control defaults to no-store. */
  headers?: { 'content-type'?: string; 'cache-control'?: string; location?: string }
  /** Text, bytes (Uint8Array, ArrayBuffer) or anything else as JSON; at most 1 MB. */
  body?: unknown
}

/** What a cron function gets. What it returns (JSON, kept short) goes to the log. */
export type CronRun = {
  /** `<folder>/<file without .cron.ts>` */
  job: string
  /** When this run started (ISO 8601, UTC). */
  at: string
  /** Vercel's cron, the in-process scheduler of a long-running server, or someone with CRON_SECRET. */
  trigger: 'vercel' | 'schedule' | 'manual'
}
