// A table someone made in the app (docs/spaces.md, "A table without code"): its tab's content.
// Columns and rows are edited in place and saved as you go; sort and filter only change what this
// browser shows. The rules for names, types and values are in app/lib/tables.ts, the same ones the
// server checks with.
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowLeft,
  IconArrowRight,
  IconArrowUp,
  IconCalendar,
  IconCheck,
  IconCircleDot,
  IconDots,
  IconExternalLink,
  IconFilter,
  IconLetterCase,
  IconLink,
  IconNumber123,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconSquareCheck,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import { memo, useCallback, useEffect, useMemo, useState, type ComponentType } from 'react'
import {
  COLUMN_NAME_MAX,
  COLUMN_TYPES,
  MAX_COLUMNS,
  MAX_ROWS,
  TYPE_LABELS,
  coerceCell,
  filterNeedsValue,
  filterOps,
  filterRows,
  parseColumns,
  sortRows,
  type CellValue,
  type Column,
  type ColumnType,
  type Filter,
  type FilterOp,
  type Sort,
  type TableInfo,
  type TableRow
} from '../../lib/tables'
import { HttpError } from '../lib/http'
import { pendingRowKey, useDeleteTable, useTable, useTableSaves, type SaveState } from '../lib/table-queries'
import { toast } from '../lib/toast'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { Input } from '../ui/input'
import { Skeleton } from '../ui/skeleton'
import { Textarea } from '../ui/textarea'
import { cn } from '../ui/utils'
import { useConfirm } from './ConfirmDialog'
import { TableNameDialog } from './TableNameDialog'

const TYPE_ICONS: Record<ColumnType, ComponentType<{ size?: number; stroke?: number; className?: string }>> = {
  text: IconLetterCase,
  number: IconNumber123,
  date: IconCalendar,
  checkbox: IconSquareCheck,
  choice: IconCircleDot,
  link: IconLink
}

// Wide enough for what the type holds; the table scrolls sideways inside its own region.
const WIDTHS: Record<ColumnType, string> = {
  text: 'min-w-56',
  number: 'min-w-32',
  date: 'min-w-40',
  checkbox: 'min-w-28',
  choice: 'min-w-40',
  link: 'min-w-56'
}

// Rows drawn at first, and added per "Show more": a full table is 1,000 rows of inputs.
const PAGE = 200

const selectClass =
  'h-8 min-w-0 rounded-lg border bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'
const cellClass = 'h-9 w-full min-w-0 bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const rowCount = (n: number): string => `${n.toLocaleString('en')} ${n === 1 ? 'row' : 'rows'}`

// `onDeleted`: the table and its tab are gone; the space goes somewhere else.
export function TableView({ tableId, onDeleted }: { tableId: string; onDeleted: () => void }) {
  const query = useTable(tableId)

  if (query.isPending) return <Loading />
  if (query.isError) return <LoadProblem error={query.error} onRetry={() => void query.refetch()} busy={query.isFetching} />
  return <Loaded table={query.data.table} rows={query.data.rows} onDeleted={onDeleted} />
}

// A table that is gone or belongs to a space this person doesn't see stays that way, so there is
// nothing to retry; anything else may work on a second try.
export function LoadProblem({ error, onRetry, busy }: { error: Error; onRetry: () => void; busy?: boolean }) {
  const gone = error instanceof HttpError && error.status < 500
  return (
    <Notice
      title={gone ? "This table isn't available" : "This table couldn't load"}
      text={gone ? error.message : `${error.message} Your rows are not lost.`}
      action={gone ? undefined : { label: 'Try again', run: onRetry }}
      busy={busy}
    />
  )
}

function Loading() {
  return (
    <div className="flex h-full flex-col gap-4 p-6 max-md:p-4" aria-busy="true" aria-label="Loading the table">
      <Skeleton className="h-7 w-48" />
      <div className="flex flex-col gap-1">
        <Skeleton className="h-9 w-full" />
        {[0, 1, 2, 3, 4].map(i => (
          <Skeleton key={i} className="h-9 w-full opacity-60" />
        ))}
      </div>
    </div>
  )
}

function Notice({ title, text, action, busy }: { title: string; text: string; action?: { label: string; run: () => void }; busy?: boolean }) {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-start gap-2 p-8 text-sm">
      <div className="flex items-center gap-1.5 font-medium text-destructive">
        <IconAlertTriangle size={16} stroke={1.75} />
        {title}
      </div>
      <p className="text-muted-foreground">{text}</p>
      {action && (
        <Button variant="outline" size="sm" onClick={action.run} disabled={busy}>
          <IconRefresh stroke={1.75} />
          {busy ? 'Loading…' : action.label}
        </Button>
      )}
    </div>
  )
}

type ColumnEdit = { mode: 'new' } | { mode: 'edit'; column: Column }

function Loaded({ table, rows, onDeleted }: { table: TableInfo; rows: TableRow[]; onDeleted: () => void }) {
  const { save, state } = useTableSaves(table.id)
  const remove = useDeleteTable()
  const [confirm, confirmDialog] = useConfirm()
  const [sort, setSort] = useState<Sort | null>(null)
  const [filter, setFilter] = useState<Filter | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState<ColumnEdit | null>(null)
  const [renaming, setRenaming] = useState(false)
  // The row just added: its first cell takes the focus.
  const [fresh, setFresh] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const { columns } = table
  const matching = useMemo(() => filterRows(rows, columns, filter), [rows, columns, filter])
  const ordered = useMemo(() => sortRows(matching, columns, sort), [matching, columns, sort])
  const shown = ordered.slice(0, limit)
  const full = rows.length >= MAX_ROWS

  // Failures show in the header (and the table is read again), so nothing here needs the rejection.
  const run = useCallback(
    (change: Parameters<typeof save>[0]) => {
      setSaved(true)
      save(change).catch(() => undefined)
    },
    [save]
  )

  const saveCell = useCallback((key: string, columnId: string, value: CellValue) => run({ kind: 'cell', key, values: { [columnId]: value } }), [run])

  const addRow = (values?: TableRow['values']) => {
    const key = pendingRowKey()
    setFresh(values ? null : key)
    // A new row has no values yet, so a filter would hide it at once.
    if (!values && filter) setFilter(null)
    setLimit(l => Math.max(l, rows.length + 1))
    run({ kind: 'add-row', key, values })
  }

  const deleteRow = useCallback(
    (row: TableRow) => {
      run({ kind: 'delete-row', key: row.key })
      toast('Row deleted', 'info', { label: 'Undo', run: () => addRow(row.values) })
    },
    // addRow only reads state through setters and `run`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [run]
  )

  const setColumns = (next: (Partial<Column> & { name: string })[]) => save({ kind: 'columns', columns: next })
  const moveColumn = (index: number, by: -1 | 1) => {
    const next = [...columns]
    ;[next[index], next[index + by]] = [next[index + by]!, next[index]!]
    setSaved(true)
    setColumns(next).catch(() => undefined)
  }
  const deleteColumn = (column: Column) =>
    confirm({
      title: `Delete the column ${column.name}?`,
      description: rows.length ? `Its values are deleted from all ${rowCount(rows.length)}, for everyone.` : 'The column is removed for everyone.',
      action: 'Delete column',
      destructive: true,
      run: () => {
        setSaved(true)
        if (sort?.columnId === column.id) setSort(null)
        if (filter?.columnId === column.id) setFilter(null)
        setColumns(columns.filter(c => c.id !== column.id)).catch(() => undefined)
      }
    })

  const deleteTable = () =>
    confirm({
      title: `Delete ${table.name}?`,
      description: `This deletes the table for everyone: its ${rowCount(rows.length)}, its ${columns.length} ${columns.length === 1 ? 'column' : 'columns'} and its tab. You can't undo this here.`,
      action: 'Delete table',
      destructive: true,
      run: () =>
        remove.mutate(
          { id: table.id },
          { onSuccess: () => (toast(`Deleted ${table.name}`, 'success'), onDeleted()), onError: err => toast(`Couldn't delete ${table.name}: ${messageOf(err)}`, 'error') }
        )
    })

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-6 pt-5 pb-3 max-md:px-4">
        <h1 className="min-w-0 truncate text-lg font-medium">{table.name}</h1>
        <span className="text-sm text-muted-foreground tabular-nums">
          {matching.length === rows.length ? rowCount(rows.length) : `${matching.length.toLocaleString('en')} of ${rowCount(rows.length)}`}
        </span>
        <SaveStatus state={state} saved={saved} />
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant={filter ? 'secondary' : 'ghost'}
            size="sm"
            disabled={columns.length === 0}
            aria-pressed={filter !== null}
            onClick={() => setFilter(f => (f ? null : { columnId: columns[0]!.id, op: filterOps(columns[0]!.type)[0]!.op, value: '' }))}
          >
            <IconFilter stroke={1.75} />
            Filter
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${table.name} options`} title="Rename or delete this table" />}>
              <IconDots stroke={1.75} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => setRenaming(true)}>
                <IconPencil stroke={1.75} />
                Rename table
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={deleteTable}>
                <IconTrash stroke={1.75} />
                Delete table
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {filter && <FilterBar columns={columns} filter={filter} onChange={setFilter} />}

      <div className="min-h-0 flex-1 overflow-auto px-6 pb-6 max-md:px-4">
        {columns.length === 0 ? (
          <Empty title="This table has no columns" text="Add a column to start filling it in." action="Add a column" onAction={() => setEditing({ mode: 'new' })} />
        ) : (
          <>
            <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  {columns.map((column, index) => (
                    <ColumnHeader
                      key={column.id}
                      column={column}
                      sort={sort?.columnId === column.id ? sort.direction : null}
                      first={index === 0}
                      last={index === columns.length - 1}
                      onSort={direction => setSort(direction ? { columnId: column.id, direction } : null)}
                      onEdit={() => setEditing({ mode: 'edit', column })}
                      onMove={by => moveColumn(index, by)}
                      onDelete={() => deleteColumn(column)}
                    />
                  ))}
                  <th scope="col" className="sticky top-0 z-10 w-10 border-b border-border bg-background p-0 text-left">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Add a column"
                      title={columns.length >= MAX_COLUMNS ? `A table has ${MAX_COLUMNS} columns at most` : 'Add a column'}
                      disabled={columns.length >= MAX_COLUMNS}
                      onClick={() => setEditing({ mode: 'new' })}
                    >
                      <IconPlus stroke={1.75} />
                    </Button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map(row => (
                  <Row key={row.key} row={row} columns={columns} focus={row.key === fresh} onSave={saveCell} onDelete={deleteRow} />
                ))}
              </tbody>
            </table>

            {rows.length === 0 && <Empty title="No rows yet" text="Each row is one thing you keep track of: a supplier, a venue, a task." action="Add your first row" onAction={() => addRow()} />}
            {rows.length > 0 && matching.length === 0 && (
              <Empty title="No rows match this filter" text="Change the filter, or clear it to see every row." action="Clear filter" onAction={() => setFilter(null)} />
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {rows.length > 0 && (
                <Button variant="ghost" size="sm" disabled={full} onClick={() => addRow()}>
                  <IconPlus stroke={1.75} />
                  Add row
                </Button>
              )}
              {ordered.length > shown.length && (
                <Button variant="outline" size="sm" onClick={() => setLimit(l => l + PAGE)}>
                  Show {Math.min(PAGE, ordered.length - shown.length)} more rows
                </Button>
              )}
              {full && <p className="text-xs text-muted-foreground">This table is full: {rowCount(MAX_ROWS)} at most for now.</p>}
            </div>
          </>
        )}
      </div>

      <ColumnDialog edit={editing} columns={columns} onClose={() => setEditing(null)} onSave={next => (setSaved(true), setColumns(next))} />
      <TableNameDialog
        open={renaming}
        onOpenChange={setRenaming}
        title="Rename table"
        description="The tab gets the new name too. Rows and columns stay as they are."
        action="Rename"
        busy="Renaming…"
        initial={table.name}
        onSubmit={name => (setSaved(true), save({ kind: 'rename', name }))}
      />
      {confirmDialog}
    </div>
  )
}

function SaveStatus({ state, saved }: { state: SaveState; saved: boolean }) {
  if (state.saving) {
    return (
      <span role="status" className="text-xs text-muted-foreground">
        Saving…
      </span>
    )
  }
  if (state.error) {
    return (
      <span role="alert" className="flex min-w-0 items-center gap-1 text-xs text-destructive">
        <IconAlertTriangle size={12} stroke={1.75} className="shrink-0" />
        <span className="min-w-0">Your last change wasn't saved: {state.error} The table shows what is saved.</span>
        <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={state.dismiss}>
          <IconX stroke={1.75} />
        </Button>
      </span>
    )
  }
  if (!saved) return null
  return (
    <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
      <IconCheck size={12} stroke={1.75} />
      Saved
    </span>
  )
}

function Empty({ title, text, action, onAction }: { title: string; text: string; action: string; onAction: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-sm">
      <p className="font-medium">{title}</p>
      <p className="max-w-sm text-muted-foreground">{text}</p>
      <Button size="sm" className="mt-1" onClick={onAction}>
        <IconPlus stroke={1.75} />
        {action}
      </Button>
    </div>
  )
}

function ColumnHeader({
  column,
  sort,
  first,
  last,
  onSort,
  onEdit,
  onMove,
  onDelete
}: {
  column: Column
  sort: Sort['direction'] | null
  first: boolean
  last: boolean
  onSort: (direction: Sort['direction'] | null) => void
  onEdit: () => void
  onMove: (by: -1 | 1) => void
  onDelete: () => void
}) {
  const Icon = TYPE_ICONS[column.type]
  return (
    <th
      scope="col"
      aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
      className={cn('sticky top-0 z-10 border-b border-border bg-background p-0 text-left font-medium', WIDTHS[column.type])}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              title={`${column.name} (${TYPE_LABELS[column.type].toLowerCase()}): sort, edit or delete`}
              className="flex h-9 w-full items-center gap-1.5 px-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          }
        >
          <Icon size={14} stroke={1.75} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{column.name}</span>
          {sort === 'asc' && <IconArrowUp size={14} stroke={1.75} className="shrink-0" aria-hidden />}
          {sort === 'desc' && <IconArrowDown size={14} stroke={1.75} className="shrink-0" aria-hidden />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          <DropdownMenuItem onClick={() => onSort('asc')}>
            <IconArrowUp stroke={1.75} />
            {column.type === 'text' || column.type === 'link' ? 'Sort A to Z' : column.type === 'date' ? 'Sort oldest first' : column.type === 'checkbox' ? 'Sort unchecked first' : column.type === 'choice' ? 'Sort in order of choices' : 'Sort lowest first'}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onSort('desc')}>
            <IconArrowDown stroke={1.75} />
            {column.type === 'text' || column.type === 'link' ? 'Sort Z to A' : column.type === 'date' ? 'Sort newest first' : column.type === 'checkbox' ? 'Sort checked first' : column.type === 'choice' ? 'Sort in reverse order' : 'Sort highest first'}
          </DropdownMenuItem>
          {sort && (
            <DropdownMenuItem onClick={() => onSort(null)}>
              <IconX stroke={1.75} />
              Stop sorting
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onEdit}>
            <IconPencil stroke={1.75} />
            {column.type === 'choice' ? 'Rename or edit choices' : 'Rename column'}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={first} onClick={() => onMove(-1)}>
            <IconArrowLeft stroke={1.75} />
            Move left
          </DropdownMenuItem>
          <DropdownMenuItem disabled={last} onClick={() => onMove(1)}>
            <IconArrowRight stroke={1.75} />
            Move right
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <IconTrash stroke={1.75} />
            Delete column
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </th>
  )
}

type RowProps = {
  row: TableRow
  columns: Column[]
  focus: boolean
  onSave: (key: string, columnId: string, value: CellValue) => void
  onDelete: (row: TableRow) => void
}

// Memoised: a save changes one row's object, so only that row draws again.
const Row = memo(function Row({ row, columns, focus, onSave, onDelete }: RowProps) {
  return (
    <tr className="group">
      {columns.map((column, index) => (
        <td key={column.id} className="border-b border-border p-0 align-top">
          <Cell column={column} value={row.values[column.id] ?? null} focus={focus && index === 0} onCommit={value => onSave(row.key, column.id, value)} />
        </td>
      ))}
      <td className="w-10 border-b border-border p-0 align-top">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete row"
          title="Delete row"
          className="mt-1 text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
          onClick={() => onDelete(row)}
        >
          <IconTrash stroke={1.75} />
        </Button>
      </td>
    </tr>
  )
})

type CellProps = { column: Column; value: CellValue; focus: boolean; onCommit: (value: CellValue) => void }

function Cell({ column, value, focus, onCommit }: CellProps) {
  if (column.type === 'checkbox') {
    return (
      <label className="flex h-9 items-center px-2">
        <input type="checkbox" aria-label={column.name} autoFocus={focus} className="size-4 accent-primary" checked={value === true} onChange={event => onCommit(event.target.checked)} />
      </label>
    )
  }
  if (column.type === 'choice') {
    const options = column.options ?? []
    const current = typeof value === 'string' ? value : ''
    return (
      <select aria-label={column.name} autoFocus={focus} className={cn(cellClass, !current && 'text-muted-foreground')} value={current} onChange={event => onCommit(event.target.value || null)}>
        <option value="">None</option>
        {/* A value whose choice was removed stays readable until someone picks another. */}
        {current && !options.includes(current) && <option value={current}>{current}</option>}
        {options.map(option => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    )
  }
  return <TypedCell column={column} value={value} focus={focus} onCommit={onCommit} />
}

// Text, number, date and link: typed freely, checked and saved when the cell is left (or on Enter).
// A value the column can't hold stays in the cell with what is wrong under it, and isn't saved.
function TypedCell({ column, value, focus, onCommit }: CellProps) {
  const stored = value === null || value === false ? '' : String(value)
  const [draft, setDraft] = useState(stored)
  const [active, setActive] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (!active && !problem) setDraft(stored)
  }, [stored, active, problem])

  const commit = () => {
    setActive(false)
    if (draft === stored) return setProblem(null)
    let next: CellValue
    try {
      next = coerceCell(column, draft)
    } catch (err) {
      return setProblem(messageOf(err))
    }
    setProblem(null)
    if (next !== value) onCommit(next)
    else setDraft(stored)
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center">
        <input
          type={column.type === 'date' ? 'date' : 'text'}
          inputMode={column.type === 'number' ? 'decimal' : column.type === 'link' ? 'url' : undefined}
          aria-label={column.name}
          aria-invalid={problem ? true : undefined}
          autoFocus={focus}
          className={cn(cellClass, column.type === 'number' && 'text-right tabular-nums', problem && 'ring-2 ring-destructive ring-inset')}
          value={draft}
          onFocus={() => setActive(true)}
          onChange={event => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') {
              setDraft(stored)
              setProblem(null)
            }
          }}
        />
        {column.type === 'link' && stored && !active && (
          <a href={stored} target="_blank" rel="noreferrer noopener" aria-label={`Open ${stored}`} title="Open the link" className="mr-1 shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <IconExternalLink size={14} stroke={1.75} />
          </a>
        )}
      </div>
      {problem && (
        <p role="alert" className="px-2 pb-1 text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}

function FilterBar({ columns, filter, onChange }: { columns: Column[]; filter: Filter; onChange: (filter: Filter | null) => void }) {
  const column = columns.find(c => c.id === filter.columnId) ?? columns[0]
  if (!column) return null
  const ops = filterOps(column.type)
  const op = ops.some(o => o.op === filter.op) ? filter.op : ops[0]!.op
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 pb-3 text-sm max-md:px-4">
      <span className="text-muted-foreground">Show rows where</span>
      <select
        aria-label="Column to filter by"
        className={selectClass}
        value={column.id}
        onChange={event => {
          const next = columns.find(c => c.id === event.target.value)!
          onChange({ columnId: next.id, op: filterOps(next.type)[0]!.op, value: '' })
        }}
      >
        {columns.map(c => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <select aria-label="How to compare" className={selectClass} value={op} onChange={event => onChange({ ...filter, columnId: column.id, op: event.target.value as FilterOp })}>
        {ops.map(o => (
          <option key={o.op} value={o.op}>
            {o.label}
          </option>
        ))}
      </select>
      {filterNeedsValue(op) &&
        (column.type === 'choice' ? (
          <select aria-label="Choice to filter by" className={selectClass} value={filter.value} onChange={event => onChange({ ...filter, op, value: event.target.value })}>
            <option value="">Pick a choice</option>
            {(column.options ?? []).map(option => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        ) : (
          <Input
            aria-label="Value to filter by"
            type={column.type === 'date' ? 'date' : 'text'}
            inputMode={column.type === 'number' ? 'decimal' : undefined}
            className="w-48"
            placeholder={column.type === 'number' ? 'A number' : 'Type to filter'}
            value={filter.value}
            onChange={event => onChange({ ...filter, op, value: event.target.value })}
            autoFocus
          />
        ))}
      <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
        <IconX stroke={1.75} />
        Clear filter
      </Button>
    </div>
  )
}

function ColumnDialog({
  edit,
  columns,
  onClose,
  onSave
}: {
  edit: ColumnEdit | null
  columns: Column[]
  onClose: () => void
  onSave: (columns: (Partial<Column> & { name: string })[]) => Promise<unknown>
}) {
  const [name, setName] = useState('')
  const [type, setType] = useState<ColumnType>('text')
  const [choices, setChoices] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Kept after closing, so the dialog doesn't change while it fades out.
  const [last, setLast] = useState<ColumnEdit>({ mode: 'new' })
  useEffect(() => {
    if (!edit) return
    setLast(edit)
    setName(edit.mode === 'edit' ? edit.column.name : '')
    setType(edit.mode === 'edit' ? edit.column.type : 'text')
    setChoices(edit.mode === 'edit' ? (edit.column.options ?? []).join('\n') : '')
    setSaving(false)
    setError(null)
  }, [edit])

  const existing = last.mode === 'edit' ? last.column : null

  const submit = () => {
    const entry = { id: existing?.id, name, type, options: type === 'choice' ? choices.split('\n').map(line => line.trim()).filter(Boolean) : undefined }
    const next = existing ? columns.map(c => (c.id === existing.id ? entry : c)) : [...columns, entry]
    try {
      // The server checks again; this only saves a round trip to hear what is wrong.
      parseColumns(next, columns)
    } catch (err) {
      return setError(messageOf(err))
    }
    setSaving(true)
    setError(null)
    onSave(next).then(onClose, (err: unknown) => {
      setSaving(false)
      setError(messageOf(err))
    })
  }

  return (
    <Dialog open={edit !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{existing ? `Edit the column ${existing.name}` : 'New column'}</DialogTitle>
          <DialogDescription>
            {existing ? "Renaming keeps every row's value. A column's type can't change: add a new column for that." : 'Pick what the column holds. The type stays once the column is made.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={event => {
            event.preventDefault()
            if (!saving) submit()
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted-foreground">Name</span>
            <Input value={name} onChange={event => setName(event.target.value)} maxLength={COLUMN_NAME_MAX} placeholder="Contact person" required autoFocus />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted-foreground">Type</span>
            <select className={selectClass} value={type} disabled={existing !== null} onChange={event => setType(event.target.value as ColumnType)}>
              {COLUMN_TYPES.map(t => (
                <option key={t} value={t}>
                  {TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          {type === 'choice' && (
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="text-muted-foreground">Choices, one per line</span>
              <Textarea value={choices} onChange={event => setChoices(event.target.value)} rows={4} placeholder={'New\nIn talks\nSigned'} />
            </label>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || saving}>
              {saving ? 'Saving…' : existing ? 'Save column' : 'Add column'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
