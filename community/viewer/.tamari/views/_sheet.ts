// A workbook as plain rows the view can draw: formatted text per cell, merges as spans, and caps so
// a big sheet can't freeze the tab. SheetJS reads; nothing here touches the DOM.
import { read, utils, type CellObject, type WorkSheet } from 'xlsx'

export const MAX_ROWS = 1000
export const MAX_COLS = 50

export type Cell = {
  text: string
  colSpan?: number
  rowSpan?: number
  fill?: string
}
/** null marks a cell covered by a merge. */
export type Row = (Cell | null)[]
export type Grid = {
  name: string
  columns: string[]
  /** Pixel widths from the file, where it has them. */
  widths: (number | undefined)[]
  rows: Row[]
  /** 0-based sheet row of rows[0]; a used range can start below row 1. */
  firstRow: number
  totalRows: number
  totalCols: number
}

/** The text Excel shows: the formatted value, blank for a formula with no saved result. */
export function cellText(cell: CellObject | undefined): string {
  if (!cell || cell.t === 'z') return ''
  if (cell.w !== undefined) return cell.w
  return cell.v === undefined || cell.v === null ? '' : String(cell.v)
}

function fillOf(cell: CellObject | undefined): string | undefined {
  const s = cell?.s as { patternType?: string; fgColor?: { rgb?: string } } | undefined
  const rgb = s?.patternType === 'solid' ? s.fgColor?.rgb : undefined
  return rgb && /^[0-9a-f]{6}$/i.test(rgb) ? `#${rgb}` : undefined
}

export function toGrid(name: string, ws: WorkSheet): Grid {
  const ref = ws['!ref']
  const full = utils.decode_range(ws['!fullref'] ?? ref ?? 'A1:A1')
  const range = utils.decode_range(ref ?? 'A1:A1')
  const lastRow = Math.min(range.e.r, range.s.r + MAX_ROWS - 1)
  const lastCol = Math.min(range.e.c, range.s.c + MAX_COLS - 1)
  const rows: Row[] = []
  if (ref) {
    for (let r = range.s.r; r <= lastRow; r++) {
      const row: Row = []
      for (let c = range.s.c; c <= lastCol; c++) {
        const cell = ws[utils.encode_cell({ r, c })] as CellObject | undefined
        row.push({ text: cellText(cell), fill: fillOf(cell) })
      }
      rows.push(row)
    }
    for (const m of ws['!merges'] ?? []) {
      const top = m.s.r - range.s.r
      const left = m.s.c - range.s.c
      if (top < 0 || left < 0 || top >= rows.length || left > lastCol - range.s.c) continue
      const bottom = Math.min(m.e.r - range.s.r, rows.length - 1)
      const right = Math.min(m.e.c - range.s.c, lastCol - range.s.c)
      for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) rows[r]![c] = null
      rows[top]![left] = {
        ...cellOrEmpty(ws, m.s.r, m.s.c),
        rowSpan: bottom - top + 1,
        colSpan: right - left + 1
      }
    }
  }
  const cols = ws['!cols'] ?? []
  const columns: string[] = []
  const widths: (number | undefined)[] = []
  for (let c = range.s.c; c <= lastCol; c++) {
    columns.push(utils.encode_col(c))
    widths.push(cols[c]?.wpx ?? (cols[c]?.wch ? Math.round(cols[c]!.wch! * 7 + 5) : undefined))
  }
  return {
    name,
    columns,
    widths,
    rows,
    firstRow: range.s.r,
    totalRows: full.e.r - full.s.r + 1,
    totalCols: full.e.c - full.s.c + 1
  }
}

function cellOrEmpty(ws: WorkSheet, r: number, c: number): Cell {
  const cell = ws[utils.encode_cell({ r, c })] as CellObject | undefined
  return { text: cellText(cell), fill: fillOf(cell) }
}

/** Every sheet of a workbook. Reads at most MAX_ROWS rows per sheet; `!fullref` keeps the real size. */
export function readWorkbook(bytes: ArrayBuffer | Uint8Array): Grid[] {
  const wb = read(bytes, {
    type: 'array',
    cellStyles: true,
    cellNF: true,
    sheetRows: MAX_ROWS
  })
  return wb.SheetNames.map(name => toGrid(name, wb.Sheets[name]!))
}
