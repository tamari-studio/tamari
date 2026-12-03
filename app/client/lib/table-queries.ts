// Server state for tables made in the app (components/TableView.tsx, server/tables.ts). A table is
// one query (its definition and rows); every save changes it in place first, so typing never
// waits, and a save that fails reads the table again so the screen shows what is really saved.
import { useIsMutating, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { tableRef, type Column, type RowValues, type TableData, type TableInfo, type TableRow } from '../../lib/tables'
import type { Tab, Workspace } from '../../lib/types'
import { api, HttpError } from './http'
import { keys } from './queries'

export const tableKeys = {
  ofSpace: (spaceId: string) => ['tables', 'space', spaceId] as const,
  table: (id: string) => ['tables', 'table', id] as const,
  saves: (id: string) => ['tables', 'save', id] as const
}

/** The tables made in a space, for the + menu. */
export function useSpaceTables(spaceId: string) {
  return useQuery({ queryKey: tableKeys.ofSpace(spaceId), queryFn: () => api<TableInfo[]>(`/api/spaces/${spaceId}/tables`), staleTime: 60_000 })
}

// The tab is put in the workspace at once: SpaceScreen sends a tab address it has no tab for back
// to the space, so the tab has to be there before anyone navigates to it.
function addTab(qc: QueryClient, tab: Tab): void {
  qc.setQueryData<Workspace>(keys.workspace, w => (w && !w.tabs.some(t => t.id === tab.id) ? { ...w, tabs: [...w.tabs.filter(t => !(t.spaceId === tab.spaceId && t.ref === tab.ref)), tab] } : w))
}

export function useCreateTable() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ spaceId, name }: { spaceId: string; name: string }) => api<{ table: TableInfo; tab: Tab }>(`/api/spaces/${spaceId}/tables`, { method: 'POST', body: { name } }),
    onSuccess: ({ table, tab }, { spaceId }) => {
      qc.setQueryData<TableData>(tableKeys.table(table.id), { table, rows: [] })
      addTab(qc, tab)
      void qc.invalidateQueries({ queryKey: tableKeys.ofSpace(spaceId) })
    }
  })
}

export function useOpenTableTab() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ tableId }: { tableId: string }) => api<Tab>(`/api/tables/${tableId}/tab`, { method: 'POST', body: {} }),
    onSuccess: tab => addTab(qc, tab)
  })
}

export function useTable(id: string) {
  return useQuery({
    queryKey: tableKeys.table(id),
    queryFn: () => api<TableData>(`/api/tables/${id}`),
    // A teammate's edits show when you come back to the window; your own are already on screen.
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    // A table that is gone or not yours stays that way: don't ask three more times.
    retry: (count, error) => !(error instanceof HttpError && error.status < 500) && count < 2
  })
}

export type SaveState = { saving: boolean; error: string | null; dismiss: () => void }

type Change =
  | { kind: 'cell'; key: string; values: RowValues }
  | { kind: 'add-row'; key: string; values?: RowValues }
  | { kind: 'delete-row'; key: string }
  | { kind: 'columns'; columns: (Partial<Column> & { name: string })[] }
  | { kind: 'rename'; name: string }

/**
 * Saves to one table. `save` shows the change at once and sends it; saves go out one at a time in
 * the order made, so a cell typed into a row that is still being added lands on the saved row.
 */
export function useTableSaves(id: string): { save: (change: Change) => Promise<unknown>; state: SaveState } {
  const qc = useQueryClient()
  const key = tableKeys.table(id)
  const patch = (update: (data: TableData) => TableData) => qc.setQueryData<TableData>(key, data => (data ? update(data) : data))

  const mutation = useMutation({
    mutationKey: tableKeys.saves(id),
    // One at a time, in order.
    scope: { id: `table:${id}` },
    mutationFn: async (change: Change): Promise<unknown> => {
      switch (change.kind) {
        case 'cell': {
          // A row added a moment ago has a pending key until the server answers with the real one.
          const real = pendingKeys.get(change.key) ?? change.key
          return api<TableRow>(`/api/tables/${id}/rows/${real}`, { method: 'PATCH', body: { values: change.values } })
        }
        case 'add-row': {
          const row = await api<TableRow>(`/api/tables/${id}/rows`, { method: 'POST', body: change.values ? { values: change.values } : {} })
          pendingKeys.set(change.key, row.key)
          return row
        }
        case 'delete-row':
          return api(`/api/tables/${id}/rows/${pendingKeys.get(change.key) ?? change.key}`, { method: 'DELETE' })
        case 'columns':
          return api<TableInfo>(`/api/tables/${id}`, { method: 'PATCH', body: { columns: change.columns } })
        case 'rename':
          return api<TableInfo>(`/api/tables/${id}`, { method: 'PATCH', body: { name: change.name } })
      }
    },
    onMutate: async change => {
      await qc.cancelQueries({ queryKey: key })
      const now = new Date().toISOString()
      if (change.kind === 'cell') patch(d => ({ ...d, rows: d.rows.map(r => (r.key === change.key ? { ...r, values: { ...r.values, ...change.values } } : r)) }))
      if (change.kind === 'add-row') patch(d => ({ ...d, rows: [...d.rows, { key: change.key, values: change.values ?? {}, updatedAt: now }] }))
      if (change.kind === 'delete-row') patch(d => ({ ...d, rows: d.rows.filter(r => r.key !== change.key) }))
      if (change.kind === 'rename') patch(d => ({ ...d, table: { ...d.table, name: change.name } }))
    },
    onSuccess: (result, change) => {
      // The pending key stays on screen (the row keeps its place and its focus); the real key is
      // used for every later save of it.
      if (change.kind === 'add-row') {
        // A read that came back while the row was being added doesn't have it: put it back.
        const row = result as TableRow
        patch(d => (d.rows.some(r => r.key === change.key || r.key === row.key) ? d : { ...d, rows: [...d.rows, row] }))
      }
      if (change.kind === 'columns' || change.kind === 'rename') {
        patch(d => ({ ...d, table: result as TableInfo }))
        if (change.kind === 'columns') void qc.invalidateQueries({ queryKey: key })
        if (change.kind === 'rename') {
          void qc.invalidateQueries({ queryKey: keys.workspace })
          void qc.invalidateQueries({ queryKey: ['tables', 'space'] })
        }
      }
    },
    // What is on screen may not be what is saved: read it again.
    onError: () => void qc.invalidateQueries({ queryKey: key })
  })

  const saving = useIsMutating({ mutationKey: tableKeys.saves(id) }) > 0
  const error = mutation.isError ? (mutation.error instanceof Error ? mutation.error.message : String(mutation.error)) : null
  return { save: change => mutation.mutateAsync(change), state: { saving, error: saving ? null : error, dismiss: mutation.reset } }
}

// Pending row key → the key the server gave it. Kept for the page's life: a handful of short strings.
const pendingKeys = new Map<string, string>()

let pendingCount = 0
/** A key for a row that isn't saved yet. It sorts after every saved row. */
export const pendingRowKey = (): string => `r-zzzzzzzzz-new${++pendingCount}`

export function useDeleteTable() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id }: { id: string }) => api(`/api/tables/${id}`, { method: 'DELETE' }),
    onSuccess: (_result, { id }) => {
      qc.setQueryData<Workspace>(keys.workspace, w => (w ? { ...w, tabs: w.tabs.filter(t => t.ref !== tableRef(id)) } : w))
      void qc.invalidateQueries({ queryKey: ['tables', 'space'] })
      void qc.invalidateQueries({ queryKey: keys.collections })
    }
  })
}
