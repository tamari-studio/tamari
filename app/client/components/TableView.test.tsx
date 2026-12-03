// What a table tab shows in each state, drawn to HTML (no browser): loading, empty, rows, and the
// two ways it can fail to load.
import { expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'

import { tableRef, type TableData } from '../../lib/tables'
import { HttpError } from '../lib/http'
import { parseRoute, tabPath } from '../lib/router'
import { tableKeys } from '../lib/table-queries'
import { LoadProblem, TableView } from './TableView'

const table: TableData['table'] = {
  id: 'suppliers-abc123',
  name: 'Suppliers',
  home: 'sp-ops',
  spaceId: 'sp-ops',
  updatedAt: '2026-12-01T10:00:00Z',
  columns: [
    { id: 'name', name: 'Name', type: 'text' },
    { id: 'rating', name: 'Rating', type: 'number' },
    { id: 'active', name: 'Active', type: 'checkbox' },
    { id: 'stage', name: 'Stage', type: 'choice', options: ['New', 'Signed'] },
    { id: 'site', name: 'Site', type: 'link' },
    { id: 'since', name: 'Since', type: 'date' }
  ]
}

function draw(seed: (qc: QueryClient) => void): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  seed(qc)
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <TableView tableId={table.id} onDeleted={() => undefined} />
    </QueryClientProvider>
  )
}

const problem = (error: Error) => renderToStaticMarkup(<LoadProblem error={error} onRetry={() => undefined} />)

test('while the table loads there is a skeleton, not a blank tab', () => {
  const html = draw(() => undefined)
  expect(html).toContain('aria-busy="true"')
  expect(html).toContain('Loading the table')
})

test('a table without rows shows its columns and invites the first row', () => {
  const html = draw(qc => qc.setQueryData(tableKeys.table(table.id), { table, rows: [] }))
  expect(html).toContain('Suppliers')
  expect(html).toContain('0 rows')
  for (const column of table.columns) expect(html).toContain(`>${column.name}</span>`)
  expect(html).toContain('No rows yet')
  expect(html).toContain('Add your first row')
  expect(html).toContain('aria-label="Add a column"')
})

test('a table without columns asks for one first', () => {
  const html = draw(qc => qc.setQueryData(tableKeys.table(table.id), { table: { ...table, columns: [] }, rows: [] }))
  expect(html).toContain('This table has no columns')
  expect(html).toContain('Add a column')
  expect(html).not.toContain('Add your first row')
})

test('each row is drawn with an editor for its column type, and a value whose choice is gone stays readable', () => {
  const rows: TableData['rows'] = [
    { key: 'r-000000001-aaaa', updatedAt: table.updatedAt, values: { name: 'Acme <b>', rating: 4.5, active: true, stage: 'Signed', site: 'https://acme.com', since: '2026-03-31' } },
    { key: 'r-000000002-bbbb', updatedAt: table.updatedAt, values: { name: 'Beta', stage: 'Dropped' } }
  ]
  const html = draw(qc => qc.setQueryData(tableKeys.table(table.id), { table, rows }))
  expect(html).toContain('2 rows')
  expect(html).toContain('value="Acme &lt;b&gt;"')
  expect(html).toContain('value="4.5"')
  expect(html).toContain('type="checkbox"')
  expect(html).toContain('type="date"')
  expect(html).toContain('href="https://acme.com"')
  expect(html).toContain('rel="noreferrer noopener"')
  expect(html).toContain('<option value="Dropped"')
  expect(html.match(/aria-label="Delete row"/g)).toHaveLength(2)
  expect(html).not.toContain('No rows yet')
  expect(html).toContain('Add row')
})

test('a table that is gone or not yours says so, without a retry that cannot help', () => {
  const html = problem(new HttpError("This table doesn't exist any more, or it belongs to a space you don't see.", 404))
  expect(html).toContain('This table isn&#x27;t available')
  expect(html).toContain('belongs to a space you don&#x27;t see')
  expect(html).not.toContain('Try again')
})

test('a table that failed to load says what happened and offers to try again', () => {
  const html = problem(new HttpError('Something went wrong on our side.', 500))
  expect(html).toContain('This table couldn&#x27;t load')
  expect(html).toContain('Your rows are not lost.')
  expect(html).toContain('Try again')
})

test("a table tab's address leads back to the same tab", () => {
  const ref = tableRef(table.id)
  expect(tabPath('ops', ref)).toBe('/ops/_table/suppliers-abc123')
  expect(parseRoute(tabPath('ops', ref))).toEqual({ page: 'space', slug: 'ops', tab: ref })
})
