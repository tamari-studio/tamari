// The old names the CLI still accepts: an org repo with `.miso/miso.yaml`, the `miso` command, the
// `com.miso.<name>` LaunchAgent, MISO_SHELL_TOKEN and the `miso-deploy.yml` workflow.
import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDesignRules, configText, DESIGN_HEADING, findOrgRoot, hasConfig, loadOrg, orgHome, writeVersion } from './org'
import { dirs, gitAuthArgs, installShim, label, logFile, plist, SHIM } from './shell'
import { findTarget } from './template'
import { LEGACY_WORKFLOW, WORKFLOW, writeWorkflow } from './vercel'

const made: string[] = []
const tmp = (prefix = 'legacy-cli-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const config = (version = 'v0.1.0') => configText({ name: 'acme', title: 'Acme', shell: 'tamari-studio/tamari', version, port: 13400, supabase: '', runtime: 'local' })
const org = (dir: '.tamari' | '.miso', file: string, version?: string) => {
  const root = tmp()
  mkdirSync(join(root, dir), { recursive: true })
  writeFileSync(join(root, dir, file), config(version))
  return root
}

describe('an org repo with the old layout', () => {
  test('.miso/miso.yaml is found, loaded and kept up to date where it is', () => {
    const root = org('.miso', 'miso.yaml')
    expect(orgHome(root)).toEqual({ dir: '.miso', config: join('.miso', 'miso.yaml') })
    expect(hasConfig(root)).toBe(true)
    mkdirSync(join(root, 'deep', 'er'), { recursive: true })
    expect(findOrgRoot(join(root, 'deep', 'er'))).toBe(root)
    expect(loadOrg(root).config).toMatchObject({ name: 'acme', version: 'v0.1.0' })
    writeVersion(root, 'v0.2.0')
    expect(readFileSync(join(root, '.miso', 'miso.yaml'), 'utf8')).toContain('version: v0.2.0')
    expect(existsSync(join(root, '.tamari'))).toBe(false)
  })

  test('the installed shell, the spaces and the deploy folder are inside .miso/', () => {
    const root = org('.miso', 'miso.yaml')
    const d = dirs(root)
    expect(d.shell).toBe(join(root, '.miso', 'shell'))
    expect(d.spaces).toBe(join(root, '.miso', 'spaces'))
    expect(d.vercel).toBe(join(root, '.miso', 'vercel'))
  })

  test('`tamari template add` finds the spaces folder in .miso/spaces', () => {
    const root = org('.miso', 'miso.yaml')
    mkdirSync(join(root, '.miso', 'spaces'), { recursive: true })
    writeFileSync(join(root, '.miso', 'spaces', 'spaces.json'), JSON.stringify({ spaces: [] }))
    expect(findTarget(root)).toMatchObject({ kind: 'org', spacesDir: join(root, '.miso', 'spaces') })
  })

  test('the design section is not added again under its old heading, and names .miso/ in an old repo', () => {
    const old = org('.miso', 'miso.yaml')
    writeFileSync(join(old, 'AGENTS.md'), '# Agents\n\n## Designing miso spaces\n\nold text\n')
    expect(addDesignRules(old)).toBe(false)
    const legacy = org('.miso', 'miso.yaml')
    expect(addDesignRules(legacy)).toBe(true)
    const text = readFileSync(join(legacy, 'AGENTS.md'), 'utf8')
    expect(text).toContain(DESIGN_HEADING)
    expect(text).toContain('`.miso/shell/docs/space-design.md`')
    expect(text).toContain('`.miso/miso.yaml`')
  })
})

describe('an org repo with the new layout', () => {
  test('.tamari/tamari.yaml is found, and .tamari/ wins when both folders exist', () => {
    const root = org('.tamari', 'tamari.yaml', 'v1.0.0')
    expect(orgHome(root)).toEqual({ dir: '.tamari', config: join('.tamari', 'tamari.yaml') })
    expect(dirs(root).shell).toBe(join(root, '.tamari', 'shell'))
    mkdirSync(join(root, '.miso'), { recursive: true })
    writeFileSync(join(root, '.miso', 'miso.yaml'), config('v0.0.1'))
    expect(loadOrg(root).config.version).toBe('v1.0.0')
  })

  test('either file name works inside either folder, and an empty repo gets the new layout', () => {
    expect(orgHome(org('.tamari', 'miso.yaml')).config).toBe(join('.tamari', 'miso.yaml'))
    expect(orgHome(org('.miso', 'tamari.yaml')).config).toBe(join('.miso', 'tamari.yaml'))
    const empty = tmp()
    expect(hasConfig(empty)).toBe(false)
    expect(orgHome(empty)).toEqual({ dir: '.tamari', config: join('.tamari', 'tamari.yaml') })
    expect(() => loadOrg(empty)).toThrow('tamari init')
  })

  test('a fresh repo gets the section under the new heading with .tamari/ paths', () => {
    const root = org('.tamari', 'tamari.yaml')
    expect(addDesignRules(root)).toBe(true)
    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8')
    expect(text).toContain('## Designing Tamari spaces')
    expect(text).toContain('`.tamari/shell/docs/space-design.md`')
  })
})

describe('the service and the command', () => {
  const parsed = () => loadOrg(org('.tamari', 'tamari.yaml')).config

  test('a new install is com.tamari.<name>; a LaunchAgent that is already installed as com.miso.<name> keeps its label and log', () => {
    const home = tmp('legacy-home-')
    const c = parsed()
    expect(label(c, home)).toBe('com.tamari.acme')
    expect(logFile(c, home)).toBe(join(home, 'Library', 'Logs', 'tamari-acme.log'))
    mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true })
    writeFileSync(join(home, 'Library', 'LaunchAgents', 'com.miso.acme.plist'), '')
    expect(label(c, home)).toBe('com.miso.acme')
    expect(logFile(c, home)).toBe(join(home, 'Library', 'Logs', 'miso-acme.log'))
    // Once the new one is there too, it is the one in use.
    writeFileSync(join(home, 'Library', 'LaunchAgents', 'com.tamari.acme.plist'), '')
    expect(label(c, home)).toBe('com.tamari.acme')
    expect(plist(c, '/org', '/bin/bun')).toContain('com.')
  })

  test('the shell token: TAMARI_SHELL_TOKEN, and the old MISO_SHELL_TOKEN still works', () => {
    const before = { t: process.env.TAMARI_SHELL_TOKEN, m: process.env.MISO_SHELL_TOKEN }
    try {
      delete process.env.TAMARI_SHELL_TOKEN
      process.env.MISO_SHELL_TOKEN = 'old'
      expect(gitAuthArgs()[1]).toContain(Buffer.from('x-access-token:old').toString('base64'))
      process.env.TAMARI_SHELL_TOKEN = 'new'
      expect(gitAuthArgs()[1]).toContain(Buffer.from('x-access-token:new').toString('base64'))
      delete process.env.TAMARI_SHELL_TOKEN
      delete process.env.MISO_SHELL_TOKEN
      expect(gitAuthArgs()).toEqual([])
    } finally {
      if (before.t === undefined) delete process.env.TAMARI_SHELL_TOKEN
      else process.env.TAMARI_SHELL_TOKEN = before.t
      if (before.m === undefined) delete process.env.MISO_SHELL_TOKEN
      else process.env.MISO_SHELL_TOKEN = before.m
    }
  })

  // Runs the shim in `cwd` with a stand-in `bun` that prints what it was asked to run.
  function runShim(cwd: string): { code: number; out: string; err: string } {
    const bin = tmp('legacy-bin-')
    writeFileSync(join(bin, 'bun'), '#!/bin/sh\necho "bun $@"\n')
    chmodSync(join(bin, 'bun'), 0o755)
    const shim = join(bin, 'tamari')
    writeFileSync(shim, SHIM)
    chmodSync(shim, 0o755)
    const r = Bun.spawnSync(['/bin/sh', shim, 'status'], { cwd, env: { PATH: `${bin}:/usr/bin:/bin` }, stdout: 'pipe', stderr: 'pipe' })
    return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }
  }

  test('the command finds an org repo in either layout and runs the CLI file that shell has', () => {
    const fileIn = (root: string, dir: string, name: string) => {
      mkdirSync(join(root, dir, 'shell', 'cli'), { recursive: true })
      writeFileSync(join(root, dir, 'shell', 'cli', name), '')
    }
    const oldRepo = org('.miso', 'miso.yaml')
    fileIn(oldRepo, '.miso', 'miso.ts')
    expect(runShim(oldRepo)).toMatchObject({ code: 0, out: expect.stringMatching(/\/\.miso\/shell\/cli\/miso\.ts status$/) })
    // An old repo whose shell has been updated has both files; the new one is used.
    fileIn(oldRepo, '.miso', 'tamari.ts')
    expect(runShim(oldRepo).out).toMatch(/\/\.miso\/shell\/cli\/tamari\.ts status$/)
    const newRepo = org('.tamari', 'tamari.yaml')
    fileIn(newRepo, '.tamari', 'tamari.ts')
    expect(runShim(newRepo).out).toMatch(/\/\.tamari\/shell\/cli\/tamari\.ts status$/)
    // Not installed yet: it says so rather than running nothing.
    const bare = org('.tamari', 'tamari.yaml')
    expect(runShim(bare)).toMatchObject({ code: 1, err: expect.stringContaining('no installed shell') })
    expect(runShim(tmp())).toMatchObject({ code: 1, err: expect.stringContaining('no .tamari/tamari.yaml') })
  })

  test('installing the command writes `tamari`, and replaces the old miso shim but not a file that is not ours', () => {
    const home = tmp('legacy-home-')
    const bin = join(home, '.local', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'miso'), '#!/bin/sh\n# miso: runs the shell installed in the nearest org repo (.miso/miso.yaml here or above).\nexit 1\n')
    expect(installShim(home)).toBe(join(bin, 'tamari'))
    expect(readFileSync(join(bin, 'tamari'), 'utf8')).toBe(SHIM)
    expect(readFileSync(join(bin, 'miso'), 'utf8')).toBe(SHIM)
    expect(installShim(home)).toBeNull()

    const other = tmp('legacy-home-')
    mkdirSync(join(other, '.local', 'bin'), { recursive: true })
    writeFileSync(join(other, '.local', 'bin', 'miso'), '#!/bin/sh\necho mine\n')
    installShim(other)
    expect(readFileSync(join(other, '.local', 'bin', 'miso'), 'utf8')).toBe('#!/bin/sh\necho mine\n')
  })

  test('cli/miso.ts still runs the same CLI, for a deploy workflow that calls it', () => {
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, 'miso.ts'), 'help'], { stdout: 'pipe', stderr: 'pipe' })
    expect(r.exitCode).toBe(0)
    expect(r.stdout.toString()).toContain('usage: tamari init')
  })
})

describe('the deploy workflow', () => {
  test('is written as tamari-deploy.yml, and not again where the old miso-deploy.yml is already', () => {
    expect(WORKFLOW).toBe(join('.github', 'workflows', 'tamari-deploy.yml'))
    const fresh = tmp()
    expect(writeWorkflow(fresh)).toBe(true)
    const text = readFileSync(join(fresh, WORKFLOW), 'utf8')
    expect(text).toContain('.tamari/tamari.yaml')
    expect(text).toContain('TAMARI_SHELL_TOKEN')
    expect(text).toContain('cli/tamari.ts')
    expect(text.toLowerCase()).not.toContain('miso')

    const old = tmp()
    mkdirSync(join(old, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(old, LEGACY_WORKFLOW), 'name: old')
    expect(writeWorkflow(old)).toBe(false)
    expect(existsSync(join(old, WORKFLOW))).toBe(false)
  })
})
