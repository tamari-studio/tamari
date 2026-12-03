// A ReUI data grid (reui.io/components/data-grid) over sample contacts: sort, page and resize.
// The component lives in ui/reui/data-grid/ (MIT, see ui/reui/LICENSE) on TanStack Table v9;
// swap CONTACTS in _contacts.ts for your own rows and edit the columns below.
import { useMemo, useState } from 'react'
import { useTable, type ColumnDef, type PaginationState, type SortingState } from '@tanstack/react-table'
import { DataGrid, DataGridContainer, dataGridFeatures, type DataGridFeatures } from '../ui/reui/data-grid/data-grid'
import { DataGridColumnHeader } from '../ui/reui/data-grid/data-grid-column-header'
import { DataGridPagination } from '../ui/reui/data-grid/data-grid-pagination'
import { DataGridScrollArea } from '../ui/reui/data-grid/data-grid-scroll-area'
import { DataGridTable } from '../ui/reui/data-grid/data-grid-table'
import { Page } from '../ui/kit'
import { CONTACTS, formatMoney, type Contact } from './_contacts'

export const config = {
  title: 'Data grid',
  icon: 'database'
} as const

export default function DataGridPage() {
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const [sorting, setSorting] = useState<SortingState>([{ id: 'value', desc: true }])

  const columns = useMemo<ColumnDef<DataGridFeatures, Contact>[]>(
    () => [
      {
        accessorKey: 'name',
        header: ({ column }) => <DataGridColumnHeader title="Name" column={column} />,
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.name}</span>
            <span className="text-muted-foreground">{row.original.email}</span>
          </div>
        ),
        size: 240,
        enableHiding: false
      },
      { accessorKey: 'company', header: ({ column }) => <DataGridColumnHeader title="Company" column={column} />, size: 180 },
      { accessorKey: 'role', header: ({ column }) => <DataGridColumnHeader title="Role" column={column} />, size: 160 },
      { accessorKey: 'city', header: ({ column }) => <DataGridColumnHeader title="City" column={column} />, size: 130 },
      { accessorKey: 'stage', header: ({ column }) => <DataGridColumnHeader title="Stage" column={column} />, size: 120 },
      {
        accessorKey: 'value',
        header: ({ column }) => <DataGridColumnHeader title="Deal value" column={column} />,
        cell: ({ row }) => <span className="tabular-nums">{formatMoney(row.original.value)}</span>,
        size: 130
      }
    ],
    []
  )

  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: CONTACTS,
    getRowId: (row: Contact) => row.id,
    state: { pagination, sorting },
    onPaginationChange: setPagination,
    onSortingChange: setSorting
  })

  return (
    <Page title="Data grid" count={`${CONTACTS.length} contacts`}>
      <DataGrid table={table} recordCount={CONTACTS.length} tableLayout={{ columnsResizable: true }}>
        <div className="flex flex-col gap-2">
          <DataGridContainer>
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGridContainer>
          <DataGridPagination />
        </div>
      </DataGrid>
    </Page>
  )
}
