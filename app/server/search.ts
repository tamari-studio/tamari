// The ⌘K search over the workspace's data (GET /api/search): shared records and the vault's
// notes, as the signed-in member. Records come from the query behind the search_records tool
// (mcp-tools.ts: row level security plus the spaces this member doesn't see), notes from the
// Vault space's own server function, through the same gate as POST /api/rpc.
import { searchWords, SEARCH_DEFAULT_LIMIT, SEARCH_MAX_CHARS, SEARCH_MAX_LIMIT, SEARCH_MIN_CHARS, type NoteResult, type RecordResult, type SearchResults } from '../lib/search'
import type { SharedRecord } from '../lib/types'
import { InputError } from './connectors'
import { SpaceMissing, ToolRefusal, type ToolContext } from './mcp-tools'

const TITLE_CHARS = 120
const SNIPPET_CHARS = 140
// Fields that name a record, in the order to try them.
const TITLE_FIELDS = ['title', 'name', 'full_name', 'fullName', 'label', 'subject', 'company', 'email']

/** What the route was asked for, checked. Throws InputError with words for the person. */
export function searchInput(q: string | undefined, limit: string | undefined): { query: string; limit: number } {
  const query = (q ?? '').replace(/\s+/g, ' ').trim()
  if (query.length < SEARCH_MIN_CHARS || query.length > SEARCH_MAX_CHARS) throw new InputError(`Search for ${SEARCH_MIN_CHARS} to ${SEARCH_MAX_CHARS} characters.`)
  const count = limit === undefined ? SEARCH_DEFAULT_LIMIT : Number(limit)
  if (!Number.isInteger(count) || count < 1 || count > SEARCH_MAX_LIMIT) throw new InputError(`Ask for 1 to ${SEARCH_MAX_LIMIT} results per group.`)
  return { query, limit: count }
}

/**
 * The query as a Postgres tsquery where every word matches as the start of a word, so results
 * come while a word is still being typed ("acm" finds Acme). Each word is quoted, so nothing in
 * it is read as an operator. Null when no word has a letter or a digit.
 */
export function prefixQuery(query: string): string | null {
  const words = searchWords(query)
    .map(word => word.replace(/['\\]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(word => /[\p{L}\p{N}]/u.test(word))
  return words.length ? words.map(word => `'${word}':*`).join(' & ') : null
}

type Leaf = { field: string; text: string }

// Every string and number in a record, with the name of the field it sits in: what the search
// index holds (migration 20261123000400).
function leaves(data: unknown, field = '', out: Leaf[] = [], depth = 0): Leaf[] {
  if (out.length >= 200 || depth > 6) return out
  if (typeof data === 'string' || typeof data === 'number') out.push({ field, text: String(data) })
  else if (Array.isArray(data)) for (const item of data) leaves(item, field, out, depth + 1)
  else if (data !== null && typeof data === 'object') for (const [name, value] of Object.entries(data)) leaves(value, name, out, depth + 1)
  return out
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const readable = (field: string) => field.replace(/[_-]+/g, ' ')

// `text` cut to `max` characters around position `at`.
function around(text: string, at: number, max: number): string {
  const start = Math.max(0, Math.min(at - Math.floor(max / 4), text.length - max))
  const end = start + max
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/** A record as a result row: a name for it, and the value that matched when that isn't the name. */
export function recordResult(record: SharedRecord, query: string): RecordResult {
  const data = record.data
  const fields = data !== null && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
  const titleField = TITLE_FIELDS.find(name => typeof fields[name] === 'string' && oneLine(fields[name] as string) !== '')
  const title = (titleField ? oneLine(fields[titleField] as string) : record.key).slice(0, TITLE_CHARS)
  const words = searchWords(query)
  let snippet = ''
  for (const leaf of leaves(data)) {
    if (leaf.field === titleField) continue
    const text = oneLine(leaf.text)
    const at = words.map(word => text.toLowerCase().indexOf(word)).find(i => i >= 0)
    if (at === undefined) continue
    snippet = `${leaf.field ? `${readable(leaf.field)}: ` : ''}${around(text, at, SNIPPET_CHARS)}`
    break
  }
  return { collection: record.collection, key: record.key.slice(0, 500), spaceId: record.spaceId, updatedAt: record.updatedAt, title, snippet }
}

const noteTitle = (path: string) => (path.split('/').pop() ?? path).replace(/\.md$/, '')

/** Notes whose path holds every word of the query: a match in the name first, then the shortest path. */
export function noteMatches(paths: readonly string[], query: string, limit: number): NoteResult[] {
  const words = searchWords(query)
  const inName = (path: string) => (words.every(word => noteTitle(path).toLowerCase().includes(word)) ? 0 : 1)
  return paths
    .filter(path => words.every(word => path.toLowerCase().includes(word)))
    .sort((a, b) => inName(a) - inName(b) || a.length - b.length || a.localeCompare(b))
    .slice(0, limit)
    .map(path => ({ path: path.slice(0, 500), title: noteTitle(path).slice(0, TITLE_CHARS) }))
}

// The vault's note paths, or none: no vault connected, a Vault space from before listNotes(), or
// GitHub not answering. A search still answers with its records then.
async function notePaths(ctx: Pick<ToolContext, 'callSpace'>): Promise<string[]> {
  try {
    const listed = (await ctx.callSpace('vault', 'lib/notes', 'listNotes', [])) as { configured?: unknown; notes?: unknown } | null
    if (!listed || listed.configured !== true || !Array.isArray(listed.notes)) return []
    return listed.notes.flatMap(note => (note !== null && typeof note === 'object' && typeof (note as { path?: unknown }).path === 'string' ? [(note as { path: string }).path] : []))
  } catch (err) {
    // A refusal is the space's own answer (not available, too old). Anything else is worth a line.
    if (!(err instanceof ToolRefusal) && !(err instanceof SpaceMissing)) console.error('search: could not list the vault notes', err)
    return []
  }
}

/**
 * Records and notes for `query`, as this member. Notes are matched by name and path only: a
 * search inside their text is one of GitHub's ten code searches a minute, which typing would use
 * up for the whole workspace (the Vault view has a button for it).
 */
export async function workspaceSearch(ctx: Pick<ToolContext, 'data' | 'hidden' | 'callSpace' | 'catalog'>, query: string, limit: number): Promise<SearchResults> {
  const hidden = await ctx.hidden()
  const tsquery = prefixQuery(query)
  // callSpace refuses a hidden space too; asking here saves the call.
  const hasVault = ctx.catalog.spaces.some(space => space.folder === 'vault') && !hidden.folders.has('vault')
  const [records, paths] = await Promise.all([
    tsquery ? ctx.data.searchRecords(tsquery, [...hidden.spaceIds], limit, 'tsquery') : Promise.resolve([]),
    hasVault ? notePaths(ctx) : Promise.resolve([])
  ])
  return { records: records.map(record => recordResult(record, query)), notes: noteMatches(paths, query, limit) }
}
