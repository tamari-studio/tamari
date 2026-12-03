// ReUI filters (reui.io/components/filters) over sample deals: a pill row or the advanced builder
// with and/or groups, and the rows that match. The component lives in ui/reui/filters/ (MIT, see
// ui/reui/LICENSE); swap DEALS and FIELDS in _deals.ts for your own.
import { useState } from 'react'
import { Filters } from '../ui/reui/filters/filters'
import { createFilterQuery } from '../ui/reui/filters/filters-query'
import type { FilterQuery } from '../ui/reui/filters/filters-types'
import { Button, Empty, Page } from '../ui/kit'
import { DEALS, FIELDS } from './_deals'
import { matchRows } from './_match'

export const config = {
  title: 'Filter builder',
  icon: 'target'
} as const

const euro = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })

export default function FilterBuilderPage() {
  const [query, setQuery] = useState<FilterQuery>(() => createFilterQuery())
  const [advanced, setAdvanced] = useState(false)
  const rows = matchRows(DEALS, query)

  return (
    <Page
      title="Filter builder"
      count={`${rows.length} of ${DEALS.length} deals`}
      actions={<Button onClick={() => setAdvanced(a => !a)}>{advanced ? 'Show the pill row' : 'Show the advanced builder'}</Button>}
    >
      {advanced ? (
        <Filters fields={FIELDS} query={query} onQueryChange={setQuery} variant="advanced" advancedMode="inline" />
      ) : (
        <Filters fields={FIELDS} query={query} onQueryChange={setQuery} />
      )}
      {rows.length === 0 ? (
        <Empty title="No deal matches these filters" steps={['Remove a filter, or switch a group from "and" to "or".']}>
          <Button onClick={() => setQuery(createFilterQuery())}>Clear filters</Button>
        </Empty>
      ) : (
        <ul className="flex flex-col">
          {rows.map(deal => (
            <li key={deal.id} className="flex items-center gap-4 border-b border-border py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{deal.name}</span>
              <span className="w-16 text-muted-foreground">{deal.owner}</span>
              <span className="w-20 text-muted-foreground">{deal.stage}</span>
              <span className="w-24 text-right tabular-nums">{euro.format(deal.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
