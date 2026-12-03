// Sample rows and filter fields for the filter builder: invented deals. Replace DEALS with your
// own rows and FIELDS with the columns people may filter on (ids must match the row keys).
import type { FilterField } from '../ui/reui/filters/filters-types'

export type Deal = { id: string; name: string; owner: string; stage: string; value: number; tags: string[] }

const STAGES = ['Lead', 'Talking', 'Proposal', 'Won', 'Lost']
const OWNERS = ['Alma', 'Jonas', 'Priya', 'Mateo']

export const DEALS: Deal[] = [
  ['Northwind website', 'Alma', 'Won', 24000, ['web']],
  ['Bluefin data platform', 'Jonas', 'Proposal', 18000, ['data', 'cloud']],
  ['Lumen launch campaign', 'Priya', 'Talking', 9500, ['marketing']],
  ['Cobalt route planner', 'Mateo', 'Lead', 4000, ['web']],
  ['Harbor patient app', 'Alma', 'Won', 31000, ['mobile']],
  ['Paper Crane rebrand', 'Priya', 'Lost', 7200, ['design', 'marketing']],
  ['Brightline dashboards', 'Jonas', 'Proposal', 52000, ['data']],
  ['Atlas robot fleet UI', 'Mateo', 'Talking', 3000, ['web', 'design']],
  ['Fjord analytics audit', 'Jonas', 'Won', 15500, ['data']],
  ['Greenroom ticketing', 'Alma', 'Lead', 6800, ['web', 'mobile']]
].map(([name, owner, stage, value, tags], i) => ({ id: String(i + 1), name, owner, stage, value, tags }) as Deal)

const options = (values: string[]) => values.map(value => ({ value, label: value }))

export const FIELDS: FilterField[] = [
  { id: 'name', label: 'Name', type: 'text' },
  { id: 'owner', label: 'Owner', type: 'select', options: options(OWNERS) },
  { id: 'stage', label: 'Stage', type: 'select', options: options(STAGES) },
  { id: 'value', label: 'Value', type: 'number' },
  { id: 'tags', label: 'Tags', type: 'multiselect', options: options(['web', 'mobile', 'data', 'cloud', 'design', 'marketing']) }
]
