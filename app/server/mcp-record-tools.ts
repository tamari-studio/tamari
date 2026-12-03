// The tools on /api/mcp that add and change shared records (miso.records): create_record and
// update_record. The tools that read records are in server/mcp-tools.ts.
//
// Who may write what:
//   • The token must be made with "May change data" (miso.ai_tokens.edits_data). Every other token
//     is refused before anything is read.
//   • The write runs in the member's own Supabase session, like the reads. Row level security on
//     miso.records is the gate (a member, in a space they see), and the app's own hidden spaces
//     (lib/access.ts) are checked first, as for the reads.
//   • The database writes the version (miso.change_history, by trigger) with that session's
//     account as the actor, so History shows the member. It has no column for "through an AI
//     token", so that part is not recorded.
//
// There is no delete_record. A removed record's data stays in the history and @tamari/store can
// restore it, but neither the app nor these tools give a member a way to do that.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isHiddenSpace } from '../lib/access'
import { APP_NAME } from '../lib/brand'
import type { SharedRecord } from '../lib/types'
import { tool, ToolRefusal, type Tool, type ToolContext } from './mcp-tools'
import type { Db } from './supabase'

export const RECORD_DATA_MAX_CHARS = 100_000
export const RECORD_DATA_MAX_DEPTH = 20
const KEY_MAX = 200

export const READ_ONLY_DATA = `This connection token can only read records. To add or change them, make a new token in ${APP_NAME}'s Settings with "May change data" on, and connect with that one.`
const NOT_MEMBER = 'Only an active member of this workspace can change records.'
const NO_WRITES = 'This server cannot change records.'
const NOT_ALLOWED = "You can't save a record there: you don't have access to that space, or it isn't set up yet."
export const STALE =
  'Nothing was saved: this record changed, or was removed, after you read it. Call get_record again, apply your change to what the record holds now, and send the updatedAt it returns.'

// --- The writes, as the member -------------------------------------------------------

// 'taken': a record with that key is already in the collection. 'refused': the database said no
// (row level security, or a space it has no row for).
export type RecordWrites = {
  create(record: { collection: string; key: string; data: unknown; spaceId: string | null }): Promise<SharedRecord | 'taken' | 'refused'>
  // Saves only when the record's updated_at is still `updatedAt`. Null: it is not, or the record is gone.
  update(record: { collection: string; key: string; data: unknown; updatedAt: string }): Promise<SharedRecord | 'refused' | null>
}

type RecordRow = { collection: string; key: string; data: unknown; space_id: string | null; updated_at: string }
const toRecord = (r: RecordRow): SharedRecord => ({ collection: r.collection, key: r.key, data: r.data, spaceId: r.space_id, updatedAt: r.updated_at })

// Postgres: no privilege or a row level security check that failed, and a space_id with no space row.
const REFUSED = new Set(['42501', '23503'])
const UNIQUE = '23505'

// `client` is the member's own session (userClient), never a service account's: row level security
// decides, and the history trigger takes the actor from the session. The rows have the shape
// @tamari/store writes (collection, key, data, space_id).
export function supabaseRecordWrites(client: Db, userId: string): RecordWrites {
  const columns = 'collection, key, data, space_id, updated_at'
  return {
    async create({ collection, key, data, spaceId }) {
      // An insert, not the store's upsert: a key that is taken must not be overwritten.
      const { data: row, error } = await client.from('records').insert({ collection, key, data, space_id: spaceId }).select(columns).single<RecordRow>()
      if (error?.code === UNIQUE) return 'taken'
      if (error?.code && REFUSED.has(error.code)) return 'refused'
      if (error || !row) throw new Error(`creating a record: ${error?.message ?? 'no row'}`)
      return toRecord(row)
    },
    async update({ collection, key, data, updatedAt }) {
      // One statement: the row is changed only while it still has the updated_at the caller read
      // (records_touch sets a new one on every update).
      const { data: rows, error } = await client
        .from('records')
        .update({ data, updated_by: userId })
        .eq('collection', collection)
        .eq('key', key)
        .eq('updated_at', updatedAt)
        .select(columns)
      if (error?.code && REFUSED.has(error.code)) return 'refused'
      if (error) throw new Error(`updating a record: ${error.message}`)
      const row = ((rows ?? []) as RecordRow[])[0]
      return row ? toRecord(row) : null
    }
  }
}

// --- Checking what the AI sent ---------------------------------------------------------

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

// Postgres jsonb takes no NUL character and no half of a surrogate pair.
const BAD_TEXT = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

function problemIn(value: unknown, depth: number): string | null {
  if (value === null || typeof value === 'boolean') return null
  if (typeof value === 'number') return Number.isFinite(value) ? null : 'a number must be finite'
  if (typeof value === 'string') return BAD_TEXT.test(value) ? 'text must not hold a NUL character or half a surrogate pair' : null
  if (depth >= RECORD_DATA_MAX_DEPTH) return `it is nested deeper than ${RECORD_DATA_MAX_DEPTH} levels`
  if (Array.isArray(value)) {
    for (const item of value) {
      const problem = problemIn(item, depth + 1)
      if (problem) return problem
    }
    return null
  }
  if (!isPlainObject(value)) return 'only JSON values are allowed: text, numbers, true, false, null, lists and objects'
  for (const [name, item] of Object.entries(value)) {
    if (BAD_TEXT.test(name)) return 'a field name must not hold a NUL character or half a surrogate pair'
    const problem = problemIn(item, depth + 1)
    if (problem) return problem
  }
  return null
}

// What is wrong with a record's data, in words for the AI; null when it can be saved.
export function recordDataProblem(data: unknown): string | null {
  if (!isPlainObject(data)) return 'data is a JSON object with the fields of the record.'
  if (Object.keys(data).length === 0) return 'data needs at least one field.'
  const problem = problemIn(data, 0)
  if (problem) return `data can't be saved: ${problem}.`
  const size = JSON.stringify(data).length
  return size > RECORD_DATA_MAX_CHARS ? `data is ${size} characters as JSON; a record holds at most ${RECORD_DATA_MAX_CHARS}.` : null
}

const collectionName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,99}$/, 'A collection name is lowercase letters, digits, dots, dashes and underscores.')
  .describe('The collection name, from list_collections.')

const recordData = (what: string) =>
  z
    .record(z.string(), z.unknown())
    .superRefine((data, check) => {
      const problem = recordDataProblem(data)
      if (problem) check.addIssue({ code: 'custom', message: problem })
    })
    .describe(`${what} A JSON object, at most ${RECORD_DATA_MAX_CHARS} characters as JSON.`)

// As Supabase returns a timestamp, or the same moment written with Z.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/

// --- The tools ---------------------------------------------------------------------------

// The token's switch, then the member as they are now (past the sign-in cache), then the writer.
async function writer(ctx: ToolContext): Promise<RecordWrites> {
  if (!ctx.editsData) throw new ToolRefusal(READ_ONLY_DATA)
  if (!ctx.currentTier || !(await ctx.currentTier())) throw new ToolRefusal(NOT_MEMBER)
  if (!ctx.recordWrites) throw new ToolRefusal(NO_WRITES)
  return ctx.recordWrites()
}

const saved = (record: SharedRecord, what: 'created' | 'updated') => ({
  [what]: true,
  collection: record.collection,
  key: record.key.slice(0, 500),
  spaceId: record.spaceId,
  updatedAt: record.updatedAt
})

export const RECORD_TOOLS: Tool[] = [
  tool({
    name: 'create_record',
    title: 'Add a shared record',
    writes: true,
    description:
      'Adds one record to a collection of shared records that already exists. The record is saved at once and the whole team sees it in the app right away: nobody reviews it first, so add only what the person asked for. It never overwrites: a key that is taken is refused. Look at a few records with list_records first and give the new one the same fields. Needs a token made with "May change data". The result is short: the key and updatedAt of the new record.',
    input: {
      collection: collectionName,
      data: recordData('The fields of the new record.'),
      key: z
        .string()
        .min(1)
        .max(KEY_MAX)
        .regex(/^\S(?:.*\S)?$/s, 'A key does not start or end with a space.')
        .regex(/^[^\u0000-\u001f\u007f]+$/, 'A key is one line of text.')
        .optional()
        .describe(`The key of the new record, 1 to ${KEY_MAX} characters, in the style of the collection's other keys. Leave out to get a random one.`),
      space: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("The id or slug of the space the record belongs to, from list_spaces. Leave out to use the space of the collection's newest record.")
    },
    run: async (ctx, { collection, data, key, space }) => {
      const writes = await writer(ctx)
      const hidden = await ctx.hidden()
      const [newest] = await ctx.data.records(collection, [...hidden.spaceIds], 1)
      // The same answer for a collection whose records are all in spaces this member doesn't see.
      if (!newest) throw new ToolRefusal(`There is no collection "${collection}" that you can see. list_collections has the names. A new collection is made by a space, not here.`)
      let spaceId = newest.spaceId
      if (space !== undefined) {
        const rows = (await ctx.data.spaces()).filter(r => !isHiddenSpace(hidden, { id: r.id, folder: r.folder, parentId: r.parent_id }))
        const found = rows.find(r => r.id === space) ?? rows.find(r => r.slug === space)
        if (!found) throw new ToolRefusal(`There is no space "${space.slice(0, 80)}" that you have access to. Use list_spaces to see yours.`)
        spaceId = found.id
      }
      const made = await writes.create({ collection, key: key ?? randomUUID(), data, spaceId })
      if (made === 'taken') throw new ToolRefusal(`Nothing was saved: the key "${(key ?? '').slice(0, 80)}" is already used in ${collection}. Choose another key, or change that record with update_record.`)
      if (made === 'refused') throw new ToolRefusal(NOT_ALLOWED)
      return saved(made, 'created')
    }
  }),
  tool({
    name: 'update_record',
    title: 'Change a shared record',
    writes: true,
    destructive: true,
    description:
      'Changes one shared record. The change is saved at once and the whole team sees it in the app right away: nobody reviews it first, so change only what the person asked for. Read the record with get_record first and send its updatedAt: when someone changed the record after you read it, nothing is saved and you are told to read it again. mode "merge" (the default) sets the top-level fields you send and keeps the others; mode "replace" makes data the whole record, so send every field, and do not use it on a record that get_record cut off. The version before your change stays in the history. Needs a token made with "May change data". The result is short: the new updatedAt.',
    input: {
      collection: collectionName,
      key: z.string().min(1).max(500).describe('The record key, from list_records or search_records.'),
      updatedAt: z
        .string()
        .max(40)
        .regex(TIMESTAMP, 'updatedAt is the "updatedAt" that get_record returned for this record, unchanged.')
        .describe('The "updatedAt" that get_record returned for this record, unchanged.'),
      data: recordData('The fields to set (merge), or the whole record (replace).'),
      mode: z.enum(['merge', 'replace']).optional().describe('"merge" (default): set these top-level fields and keep the rest. "replace": data becomes the whole record.')
    },
    run: async (ctx, { collection, key, updatedAt, data, mode }) => {
      const writes = await writer(ctx)
      const [hidden, current] = await Promise.all([ctx.hidden(), ctx.data.record(collection, key)])
      // The same answer for a record of a space this member doesn't see as for one that isn't there.
      if (!current || (current.spaceId !== null && hidden.spaceIds.has(current.spaceId))) {
        throw new ToolRefusal(`There is no record "${key.slice(0, 80)}" in ${collection} that you can see.`)
      }
      if (Date.parse(current.updatedAt) !== Date.parse(updatedAt)) throw new ToolRefusal(STALE)
      let next: unknown = data
      if (mode !== 'replace') {
        if (!isPlainObject(current.data)) throw new ToolRefusal('This record is not an object with fields, so there is nothing to merge into. Send the whole record with mode "replace".')
        next = { ...current.data, ...data }
        const problem = recordDataProblem(next)
        if (problem) throw new ToolRefusal(`Nothing was saved. With your fields merged in, ${problem}`)
      }
      // The database compares with the updatedAt the AI sent, to the microsecond, in the same
      // statement as the write: a change between the read above and here is caught too.
      const done = await writes.update({ collection, key, data: next, updatedAt })
      if (done === 'refused') throw new ToolRefusal(NOT_ALLOWED)
      if (!done) throw new ToolRefusal(STALE)
      return saved(done, 'updated')
    }
  })
]
