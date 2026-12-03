import { expect, test } from 'bun:test'

import {
  MAX_COLUMNS,
  TableError,
  coerceCell,
  coerceValues,
  filterOps,
  filterRows,
  isTableRef,
  newRowKey,
  newTableId,
  parseColumns,
  parseRowKey,
  parseTableId,
  parseTableName,
  readRowValues,
  readTableDef,
  sortRows,
  tableIdOfRef,
  tableRef,
  tableTabTitle,
  type Column,
  type FilterOp,
  type RowValues
} from './tables'

const col = (type: Column['type'], patch: Partial<Column> = {}): Column => ({ id: type, name: type[0]!.toUpperCase() + type.slice(1), type, ...patch })
const stage = col('choice', { id: 'stage', name: 'Stage', options: ['New', 'Signed', 'Lost'] })

test('a table tab ref names the table, and only refs of that shape count', () => {
  expect(tableRef('suppliers-x7k2p9')).toBe('view:_table/suppliers-x7k2p9')
  expect(tableIdOfRef('view:_table/suppliers-x7k2p9')).toBe('suppliers-x7k2p9')
  expect(isTableRef('view:_table/suppliers-x7k2p9')).toBe(true)
  for (const ref of ['widgets', 'view:tamari/activity', 'view:_table/', 'view:_table/Has Space', 'view:_table/a/b', 'view:tables/x', 'view:table/suppliers-x7k2p9']) expect(isTableRef(ref)).toBe(false)
  expect(tableTabTitle({ name: 'Suppliers' })).toBe('Suppliers')
  expect(tableTabTitle(null)).toBe('Table')
  expect(tableTabTitle({ name: 7 })).toBe('Table')
})

test('a table id is the name as a slug plus a random part, and always a valid id', () => {
  const random = () => 0.5
  expect(newTableId('Suppliers 2026', random)).toBe('suppliers-2026-iiiiii')
  expect(newTableId('Crème brûlée', random)).toBe('creme-brulee-iiiiii')
  expect(newTableId('!!!', random)).toBe('table-iiiiii')
  expect(parseTableId(newTableId('x'.repeat(80)))).toHaveLength(47)
  for (const bad of ['', 'Has-Caps', '../x', 'a b', 7, null, 'x'.repeat(64)]) expect(() => parseTableId(bad)).toThrow(TableError)
})

test('row keys sort in the order the rows were added', () => {
  const keys = [newRowKey(1_000), newRowKey(2_000_000_000_000), newRowKey(1_800_000_000_000)]
  expect([...keys].sort()).toEqual([keys[0]!, keys[2]!, keys[1]!])
  for (const key of keys) expect(parseRowKey(key)).toBe(key)
  for (const bad of ['', 'x-1', 'r-', 'r-A', 'r-../x', 5, undefined]) expect(() => parseRowKey(bad)).toThrow(TableError)
})

test('a table name is trimmed, needed and at most 80 characters', () => {
  expect(parseTableName('  Our   suppliers ')).toBe('Our suppliers')
  expect(() => parseTableName('   ')).toThrow('A name for the table is needed.')
  expect(() => parseTableName(undefined)).toThrow('A name for the table is needed.')
  expect(() => parseTableName('x'.repeat(81))).toThrow('80 characters at most')
})

test('new columns get an id from their name, and two names never share one', () => {
  expect(parseColumns([{ name: ' Company  name ', type: 'text' }, { name: 'Rating', type: 'number' }, { name: '評価', type: 'date' }, { name: 'Column', type: 'text' }])).toEqual([
    { id: 'company-name', name: 'Company name', type: 'text' },
    { id: 'rating', name: 'Rating', type: 'number' },
    { id: 'column', name: '評価', type: 'date' },
    { id: 'column-2', name: 'Column', type: 'text' }
  ])
})

test('a kept column keeps its id and type through a rename and a reorder, and a removed one is gone', () => {
  const before = parseColumns([{ name: 'Name', type: 'text' }, { name: 'Rating', type: 'number' }, { name: 'Site', type: 'link' }])
  const after = parseColumns([{ id: 'site', name: 'Website' }, { id: 'name', name: 'Name', type: 'text' }, { name: 'Rating', type: 'text' }], before)
  // The new "Rating" is another column: the old one was left out, so its id is free again.
  expect(after).toEqual([
    { id: 'site', name: 'Website', type: 'link' },
    { id: 'name', name: 'Name', type: 'text' },
    { id: 'rating', name: 'Rating', type: 'text' }
  ])
  // An id the browser made up is not trusted: it is a new column with an id from its name.
  expect(parseColumns([{ id: '../secret', name: 'Notes', type: 'text' }], before)).toEqual([{ id: 'notes', name: 'Notes', type: 'text' }])
  // A new column next to a kept one with the same slug gets the next free id.
  expect(parseColumns([{ id: 'name', name: 'Full name' }, { name: 'Name', type: 'text' }], before).map(c => c.id)).toEqual(['name', 'name-2'])
})

test('columns are refused when the list, a name, a type or the choices are wrong', () => {
  const before = parseColumns([{ name: 'Name', type: 'text' }])
  expect(() => parseColumns('nope')).toThrow('Send the columns as a list.')
  expect(() => parseColumns([null])).toThrow('Each column needs a name and a type.')
  expect(() => parseColumns([{ name: '', type: 'text' }])).toThrow('A name for the column is needed.')
  expect(() => parseColumns([{ name: 'x'.repeat(61), type: 'text' }])).toThrow('60 characters at most')
  expect(() => parseColumns([{ name: 'A', type: 'formula' }])).toThrow('The type of "A" must be one of')
  expect(() => parseColumns([{ name: 'A' }])).toThrow('The type of "A" must be one of')
  expect(() => parseColumns([{ name: 'A', type: 'text' }, { name: 'a', type: 'number' }])).toThrow('two columns named "a"')
  expect(() => parseColumns([{ id: 'name', name: 'Name', type: 'number' }], before)).toThrow(`The type of "Name" can't change.`)
  expect(() => parseColumns([{ id: 'name', name: 'A' }, { id: 'name', name: 'B' }], before)).toThrow('is in the list twice')
  expect(() => parseColumns([{ name: 'Stage', type: 'choice' }])).toThrow('Stage needs at least one choice.')
  expect(() => parseColumns([{ name: 'Stage', type: 'choice', options: [] }])).toThrow('Stage needs at least one choice.')
  expect(() => parseColumns([{ name: 'Stage', type: 'choice', options: ['New', 'new'] }])).toThrow('has the choice "new" twice')
  expect(() => parseColumns([{ name: 'Stage', type: 'choice', options: [3] }])).toThrow('Each choice of Stage is needed.')
  expect(() => parseColumns(Array.from({ length: MAX_COLUMNS + 1 }, (_, i) => ({ name: `C${i}`, type: 'text' })))).toThrow('30 columns at most')
  // Choices are only kept on a choice column.
  expect(parseColumns([{ name: 'Notes', type: 'text', options: ['x'] }])).toEqual([{ id: 'notes', name: 'Notes', type: 'text' }])
  expect(parseColumns([{ name: 'Stage', type: 'choice', options: [' New ', 'Signed'] }])[0]!.options).toEqual(['New', 'Signed'])
})

test('a stored definition is read back, and a record that is not one is ignored', () => {
  const def = { name: 'Suppliers', home: 'sp-ops', columns: [{ id: 'name', name: 'Name', type: 'text' }, stage] }
  expect(readTableDef(def)).toEqual(def as ReturnType<typeof readTableDef>)
  for (const other of [null, 'x', [], {}, { name: 'A', columns: [] }, { name: 'A', home: 'sp', columns: [{ name: 'A', type: 'formula' }] }]) expect(readTableDef(other)).toBeNull()
})

test('text is kept as typed, without trailing space, and nothing typed is empty', () => {
  expect(coerceCell(col('text'), '  Acme \r\nLtd  ')).toBe('  Acme \nLtd')
  expect(coerceCell(col('text'), 42)).toBe('42')
  expect(coerceCell(col('text'), '   ')).toBeNull()
  expect(coerceCell(col('text'), null)).toBeNull()
  expect(() => coerceCell(col('text'), 'x'.repeat(2001))).toThrow('2000 characters at most')
  expect(() => coerceCell(col('text'), { a: 1 })).toThrow("Text can't hold that value.")
  expect(() => coerceCell(col('text'), true)).toThrow("Text can't hold that value.")
})

test('a number takes digits with a point or a comma, and says what is not a number', () => {
  const number = col('number')
  expect(coerceCell(number, '1200')).toBe(1200)
  expect(coerceCell(number, ' -3.5 ')).toBe(-3.5)
  expect(coerceCell(number, '3,5')).toBe(3.5)
  expect(coerceCell(number, '.5')).toBe(0.5)
  expect(coerceCell(number, '12 000')).toBe(12000)
  expect(coerceCell(number, 7)).toBe(7)
  expect(coerceCell(number, 0)).toBe(0)
  expect(coerceCell(number, '')).toBeNull()
  for (const bad of ['abc', '1.200,50', '1e5', '12kg', '--1']) expect(() => coerceCell(number, bad)).toThrow(`Number needs a number, and "${bad}" isn't one.`)
  expect(() => coerceCell(number, Number.NaN)).toThrow('Number needs a number.')
  expect(() => coerceCell(number, Number.POSITIVE_INFINITY)).toThrow('Number needs a number.')
})

test('a date is a real day written YYYY-MM-DD', () => {
  expect(coerceCell(col('date'), '2026-03-31')).toBe('2026-03-31')
  expect(coerceCell(col('date'), '2028-02-29')).toBe('2028-02-29')
  expect(coerceCell(col('date'), '')).toBeNull()
  for (const bad of ['2026-02-30', '31/03/2026', '2026-3-1', 'tomorrow', '2026-13-01']) expect(() => coerceCell(col('date'), bad)).toThrow('Date needs a date like 2026-03-31.')
})

test('a checkbox is true or false, never empty', () => {
  const box = col('checkbox')
  for (const yes of [true, 'true', 'Yes', '1', 1]) expect(coerceCell(box, yes)).toBe(true)
  for (const no of [false, 'false', 'no', '0', 0, '', null, undefined]) expect(coerceCell(box, no)).toBe(false)
  expect(() => coerceCell(box, 'maybe')).toThrow('Checkbox is checked or not checked.')
  expect(() => coerceCell(box, {})).toThrow('Checkbox is checked or not checked.')
})

test('a choice is one of the column’s choices, whatever the capitals', () => {
  expect(coerceCell(stage, 'signed')).toBe('Signed')
  expect(coerceCell(stage, '')).toBeNull()
  expect(() => coerceCell(stage, 'Maybe')).toThrow('Stage must be one of: New, Signed, Lost.')
})

test('a link is a web address, with https:// added when it is left out', () => {
  const link = col('link')
  expect(coerceCell(link, 'acme.com/about')).toBe('https://acme.com/about')
  expect(coerceCell(link, 'http://acme.com')).toBe('http://acme.com')
  expect(coerceCell(link, '')).toBeNull()
  for (const bad of ['javascript:alert(1)', 'mailto:a@b.co', 'not a link', 'localhost', 'file:///etc/passwd']) expect(() => coerceCell(link, bad)).toThrow('Link needs a web address like example.com.')
})

test('the cells of one save are coerced by column, and an unknown column is refused', () => {
  const columns = [col('text', { id: 'name' }), col('number', { id: 'rating' }), col('checkbox', { id: 'active' })]
  expect(coerceValues(columns, { name: 'Acme', rating: '4,5', active: 'yes' })).toEqual({ name: 'Acme', rating: 4.5, active: true })
  expect(coerceValues(columns, { rating: '' })).toEqual({ rating: null })
  expect(coerceValues(columns, {})).toEqual({})
  expect(() => coerceValues(columns, { secret: 'x' })).toThrow('That column is no longer in this table.')
  expect(() => coerceValues(columns, JSON.parse('{"__proto__":"x"}'))).toThrow('That column is no longer in this table.')
  expect(() => coerceValues(columns, { constructor: 'y' })).toThrow('That column is no longer in this table.')
  for (const bad of [null, 'x', [], 3]) expect(() => coerceValues(columns, bad)).toThrow('Send the values by column.')
})

test('a stored row gives only the cells of columns the table has', () => {
  const columns = [col('text', { id: 'name' }), col('number', { id: 'rating' })]
  expect(readRowValues(columns, { name: 'Acme', rating: 4, gone: 'x', nested: { a: 1 } })).toEqual({ name: 'Acme', rating: 4 })
  expect(readRowValues(columns, { name: { evil: true } })).toEqual({})
  expect(readRowValues(columns, 'not a row')).toEqual({})
})

const columns: Column[] = [col('text', { id: 'name' }), col('number', { id: 'rating' }), col('date', { id: 'since' }), col('checkbox', { id: 'active' }), stage, col('link', { id: 'site' })]
const row = (key: string, values: RowValues) => ({ key, values })
const rows = [
  row('r-1', { name: 'beta 10', rating: 3, since: '2026-01-05', active: true, stage: 'Lost', site: 'https://beta.example' }),
  row('r-2', { name: 'Alpha', rating: 12, since: '2024-11-30', active: false, stage: 'New', site: null }),
  row('r-3', { name: null, rating: null, since: null, stage: null }),
  row('r-4', { name: 'beta 9', rating: -1, since: '2025-06-01', active: true, stage: 'Signed', site: 'https://acme.com/' }),
  row('r-5', { name: 'alpha', rating: 3, since: '2026-01-05', active: false, stage: 'New', site: 'http://acme.com' })
]
const keys = (list: { key: string }[]) => list.map(r => r.key.slice(2)).join('')
const sorted = (columnId: string, direction: 'asc' | 'desc') => keys(sortRows(rows, columns, { columnId, direction }))

test('rows sort by a column in its own way, with empty cells last both ways', () => {
  // Text ignores capitals and reads "9" before "10"; equal cells stay in the order added.
  expect(sorted('name', 'asc')).toBe('25413')
  expect(sorted('name', 'desc')).toBe('14253')
  expect(sorted('rating', 'asc')).toBe('41523')
  expect(sorted('rating', 'desc')).toBe('21543')
  expect(sorted('since', 'asc')).toBe('24153')
  // A choice sorts in the order of its choices, not the alphabet.
  expect(sorted('stage', 'asc')).toBe('25413')
  // An unchecked box is a value: it sorts first, not last with the empty cells.
  expect(sorted('active', 'asc')).toBe('23514')
  expect(sorted('active', 'desc')).toBe('14235')
})

test('no sort, or a sort on a column that is gone, leaves the rows as they are and never changes the list given', () => {
  expect(keys(sortRows(rows, columns, null))).toBe('12345')
  expect(keys(sortRows(rows, columns, { columnId: 'gone', direction: 'asc' }))).toBe('12345')
  sortRows(rows, columns, { columnId: 'rating', direction: 'asc' })
  expect(keys(rows)).toBe('12345')
})

const filtered = (columnId: string, op: FilterOp, value = '') => keys(filterRows(rows, columns, { columnId, op, value }))

test('a filter compares in the column’s own way', () => {
  expect(filtered('name', 'contains', 'BETA')).toBe('14')
  expect(filtered('name', 'is', 'alpha')).toBe('25')
  expect(filtered('rating', 'is', '3')).toBe('15')
  expect(filtered('rating', 'above', '2,5')).toBe('125')
  expect(filtered('rating', 'below', '3')).toBe('4')
  expect(filtered('since', 'above', '2025-06-01')).toBe('15')
  expect(filtered('since', 'below', '2025-06-01')).toBe('2')
  expect(filtered('stage', 'is', 'new')).toBe('25')
  expect(filtered('site', 'contains', 'acme')).toBe('45')
  expect(filtered('site', 'is', 'acme.com')).toBe('45')
  expect(filtered('active', 'filled')).toBe('14')
  expect(filtered('active', 'empty')).toBe('235')
  expect(filtered('name', 'empty')).toBe('3')
  expect(filtered('site', 'filled')).toBe('145')
})

test('an unfinished filter lets every row through', () => {
  expect(keys(filterRows(rows, columns, null))).toBe('12345')
  expect(filtered('rating', 'above', '')).toBe('12345')
  expect(filtered('rating', 'above', 'lots')).toBe('12345')
  expect(filtered('since', 'is', '2026-02-30')).toBe('12345')
  expect(filtered('gone', 'is', 'x')).toBe('12345')
  // A comparison the column's type doesn't offer.
  expect(filtered('stage', 'above', 'New')).toBe('12345')
  expect(filtered('active', 'contains', 'true')).toBe('12345')
})

test('each type offers its own comparisons', () => {
  expect(filterOps('text').map(o => o.op)).toEqual(['contains', 'is', 'empty', 'filled'])
  expect(filterOps('number').map(o => o.label)).toEqual(['is', 'is more than', 'is less than', 'is empty', 'is not empty'])
  expect(filterOps('date').map(o => o.label)).toEqual(['is', 'is after', 'is before', 'is empty', 'is not empty'])
  expect(filterOps('checkbox').map(o => o.label)).toEqual(['is checked', 'is not checked'])
  expect(filterOps('choice').map(o => o.op)).toEqual(['is', 'empty', 'filled'])
})
