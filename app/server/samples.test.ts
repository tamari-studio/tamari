import { expect, test } from 'bun:test'
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spaceDirPath } from '../lib/space-dir'
import { addSample, addStarters, communityAllowed, parsePick, sampleImage, sampleSpaces, STARTERS } from './samples'
import { commit, initRepo, spacesGit } from './spaces-volume'

const REAL = join(import.meta.dir, '..', '..', 'template')
const COMMUNITY = join(import.meta.dir, '..', '..', 'community')
const author = { name: 'Ada', email: 'ada@example.com' }
const built = (ok: boolean) => async (after: number) => ({ id: 1, startedAt: after, finishedAt: after, ok, ...(ok ? {} : { errors: 'broken' }) })
const spacesOf = (dir: string) => JSON.parse(readFileSync(join(dir, 'spaces.json'), 'utf8'))

// A spaces folder with one space (a git volume unless `git` is false), and a copy of the real
// templates where agency has a png picture and events none.
function setup({ git = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'samples-'))
  if (git) initRepo(dir)
  writeFileSync(join(dir, 'spaces.json'), `${JSON.stringify({ spaces: [{ folder: 'tamari', id: 'miso', slug: 'tamari' }] }, null, 2)}\n`)
  if (git) commit(dir, 'start')
  const templates = mkdtempSync(join(tmpdir(), 'samples-templates-'))
  cpSync(REAL, templates, { recursive: true })
  const meta = join(templates, 'spaces', 'agency', 'template.json')
  writeFileSync(meta, JSON.stringify({ ...JSON.parse(readFileSync(meta, 'utf8')), image: 'preview.png' }))
  writeFileSync(join(templates, 'spaces', 'agency', 'preview.png'), 'png')
  const events = join(templates, 'spaces', 'events', 'template.json')
  const { image: _image, ...rest } = JSON.parse(readFileSync(events, 'utf8'))
  writeFileSync(events, JSON.stringify(rest))
  return { dir, templates, opts: { dir, templates, community: COMMUNITY, askForBuild: () => {}, install: async () => null } }
}

test('lists starters and community spaces, each with its views and whether it is a blueprint', () => {
  const { opts } = setup()
  const all = sampleSpaces(opts)
  const agency = all.find(s => s.source === 'starter' && s.type === 'agency')
  expect(agency).toEqual({ source: 'starter', type: 'agency', title: 'Agency', space: 'Clients', job: expect.any(String), image: true, added: false, blueprint: false, views: expect.any(Array) })
  expect(agency!.views).toContain('clients')
  expect(all.find(s => s.source === 'community' && s.type === 'viewer')).toMatchObject({ blueprint: false, views: ['viewer'] })
  expect(all.find(s => s.source === 'community' && s.type === 'budget')?.blueprint).toBe(true)
  expect(all.filter(s => s.source === 'starter').length).toBeGreaterThanOrEqual(5)
})

test('a pick names the copy and finds a free address', () => {
  const { dir, opts } = setup()
  const offered = sampleSpaces(opts)
  expect(parsePick({ source: 'starter', type: 'agency', name: ' Key accounts ' }, offered, { dir })).toEqual({ source: 'starter', type: 'agency', name: 'Key accounts', folder: 'key-accounts', allowCommunity: false })
  // Taken by a space, or a page of the app: the next free one.
  expect(parsePick({ source: 'starter', type: 'agency', name: 'X', address: 'tamari' }, offered, { dir }).folder).toBe('tamari-2')
  expect(parsePick({ source: 'starter', type: 'agency', name: 'X', address: 'settings' }, offered, { dir }).folder).toBe('settings-2')
  // A space only the database has (no code) holds its address too.
  expect(parsePick({ source: 'starter', type: 'agency', name: 'Board' }, offered, { dir, taken: ['board'] }).folder).toBe('board-2')
  for (const body of [null, {}, { source: 'starter', type: 'nope', name: 'X' }, { source: 'other', type: 'agency', name: 'X' }, { source: 'starter', type: 'agency', name: ' ' }, { source: 'starter', type: 'agency', name: 'x'.repeat(81) }, { source: 'starter', type: 'agency', name: '!!!' }]) {
    expect(() => parsePick(body, offered, { dir })).toThrow()
  }
})

test('a community space needs a yes once; the yes is kept in spaces.json', async () => {
  const { dir, opts } = setup({ git: false })
  const offered = sampleSpaces(opts)
  expect(() => parsePick({ source: 'community', type: 'viewer', name: 'Documents' }, offered, { dir })).toThrow(/Allow community spaces/)
  const pick = parsePick({ source: 'community', type: 'viewer', name: 'Documents', allowCommunity: true }, offered, { dir })
  expect(await addSample(pick, author, { ...opts, waitForBuild: built(true) })).toEqual({ status: 'saved', folder: 'documents' })
  expect(communityAllowed(dir)).toBe(true)
  expect(existsSync(join(spaceDirPath(join(dir, 'documents')), 'views', 'viewer.tsx'))).toBe(true)
  expect(existsSync(join(dir, 'documents', 'template.json'))).toBe(false)
  // The next one goes without asking.
  expect(() => parsePick({ source: 'community', type: 'gantt', name: 'Plan' }, sampleSpaces(opts), { dir })).not.toThrow()
})

test('in a git volume: adds the space under its new name in one commit, without template.json or the picture', async () => {
  const { dir, opts } = setup()
  const pick = parsePick({ source: 'starter', type: 'agency', name: 'Key accounts' }, sampleSpaces(opts), { dir })
  expect(await addSample(pick, author, { ...opts, waitForBuild: built(true) })).toEqual({ status: 'saved', folder: 'key-accounts' })
  expect(spacesOf(dir).spaces.map((s: { folder: string; slug: string }) => `${s.folder} /${s.slug}`)).toEqual(['tamari /tamari', 'key-accounts /key-accounts'])
  expect(JSON.parse(readFileSync(join(spaceDirPath(join(dir, 'key-accounts')), '.workspace.json'), 'utf8')).name).toBe('Key accounts')
  expect(existsSync(join(dir, 'key-accounts', 'preview.png'))).toBe(false)
  expect(spacesGit(dir, 'status', '--porcelain').trim()).toBe('')
  expect(spacesGit(dir, 'log', '-1', '--format=%s %an').trim()).toBe('Add the Key accounts space (template agency) Ada')
})

test('in a git volume: a build that fails puts everything back', async () => {
  const { dir, opts } = setup()
  const pick = parsePick({ source: 'starter', type: 'agency', name: 'Clients' }, sampleSpaces(opts), { dir })
  expect((await addSample(pick, author, { ...opts, waitForBuild: built(false) })).status).toBe('put back')
  expect(existsSync(join(dir, 'clients'))).toBe(false)
  expect(spacesOf(dir).spaces).toHaveLength(1)
})

test('in a folder without history (Desktop): a build that fails takes the copy out and writes spaces.json back', async () => {
  const { dir, opts } = setup({ git: false })
  const before = readFileSync(join(dir, 'spaces.json'), 'utf8')
  const asked: number[] = []
  const pick = parsePick({ source: 'community', type: 'viewer', name: 'Documents', allowCommunity: true }, sampleSpaces(opts), { dir })
  const result = await addSample(pick, author, { ...opts, askForBuild: () => asked.push(1), waitForBuild: built(false) })
  expect(result).toEqual({ status: 'put back', errors: 'broken' })
  expect(existsSync(join(dir, 'documents'))).toBe(false)
  expect(readFileSync(join(dir, 'spaces.json'), 'utf8')).toBe(before)
  // One build for the change, one for the folder as it was.
  expect(asked).toHaveLength(2)
})

test('in a folder without history: packages that do not install take the copy out before any build', async () => {
  const { dir, opts } = setup({ git: false })
  const asked: number[] = []
  const installed: string[] = []
  const pick = parsePick({ source: 'community', type: 'viewer', name: 'Documents', allowCommunity: true }, sampleSpaces(opts), { dir })
  const result = await addSample(pick, author, {
    ...opts,
    askForBuild: () => asked.push(1),
    waitForBuild: built(true),
    install: async space => (installed.push(space), 'no network')
  })
  expect(result).toEqual({ status: 'put back', errors: 'no network' })
  expect(installed).toEqual([join(spaceDirPath(join(dir, 'documents')))])
  expect(existsSync(join(dir, 'documents'))).toBe(false)
  expect(asked).toHaveLength(0)
})

test('a picture is served only for a template that names one', () => {
  const { opts, templates } = setup()
  expect(sampleImage('starter', 'agency', opts)).toEqual({ path: join(templates, 'spaces', 'agency', 'preview.png'), contentType: 'image/png' })
  expect(sampleImage('starter', 'events', opts)).toBeNull()
  expect(sampleImage('starter', 'nope', opts)).toBeNull()
  expect(sampleImage('community', 'viewer', opts)).toBeNull()
})

test('a new install starts with the three starters after its own space, whose id stays', () => {
  const { dir } = setup()
  expect(addStarters(dir, REAL)).toEqual(STARTERS)
  const spaces = spacesOf(dir).spaces as { folder: string; id: string }[]
  expect(spaces.map(s => s.folder)).toEqual(['tamari', ...STARTERS])
  expect(spaces[0]!.id).toBe('miso')
  for (const folder of STARTERS) expect(existsSync(join(spaceDirPath(join(dir, folder)), 'views'))).toBe(true)
})
