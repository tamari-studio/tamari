// "Tamari vX.Y.Z is available": the newest release tag of the shell against the one this build was
// made from, for admins and owners (Sidebar.tsx, UpdateRow). On a Mac install (`tamari install`,
// runtime: local) the app's own server can run `tamari update` for them: it lives in
// <org>/.tamari/shell, so it knows the org. On Vercel or in a container the pin moves in the org
// repo, so the notice only says so.
import { spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { hasConfig, orgHome, parseConfig } from '../../cli/org'
import { gitAuthArgs, repoUrl, sortTags, updateFailedFile } from '../../cli/shell'
import type { ShellUpdate } from '../lib/types'

export const DEFAULT_SHELL = 'tamari-studio/tamari'
const TAGS_TTL_MS = 6 * 60 * 60 * 1000

/** The org a Mac install's shell belongs to: the shell runs from <org>/.tamari/shell (or .miso/shell). */
export function macInstall(shellRoot: string | undefined): { root: string; shell: string; name: string } | null {
  if (!shellRoot || basename(shellRoot) !== 'shell') return null
  const home = dirname(shellRoot)
  const root = dirname(home)
  if (!hasConfig(root) || join(root, orgHome(root).dir) !== home) return null
  try {
    const config = parseConfig(readFileSync(join(root, orgHome(root).config), 'utf8'))
    return config.runtime === 'local' ? { root, shell: config.shell, name: config.name } : null
  } catch {
    return null
  }
}

/** True when `latest` is a later vX.Y.Z than `current`. */
export function newer(latest: string | null, current: string | null): boolean {
  if (!latest || !current || !/^v\d+\.\d+\.\d+$/.test(current)) return false
  const sorted = sortTags([current, latest])
  return sorted.length === 2 && sorted[1] === latest && latest !== current
}

/** The newest release tag of a public GitHub repo, or null when GitHub can't be asked. */
export async function newestTag(repo: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null
  try {
    const res = await fetcher(`https://api.github.com/repos/${repo}/tags?per_page=100`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'tamari-shell' },
      signal: AbortSignal.timeout(5000)
    })
    if (!res.ok) return null
    const tags = (await res.json()) as { name?: unknown }[]
    return sortTags(tags.map(t => (typeof t.name === 'string' ? t.name : ''))).at(-1) ?? null
  } catch {
    return null
  }
}

/**
 * The newest release tag the way `tamari update` sees it (git ls-remote, with TAMARI_SHELL_TOKEN
 * when set), for a Mac install: a private or local shell repo works too. Null when git can't reach it.
 */
export async function gitNewestTag(repo: string): Promise<string | null> {
  try {
    const git = Bun.spawn(['git', ...gitAuthArgs(), 'ls-remote', '--tags', '--refs', repoUrl(repo)], {
      stdout: 'pipe',
      stderr: 'ignore',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    })
    const timer = setTimeout(() => git.kill(), 15_000)
    const out = await new Response(git.stdout).text()
    clearTimeout(timer)
    if ((await git.exited) !== 0) return null
    return sortTags(out.split('\n').map(line => line.split('refs/tags/')[1] ?? '').filter(Boolean)).at(-1) ?? null
  } catch {
    return null
  }
}

export function createShellUpdates(options: { current: string | null; shellRoot?: string; newest?: (repo: string) => Promise<string | null>; run?: (install: NonNullable<ReturnType<typeof macInstall>>, shellRoot: string) => Promise<boolean> }) {
  const install = macInstall(options.shellRoot)
  const repo = install?.shell ?? DEFAULT_SHELL
  const newest = options.newest ?? (install ? gitNewestTag : (r: string) => newestTag(r))
  let cached: { at: number; tag: Promise<string | null> } | null = null
  let running = false
  let failed = false
  // `tamari update` restarts this server when it puts the old shell back, so the failure is on disk too.
  const marker = install && options.shellRoot ? updateFailedFile(options.shellRoot) : null

  const latest = () => {
    if (!cached || Date.now() - cached.at >= TAGS_TTL_MS) cached = { at: Date.now(), tag: newest(repo) }
    return cached.tag
  }

  return {
    async status(): Promise<ShellUpdate> {
      // A build that isn't a release (a dev checkout) has nothing to compare, so GitHub isn't asked.
      const tag = options.current ? await latest() : null
      const available = newer(tag, options.current)
      return { current: options.current, latest: tag, available, canRun: !!install, running, failed: failed || (!!marker && existsSync(marker)) }
    },
    /** Starts `tamari update`; false when this server can't, or nothing is newer, or it already runs. */
    async start(): Promise<boolean> {
      if (!install || !options.shellRoot || running || !newer(await latest(), options.current)) return false
      running = true
      failed = false
      if (marker) rmSync(marker, { force: true })
      const run = options.run ?? runUpdate
      void run(install, options.shellRoot).then(ok => {
        running = false
        failed = !ok
      })
      return true
    }
  }
}

/**
 * Runs `tamari update --yes` for the org, in a session of its own: it restarts this server's
 * LaunchAgent on the way, and must outlive it. Its output goes to the service's log.
 * Resolves with whether it succeeded, if this server is still there to hear it.
 */
function runUpdate(install: NonNullable<ReturnType<typeof macInstall>>, shellRoot: string): Promise<boolean> {
  // shortcut: the service's log by its current name (tamari-<name>.log), not the old miso- one; fine for installs since the rename.
  const logPath = join(process.env.HOME ?? '', 'Library', 'Logs', `tamari-${install.name}.log`)
  const out = existsSync(dirname(logPath)) ? openSync(logPath, 'a') : 'ignore'
  const child = spawn(process.execPath, [join(shellRoot, 'cli', 'tamari.ts'), 'update', '--yes'], {
    cwd: install.root,
    detached: true,
    stdio: ['ignore', out, out]
  })
  child.unref()
  return new Promise(resolve => {
    child.on('error', () => resolve(false))
    child.on('exit', code => resolve(code === 0))
  })
}
