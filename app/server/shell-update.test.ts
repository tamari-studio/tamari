import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createShellUpdates, DESKTOP_DOWNLOAD, gitNewestTag, macInstall, newer, newestDownload, newestTag } from './shell-update'

function org(runtime: string): { root: string; shell: string } {
  const root = mkdtempSync(join(tmpdir(), 'shell-update-'))
  mkdirSync(join(root, '.tamari', 'shell'), { recursive: true })
  writeFileSync(join(root, '.tamari', 'tamari.yaml'), `name: acme\nport: 13400\nshell: acme/tamari-fork\nversion: v1.1.0\nruntime: ${runtime}\n`)
  return { root, shell: join(root, '.tamari', 'shell') }
}

describe('shell updates', () => {
  test('only a later release counts as newer', () => {
    expect(newer('v1.2.0', 'v1.1.1')).toBe(true)
    expect(newer('v1.10.0', 'v1.9.9')).toBe(true)
    expect(newer('v1.1.1', 'v1.1.1')).toBe(false)
    expect(newer('v1.1.0', 'v1.1.1')).toBe(false)
    // A build that isn't a release has nothing to compare.
    expect(newer('v1.2.0', null)).toBe(false)
    expect(newer('v1.2.0', 'abc1234')).toBe(false)
    expect(newer(null, 'v1.1.1')).toBe(false)
  })

  test('a Mac install is a shell in <org>/.tamari/shell with runtime local', () => {
    const local = org('local')
    const vercel = org('vercel')
    try {
      expect(macInstall(local.shell)).toEqual({ root: local.root, shell: 'acme/tamari-fork', name: 'acme' })
      expect(macInstall(vercel.shell)).toBeNull()
      expect(macInstall(local.root)).toBeNull()
      expect(macInstall(join(local.root, 'elsewhere', 'shell'))).toBeNull()
      expect(macInstall(undefined)).toBeNull()
    } finally {
      rmSync(local.root, { recursive: true, force: true })
      rmSync(vercel.root, { recursive: true, force: true })
    }
  })

  test('the newest tag skips anything that is not vX.Y.Z, and a failure is null', async () => {
    const answer = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 403 })) as unknown as typeof fetch
    expect(await newestTag('a/b', answer([{ name: 'v1.10.0' }, { name: 'v1.9.0' }, { name: 'v2.0.0-rc1' }, { name: 'backup' }]))).toBe('v1.10.0')
    expect(await newestTag('a/b', answer({ message: 'rate limited' }, false))).toBeNull()
    expect(await newestTag('not a repo', answer([]))).toBeNull()
  })

  test('a Mac install reads the tags with git, as `tamari update` does, from a local repo too', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'shell-repo-'))
    try {
      const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: repo })
      git('init', '-q')
      git('commit', '-q', '--allow-empty', '-m', 'one')
      for (const tag of ['v1.9.0', 'v1.10.0', 'v2.0.0-rc1']) git('tag', tag)
      expect(await gitNewestTag(repo)).toBe('v1.10.0')
      expect(await gitNewestTag(join(repo, 'missing'))).toBeNull()
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  test('the status asks the install’s own shell repo once, and a dev build never asks', async () => {
    const local = org('local')
    try {
      const asked: string[] = []
      const updates = createShellUpdates({ current: 'v1.1.0', shellRoot: local.shell, newest: async repo => (asked.push(repo), 'v1.2.0'), run: async () => true })
      expect(await updates.status()).toEqual({ current: 'v1.1.0', latest: 'v1.2.0', available: true, canRun: true, running: false, failed: false, download: null })
      await updates.status()
      expect(asked).toEqual(['acme/tamari-fork'])

      const dev = createShellUpdates({ current: null, newest: async () => (asked.push('dev'), 'v1.2.0') })
      expect((await dev.status()).available).toBe(false)
      expect(asked).not.toContain('dev')
    } finally {
      rmSync(local.root, { recursive: true, force: true })
    }
  })

  test('Tamari Desktop counts only a release with a DMG, never runs `tamari update`, and opens the download page', async () => {
    const answer = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 404 })) as unknown as typeof fetch
    expect(await newestDownload('a/b', answer({ tag_name: 'v1.3.0', assets: [{ name: 'Tamari_1.3.0_aarch64.dmg' }] }))).toBe('v1.3.0')
    expect(await newestDownload('a/b', answer({ tag_name: 'v1.3.0', assets: [] }))).toBeNull()
    expect(await newestDownload('a/b', answer({ message: 'Not Found' }, false))).toBeNull()

    // Also in a folder that is a Mac install's shell: the app's own shell is never updated in place.
    const local = org('local')
    try {
      const opened: string[] = []
      let runs = 0
      const desktop = createShellUpdates({ current: 'v1.2.1', shellRoot: local.shell, desktop: true, newest: async () => 'v1.3.0', run: async () => (runs++, true), open: url => opened.push(url) })
      expect(await desktop.status()).toMatchObject({ available: true, canRun: false, download: DESKTOP_DOWNLOAD })
      expect(await desktop.start()).toBe(true)
      expect(opened).toEqual(['https://github.com/tamari-studio/tamari/releases/latest'])
      expect(runs).toBe(0)

      const upToDate = createShellUpdates({ current: 'v1.3.0', desktop: true, newest: async () => 'v1.3.0', open: url => opened.push(url) })
      expect(await upToDate.start()).toBe(false)
      expect(opened).toHaveLength(1)
    } finally {
      rmSync(local.root, { recursive: true, force: true })
    }
  })

  test('start runs the update once at a time, only on a Mac install, and remembers a failure', async () => {
    const local = org('local')
    try {
      let finish!: (ok: boolean) => void
      let runs = 0
      const updates = createShellUpdates({
        current: 'v1.1.0',
        shellRoot: local.shell,
        newest: async () => 'v1.2.0',
        run: () => (runs++, new Promise<boolean>(r => (finish = r)))
      })
      expect(await updates.start()).toBe(true)
      expect(await updates.start()).toBe(false)
      expect((await updates.status()).running).toBe(true)
      finish(false)
      await Bun.sleep(0)
      expect(await updates.status()).toMatchObject({ running: false, failed: true })
      expect(runs).toBe(1)

      // The server that `tamari update` restarted finds the failure on disk; the next run clears it.
      writeFileSync(join(local.shell, '.update-failed'), 'v1.2.0\n')
      const restarted = createShellUpdates({ current: 'v1.1.0', shellRoot: local.shell, newest: async () => 'v1.2.0', run: () => new Promise<boolean>(() => {}) })
      expect((await restarted.status()).failed).toBe(true)
      expect(await restarted.start()).toBe(true)
      expect(await restarted.status()).toMatchObject({ running: true, failed: false })

      const hosted = createShellUpdates({ current: 'v1.1.0', newest: async () => 'v1.2.0', run: async () => true })
      expect(await hosted.status()).toMatchObject({ available: true, canRun: false })
      expect(await hosted.start()).toBe(false)

      const upToDate = createShellUpdates({ current: 'v1.2.0', shellRoot: local.shell, newest: async () => 'v1.2.0', run: async () => true })
      expect(await upToDate.start()).toBe(false)
    } finally {
      rmSync(local.root, { recursive: true, force: true })
    }
  })
})
