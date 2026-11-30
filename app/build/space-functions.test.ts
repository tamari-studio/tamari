import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Catalog, CatalogSpace } from '../lib/types'
import { cronSchedule, scanSpaceFunctions } from './space-functions'

let root = ''
afterEach(() => rmSync(root, { recursive: true, force: true }))

function setup(files: Record<string, string>, spaces: Partial<CatalogSpace>[] = [{ folder: 'mail' }]): Catalog {
  root = mkdtempSync(join(tmpdir(), 'space-functions-'))
  for (const [rel, source] of Object.entries(files)) {
    const path = join(root, 'workspaces', rel)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, source)
  }
  return {
    spaces: spaces.map((s, position) => ({ id: `sp-${s.folder}`, slug: s.folder!, folder: s.folder!, previousSlugs: [], position, name: s.folder!, theme: {}, ...s })),
    applets: []
  }
}

test('public exports and cron jobs of live spaces are found', () => {
  const catalog = setup({
    'mail/.miso/lib/track.public.ts': 'export type Claim = { id: string }\nexport async function open() {}\nexport const click = async () => ({})\n',
    'mail/.miso/lib/unsubscribe.public.ts': 'export async function unsubscribe() {}\n',
    'mail/.miso/lib/tick.cron.ts': "export const schedule = '0 7 * * *'\nexport default async function () {}\n",
    'mail/.miso/lib/tick.cron.test.ts': "export const schedule = 'nonsense'\n"
  })
  const found = scanSpaceFunctions(root, catalog)
  expect(found.public.map(f => `${f.moduleKey}.${f.name}`).sort()).toEqual(['lib/track.click', 'lib/track.open', 'lib/unsubscribe.unsubscribe'])
  expect(found.public[0]!.spaceId).toBe('sp-mail')
  expect(found.cron).toEqual([{ folder: 'mail', spaceId: 'sp-mail', moduleKey: 'lib/tick', schedule: '0 7 * * *', path: '/api/cron/mail/lib/tick' }])
})

test('a draft, and a draft copy of a live space, get neither', () => {
  const same = 'export async function open() {}\n'
  const catalog = setup(
    {
      'mail/.miso/lib/track.public.ts': same,
      'mail--draft-abc123/.miso/lib/track.public.ts': same,
      'mine/.miso/lib/hook.public.ts': same,
      'mine/.miso/lib/job.cron.ts': "export const schedule = '* * * * *'\nexport default async function () {}\n"
    },
    [{ folder: 'mail' }, { folder: 'mail--draft-abc123', draft: true, draftOf: 'mail' }, { folder: 'mine', draft: true }]
  )
  const found = scanSpaceFunctions(root, catalog)
  expect(found.public.map(f => f.folder)).toEqual(['mail'])
  expect(found.cron).toEqual([])
})

test('every problem fails the build, named by file', () => {
  const catalog = setup({
    'mail/.miso/lib/a.public.ts': 'export async function hook() {}\nexport default async function () {}\n',
    'mail/.miso/lib/b.public.ts': 'export async function hook() {}\n',
    'mail/.miso/lib/no-schedule.cron.ts': 'export default async function () {}\n',
    'mail/.miso/lib/computed.cron.ts': "const s = '0 7 * * *'\nexport const schedule = s\nexport default async function () {}\n",
    'mail/.miso/lib/bad.cron.ts': "export const schedule = '0 7 * * MON'\nexport default async function () {}\n",
    'mail/.miso/lib/no-default.cron.ts': "export const schedule = '0 7 * * *'\nexport async function run() {}\n"
  })
  let message = ''
  try {
    scanSpaceFunctions(root, catalog)
  } catch (err) {
    message = (err as Error).message
  }
  expect(message).toContain('a.public.ts: export "default" can\'t be a public function')
  expect(message).toContain('b.public.ts: a public function "hook" is already in')
  expect(message).toContain('no-schedule.cron.ts: add `export const schedule')
  expect(message).toContain('computed.cron.ts: add `export const schedule')
  expect(message).toContain('bad.cron.ts: the schedule "MON" in the day of week field is not a number')
  expect(message).toContain('no-default.cron.ts: the job is the default export')
})

test('the schedule is read as written, never run', () => {
  expect(cronSchedule("export const schedule = '*/5 * * * *' as const")).toBe('*/5 * * * *')
  expect(cronSchedule('export const schedule = `0 7 * * *`')).toBe('0 7 * * *')
  expect(cronSchedule('export const schedule = `0 ${7} * * *`')).toBeNull()
  expect(cronSchedule("const schedule = '0 7 * * *'")).toBeNull()
})
