// Installing a shell tag into an org's .tamari/ (or .miso/, in a repo from before the rename): clone it next to the running one,
// point it at the org's spaces and .env, build, then swap it in and keep the
// previous one for rollback.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { tamariEnv } from '../app/lib/legacy'
import { orgHome, type OrgConfig } from './org'

export const dirs = (root: string) => {
  const home = join(root, orgHome(root).dir)
  return {
    tamariDir: home,
    shell: join(home, 'shell'),
    next: join(home, 'shell.next'),
    prev: join(home, 'shell.prev'),
    spaces: join(home, 'spaces'),
    vercel: join(home, 'vercel')
  }
}

/** A GitHub `owner/name` or a local path (tests, a checkout) as a git URL. */
export function repoUrl(repo: string): string {
  return isAbsolute(repo) || repo.startsWith('.') ? repo : `https://github.com/${repo}.git`
}

function run(cmd: string[], cwd?: string): string {
  const r = Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (!r.success) throw new Error(`${cmd.join(' ')} failed:\n${r.stderr.toString().trim() || r.stdout.toString().trim()}`)
  return r.stdout.toString()
}

/**
 * `git -c` arguments that let git read a private GitHub repo over https with a token, for
 * https://github.com/ only. The shell repo (tamari-studio/tamari) is private: CI has no git
 * credentials of its own, so it sets TAMARI_SHELL_TOKEN (MISO_SHELL_TOKEN works too; a read-only token, see docs/org-repos.md).
 * Nothing when there is no token, so a Mac with a credential helper works as before.
 */
export function gitAuthArgs(token: string | undefined = tamariEnv('SHELL_TOKEN')): string[] {
  if (!token) return []
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return ['-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`]
}

/** Runs git with the token (if any) but never prints it: a failure names the command without it. */
function git(args: string[], repo?: string): string {
  const r = Bun.spawnSync(['git', ...gitAuthArgs(), ...args], { stdout: 'pipe', stderr: 'pipe' })
  if (r.success) return r.stdout.toString()
  const detail = r.stderr.toString().trim() || r.stdout.toString().trim()
  const hint =
    repo && !tamariEnv('SHELL_TOKEN') && /could not read Username|Authentication failed|not found|terminal prompts disabled/i.test(detail)
      ? '\nIf the shell repo is private, set TAMARI_SHELL_TOKEN to a token with read access to it (docs/org-repos.md, "Running on Vercel").'
      : ''
  throw new Error(`git ${args.join(' ')} failed:\n${detail}${hint}`)
}

/** Clones `tag` of the shell repo, one commit deep, into `dest` (which is replaced). */
export function cloneShell(repo: string, tag: string, dest: string): void {
  rmSync(dest, { recursive: true, force: true })
  git(['clone', '--quiet', '--depth', '1', '--branch', tag, repoUrl(repo), dest], repo)
}

/** vMAJOR.MINOR.PATCH tags, newest last. Others (pre-releases, backups) are ignored. */
export function sortTags(refs: string[]): string[] {
  const parse = (t: string) => t.slice(1).split('.').map(Number)
  return refs
    .filter(t => /^v\d+\.\d+\.\d+$/.test(t))
    .sort((a, b) => {
      const [x, y] = [parse(a), parse(b)]
      return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!
    })
}

export function remoteTags(repo: string): string[] {
  const out = git(['ls-remote', '--tags', '--refs', repoUrl(repo)], repo)
  return sortTags(out.split('\n').map(line => line.split('refs/tags/')[1] ?? '').filter(Boolean))
}

export function installedVersion(shell: string): string | null {
  if (!existsSync(shell)) return null
  const r = Bun.spawnSync(['git', 'describe', '--tags', '--exact-match'], { cwd: shell, stdout: 'pipe', stderr: 'pipe' })
  return r.success ? r.stdout.toString().trim() : 'unknown'
}

/** Starts the org's spaces folder (.tamari/spaces) from the shell's own spaces when the org has none yet. */
export function seedSpaces(shellDir: string, spacesDir: string, log: (l: string) => void): void {
  if (existsSync(join(spacesDir, 'spaces.json'))) return
  log('no spaces folder yet: starting from the shell’s own spaces')
  mkdirSync(spacesDir, { recursive: true })
  cpSync(join(shellDir, 'workspaces'), spacesDir, { recursive: true })
  cpSync(join(shellDir, 'spaces.json'), join(spacesDir, 'spaces.json'))
}

/**
 * Clones `tag` into <org folder>/shell.next, links the org's spaces and .env into it,
 * seeds the spaces folder from the shell when the org has none yet, then installs and
 * builds. Throws on any failure, leaving the running shell alone.
 */
export function prepare(root: string, repo: string, tag: string, log: (l: string) => void): void {
  const d = dirs(root)
  log(`cloning ${repo} ${tag}`)
  cloneShell(repo, tag, d.next)
  seedSpaces(d.next, d.spaces, log)
  rmSync(join(d.next, 'workspaces'), { recursive: true, force: true })
  rmSync(join(d.next, 'spaces.json'), { force: true })
  // Relative links, so the shell keeps working after shell.next is renamed to shell.
  symlinkSync(join('..', 'spaces'), join(d.next, 'workspaces'))
  symlinkSync(join('..', 'spaces', 'spaces.json'), join(d.next, 'spaces.json'))
  if (existsSync(join(root, '.env'))) symlinkSync(join('..', '..', '.env'), join(d.next, '.env'))
  log('installing packages')
  run(['bun', 'install', '--frozen-lockfile'], d.next)
  log('building')
  run(['bun', 'run', 'build'], d.next)
}

/** shell → shell.prev, shell.next → shell. */
export function swapIn(root: string): void {
  const d = dirs(root)
  rmSync(d.prev, { recursive: true, force: true })
  if (existsSync(d.shell)) renameSync(d.shell, d.prev)
  renameSync(d.next, d.shell)
}

/** shell → shell.next (discarded later), shell.prev → shell. */
export function swapBack(root: string): void {
  const d = dirs(root)
  if (!existsSync(d.prev)) throw new Error('No previous shell to go back to.')
  rmSync(d.next, { recursive: true, force: true })
  renameSync(d.shell, d.next)
  renameSync(d.prev, d.shell)
}

/**
 * Left in the shell that `tamari update` put back, for the app's update notice (app/server/shell-update.ts):
 * the restarted server has no other way to know. It lives in shell/, so the next shell that is swapped in has none.
 */
export const updateFailedFile = (shellDir: string) => join(shellDir, '.update-failed')

const launchAgents = (home: string) => join(home, 'Library', 'LaunchAgents')

/**
 * The LaunchAgent label: `com.tamari.<name>`, or the old `com.miso.<name>` when that agent is
 * already installed here, so an update restarts the running service instead of starting a second
 * one on the same port.
 */
export const label = (c: OrgConfig, home = homedir()) =>
  existsSync(join(launchAgents(home), `com.miso.${c.name}.plist`)) && !existsSync(join(launchAgents(home), `com.tamari.${c.name}.plist`)) ? `com.miso.${c.name}` : `com.tamari.${c.name}`

/** The service's log file; `miso-<name>.log` for an agent installed before the rename. */
export const logFile = (c: OrgConfig, home = homedir()) => join(home, 'Library', 'Logs', `${label(c, home).startsWith('com.miso.') ? 'miso' : 'tamari'}-${c.name}.log`)

export function plist(c: OrgConfig, root: string, bun: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const log = logFile(c)
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label(c)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(bun)}</string>
    <string>app/dev.ts</string>
    <string>--no-build</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${esc(join(root, orgHome(root).dir, 'shell'))}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${esc(log)}</string>
  <key>StandardErrorPath</key>
  <string>${esc(log)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PORT</key>
    <string>${c.port}</string>
    <key>PATH</key>
    <string>${esc(join(bun, '..'))}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
</dict>
</plist>
`
}

/** Writes the LaunchAgent and (re)starts it. */
export function restartService(c: OrgConfig, root: string): void {
  const file = join(launchAgents(homedir()), `${label(c)}.plist`)
  writeFileSync(file, plist(c, root, process.execPath))
  const domain = `gui/${process.getuid!()}`
  Bun.spawnSync(['launchctl', 'bootout', `${domain}/${label(c)}`], { stdout: 'ignore', stderr: 'ignore' })
  run(['launchctl', 'bootstrap', domain, file])
}

/**
 * True once the app answers 200 on /api/health within `seconds`: its keys work and the database
 * has the shell's schema. A shell older than that route counts as up when it serves `/`, as before.
 */
export async function healthy(port: number, seconds = 45, fetcher: typeof fetch = fetch): Promise<boolean> {
  const get = (path: string) => fetcher(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(2000) })
  for (let i = 0; i < seconds; i++) {
    try {
      const res = await get('/api/health')
      if (res.status === 200) return true
      // An older shell has no such route: its sign-in check answers 401 (or 404 without one).
      if ((res.status === 401 || res.status === 404) && (await get('/')).status === 200) return true
    } catch {}
    if (i < seconds - 1) await Bun.sleep(1000)
  }
  return false
}

export const SHIM = `#!/bin/sh
# tamari: runs the shell installed in the nearest org repo (.tamari/tamari.yaml here or above;
# .miso/miso.yaml in a repo from before the rename). Older shells have cli/miso.ts, newer cli/tamari.ts.
d=$PWD
while [ "$d" != / ]; do
  for h in .tamari .miso; do
    if [ -f "$d/$h/tamari.yaml" ] || [ -f "$d/$h/miso.yaml" ]; then
      for f in tamari miso; do
        [ -f "$d/$h/shell/cli/$f.ts" ] && exec bun "$d/$h/shell/cli/$f.ts" "$@"
      done
      echo "tamari: no installed shell in $d/$h/shell (run the install first)" >&2
      exit 1
    fi
  done
  d=$(dirname "$d")
done
echo "tamari: no .tamari/tamari.yaml in $PWD or above" >&2
exit 1
`

/**
 * Puts the `tamari` command in ~/.local/bin unless something else already has that name there, and
 * the old `miso` command next to it (the same script), so what people type still works.
 * Returns the path of the new command when it wrote it.
 */
export function installShim(home = homedir()): string | null {
  const bin = join(home, '.local', 'bin')
  mkdirSync(bin, { recursive: true })
  const miso = join(bin, 'miso')
  // An existing `miso` here is the old shim, which only finds a `.miso/` layout. Replace it, but
  // never a file that is not ours.
  if (!existsSync(miso) || readFileSync(miso, 'utf8').startsWith('#!/bin/sh\n# miso: runs the shell')) writeFileSync(miso, SHIM, { mode: 0o755 })
  const file = join(bin, 'tamari')
  if (existsSync(file)) return null
  writeFileSync(file, SHIM, { mode: 0o755 })
  return file
}
