// Tables people make in the app without code (docs/spaces.md, "A table without code"). Shared by
// the server, which checks everything the browser sends, and the browser, which uses the same
// rules to say what is wrong before it saves and to sort and filter what it shows.
//
// A table lives in the shared records (miso.records), so the Data page, search and the MCP tools
// read it like any other collection:
//   collection `tables`        key = the table's id, data = { name, home, columns }
//   collection `table.<id>`    key = a row key, data = { <column id>: value }
// Both carry the space the table belongs to in `space_id`, which is what row level security
// (miso.sees_space) checks. A column's id comes from its first name and never changes, so a
// rename doesn't touch the rows.
import type { TabRef } from './types'

export const TABLES_COLLECTION = 'tables'
export const MAX_ROWS = 1000
export const MAX_COLUMNS = 30
export const NAME_MAX = 80
export const COLUMN_NAME_MAX = 60
export const TEXT_MAX = 2000
export const OPTIONS_MAX = 50

export const COLUMN_TYPES = ['text', 'number', 'date', 'checkbox', 'choice', 'link'] as const
export type ColumnType = (typeof COLUMN_TYPES)[number]

export const TYPE_LABELS: Record<ColumnType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  checkbox: 'Checkbox',
  choice: 'Single choice',
  link: 'Link'
}

export type Column = { id: string; name: string; type: ColumnType; options?: string[] }
// `home`: the space (or subspace) the table was made in. A subspace's records are saved on its
// parent, as the store does for space code, so `home` is what tells a space's tables apart.
export type TableDef = { name: string; home: string; columns: Column[] }
export type CellValue = string | number | boolean | null
export type RowValues = Record<string, CellValue>

export type TableInfo = TableDef & { id: string; spaceId: string; updatedAt: string }
export type TableRow = { key: string; values: RowValues; updatedAt: string }
export type TableData = { table: TableInfo; rows: TableRow[] }

/** Something the person typed that can't be saved as it is. The message is written for them. */
export class TableError extends Error {}

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/
const ROW_KEY = /^r-[a-z0-9-]{1,40}$/
const REF = /^view:_table\/[a-z0-9][a-z0-9-]{0,62}$/

// A table's tab is `view:_table/<id>`: the shape miso.tabs already takes for a view, one tab per
// table and space. No space folder is named `_table` (the tools make folder names from letters,
// digits and hyphens), so the ref never names a view in the build.
export const rowsCollection = (tableId: string): string => `table.${tableId}`
export const tableRef = (tableId: string): TabRef => `view:_table/${tableId}`
export const isTableRef = (ref: string): boolean => REF.test(ref)
export const tableIdOfRef = (ref: string): string => ref.slice('view:_table/'.length)

/** A table tab's title: the name the server keeps in the tab's params. */
export function tableTabTitle(params: Record<string, unknown> | null | undefined): string {
  const name = params?.name
  return typeof name === 'string' && name.trim() ? name : 'Table'
}

function slug(text: string, max: number): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '')
}

function randomPart(length: number, random: () => number): string {
  let out = ''
  for (let i = 0; i < length; i++) out += Math.floor(random() * 36).toString(36)
  return out
}

/** `suppliers-x7k2p9`: readable on the Data page, and the random part keeps two "Suppliers" apart. */
export function newTableId(name: string, random: () => number = Math.random): string {
  return `${slug(name, 40) || 'table'}-${randomPart(6, random)}`
}

/** Sorts by the time it was made, so listing by key gives the rows in the order they were added. */
export function newRowKey(now: number = Date.now(), random: () => number = Math.random): string {
  return `r-${Math.max(0, Math.trunc(now)).toString(36).padStart(9, '0')}-${randomPart(4, random)}`
}

function cleanName(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new TableError(`${label} is needed.`)
  const name = value.replace(/\s+/g, ' ').trim()
  if (!name) throw new TableError(`${label} is needed.`)
  if (name.length > max) throw new TableError(`${label} can be ${max} characters at most.`)
  return name
}

export const parseTableName = (value: unknown): string => cleanName(value, 'A name for the table', NAME_MAX)

export function parseTableId(value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new TableError("That isn't a table.")
  return value
}

export function parseRowKey(value: unknown): string {
  if (typeof value !== 'string' || !ROW_KEY.test(value)) throw new TableError("That isn't a row of this table.")
  return value
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function parseOptions(value: unknown, column: string): string[] {
  if (!Array.isArray(value)) throw new TableError(`${column} needs at least one choice.`)
  const options: string[] = []
  for (const item of value) {
    const option = cleanName(item, `Each choice of ${column}`, COLUMN_NAME_MAX)
    if (options.some(o => o.toLowerCase() === option.toLowerCase())) throw new TableError(`${column} has the choice "${option}" twice.`)
    options.push(option)
  }
  if (options.length === 0) throw new TableError(`${column} needs at least one choice.`)
  if (options.length > OPTIONS_MAX) throw new TableError(`${column} can have ${OPTIONS_MAX} choices at most.`)
  return options
}

/**
 * The columns of a table as the browser sent them, checked. The order of the list is the order on
 * screen. An entry whose `id` names a column in `previous` is that column, renamed or with other
 * choices: its type stays. Any other entry is a new column and gets an id from its name. A column
 * of `previous` that is not in the list is removed.
 */
export function parseColumns(input: unknown, previous: readonly Column[] = []): Column[] {
  if (!Array.isArray(input)) throw new TableError('Send the columns as a list.')
  if (input.length > MAX_COLUMNS) throw new TableError(`A table can have ${MAX_COLUMNS} columns at most.`)
  const before = new Map(previous.map(c => [c.id, c]))
  const taken = new Set<string>()
  const names = new Set<string>()
  const kept: (Column | null)[] = []
  const entries = input.map(entry => {
    if (!isObject(entry)) throw new TableError('Each column needs a name and a type.')
    return entry
  })
  // Kept columns first, so a new column never takes the id of one that is still there.
  for (const entry of entries) {
    const old = typeof entry.id === 'string' ? before.get(entry.id) : undefined
    if (old && taken.has(old.id)) throw new TableError(`The column "${old.name}" is in the list twice.`)
    if (old) taken.add(old.id)
    kept.push(old ?? null)
  }
  return entries.map((entry, index) => {
    const name = cleanName(entry.name, 'A name for the column', COLUMN_NAME_MAX)
    if (names.has(name.toLowerCase())) throw new TableError(`There are two columns named "${name}". Give each column its own name.`)
    names.add(name.toLowerCase())
    const old = kept[index]
    const type = entry.type ?? old?.type
    if (typeof type !== 'string' || !(COLUMN_TYPES as readonly string[]).includes(type)) {
      throw new TableError(`The type of "${name}" must be one of: ${COLUMN_TYPES.join(', ')}.`)
    }
    if (old && old.type !== type) throw new TableError(`The type of "${old.name}" can't change. Add a new column instead.`)
    let id = old?.id
    if (!id) {
      const base = slug(name, 40) || 'column'
      id = base
      for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
      taken.add(id)
    }
    const column: Column = { id, name, type: type as ColumnType }
    if (column.type === 'choice') column.options = parseOptions(entry.options, name)
    return column
  })
}

/** A definition as it is stored, or null when the record isn't one (another space's `tables` collection). */
export function readTableDef(data: unknown): TableDef | null {
  if (!isObject(data) || typeof data.name !== 'string' || typeof data.home !== 'string' || !Array.isArray(data.columns)) return null
  try {
    return { name: parseTableName(data.name), home: data.home, columns: parseColumns(data.columns, data.columns as Column[]) }
  } catch {
    return null
  }
}

function parseDate(text: string, column: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null
  if (!match || !date || date.toISOString().slice(0, 10) !== text) throw new TableError(`${column} needs a date like 2026-03-31.`)
  return text
}

function parseLink(text: string, column: string): string {
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new TableError(`${column} needs a web address like example.com.`)
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname.includes('.') || /\s/.test(text)) {
    throw new TableError(`${column} needs a web address like example.com.`)
  }
  return withScheme
}

/**
 * One cell as typed or sent, turned into the value the column's type stores: a string for text,
 * date (YYYY-MM-DD) and link (with https:// added), a number, true or false, one of the choices.
 * Nothing typed is null (false for a checkbox). Throws a TableError that says what the column needs.
 */
export function coerceCell(column: Column, raw: unknown): CellValue {
  if (column.type === 'checkbox') {
    if (raw === null || raw === undefined || raw === '') return false
    if (typeof raw === 'boolean') return raw
    const word = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim().toLowerCase() : null
    if (word === 'true' || word === 'yes' || word === '1') return true
    if (word === 'false' || word === 'no' || word === '0') return false
    throw new TableError(`${column.name} is checked or not checked.`)
  }
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string' && typeof raw !== 'number') throw new TableError(`${column.name} can't hold that value.`)
  if (typeof raw === 'number' && !Number.isFinite(raw)) throw new TableError(`${column.name} needs a number.`)
  const text = String(raw).trim()
  if (text === '') return null
  if (text.length > TEXT_MAX) throw new TableError(`${column.name} can be ${TEXT_MAX} characters at most.`)
  switch (column.type) {
    case 'text':
      return typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trimEnd() : text
    case 'number': {
      if (typeof raw === 'number') return raw
      // 1200, -3.5 and 3,5. A thousands separator is left out, because 1.200 and 1,200 can't be told apart.
      const plain = text.replace(/\s/g, '')
      if (!/^[-+]?(\d+([.,]\d+)?|[.,]\d+)$/.test(plain)) throw new TableError(`${column.name} needs a number, and "${text}" isn't one.`)
      return Number(plain.replace(',', '.'))
    }
    case 'date':
      return parseDate(text, column.name)
    case 'choice': {
      const option = (column.options ?? []).find(o => o.toLowerCase() === text.toLowerCase())
      if (option === undefined) throw new TableError(`${column.name} must be one of: ${(column.options ?? []).join(', ')}.`)
      return option
    }
    case 'link':
      return parseLink(text, column.name)
  }
}

/** The cells of one save, by column id, each coerced to its column's type. A column the table doesn't have is refused. */
export function coerceValues(columns: readonly Column[], input: unknown): RowValues {
  if (!isObject(input)) throw new TableError('Send the values by column.')
  const byId = new Map(columns.map(c => [c.id, c]))
  const out: RowValues = {}
  for (const [id, raw] of Object.entries(input)) {
    const column = byId.get(id)
    if (!column) throw new TableError('That column is no longer in this table. Reload the table.')
    out[id] = coerceCell(column, raw)
  }
  return out
}

/** A stored row with only the cells of columns the table still has. Whatever else is in the record is dropped. */
export function readRowValues(columns: readonly Column[], data: unknown): RowValues {
  const out: RowValues = {}
  if (!isObject(data)) return out
  for (const column of columns) {
    const value = data[column.id]
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[column.id] = value
  }
  return out
}

export const isEmptyCell = (value: CellValue | undefined): boolean => value === null || value === undefined || value === '' || value === false

// --- Sort and filter (in the browser, over the rows it has) --------------------------------------

export type Sort = { columnId: string; direction: 'asc' | 'desc' }

function compareCells(column: Column, a: CellValue, b: CellValue): number {
  switch (column.type) {
    case 'number':
      return Number(a) - Number(b)
    case 'checkbox':
      return Number(a === true) - Number(b === true)
    case 'choice': {
      const options = column.options ?? []
      return options.indexOf(String(a)) - options.indexOf(String(b))
    }
    case 'date':
      return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
    default:
      return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  }
}

/**
 * The rows in the order of one column. Empty cells go last in both directions (an unchecked
 * checkbox is a value, not an empty cell); equal cells keep the order they were added in.
 */
export function sortRows<R extends { key: string; values: RowValues }>(rows: readonly R[], columns: readonly Column[], sort: Sort | null): R[] {
  const column = sort ? columns.find(c => c.id === sort.columnId) : undefined
  if (!sort || !column) return [...rows]
  const empty = (row: R) => (column.type === 'checkbox' ? false : isEmptyCell(row.values[column.id]))
  const sign = sort.direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const [ea, eb] = [empty(a), empty(b)]
    if (ea || eb) return ea === eb ? (a.key < b.key ? -1 : 1) : ea ? 1 : -1
    const order = compareCells(column, a.values[column.id] ?? null, b.values[column.id] ?? null)
    return order !== 0 ? order * sign : a.key < b.key ? -1 : 1
  })
}

export const FILTER_OPS = ['contains', 'is', 'above', 'below', 'empty', 'filled'] as const
export type FilterOp = (typeof FILTER_OPS)[number]
export type Filter = { columnId: string; op: FilterOp; value: string }

/** The comparisons a column's type offers, with the words for them. */
export function filterOps(type: ColumnType): { op: FilterOp; label: string }[] {
  const empty = [
    { op: 'empty' as const, label: 'is empty' },
    { op: 'filled' as const, label: 'is not empty' }
  ]
  switch (type) {
    case 'number':
      return [{ op: 'is', label: 'is' }, { op: 'above', label: 'is more than' }, { op: 'below', label: 'is less than' }, ...empty]
    case 'date':
      return [{ op: 'is', label: 'is' }, { op: 'above', label: 'is after' }, { op: 'below', label: 'is before' }, ...empty]
    case 'checkbox':
      return [{ op: 'filled', label: 'is checked' }, { op: 'empty', label: 'is not checked' }]
    case 'choice':
      return [{ op: 'is', label: 'is' }, ...empty]
    default:
      return [{ op: 'contains', label: 'contains' }, { op: 'is', label: 'is' }, ...empty]
  }
}

export const filterNeedsValue = (op: FilterOp): boolean => op !== 'empty' && op !== 'filled'

/**
 * The rows one filter lets through. A filter that isn't finished (no value yet, a value the
 * column can't hold, a column that is gone) lets every row through, so typing never empties the table.
 */
export function filterRows<R extends { values: RowValues }>(rows: readonly R[], columns: readonly Column[], filter: Filter | null): R[] {
  const column = filter ? columns.find(c => c.id === filter.columnId) : undefined
  if (!filter || !column || !filterOps(column.type).some(o => o.op === filter.op)) return [...rows]
  if (filter.op === 'empty') return rows.filter(r => isEmptyCell(r.values[column.id]))
  if (filter.op === 'filled') return rows.filter(r => !isEmptyCell(r.values[column.id]))
  const typed = filter.value.trim()
  if (!typed) return [...rows]
  if (filter.op === 'contains') {
    const needle = typed.toLowerCase()
    return rows.filter(r => String(r.values[column.id] ?? '').toLowerCase().includes(needle))
  }
  let wanted: CellValue
  try {
    // A link is compared as typed: "acme.com" should find https://acme.com.
    wanted = column.type === 'link' ? typed : coerceCell(column, typed)
  } catch {
    return [...rows]
  }
  if (wanted === null) return [...rows]
  return rows.filter(r => {
    const value = r.values[column.id]
    if (isEmptyCell(value) || value === undefined || value === null) return false
    if (filter.op === 'is') {
      if (column.type === 'text') return String(value).toLowerCase() === String(wanted).toLowerCase()
      if (column.type === 'link') return String(value).replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase() === typed.replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase()
      return value === wanted
    }
    const order = compareCells(column, value, wanted)
    return filter.op === 'above' ? order > 0 : order < 0
  })
}
