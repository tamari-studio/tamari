import { describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configText, parseConfig, withVersion } from './org'
import { cloneShell, gitAuthArgs } from './shell'
import { APP_HEADER_SOURCE, applyHosting, copyPackages, copySpaces, prepareVercel, PUBLIC_HEADER_SOURCE, sourcePattern, WORKFLOW, WORKFLOW_TEMPLATE, writeVercelCrons, writeWorkflow } from './vercel'

describe('runtime', () => {
  const base = { name: 'acme', title: 'Acme', shell: 'tamari-studio/tamari', version: 'v0.2.0', port: 13410, supabase: '' }

  test('runtime defaults to local, so an existing tamari.yaml does not change', () => {
    const text = configText({ ...base, runtime: 'local' })
    expect(text).not.toContain('runtime')
    expect(parseConfig(text).runtime).toBe('local')
  })

  test('vercel is written, read back and kept when the pin moves', () => {
    const text = configText({ ...base, runtime: 'vercel' })
    expect(text).toContain('runtime: vercel')
    expect(parseConfig(text).runtime).toBe('vercel')
    const next = withVersion(text, 'v0.3.0')
    expect(parseConfig(next)).toEqual({ ...base, version: 'v0.3.0', runtime: 'vercel' })
  })

  test('any other runtime is refused', () => {
    expect(() => parseConfig(configText({ ...base, runtime: 'local' }) + 'runtime: fly\n')).toThrow('runtime')
  })
})

describe('private shell repo', () => {
  test('no token, no auth arguments', () => {
    expect(gitAuthArgs(undefined)).toEqual([])
    expect(gitAuthArgs('')).toEqual([])
  })

  test('a token becomes a basic-auth header for github.com only', () => {
    const [flag, value] = gitAuthArgs('tok_123')
    expect(flag).toBe('-c')
    expect(value).toBe(`http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from('x-access-token:tok_123').toString('base64')}`)
    expect(value).not.toContain('tok_123')
  })

  test('a failed clone never prints the token', () => {
    const saved = process.env.TAMARI_SHELL_TOKEN
    try {
      process.env.TAMARI_SHELL_TOKEN = 'tok_secret_456'
      let message = ''
      try {
        cloneShell(join(tmpdir(), 'tamari-no-such-repo'), 'v9.9.9', join(mkdtempSync(join(tmpdir(), 'tamari-dest-')), 'x'))
      } catch (err) {
        message = String(err)
      }
      expect(message).toContain('failed')
      expect(message).not.toContain('tok_secret_456')
      expect(message).not.toContain(Buffer.from('x-access-token:tok_secret_456').toString('base64'))
    } finally {
      if (saved === undefined) delete process.env.TAMARI_SHELL_TOKEN
      else process.env.TAMARI_SHELL_TOKEN = saved
    }
  })
})

describe('vercel runtime', () => {
  const git = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
    if (!r.success) throw new Error(r.stderr.toString())
  }

  /** A shell repo with one release tag, and an org repo that pins it and holds one space. */
  function fixture(opts: { vercelJson?: boolean } = {}) {
    const shell = mkdtempSync(join(tmpdir(), 'tamari-shell-'))
    git(shell, 'init', '-q')
    mkdirSync(join(shell, 'workspaces', 'starter'), { recursive: true })
    writeFileSync(join(shell, 'workspaces', 'starter', 'a.txt'), 'the shell starter space')
    writeFileSync(join(shell, 'spaces.json'), '{"spaces":[{"id":"starter","folder":"starter"}]}')
    if (opts.vercelJson !== false) writeFileSync(join(shell, 'vercel.json'), '{}')
    git(shell, 'add', '-A')
    git(shell, 'commit', '-q', '-m', 'shell')
    git(shell, 'tag', 'v1.0.0')

    const root = mkdtempSync(join(tmpdir(), 'tamari-org-'))
    mkdirSync(join(root, '.tamari', 'spaces', 'sales', '.tamari', 'node_modules'), { recursive: true })
    writeFileSync(join(root, '.tamari', 'spaces', 'spaces.json'), '{"spaces":[{"id":"sales","folder":"sales"}]}')
    writeFileSync(join(root, '.tamari', 'spaces', 'sales', '.tamari', 'view.tsx'), 'the org space')
    writeFileSync(join(root, '.tamari', 'spaces', 'sales', '.tamari', 'node_modules', 'big.js'), 'installed on a Mac')
    writeFileSync(join(root, '.tamari', 'spaces', 'sales', '.env'), 'SECRET=1')
    const config = { name: 'acme', title: 'Acme', shell, version: 'v1.0.0', port: 13410, supabase: '', runtime: 'vercel' as const }
    writeFileSync(join(root, '.tamari', 'tamari.yaml'), configText(config))
    return { shell, root, org: { root, config } }
  }

  test('a second prepare keeps the crons of the last build', () => {
    const { org } = fixture()
    const dir = prepareVercel(org, { build: false }, () => {})
    mkdirSync(join(dir, 'api', '_generated'), { recursive: true })
    const job = { folder: 'sales', spaceId: 'sales', moduleKey: 'lib/tick', schedule: '0 7 * * *', path: '/api/cron/sales/lib/tick' }
    writeFileSync(join(dir, 'api', '_generated', 'functions.json'), JSON.stringify({ public: [], cron: [job] }))
    for (let i = 0; i < 2; i++) {
      const lines: string[] = []
      prepareVercel(org, { build: false }, l => lines.push(l))
      expect(lines.join('\n')).toContain('cron functions: /api/cron/sales/lib/tick (0 7 * * *)')
      expect(JSON.parse(readFileSync(join(dir, 'vercel.json'), 'utf8')).crons).toEqual([{ path: job.path, schedule: job.schedule }])
    }
  })

  test('prepare clones the pinned tag and swaps in the org spaces as real files', () => {
    const { root, org } = fixture()
    const lines: string[] = []
    const dir = prepareVercel(org, { build: false }, l => lines.push(l))
    expect(dir).toBe(join(root, '.tamari', 'vercel'))
    expect(lines.join('\n')).toContain('cloning')
    expect(readFileSync(join(dir, 'spaces.json'), 'utf8')).toContain('"sales"')
    expect(lstatSync(join(dir, 'workspaces')).isSymbolicLink()).toBe(false)
    expect(lstatSync(join(dir, 'spaces.json')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(dir, 'workspaces', 'sales', '.tamari', 'view.tsx'), 'utf8')).toBe('the org space')
    // The shell's own starter space and the Mac-local files stay behind.
    expect(existsSync(join(dir, 'workspaces', 'starter'))).toBe(false)
    expect(existsSync(join(dir, 'workspaces', 'sales', '.tamari', 'node_modules'))).toBe(false)
    expect(existsSync(join(dir, 'workspaces', 'sales', '.env'))).toBe(false)
  })

  test('a second run reuses the clone of the pinned tag', () => {
    const { org } = fixture()
    prepareVercel(org, { build: false }, () => {})
    const lines: string[] = []
    prepareVercel(org, { build: false }, l => lines.push(l))
    expect(lines.join('\n')).toContain('using the clone of v1.0.0')
  })

  test('it follows links in the spaces, so a space that links a shared folder carries it', () => {
    const { root, org } = fixture()
    const shared = join(root, 'shared')
    mkdirSync(shared)
    writeFileSync(join(shared, 'lib.ts'), 'shared code')
    symlinkSync(shared, join(root, '.tamari', 'spaces', 'sales', 'shared'))
    const dir = prepareVercel(org, { build: false }, () => {})
    expect(lstatSync(join(dir, 'workspaces', 'sales', 'shared')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(dir, 'workspaces', 'sales', 'shared', 'lib.ts'), 'utf8')).toBe('shared code')
  })

  test('a link that leads outside the org repo stops prepare; a link to a .env is skipped', () => {
    const outside = mkdtempSync(join(tmpdir(), 'tamari-outside-'))
    writeFileSync(join(outside, 'secret.txt'), 'RUNNER_SECRET')
    for (const target of [join(outside, 'secret.txt'), outside]) {
      const { root, org } = fixture()
      symlinkSync(target, join(root, '.tamari', 'spaces', 'sales', '.tamari', 'x.json'))
      expect(() => prepareVercel(org, { build: false }, () => {})).toThrow('outside the org repo')
    }
    // The spaces folder itself linked out of the repo.
    const { root, org } = fixture()
    const moved = mkdtempSync(join(tmpdir(), 'tamari-moved-'))
    Bun.spawnSync(['mv', join(root, '.tamari', 'spaces'), join(moved, 'spaces')])
    symlinkSync(join(moved, 'spaces'), join(root, '.tamari', 'spaces'))
    expect(() => prepareVercel(org, { build: false }, () => {})).toThrow('outside the org repo')
    // A link inside the repo to its .env is followed to a skipped name, so it is left out.
    const inside = fixture()
    writeFileSync(join(inside.root, '.env'), 'SECRET=1')
    symlinkSync('../../../../.env', join(inside.root, '.tamari', 'spaces', 'sales', '.tamari', 'x.json'))
    const dir = prepareVercel(inside.org, { build: false }, () => {})
    expect(existsSync(join(dir, 'workspaces', 'sales', '.tamari', 'x.json'))).toBe(false)
    expect(existsSync(join(dir, 'workspaces', 'sales', '.tamari', 'view.tsx'))).toBe(true)
  })

  test('it refuses an unpinned twin, a shell without a vercel.json, and spaces without spaces.json', () => {
    const { org } = fixture()
    expect(() => prepareVercel({ ...org, config: { ...org.config, version: 'none' } }, { build: false }, () => {})).toThrow('Pin a shell release')
    expect(() => prepareVercel(fixture({ vercelJson: false }).org, { build: false }, () => {})).toThrow('no vercel.json')
    const dest = mkdtempSync(join(tmpdir(), 'tamari-dest-'))
    const empty = mkdtempSync(join(tmpdir(), 'tamari-empty-'))
    expect(() => copySpaces(empty, dest, empty)).toThrow('spaces.json')
  })

  test('the deploy workflow is written once and never overwritten', () => {
    const root = mkdtempSync(join(tmpdir(), 'tamari-flow-'))
    expect(writeWorkflow(root)).toBe(true)
    const file = join(root, WORKFLOW)
    expect(writeWorkflow(root)).toBe(false)
    writeFileSync(file, 'edited by the org')
    expect(writeWorkflow(root)).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('edited by the org')
  })

  test('the workflow template is valid YAML that names the secrets and the prepare step', () => {
    const root = mkdtempSync(join(tmpdir(), 'tamari-flow-'))
    writeWorkflow(root)
    const text = readFileSync(join(root, WORKFLOW), 'utf8')
    const flow = Bun.YAML.parse(text) as { name: string; jobs: { deploy: { steps: { name?: string; run?: string }[] } } }
    expect(flow.name).toBe('Deploy')
    const runs = flow.jobs.deploy.steps.map(s => s.run ?? '').join('\n')
    expect(runs).toContain('tamari.ts vercel prepare --build')
    for (const secret of ['TAMARI_SHELL_TOKEN', 'VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID']) expect(text).toContain(`secrets.${secret}`)
    // Production only gets its address after the new build has answered a request.
    expect(text).toContain('--skip-domain')
    expect(text).toContain(' promote ')
  })
})

describe('cron functions', () => {
  test('the build\'s cron jobs go into the deployed vercel.json, and nothing else changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vercel-crons-'))
    const shell = { framework: null, functions: { 'api/server.ts': { maxDuration: 60 } } }
    writeFileSync(join(dir, 'vercel.json'), JSON.stringify(shell))
    // A shell release older than cron functions: nothing to write.
    expect(writeVercelCrons(dir)).toEqual([])
    mkdirSync(join(dir, 'api', '_generated'), { recursive: true })
    const job = { folder: 'mail', spaceId: 'sp', moduleKey: 'lib/tick', schedule: '*/10 * * * *', path: '/api/cron/mail/lib/tick' }
    writeFileSync(join(dir, 'api', '_generated', 'functions.json'), JSON.stringify({ public: [], cron: [job] }))
    const lines = writeVercelCrons(dir)
    expect(lines[0]).toBe('cron functions: /api/cron/mail/lib/tick (*/10 * * * *)')
    expect(lines[1]).toContain('Hobby')
    expect(JSON.parse(readFileSync(join(dir, 'vercel.json'), 'utf8'))).toEqual({ ...shell, crons: [{ path: job.path, schedule: job.schedule }] })
  })
})

describe('org packages', () => {
  test('prepare copies .tamari/packages into org-packages by name, real files, no node_modules or .env, shell-owned left out', () => {
    const shell = mkdtempSync(join(tmpdir(), 'tamari-shell-'))
    const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: shell })
    git('init', '-q')
    writeFileSync(join(shell, 'vercel.json'), '{}')
    git('add', '-A')
    git('commit', '-q', '-m', 'shell')
    git('tag', 'v1.0.0')
    const root = mkdtempSync(join(tmpdir(), 'tamari-org-'))
    const spaces = join(root, '.tamari', 'spaces')
    mkdirSync(spaces, { recursive: true })
    writeFileSync(join(spaces, 'spaces.json'), '{"spaces":[]}')
    // Kept outside .miso and linked in, the way an org repo with its own packages/ folder would.
    const packages = join(root, 'packages')
    mkdirSync(packages)
    const pkg = (dir: string, name: string) => {
      mkdirSync(join(packages, dir, 'node_modules', 'dep'), { recursive: true })
      writeFileSync(join(packages, dir, 'package.json'), JSON.stringify({ name }))
      writeFileSync(join(packages, dir, 'index.ts'), `export const name = '${name}'`)
      writeFileSync(join(packages, dir, '.env'), 'SECRET=1')
      writeFileSync(join(packages, dir, 'node_modules', 'dep', 'x.js'), '')
    }
    pkg('campaign-core', '@acme/campaign-core')
    pkg(join('@miso', 'dto-core'), '@miso/dto-core')
    pkg('store', '@miso/store')
    symlinkSync(packages, join(root, '.tamari', 'packages'))
    const config = { name: 'acme', title: 'Acme', shell, version: 'v1.0.0', port: 13410, supabase: '', runtime: 'vercel' as const }
    const lines: string[] = []
    const dir = prepareVercel({ root, config }, { build: false }, l => lines.push(l))
    const out = join(dir, 'org-packages')
    expect(readFileSync(join(out, '@acme', 'campaign-core', 'index.ts'), 'utf8')).toContain('@acme/campaign-core')
    expect(lstatSync(join(out, '@acme', 'campaign-core')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(out, '@miso', 'dto-core', 'index.ts'))).toBe(true)
    expect(existsSync(join(out, '@miso', 'store'))).toBe(false)
    expect(existsSync(join(out, '@acme', 'campaign-core', 'node_modules'))).toBe(false)
    expect(existsSync(join(out, '@acme', 'campaign-core', '.env'))).toBe(false)
    expect(lines.join('\n')).toContain('packages: @miso/dto-core, @acme/campaign-core copied')
    expect(lines.join('\n')).toContain("@miso/store is one of the shell's own packages")
    // A package removed from the org is gone on the next run.
    rmSync(join(packages, 'campaign-core'), { recursive: true })
    prepareVercel({ root, config }, { build: false }, () => {})
    expect(existsSync(join(out, '@acme', 'campaign-core'))).toBe(false)
  })

  test('copyPackages with no .tamari/packages copies nothing', () => {
    const shell = mkdtempSync(join(tmpdir(), 'tamari-shell-'))
    expect(copyPackages(join(shell, 'none'), shell, shell)).toEqual({ copied: [], shellOwned: [] })
  })
})

describe('hosting overrides', () => {
  const yaml = (hosting: string) => `name: acme\nversion: v1.0.0\nport: 13410\nruntime: vercel\n${hosting}`

  test('a tamari.yaml without hosting still parses, with no hosting', () => {
    const config = parseConfig(yaml(''))
    expect(config.hosting).toBeUndefined()
    expect('hosting' in config).toBe(false)
  })

  test('region and frameSrc are read', () => {
    const config = parseConfig(yaml('hosting:\n  region: fra1\n  frameSrc: [https://docs.example.com, https://*.example.org/embed]\n'))
    expect(config.hosting).toEqual({ region: 'fra1', frameSrc: ['https://docs.example.com', 'https://*.example.org/embed'] })
  })

  test('hosting is refused for a runtime other than vercel', () => {
    for (const runtime of ['local', 'docker']) {
      expect(() => parseConfig(`name: acme\nversion: v1.0.0\nport: 13410\nruntime: ${runtime}\nhosting:\n  region: fra1\n`)).toThrow('runtime: vercel')
    }
    expect(() => parseConfig('name: acme\nversion: v1.0.0\nport: 13410\nhosting:\n  region: fra1\n')).toThrow('runtime: vercel')
  })

  test('rewrites are read', () => {
    const config = parseConfig(yaml('hosting:\n  rewrites:\n    - { source: /api/t/o/:token, destination: /api/public/magic-button/open/:token }\n    - { source: /api/unsubscribe/:token, destination: /api/public/magic-button/unsubscribe/:token }\n'))
    expect(config.hosting!.rewrites).toEqual([
      { source: '/api/t/o/:token', destination: '/api/public/magic-button/open/:token' },
      { source: '/api/unsubscribe/:token', destination: '/api/public/magic-button/unsubscribe/:token' }
    ])
  })

  test('a rewrite that is not a plain path to a public function is refused', () => {
    const one = (source: string, destination: string) => `hosting:\n  rewrites:\n    - source: ${JSON.stringify(source)}\n      destination: ${JSON.stringify(destination)}\n`
    const bad: [string, string][] = [
      [one('https://evil.example/x', '/api/public/a/b'), 'source'],
      [one('//evil.example/x', '/api/public/a/b'), 'source'],
      [one('/api/t/../x', '/api/public/a/b'), 'source'],
      [one('/api/t?x=1', '/api/public/a/b'), 'source'],
      [one('/api/(.*)', '/api/public/a/b'), 'source'],
      [one('/api/t o', '/api/public/a/b'), 'source'],
      [one('/api/t/:token', '/api/server'), 'under /api/public/'],
      [one('/api/t/:token', '/api/publicx/a'), 'under /api/public/'],
      [one('/api/t/:token', 'https://evil.example/api/public/a'), 'under /api/public/'],
      [one('/api/t/:token', '/api/public/a/../../config'), 'under /api/public/'],
      [one('/api/t/:token', '/api/public/a?x=:token'), 'under /api/public/'],
      [one('/api/t/:token', '/api/public/a/:other'), "doesn't have"],
      ['hosting:\n  rewrites: []\n', '1 to 20'],
      ['hosting:\n  rewrites:\n    - { source: /a, destination: /api/public/a, permanent: true }\n', 'has no `permanent`'],
      [`hosting:\n  rewrites:\n${Array.from({ length: 21 }, (_, i) => `    - { source: /a${i}, destination: /api/public/a }\n`).join('')}`, '1 to 20']
    ]
    for (const [text, message] of bad) expect(() => parseConfig(yaml(text))).toThrow(message)
  })

  test('applyHosting puts the rewrites first, aimed where the shell sends /api/', () => {
    const json = {
      rewrites: [{ source: '/api/:path*', destination: '/api/server?__tamari_path=:path*' }, { source: '/((?!assets/).*)', destination: '/index.html' }],
      headers: [{ source: '/((?!api/public/).*)', headers: [] }, { source: '/api/public/(.*)', headers: [] }]
    }
    const out = applyHosting(json, { rewrites: [{ source: '/api/t/o/:token', destination: '/api/public/magic-button/open/:token' }] })
    expect(out.rewrites).toEqual([
      { source: '/api/t/o/:token', destination: '/api/server?__tamari_path=public/magic-button/open/:token' },
      ...json.rewrites
    ])
    expect(() => applyHosting({ rewrites: [] }, { rewrites: [{ source: '/a', destination: '/api/public/a' }] })).toThrow('/api/:path*')
  })

  test('anything else is refused', () => {
    const bad: [string, string][] = [
      ['hosting: fra1\n', 'must be a mapping'],
      ['hosting:\n  regions: [fra1]\n', 'has no `regions`'],
      ['hosting:\n  region: mars1\n', 'hosting.region'],
      ['hosting:\n  region: [fra1]\n', 'hosting.region'],
      ['hosting:\n  frameSrc: https://docs.example.com\n', 'hosting.frameSrc'],
      ['hosting:\n  frameSrc: []\n', 'hosting.frameSrc'],
      ['hosting:\n  frameSrc: [http://docs.example.com]\n', 'not an https origin'],
      ["hosting:\n  frameSrc: [\"https://a.example.com; script-src *\"]\n", 'not an https origin'],
      ["hosting:\n  frameSrc: [\"https://a.example.com 'unsafe-inline'\"]\n", 'not an https origin'],
      ['hosting:\n  frameSrc: ["*"]\n', 'not an https origin'],
      ['hosting:\n  frameSrc: [https://localhost]\n', 'not an https origin']
    ]
    for (const [text, message] of bad) expect(() => parseConfig(yaml(text))).toThrow(message)
  })

  const shellJson = {
    regions: ['iad1'],
    headers: [
      { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: 'immutable' }] },
      { source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: "default-src 'self'; frame-ancestors 'none'" }] }
    ]
  }

  test('applyHosting sets regions and adds a frame-src directive, leaving the rest', () => {
    const out = applyHosting(shellJson, { region: 'fra1', frameSrc: ['https://docs.example.com'] })
    expect(out.regions).toEqual(['fra1'])
    expect(out.headers![1]!.headers[0]!.value).toBe("default-src 'self'; frame-ancestors 'none'; frame-src 'self' data: https://docs.example.com")
    expect(out.headers![0]).toEqual(shellJson.headers[0]!)
    expect(shellJson.regions).toEqual(['iad1'])
  })

  test("applyHosting adds to a shell's own frame-src without repeating a source", () => {
    const json = { headers: [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: "frame-src 'self' https://a.example.com" }] }] }
    const out = applyHosting(json, { frameSrc: ['https://a.example.com', 'https://b.example.com'] })
    expect(out.headers![0]!.headers[0]!.value).toBe("frame-src 'self' https://a.example.com https://b.example.com")
  })

  test('applyHosting refuses frameSrc for a vercel.json with no CSP', () => {
    expect(() => applyHosting({ headers: [] }, { frameSrc: ['https://a.example.com'] })).toThrow('no Content-Security-Policy')
  })

  test('prepare writes the overrides from the committed vercel.json, so a re-run or a removed override never stacks', () => {
    const shell = mkdtempSync(join(tmpdir(), 'tamari-shell-'))
    const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: shell })
    git('init', '-q')
    writeFileSync(join(shell, 'vercel.json'), JSON.stringify(shellJson))
    git('add', '-A')
    git('commit', '-q', '-m', 'shell')
    git('tag', 'v1.0.0')
    const root = mkdtempSync(join(tmpdir(), 'tamari-org-'))
    mkdirSync(join(root, '.tamari', 'spaces'), { recursive: true })
    writeFileSync(join(root, '.tamari', 'spaces', 'spaces.json'), '{"spaces":[]}')
    const config = { name: 'acme', title: 'Acme', shell, version: 'v1.0.0', port: 13410, supabase: '', runtime: 'vercel' as const }
    const hosting = { region: 'fra1', frameSrc: ['https://docs.example.com'] }
    const lines: string[] = []
    prepareVercel({ root, config: { ...config, hosting } }, { build: false }, l => lines.push(l))
    prepareVercel({ root, config: { ...config, hosting } }, { build: false }, () => {})
    const file = join(root, '.tamari', 'vercel', 'vercel.json')
    const json = JSON.parse(readFileSync(file, 'utf8'))
    expect(json.regions).toEqual(['fra1'])
    expect(json.headers[1].headers[0].value.match(/frame-src/g)).toHaveLength(1)
    expect(lines.join('\n')).toContain('hosting: region fra1, frame-src https://docs.example.com set in vercel.json')
    prepareVercel({ root, config }, { build: false }, () => {})
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(shellJson)
  })
})

describe('deploy workflow', () => {
  type Step = { name?: string; run?: string }
  const steps = () => (Bun.YAML.parse(readFileSync(WORKFLOW_TEMPLATE, 'utf8')) as { jobs: { deploy: { steps: Step[] } } }).jobs.deploy.steps
  const script = (name: string) => steps().find(s => s.name === name)!.run!

  test('a push under .tamari/ deploys, so changing .tamari/production does', () => {
    const flow = Bun.YAML.parse(readFileSync(WORKFLOW_TEMPLATE, 'utf8')) as { on: { push: { paths: string[] } } }
    expect(flow.on.push.paths).toContain('.tamari/**')
  })

  /** Runs the Deploy step with a fake `bunx vercel` on PATH. Returns what it promoted and summarised. */
  function deploy(production: string | null, prod = true) {
    const work = mkdtempSync(join(tmpdir(), 'tamari-deploy-'))
    Bun.spawnSync(['git', 'init', '-q'], { cwd: work })
    Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: work })
    mkdirSync(join(work, '.tamari'), { recursive: true })
    if (production !== null) writeFileSync(join(work, '.tamari', 'production'), production)
    const bin = join(work, 'bin')
    mkdirSync(bin)
    const log = join(work, 'vercel.log')
    writeFileSync(
      join(bin, 'bunx'),
      `#!/bin/bash\nshift\necho "$*" >> ${JSON.stringify(log)}\ncase "$1" in\n  deploy) echo https://staged.example.vercel.app ;;\n  curl) echo '{"supabaseUrl":"x"}' ;;\nesac\n`,
      { mode: 0o755 }
    )
    const summary = join(work, 'summary.md')
    const r = Bun.spawnSync(['bash', '-e', '-c', script('Deploy')], {
      cwd: work,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_WORKSPACE: work, GITHUB_OUTPUT: join(work, 'out'), GITHUB_STEP_SUMMARY: summary, GITHUB_REF_NAME: 'main', PROD: String(prod), SHELL_VERSION: 'v1.1.0', VERCEL_SCOPE: '' },
      stdout: 'pipe',
      stderr: 'pipe'
    })
    if (!r.success) throw new Error(r.stderr.toString())
    return { calls: readFileSync(log, 'utf8'), summary: readFileSync(summary, 'utf8') }
  }

  test('production promotes when .tamari/production is absent or says tamari', () => {
    for (const production of [null, 'tamari\n', '  tamari  ']) {
      const { calls, summary } = deploy(production)
      expect(calls).toContain('promote https://staged.example.vercel.app')
      expect(summary).toContain('Production: https://staged.example.vercel.app')
    }
  })

  test('another holder in .tamari/production: built, deployed and smoke tested, never promoted', () => {
    const { calls, summary } = deploy('old-app\n')
    expect(calls).toContain('deploy')
    expect(calls).toContain('curl https://staged.example.vercel.app/api/config')
    expect(calls).not.toContain('promote')
    expect(summary.trim()).toBe('Staged, not promoted (.tamari/production = old-app): https://staged.example.vercel.app')
  })

  test('a preview ignores .tamari/production', () => {
    const { calls, summary } = deploy('old-app', false)
    expect(calls).not.toContain('promote')
    expect(summary).toContain('Preview: https://staged.example.vercel.app')
  })

  /** Runs the clone step with github.com rewritten to a folder of local repos. */
  function fetchShell(token: string) {
    const github = mkdtempSync(join(tmpdir(), 'tamari-github-'))
    const repo = join(github, 'acme', 'shell.git')
    mkdirSync(repo, { recursive: true })
    const g = (cwd: string, ...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd })
    g(repo, 'init', '-q')
    writeFileSync(join(repo, 'cli.ts'), '')
    g(repo, 'add', '-A')
    g(repo, 'commit', '-q', '-m', 'shell')
    g(repo, 'tag', 'v1.1.0')
    const work = mkdtempSync(join(tmpdir(), 'tamari-twin-'))
    mkdirSync(join(work, '.tamari'))
    writeFileSync(join(work, '.tamari', 'tamari.yaml'), 'shell: acme/shell\nversion: v1.1.0\n')
    const r = Bun.spawnSync(['bash', '-e', '-c', script('Fetch the pinned shell')], {
      cwd: work,
      env: {
        ...process.env,
        TAMARI_SHELL_TOKEN: token,
        GITHUB_OUTPUT: join(work, 'out'),
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: `url.file://${github}/.insteadOf`,
        GIT_CONFIG_VALUE_0: 'https://github.com/'
      },
      stdout: 'pipe',
      stderr: 'pipe'
    })
    return { ok: r.success, out: r.stdout.toString(), work, github }
  }

  test('without TAMARI_SHELL_TOKEN a public shell is cloned anonymously', () => {
    const { ok, out, work } = fetchShell('')
    expect(out).not.toContain('::error::')
    expect(ok).toBe(true)
    expect(existsSync(join(work, '.tamari', 'vercel', 'cli.ts'))).toBe(true)
    expect(readFileSync(join(work, 'out'), 'utf8')).toContain('version=v1.1.0')
  })

  test('with TAMARI_SHELL_TOKEN the clone sends it as a basic-auth header to github.com, masked', () => {
    const work = mkdtempSync(join(tmpdir(), 'tamari-twin-'))
    mkdirSync(join(work, '.tamari'))
    writeFileSync(join(work, '.tamari', 'tamari.yaml'), 'shell: acme/private\nversion: v1.1.0\n')
    // A stand-in git that records its arguments, one per line, and "clones".
    const bin = join(work, 'bin')
    mkdirSync(bin)
    const argsFile = join(work, 'git-args')
    writeFileSync(join(bin, 'git'), `#!/bin/bash\nprintf '%s\\n' "$@" > ${JSON.stringify(argsFile)}\nmkdir -p .tamari/vercel\n`, { mode: 0o755 })
    const r = Bun.spawnSync(['bash', '-e', '-c', script('Fetch the pinned shell')], {
      cwd: work,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TAMARI_SHELL_TOKEN: 'tok_secret_789', GITHUB_OUTPUT: join(work, 'out') },
      stdout: 'pipe',
      stderr: 'pipe'
    })
    expect(r.stderr.toString()).toBe('')
    expect(r.success).toBe(true)
    const basic = Buffer.from('x-access-token:tok_secret_789').toString('base64')
    expect(readFileSync(argsFile, 'utf8').split('\n')).toEqual([
      '-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`,
      'clone', '--quiet', '--depth', '1', '--branch', 'v1.1.0', 'https://github.com/acme/private.git', '.tamari/vercel', ''
    ])
    expect(r.stdout.toString()).toContain(`::add-mask::${basic}`)
    expect(r.stdout.toString()).not.toContain('tok_secret_789')
  })

  test('without a token a failed clone says to add TAMARI_SHELL_TOKEN', () => {
    const { work } = fetchShell('')
    rmSync(join(work, '.tamari', 'vercel'), { recursive: true })
    writeFileSync(join(work, '.tamari', 'tamari.yaml'), 'shell: acme/private\nversion: v1.1.0\n')
    const r = Bun.spawnSync(['bash', '-e', '-c', script('Fetch the pinned shell')], { cwd: work, env: { ...process.env, TAMARI_SHELL_TOKEN: '', GITHUB_OUTPUT: join(work, 'out'), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file:///nonexistent-miso/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' }, stdout: 'pipe', stderr: 'pipe' })
    expect(r.success).toBe(false)
    expect(r.stdout.toString()).toContain('add the secret TAMARI_SHELL_TOKEN')
  })
})

describe('hosting and public functions', () => {
  const shellJson = JSON.parse(readFileSync(join(import.meta.dir, '..', 'vercel.json'), 'utf8')) as Parameters<typeof applyHosting>[0]
  const rule = (json: typeof shellJson, source: string) => json.headers!.find(h => h.source === source)!
  const csp = (json: typeof shellJson, source: string) => rule(json, source).headers.find(h => h.key === 'Content-Security-Policy')!.value

  test("frameSrc changes the app's policy, never the sandbox one of /api/public/", () => {
    const out = applyHosting(shellJson, { frameSrc: ['https://docs.example.com'] })
    expect(csp(out, APP_HEADER_SOURCE)).toContain("frame-src 'self' data: https://docs.example.com")
    expect(csp(out, PUBLIC_HEADER_SOURCE)).toBe(csp(shellJson, PUBLIC_HEADER_SOURCE))
    expect(csp(out, PUBLIC_HEADER_SOURCE)).not.toContain('frame-src')
  })

  test('a rewritten old address gets the sandbox headers, and the app policy leaves it alone', () => {
    const rewrites = [
      { source: '/api/t/o/:token', destination: '/api/public/magic-button/open/:token' },
      { source: '/api/unsubscribe/:token', destination: '/api/public/magic-button/unsubscribe/:token' }
    ]
    const out = applyHosting(applyHosting(shellJson, { rewrites }), { frameSrc: ['https://docs.example.com'] })
    expect(out.rewrites![0]).toEqual({ source: '/api/t/o/:token', destination: '/api/server?__tamari_path=public/magic-button/open/:token' })
    for (const r of rewrites) expect(rule(out, r.source).headers).toEqual(rule(shellJson, PUBLIC_HEADER_SOURCE).headers)
    // The app's rule is now a plain regular expression over the requested path.
    const app = out.headers!.find(h => h.source.startsWith('/((?!api/public/'))!.source
    const appMatches = (path: string) => new RegExp(`^${app}$`).test(path)
    expect(appMatches('/api/t/o/abc')).toBe(false)
    expect(appMatches('/api/unsubscribe/abc')).toBe(false)
    expect(appMatches('/api/public/x/y')).toBe(false)
    expect(appMatches('/api/t/o/abc/more')).toBe(true)
    expect(appMatches('/sales/view')).toBe(true)
    expect(appMatches('/')).toBe(true)
    // frameSrc after rewrites still skips every sandbox rule.
    for (const r of rewrites) expect(csp(out, r.source)).not.toContain('frame-src')
  })

  test('sourcePattern follows the parameter modifiers', () => {
    const matches = (source: string, path: string) => new RegExp(`^${sourcePattern(source)}$`).test(path.slice(1))
    expect(matches('/a.b/:x', '/a.b/1')).toBe(true)
    expect(matches('/a.b/:x', '/aXb/1')).toBe(false)
    expect(matches('/a/:x?', '/a')).toBe(true)
    expect(matches('/a/:x*', '/a/1/2')).toBe(true)
    expect(matches('/a/:x+', '/a')).toBe(false)
    expect(matches('/a/:x', '/a/1/2')).toBe(false)
  })

  test('rewrites need a shell with the public header rule', () => {
    const old = { rewrites: shellJson.rewrites, headers: [{ source: '/(.*)', headers: [] }] }
    expect(() => applyHosting(old, { rewrites: [{ source: '/api/t/:x', destination: '/api/public/s/t/:x' }] })).toThrow('header rules')
  })
})
