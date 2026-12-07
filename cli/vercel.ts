// The Vercel runtime (`runtime: vercel` in .tamari/tamari.yaml, or .miso/miso.yaml in a repo from before the rename).
//
// A local twin runs the shell as a LaunchAgent on a Mac. A Vercel twin is built and deployed by CI
// from the repo alone: the pinned shell tag plus the org's spaces. `tamari vercel prepare` makes the
// folder CI deploys:
//
//   .tamari/vercel/   a clone of the pinned tag, with workspaces/ and spaces.json replaced by real
//                   copies of .tamari/spaces/ (a link to a folder outside it would not upload), the
//                   org's packages from .tamari/packages/ copied into org-packages/ (see
//                   app/lib/org-packages.ts), and tamari.yaml's `hosting:` applied to its vercel.json
//
// The shell's own vercel.json, api/server.ts and .vercelignore are what Vercel reads there, so
// nothing about the hosting is copied into the org repo. `--build` also installs and builds it, which
// is the gate CI runs before it deploys and the dry run to try on a Mac: it writes dist/ (the
// client) and api/_generated/ (the API and every space's server functions).
//
// Spaces come from .tamari/spaces/ only. Pinning a commit of a separate spaces repo, in a
// spaces.lock, is the next step (docs/org-repos.md, "Running on Vercel").
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'
import { findOrgPackages, ORG_PACKAGES, SHELL_OWNED } from '../app/lib/org-packages'
import { withSpaceCrons } from '../app/lib/vercel-crons'
import { firesMoreThanDaily, parseCron } from '../app/lib/cron'
import type { SpaceFunctions } from '../app/lib/types'
import { orgHome, type Hosting, type Org } from './org'
import { cloneShell, dirs, installedVersion } from './shell'

/** The workflow `tamari init --runtime vercel` writes into the org repo. */
export const WORKFLOW = join('.github', 'workflows', 'tamari-deploy.yml')
/** What older shells called it; an org that has it keeps it (writeWorkflow leaves it alone). */
export const LEGACY_WORKFLOW = join('.github', 'workflows', 'miso-deploy.yml')
export const WORKFLOW_TEMPLATE = join(import.meta.dir, 'templates', 'vercel-deploy.yml')

/** What the build must have written: the client and the API with the spaces' server functions. */
export const BUILD_OUTPUTS = ['dist/index.html', 'api/_generated/server-entry.js']

// Machine-local installs and secrets stay behind. The shell's .vercelignore drops the same at upload.
const SKIP = new Set(['node_modules', '.git', '.shots', '.env', '.env.local', '.build', '.cache'])
const skippedName = (name: string) => SKIP.has(name) || name.startsWith('.env.')

/**
 * The cpSync filter for copying org files into the upload. Links are followed, so each path is
 * checked by where it really is: it must be inside the org repo (`root`), so a committed link such
 * as `x.json -> ../../.env` or `-> /home/runner/...` can't put a file from outside into a
 * deployment, and a link whose target is a skipped name (.env, node_modules) is skipped like it.
 */
export function orgFileFilter(root: string): (src: string) => boolean {
  const realRoot = realpathSync(root)
  return src => {
    if (skippedName(basename(src))) return false
    let real: string
    try {
      real = realpathSync(src)
    } catch {
      throw new Error(`${src} is a link to nothing: fix or remove it.`)
    }
    if (real !== realRoot && !real.startsWith(realRoot + sep)) {
      throw new Error(`${relative(root, src) || src} leads to ${real}, outside the org repo. Only files inside the repo are deployed: copy it in instead of linking it.`)
    }
    return !skippedName(basename(real))
  }
}

/** Writes the deploy workflow unless the org already has one. Returns whether it wrote it. */
export function writeWorkflow(root: string): boolean {
  const target = join(root, WORKFLOW)
  if (existsSync(target) || existsSync(join(root, LEGACY_WORKFLOW))) return false
  mkdirSync(join(root, '.github', 'workflows'), { recursive: true })
  copyFileSync(WORKFLOW_TEMPLATE, target)
  return true
}

/**
 * Replaces the shell's workspaces/ and spaces.json with copies of the org's spaces. Links are
 * followed, so a space that links to a shared folder carries it along. Returns the space folders.
 */
export function copySpaces(spacesDir: string, shellDir: string, root: string): string[] {
  const file = join(spacesDir, 'spaces.json')
  if (!existsSync(file)) throw new Error(`${spacesDir} has no spaces.json: a Vercel twin needs its spaces in the repo (\`tamari update\` seeds them from the shell, or copy a spaces folder in).`)
  const target = join(shellDir, 'workspaces')
  rmSync(target, { recursive: true, force: true })
  rmSync(join(shellDir, 'spaces.json'), { force: true })
  mkdirSync(target, { recursive: true })
  const filter = orgFileFilter(root)
  filter(file)
  const folders = readdirSync(spacesDir)
    .filter(name => !SKIP.has(name) && statSync(join(spacesDir, name)).isDirectory())
    .sort()
  for (const name of folders) {
    cpSync(join(spacesDir, name), join(target, name), { recursive: true, dereference: true, filter })
  }
  copyFileSync(file, join(shellDir, 'spaces.json'))
  return folders
}

/**
 * Writes the spaces' cron functions (from the build's api/_generated/functions.json) into the
 * folder's vercel.json, so Vercel's cron calls each one on its schedule (docs/spaces.md, "Cron
 * functions"). Returns the lines to log. Vercel reads crons from vercel.json at deploy time only,
 * which is why this happens here and not in the app.
 */
export function writeVercelCrons(dir: string): string[] {
  const file = join(dir, 'api', '_generated', 'functions.json')
  // A shell release older than cron functions builds no such file.
  if (!existsSync(file)) return []
  const { cron } = JSON.parse(readFileSync(file, 'utf8')) as SpaceFunctions
  const path = join(dir, 'vercel.json')
  const before = readFileSync(path, 'utf8')
  const after = `${JSON.stringify(withSpaceCrons(JSON.parse(before), cron), null, 2)}\n`
  if (after !== before) writeFileSync(path, after)
  const lines = [`cron functions: ${cron.length ? cron.map(j => `${j.path} (${j.schedule})`).join(', ') : 'none'}`]
  const often = cron.filter(j => firesMoreThanDaily(parseCron(j.schedule)))
  if (often.length) lines.push(`⚠ ${often.map(j => j.path).join(', ')} run more than once a day: a Vercel Hobby project refuses that deploy (Pro runs them).`)
  return lines
}

/**
 * Copies the org's packages (`.tamari/packages/<dir>` or `.tamari/packages/@scope/<dir>`, each with a
 * scoped package.json name) into the shell's org-packages/, by name, as real files. A package the
 * shell owns (SHELL_OWNED) is left out: the shell's copy wins. Returns what it copied and left out.
 */
export function copyPackages(packagesDir: string, shellDir: string, root: string): { copied: string[]; shellOwned: string[] } {
  const target = join(shellDir, ORG_PACKAGES)
  rmSync(target, { recursive: true, force: true })
  const copied: string[] = []
  const shellOwned: string[] = []
  const filter = orgFileFilter(root)
  for (const pkg of findOrgPackages(packagesDir)) {
    if (SHELL_OWNED.includes(pkg.name)) {
      shellOwned.push(pkg.name)
      continue
    }
    cpSync(pkg.dir, join(target, pkg.name), { recursive: true, dereference: true, filter })
    copied.push(pkg.name)
  }
  return { copied, shellOwned }
}

type Rewrite = { source: string; destination: string }
type VercelJson = {
  regions?: string[]
  rewrites?: Rewrite[]
  headers?: { source: string; headers: { key: string; value: string }[] }[]
  [key: string]: unknown
}

// The shell's vercel.json header rules: the app's own, and the sandbox one for a space's public
// functions (app/csp.test.ts). The app's rule also leaves out a draft's sandbox frame
// (app/lib/draft-frame.ts); a shell from before that has the rule without it.
export const APP_HEADER_SOURCE = '/((?!api/public/|draft-frame/).*)'
const APP_HEADER_SOURCES = [APP_HEADER_SOURCE, '/((?!api/public/).*)']
export const PUBLIC_HEADER_SOURCE = '/api/public/(.*)'

/**
 * A rewrite source (validated by parseRewrites: literal segments and `:name` with `*`, `+` or `?`)
 * as a regular expression for the path after its first slash, to leave it out of the app's rule.
 */
export function sourcePattern(source: string): string {
  return source
    .split('/')
    .slice(1)
    .map((part, i) => {
      const sep = i === 0 ? '' : '/'
      const param = part.match(/^:[A-Za-z][A-Za-z0-9_]*([*+?]?)$/)
      if (!param) return sep + part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (param[1] === '?') return `(?:${sep}[^/]+)?`
      if (param[1] === '*') return `(?:${sep}.*)?`
      if (param[1] === '+') return `${sep}.+`
      return `${sep}[^/]+`
    })
    .join('')
}

/**
 * The shell's vercel.json with tamari.yaml's `hosting:` applied (values validated by parseHosting):
 *
 *   region     → `regions`
 *   frameSrc   → a `frame-src 'self' data: <origins>` directive in the app's Content-Security-Policy,
 *                or those origins added to its own frame-src. `data:` because views preview stored
 *                files (a PDF from a private bucket) as a data: URL in an iframe. Never in a sandbox
 *                policy (a space's public functions, /api/public/): those frame nothing.
 *   rewrites   → before the shell's own rewrites. A destination under /api/ is sent straight to
 *                where the shell's `/api/:path*` rewrite sends it, so it doesn't depend on Vercel
 *                applying a second rewrite to the first one's result. Vercel matches header rules
 *                on the address as requested, not as rewritten, so each source also gets the
 *                /api/public/ header rule (the sandbox policy) and is left out of the app's rule.
 */
export function applyHosting(json: VercelJson, hosting: Hosting): VercelJson {
  const out: VercelJson = structuredClone(json)
  if (hosting.region) out.regions = [hosting.region]
  if (hosting.frameSrc?.length) {
    const isSandbox = (value: string) => value.split(';').some(d => d.trim().split(/\s+/)[0] === 'sandbox')
    const policies = (out.headers ?? [])
      .filter(h => !h.source.startsWith('/api/public/'))
      .flatMap(h => h.headers)
      .filter(h => h.key.toLowerCase() === 'content-security-policy' && !isSandbox(h.value))
    if (!policies.length) throw new Error("hosting.frameSrc: this shell's vercel.json has no Content-Security-Policy header to add frame-src to.")
    for (const header of policies) {
      const directives = header.value.split(';').map(d => d.trim()).filter(Boolean)
      const at = directives.findIndex(d => d.split(/\s+/)[0] === 'frame-src')
      if (at < 0) {
        directives.push(["frame-src 'self' data:", ...hosting.frameSrc].join(' '))
      } else {
        const sources = directives[at]!.split(/\s+/)
        directives[at] = [...sources, ...hosting.frameSrc.filter(s => !sources.includes(s))].join(' ')
      }
      header.value = directives.join('; ')
    }
  }
  if (hosting.rewrites?.length) {
    const api = (out.rewrites ?? []).find(r => r.source === '/api/:path*' && r.destination.includes(':path*'))
    if (!api) throw new Error("hosting.rewrites: this shell's vercel.json has no `/api/:path*` rewrite to put them in front of.")
    const own = hosting.rewrites.map(r => ({ source: r.source, destination: api.destination.replace(':path*', r.destination.slice('/api/'.length)) }))
    out.rewrites = [...own, ...(out.rewrites ?? [])]
    const headers = out.headers ?? []
    const sandbox = headers.find(h => h.source === PUBLIC_HEADER_SOURCE)
    const app = headers.find(h => APP_HEADER_SOURCES.includes(h.source))
    if (!sandbox || !app) throw new Error(`hosting.rewrites: this shell's vercel.json has no \`${PUBLIC_HEADER_SOURCE}\` and \`${APP_HEADER_SOURCE}\` header rules, so a rewritten address would get the app's policy. Use a shell release with public functions.`)
    app.source = app.source.replace(/\)\.\*\)$/, `${hosting.rewrites.map(r => `|${sourcePattern(r.source)}$`).join('')}).*)`)
    out.headers = [...headers, ...hosting.rewrites.map(r => ({ source: r.source, headers: structuredClone(sandbox.headers) }))]
  }
  return out
}

/**
 * Writes the clone's vercel.json from the shell's own copy (as committed at the tag, so a re-run
 * never stacks overrides) with `hosting` applied. Returns what it changed, for the log.
 */
export function writeHosting(shellDir: string, hosting: Hosting | undefined): string[] {
  const file = join(shellDir, 'vercel.json')
  const committed = Bun.spawnSync(['git', 'show', 'HEAD:vercel.json'], { cwd: shellDir, stdout: 'pipe', stderr: 'pipe' })
  const text = committed.success ? committed.stdout.toString() : readFileSync(file, 'utf8')
  if (!hosting || (!hosting.region && !hosting.frameSrc?.length && !hosting.rewrites?.length)) {
    writeFileSync(file, text)
    return []
  }
  writeFileSync(file, `${JSON.stringify(applyHosting(JSON.parse(text) as VercelJson, hosting), null, 2)}\n`)
  return [
    ...(hosting.region ? [`region ${hosting.region}`] : []),
    ...(hosting.frameSrc?.length ? [`frame-src ${hosting.frameSrc.join(' ')}`] : []),
    ...(hosting.rewrites?.length ? [`${hosting.rewrites.length} rewrite${hosting.rewrites.length === 1 ? '' : 's'}`] : [])
  ]
}

function runIn(cmd: string[], cwd: string): void {
  const r = Bun.spawnSync(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
  if (!r.success) throw new Error(`${cmd.join(' ')} failed in ${cwd}`)
}

/**
 * Makes the org's `vercel/` folder (`.tamari/vercel`) ready to deploy and, with `build`, builds it. Reuses the folder when it is
 * already a clone of the pinned tag (CI clones it first, to get this CLI). Returns the folder.
 */
export function prepareVercel(org: Org, opts: { build: boolean }, log: (line: string) => void): string {
  const { root, config } = org
  if (config.version === 'none') throw new Error(`Pin a shell release first: \`tamari update\` sets \`version:\` in ${orgHome(root).config}.`)
  const d = dirs(root)
  if (installedVersion(d.vercel) === config.version) {
    log(`using the clone of ${config.version} in ${d.vercel}`)
  } else {
    log(`cloning ${config.shell} ${config.version} into ${d.vercel}`)
    cloneShell(config.shell, config.version, d.vercel)
  }
  if (!existsSync(join(d.vercel, 'vercel.json'))) throw new Error(`${config.version} of ${config.shell} has no vercel.json, so it can't run on Vercel.`)
  const folders = copySpaces(d.spaces, d.vercel, root)
  log(`spaces: ${folders.length ? folders.join(', ') : 'none'} copied into the shell`)
  const packages = copyPackages(join(d.tamariDir, 'packages'), d.vercel, root)
  if (packages.copied.length) log(`packages: ${packages.copied.join(', ')} copied into the shell`)
  for (const name of packages.shellOwned) log(`packages: ${name} is one of the shell's own packages, so the shell's copy is used, not the one in ${orgHome(root).dir}/packages`)
  const hosting = writeHosting(d.vercel, config.hosting)
  if (hosting.length) log(`hosting: ${hosting.join(', ')} set in vercel.json`)
  if (opts.build) {
    log('installing packages')
    runIn(['bun', 'install', '--frozen-lockfile'], d.vercel)
    log('building')
    runIn(['bun', 'run', 'build'], d.vercel)
    const missing = BUILD_OUTPUTS.filter(file => !existsSync(join(d.vercel, file)))
    if (missing.length) throw new Error(`The build did not write ${missing.join(', ')}.`)
    log(`built: ${BUILD_OUTPUTS.join(', ')}`)
  }
  // After writeHosting, which starts again from the committed vercel.json: the crons come from the
  // build (this one, or the last one when --build is left out), so a second prepare keeps them.
  for (const line of writeVercelCrons(d.vercel)) log(line)
  log(`ready to deploy: ${d.vercel}`)
  return d.vercel
}
