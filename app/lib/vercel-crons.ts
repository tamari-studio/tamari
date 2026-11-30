// The spaces' cron functions in vercel.json (docs/spaces.md, "Cron functions"). No dependencies:
// `miso vercel prepare` (cli/vercel.ts) loads this before the shell's packages are installed.
import type { CronJob } from './types'

// The crons this writes into vercel.json are the ones under this prefix; any other cron an org
// added stays.
const SPACE_CRON_PREFIX = '/api/cron/'

type VercelJson = { crons?: { path: string; schedule: string }[]; [key: string]: unknown }

/** vercel.json with exactly the spaces' cron jobs (and any cron outside /api/cron/ kept). */
export function withSpaceCrons(vercel: VercelJson, jobs: CronJob[]): VercelJson {
  const others = (vercel.crons ?? []).filter(c => !c.path.startsWith(SPACE_CRON_PREFIX))
  const crons = [...others, ...jobs.map(job => ({ path: job.path, schedule: job.schedule }))]
  const { crons: _old, ...rest } = vercel
  return crons.length ? { ...rest, crons } : rest
}

/** Space crons that vercel.json doesn't list (or lists with another schedule). */
export function missingCrons(vercel: VercelJson, jobs: CronJob[]): CronJob[] {
  const listed = new Set((vercel.crons ?? []).map(c => `${c.path} ${c.schedule}`))
  return jobs.filter(job => !listed.has(`${job.path} ${job.schedule}`))
}
