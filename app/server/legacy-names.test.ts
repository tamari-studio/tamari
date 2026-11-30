// The old names the server still accepts, next to the new ones: a spaces volume whose spaces still
// have `.miso/` folders, `miso_ai_` connection tokens, the `miso_token` cookie, and the MISO_* env
// names that space code reads.
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TOKEN_COOKIE, requireUser, type AuthEnv } from './auth'
import { looksLikeToken, newToken } from './mcp-tokens'
import { applyApproval, checkApprovable, committedFiles, copyChangeFiles, planCopy, proposalDiff, writeCopy } from './proposals'
import { spaceCallEnv } from './rpc'
import { applyFiles, listFiles, readFile, readSpacesFile, spaceDirIn, spaceFiles, writeSpace } from './space-files'
import { commit, initRepo } from './spaces-volume'

const root = mkdtempSync(join(tmpdir(), 'legacy-server-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let dir = ''
let n = 0

const put = (path: string, text: string) => (mkdirSync(join(path, '..'), { recursive: true }), writeFileSync(path, text))
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8')
const head = () => Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: dir }).stdout.toString().trim()

beforeEach(() => {
  dir = join(root, `v${n++}`)
  mkdirSync(dir)
  put(join(dir, 'spaces.json'), JSON.stringify({ spaces: [{ folder: 'acme', id: 'acme-1', slug: 'acme' }, { folder: 'fresh', id: 'fresh-1', slug: 'fresh' }] }))
  put(join(dir, 'acme', '.miso', 'views', 'home.tsx'), 'v1')
  put(join(dir, 'acme', '.miso', 'views', 'old.tsx'), 'old')
  put(join(dir, 'acme', '.miso', '.workspace.json'), '{"name":"Acme"}')
  put(join(dir, 'fresh', '.tamari', 'views', 'home.tsx'), 'fresh')
  initRepo(dir)
  commit(dir, 'start')
})

test('the volume tools read and write a space inside the folder it has, .miso or .tamari', () => {
  expect(spaceDirIn(dir, 'acme')).toBe('.miso')
  expect(spaceDirIn(dir, 'fresh')).toBe('.tamari')
  expect(listFiles('acme', dir).map(f => f.path)).toEqual(['views/home.tsx', 'views/old.tsx'])
  expect(readFile('acme', 'views/home.tsx', dir)).toBe('v1')
  expect(() => readFile('acme', 'views/none.tsx', dir)).toThrow('acme/.miso/views/none.tsx')
  applyFiles('acme', { write: [{ path: 'views/new.tsx', content: 'n' }], delete: ['views/old.tsx'] }, dir)
  expect(read('acme/.miso/views/new.tsx')).toBe('n')
  expect(existsSync(join(dir, 'acme', '.tamari'))).toBe(false)
  expect(readFile('fresh', 'views/home.tsx', dir)).toBe('fresh')
})

test('a new space is written under .tamari', () => {
  const space = { folder: 'brand-new', id: 'brand-new-1', slug: 'brand-new', name: 'Brand new' }
  expect(spaceFiles(space)).toEqual(['brand-new/.tamari/.workspace.json', 'brand-new/.tamari/ui/kit.tsx', 'spaces.json'])
  writeSpace(space, dir)
  expect(existsSync(join(dir, 'brand-new', '.tamari', '.workspace.json'))).toBe(true)
  expect(existsSync(join(dir, 'brand-new', '.miso'))).toBe(false)
})

test('a proposal on a .miso space: the copy keeps .miso, the diff and the approval work, nothing appears under .tamari', () => {
  const live = readSpacesFile(dir).find(s => s.folder === 'acme')!
  expect(committedFiles('acme', dir)).toEqual(['acme/.miso/.workspace.json', 'acme/.miso/views/home.tsx', 'acme/.miso/views/old.tsx'])
  const plan = planCopy(live, dir)
  const change = { write: [{ path: 'views/home.tsx', content: 'v2' }, { path: 'views/new.tsx', content: 'new' }], delete: ['views/old.tsx'] }
  expect(copyChangeFiles(live, plan.folder, change, true, dir)).toContain(`${plan.folder}/.miso/views/home.tsx`)
  const base = head()
  const copy = writeCopy(live, plan, 'u-mo', dir)
  applyFiles(copy.folder, change, dir)
  commit(dir, 'draft')
  expect(existsSync(join(dir, copy.folder, '.tamari'))).toBe(false)
  expect(JSON.parse(read(`${copy.folder}/.miso/.workspace.json`)).name).toBe('Acme (your draft)')
  expect(copyChangeFiles(live, copy.folder, { write: [{ path: 'views/x.tsx' }], delete: [] }, false, dir)).toEqual([`${copy.folder}/.miso/views/x.tsx`])

  const { diff } = proposalDiff({ draftFolder: copy.folder, liveFolder: 'acme', baseCommit: base, reviewedCommit: head() }, dir)
  expect(diff).toContain('+v2')
  expect(diff).toContain('-old')
  expect(() => checkApprovable(copy, head(), dir)).not.toThrow()

  applyApproval(copy, dir)
  expect(read('acme/.miso/views/home.tsx')).toBe('v2')
  expect(read('acme/.miso/views/new.tsx')).toBe('new')
  expect(existsSync(join(dir, 'acme', '.miso', 'views', 'old.tsx'))).toBe(false)
  expect(existsSync(join(dir, copy.folder))).toBe(false)
  expect(existsSync(join(dir, 'acme', '.tamari'))).toBe(false)
})

test('a proposal on a .tamari space works the same way', () => {
  const live = readSpacesFile(dir).find(s => s.folder === 'fresh')!
  const plan = planCopy(live, dir)
  const base = head()
  const copy = writeCopy(live, plan, 'u-mo', dir)
  applyFiles(copy.folder, { write: [{ path: 'views/home.tsx', content: 'fresh2' }], delete: [] }, dir)
  commit(dir, 'draft')
  expect(existsSync(join(dir, copy.folder, '.tamari', 'views', 'home.tsx'))).toBe(true)
  expect(proposalDiff({ draftFolder: copy.folder, liveFolder: 'fresh', baseCommit: base, reviewedCommit: head() }, dir).diff).toContain('+fresh2')
  applyApproval(copy, dir)
  expect(read('fresh/.tamari/views/home.tsx')).toBe('fresh2')
})

test('connection tokens: new ones start tamari_ai_, ones made before the rename still look right', () => {
  expect(newToken().startsWith('tamari_ai_')).toBe(true)
  expect(looksLikeToken(newToken())).toBe(true)
  expect(looksLikeToken(`miso_ai_${'a'.repeat(43)}`)).toBe(true)
  expect(looksLikeToken(`other_ai_${'a'.repeat(43)}`)).toBe(false)
  expect(looksLikeToken(`miso_ai_${'a'.repeat(42)}`)).toBe(false)
})

test('the session cookie: tamari_token, and an older browser still sends miso_token', async () => {
  expect(TOKEN_COOKIE).toBe('tamari_token')
  const app = new Hono<AuthEnv>()
  app.use('*', requireUser)
  app.get('/x', c => c.text('in'))
  // With no token under either name the answer is a 401; a token under either name is looked at
  // (here it fails verification against nothing, which is a different answer than "no token").
  const none = await app.request('/x')
  expect(none.status).toBe(401)
  expect(await none.json()).toMatchObject({ error: expect.stringContaining('Sign in') })
  const seen: string[] = []
  const saved = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new Headers(init?.headers).get('authorization') ?? String(input))
    return new Response('{}', { status: 401 })
  }) as typeof fetch
  // Set, not defaulted: another test file may have left these empty or not a URL.
  const env = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_PUBLISHABLE_KEY }
  process.env.SUPABASE_URL = 'https://proj.supabase.test'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_x'
  try {
    for (const name of ['tamari_token', 'miso_token']) {
      const res = await app.request('/x', { headers: { cookie: `${name}=tok-${name}` } })
      expect(res.status).not.toBe(200)
      expect(await res.text()).not.toContain('Sign in to use')
    }
  } finally {
    globalThis.fetch = saved
    if (env.url === undefined) delete process.env.SUPABASE_URL
    else process.env.SUPABASE_URL = env.url
    if (env.key === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY
    else process.env.SUPABASE_PUBLISHABLE_KEY = env.key
  }
  expect(seen.join(' ')).toContain('tok-tamari_token')
  expect(seen.join(' ')).toContain('tok-miso_token')
})

test('a space call gets its identity under both env names, and both are masked when absent', () => {
  const env = spaceCallEnv({ connectorEnv: {}, spaceId: 'sp1', folder: 'ops', dtoToken: 'tok', caller: { id: 'u-1', email: 'ada@example.com' } })
  for (const [name, value] of [['CALLER_ID', 'u-1'], ['CALLER_EMAIL', 'ada@example.com'], ['SPACE_ID', 'sp1'], ['SPACE_FOLDER', 'ops'], ['HOSTED', '1'], ['DTO_ACCESS_TOKEN', 'tok']] as const) {
    expect(env[`TAMARI_${name}`]).toBe(value)
    expect(env[`MISO_${name}`]).toBe(value)
  }
  const anon = spaceCallEnv({ connectorEnv: {}, spaceId: 'sp1', folder: 'ops', dtoToken: null, caller: null })
  expect('TAMARI_CALLER_ID' in anon && anon.TAMARI_CALLER_ID === undefined).toBe(true)
  expect('MISO_CALLER_ID' in anon && anon.MISO_CALLER_ID === undefined).toBe(true)
  expect('MISO_VAULT_PASSWORD' in anon && anon.MISO_VAULT_PASSWORD === undefined).toBe(true)
  expect('TAMARI_VAULT_PASSWORD' in anon && anon.TAMARI_VAULT_PASSWORD === undefined).toBe(true)
})
