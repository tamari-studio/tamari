import { expect, test } from 'bun:test'
import { utils, write } from 'xlsx'
import { cellText, MAX_COLS, MAX_ROWS, readWorkbook } from './_sheet'

function book(sheets: Record<string, ReturnType<typeof utils.aoa_to_sheet>>): Uint8Array {
  const wb = utils.book_new()
  for (const [name, ws] of Object.entries(sheets)) utils.book_append_sheet(wb, ws, name)
  return new Uint8Array(write(wb, { type: 'array', bookType: 'xlsx' }))
}

test('shows formatted text, merges as spans, and every sheet', () => {
  const ws = utils.aoa_to_sheet([
    ['Item', 'Cost', 'Merged', ''],
    ['Venue', 1234.5]
  ])
  ws.B2!.z = '#,##0.00 "kr"'
  ws['!merges'] = [utils.decode_range('C1:D1')]
  ws['!cols'] = [{ wpx: 120 }]
  const [budget, notes] = readWorkbook(book({ Budget: ws, Notes: utils.aoa_to_sheet([['Second sheet']]) }))
  expect(budget!.name).toBe('Budget')
  expect(budget!.columns).toEqual(['A', 'B', 'C', 'D'])
  expect(budget!.widths[0]).toBe(120)
  expect(budget!.rows[1]![1]!.text).toBe('1,234.50 kr')
  expect(budget!.rows[0]![2]).toMatchObject({
    text: 'Merged',
    colSpan: 2,
    rowSpan: 1
  })
  expect(budget!.rows[0]![3]).toBeNull()
  expect(notes!.rows[0]![0]!.text).toBe('Second sheet')
})

test('a formula with no saved result is a blank cell', () => {
  expect(cellText({ t: 'z', f: 'B2' })).toBe('')
  expect(cellText(undefined)).toBe('')
  expect(cellText({ t: 'n', v: 3 })).toBe('3')
})

test('a big sheet is cut to the caps and keeps its real size', () => {
  const rows = Array.from({ length: MAX_ROWS + 20 }, (_, r) => Array.from({ length: MAX_COLS + 5 }, (_, c) => r * 100 + c))
  const [grid] = readWorkbook(book({ Big: utils.aoa_to_sheet(rows) }))
  expect(grid!.rows.length).toBe(MAX_ROWS)
  expect(grid!.columns.length).toBe(MAX_COLS)
  expect(grid!.totalRows).toBe(MAX_ROWS + 20)
  expect(grid!.totalCols).toBe(MAX_COLS + 5)
})

test('a sheet whose used range starts below row 1 keeps its row numbers', () => {
  const [grid] = readWorkbook(book({ Low: { B4: { t: 's', v: 'x' }, '!ref': 'B4:B4' } }))
  expect(grid!.firstRow).toBe(3)
  expect(grid!.columns).toEqual(['B'])
})

test('an empty sheet has no rows', () => {
  const [grid] = readWorkbook(book({ Empty: utils.aoa_to_sheet([]) }))
  expect(grid!.rows).toEqual([])
})
