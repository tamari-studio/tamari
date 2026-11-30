// The cron scheduler of a long-running server (the Compose install, `serve.ts --cron`). On Vercel the
// platform's own cron calls /api/cron/<folder>/<module> instead (space-functions.ts), from the crons
// `tamari vercel prepare` writes into vercel.json; this is the same thing for a server that keeps
// running.
//
// Once a minute, on the minute (UTC), each job whose schedule matches runs as its space. A job that
// is still running when its schedule comes round again is skipped that time. It starts at the next
// minute, not the current one, so a server that replaces another (a rebuild) doesn't run the
// minute the old one already ran.
import { cronMatches, parseCron, type CronSchedule } from '../lib/cron'
import type { CronJob } from '../lib/types'
import type { ServerModules } from './rpc'
import { runCronJob, type CronResult } from './space-functions'

export type Scheduler = { stop: () => void }

/** What runs in one minute: each matching job, unless it is still running. Returns the jobs it started. */
export function cronTicker(jobs: CronJob[], run: (job: CronJob) => Promise<CronResult>, log: (line: string) => void): (minute: Date) => CronJob[] {
  const parsed: { job: CronJob; schedule: CronSchedule }[] = jobs.map(job => ({ job, schedule: parseCron(job.schedule) }))
  const running = new Set<string>()
  return minute => {
    const started: CronJob[] = []
    for (const { job, schedule } of parsed) {
      if (!cronMatches(schedule, minute)) continue
      if (running.has(job.path)) {
        log(`cron ${job.folder}/${job.moduleKey}: still running, skipped ${minute.toISOString()}`)
        continue
      }
      running.add(job.path)
      started.push(job)
      void run(job)
        .then(r => log(`cron ${r.job}: ${r.ok ? 'ok' : `failed (${r.error})`} in ${r.ms} ms`))
        .finally(() => running.delete(job.path))
    }
    return started
  }
}

export function startCronScheduler(
  jobs: CronJob[],
  modules: ServerModules,
  options: { now?: () => number; run?: (job: CronJob) => Promise<CronResult>; log?: (line: string) => void } = {}
): Scheduler {
  const now = options.now ?? Date.now
  const run = options.run ?? (job => runCronJob(job, modules, 'schedule'))
  const log = options.log ?? (line => console.log(line))
  const tick = cronTicker(jobs, run, log)
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const schedule = () => {
    if (stopped) return
    const t = now()
    const next = Math.floor(t / 60_000) * 60_000 + 60_000
    timer = setTimeout(() => {
      tick(new Date(next))
      schedule()
    }, next - t)
  }

  if (jobs.length) {
    log(`cron: ${jobs.length} space job${jobs.length === 1 ? '' : 's'} scheduled (UTC)`)
    schedule()
  }
  return {
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }
}
