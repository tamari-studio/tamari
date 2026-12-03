import { expect, test } from 'bun:test'

import type { Hidden } from '../lib/access'
import type { Catalog, SharedRecord } from '../lib/types'
import type { ToolContext } from './mcp-tools'
import { noteMatches, prefixQuery, recordResult, searchInput, workspaceSearch } from './search'

test('the query and the limit are checked', () => {
  expect(searchInput('  acme   corp ', undefined)).toEqual({ query: 'acme corp', limit: 6 })
  expect(searchInput('ac', '20')).toEqual({ query: 'ac', limit: 20 })
  for (const [q, limit] of [
    [undefined, undefined],
    ['', undefined],
    ['a', undefined],
    [' a ', undefined],
    ['a'.repeat(201), undefined],
    ['acme', '0'],
    ['acme', '21'],
    ['acme', '2.5'],
    ['acme', 'many']
  ] as const) {
    expect(() => searchInput(q, limit)).toThrow()
  }
})

test('every word of the query matches as the start of a word, and nothing in it is an operator', () => {
  expect(prefixQuery('Acme cor')).toBe("'acme':* & 'cor':*")
  expect(prefixQuery('anna@acme.com')).toBe("'anna@acme.com':*")
  // A quote or a backslash can't end the quoted word; operators stay inside the quotes.
  expect(prefixQuery("o'brien a\\b")).toBe("'o brien':* & 'a b':*")
  expect(prefixQuery('a|b !c (d) <-> e:*')).toBe("'a|b':* & '!c':* & '(d)':* & 'e:*':*")
  // Nothing to look for in punctuation alone.
  expect(prefixQuery('acme -- !!')).toBe("'acme':*")
  expect(prefixQuery("'' & |")).toBeNull()
})

const record = (data: unknown, key = 'rec-1'): SharedRecord => ({ collection: 'companies', key, data, spaceId: 'sp-crm', updatedAt: '2026-12-01T10:00:00Z' })

test('a record shows its name, and the value that matched when that is not the name', () => {
  expect(recordResult(record({ name: 'Acme Corp', notes: 'Met them in Aarhus.\nSigned in May.', city: 'Aarhus' }), 'aarhus')).toEqual({
    collection: 'companies',
    key: 'rec-1',
    spaceId: 'sp-crm',
    updatedAt: '2026-12-01T10:00:00Z',
    title: 'Acme Corp',
    snippet: 'notes: Met them in Aarhus. Signed in May.'
  })
  // The match is the name itself: nothing to add.
  expect(recordResult(record({ name: 'Acme Corp', city: 'Aarhus' }), 'acme').snippet).toBe('')
  // Without a naming field the key stands in; nested values and numbers are found too.
  expect(recordResult(record({ contact: { first_name: 'Anna' }, amounts: [100, 4200] }, 'deal/42'), '42')).toMatchObject({ title: 'deal/42', snippet: 'amounts: 4200' })
  expect(recordResult(record('just text'), 'text')).toMatchObject({ title: 'rec-1', snippet: 'just text' })
})

test('a long value is cut around the match, and a long name is cut', () => {
  const long = `${'x'.repeat(500)} needle ${'y'.repeat(500)}`
  const { snippet, title } = recordResult(record({ name: 'n'.repeat(500), body: long }), 'needle')
  expect(snippet.length).toBeLessThan(160)
  expect(snippet).toContain('needle')
  expect(snippet.startsWith('body: …')).toBe(true)
  expect(snippet.endsWith('…')).toBe(true)
  expect(title.length).toBe(120)
})

test('notes match on every word of their path, the name first, up to the limit', () => {
  const paths = ['Projects/launch/notes.md', 'Areas/Launch plan.md', 'Launch.md', 'index.md']
  expect(noteMatches(paths, 'LAUNCH', 10)).toEqual([
    { path: 'Launch.md', title: 'Launch' },
    { path: 'Areas/Launch plan.md', title: 'Launch plan' },
    { path: 'Projects/launch/notes.md', title: 'notes' }
  ])
  expect(noteMatches(paths, 'areas plan', 10)).toEqual([{ path: 'Areas/Launch plan.md', title: 'Launch plan' }])
  expect(noteMatches(paths, 'launch', 1)).toHaveLength(1)
  expect(noteMatches(paths, 'budget', 10)).toEqual([])
})

const catalog: Catalog = {
  spaces: [
    { id: 'sp-crm', slug: 'crm', folder: 'crm', previousSlugs: [], position: 0, name: 'CRM', theme: {} },
    { id: 'sp-vault', slug: 'vault', folder: 'vault', previousSlugs: [], position: 1, name: 'Vault', theme: {} }
  ],
  applets: []
}
const sees = (spaceIds: string[] = [], folders: string[] = []): Hidden => ({ spaceIds: new Set(spaceIds), folders: new Set(folders), viewRefs: new Set(), widgetRefs: new Set() }) as Hidden

function context(hidden: Hidden, notes: unknown | Error = { configured: true, repo: 'acme/secret-vault', notes: [{ path: 'Clients/Acme.md', title: 'Acme' }], truncated: false }) {
  const asked: { records: unknown[][]; space: unknown[][] } = { records: [], space: [] }
  const ctx: Pick<ToolContext, 'data' | 'hidden' | 'callSpace' | 'catalog'> = {
    catalog,
    hidden: async () => hidden,
    data: {
      searchRecords: async (...args: unknown[]) => {
        asked.records.push(args)
        return [record({ name: 'Acme Corp' })]
      }
    } as unknown as ToolContext['data'],
    callSpace: async (...args) => {
      asked.space.push(args)
      if (notes instanceof Error) throw notes
      return notes
    }
  }
  return { ctx, asked }
}

test('a search asks for records without the spaces this member does not see, and for the vault notes', async () => {
  const { ctx, asked } = context(sees(['sp-kpis']))
  const found = await workspaceSearch(ctx, 'acm', 6)
  expect(asked.records).toEqual([["'acm':*", ['sp-kpis'], 6, 'tsquery']])
  expect(asked.space).toEqual([['vault', 'lib/notes', 'listNotes', []]])
  expect(found.records.map(r => r.title)).toEqual(['Acme Corp'])
  // Only the path and the title: not the repo.
  expect(found.notes).toEqual([{ path: 'Clients/Acme.md', title: 'Acme' }])
  expect(JSON.stringify(found)).not.toContain('secret-vault')
})

test('a member who does not see the Vault space gets no notes, and its code is not run', async () => {
  const { ctx, asked } = context(sees(['sp-vault'], ['vault']))
  expect((await workspaceSearch(ctx, 'acme', 6)).notes).toEqual([])
  expect(asked.space).toEqual([])
})

test('a build without a Vault space, a vault that is not connected or one that fails still answers with records', async () => {
  for (const notes of [{ configured: false }, new Error('GitHub is down'), null, { configured: true, notes: 'nope' }]) {
    const { ctx } = context(sees(), notes)
    const found = await workspaceSearch(ctx, 'acme', 6)
    expect(found.notes).toEqual([])
    expect(found.records).toHaveLength(1)
  }
  const { ctx, asked } = context(sees())
  await workspaceSearch({ ...ctx, catalog: { spaces: [catalog.spaces[0]!], applets: [] } }, 'acme', 6)
  expect(asked.space).toEqual([])
})

test('a query of punctuation alone asks the database nothing', async () => {
  const { ctx, asked } = context(sees())
  expect((await workspaceSearch(ctx, '--', 6)).records).toEqual([])
  expect(asked.records).toEqual([])
})
