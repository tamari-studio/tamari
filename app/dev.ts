// `bun run dev`: build, serve on http://localhost:13380, and rebuild + restart
// whenever the app or a space's code changes. `--no-build` serves the last
// build without watching (that's `bun run start`).
//
// While it watches, the server may add spaces from the app (server/samples.ts): it learns so from
// TAMARI_REBUILDS, waits for the build in .build-status.json, and asks for one through
// .rebuild-request, the same two files the Compose install uses (cli/selfhost.ts).
import { readFileSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Subprocess } from 'bun'
import { buildErrors, REBUILD_REQUEST, writeBuildStatus } from './server/build-status'
import { rebuildOnChange, watchSources } from './watch'

const ROOT = join(import.meta.dir, '..')
const noBuild = process.argv.includes('--no-build')

let buildId = 0
async function build(): Promise<boolean> {
  const id = ++buildId
  const startedAt = Date.now()
  writeBuildStatus({ id, startedAt })
  const proc = Bun.spawn(['bun', join(ROOT, 'app', 'build.ts'), '--dev'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  process.stdout.write(out)
  process.stderr.write(err)
  const ok = (await proc.exited) === 0
  writeBuildStatus({ id, startedAt, finishedAt: Date.now(), ok, ...(ok ? {} : { errors: buildErrors(err || out).slice(0, 20_000) }) })
  return ok
}

let server: Subprocess | null = null
function restart(): void {
  server?.kill()
  server = Bun.spawn(['bun', join(ROOT, 'app', 'serve.ts')], { cwd: ROOT, stdout: 'inherit', stderr: 'inherit', env: { ...process.env, TAMARI_REBUILDS: noBuild ? '' : '1' } })
}

if (noBuild) {
  restart()
} else {
  if (!(await build())) process.exit(1)
  restart()
  const onChange = rebuildOnChange({ build, restart })
  watchSources(ROOT, onChange)
  // A writer's outright request: files in a folder made a moment ago can come before the watcher watches it.
  // Empty until a writer asks (requestBuild writes a time), so making the file starts no build.
  writeFileSync(REBUILD_REQUEST, '')
  watch(REBUILD_REQUEST, () => {
    if (readFileSync(REBUILD_REQUEST, 'utf8')) onChange('change', '.rebuild-request')
  })
}

process.on('SIGINT', () => {
  server?.kill()
  process.exit(0)
})
