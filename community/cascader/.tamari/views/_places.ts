// Sample data for the cascader: regions, countries and cities. Replace it with your own tree
// (teams, product categories, folders); every value must be unique across the whole tree.
import type { CascaderNode } from '../ui/reui/cascader/cascader-types'

const city = (country: string, name: string): CascaderNode => ({ value: `${country}.${name.toLowerCase().replace(/\s+/g, '-')}`, label: name })

export const PLACES: CascaderNode[] = [
  {
    value: 'europe',
    label: 'Europe',
    children: [
      { value: 'dk', label: 'Denmark', keywords: ['danmark'], children: ['Copenhagen', 'Aarhus', 'Odense', 'Aalborg'].map(n => city('dk', n)) },
      { value: 'se', label: 'Sweden', keywords: ['sverige'], children: ['Stockholm', 'Gothenburg', 'Malmö'].map(n => city('se', n)) },
      { value: 'de', label: 'Germany', keywords: ['deutschland'], children: ['Berlin', 'Hamburg', 'Munich'].map(n => city('de', n)) },
      { value: 'nl', label: 'Netherlands', children: ['Amsterdam', 'Rotterdam', 'Utrecht'].map(n => city('nl', n)) }
    ]
  },
  {
    value: 'americas',
    label: 'Americas',
    children: [
      { value: 'us', label: 'United States', keywords: ['usa'], children: ['New York', 'San Francisco', 'Austin'].map(n => city('us', n)) },
      { value: 'ca', label: 'Canada', children: ['Toronto', 'Montreal', 'Vancouver'].map(n => city('ca', n)) }
    ]
  },
  {
    value: 'asia-pacific',
    label: 'Asia Pacific',
    children: [
      { value: 'jp', label: 'Japan', children: ['Tokyo', 'Osaka'].map(n => city('jp', n)) },
      { value: 'sg', label: 'Singapore', children: [city('sg', 'Singapore')] },
      { value: 'au', label: 'Australia', children: ['Sydney', 'Melbourne'].map(n => city('au', n)) }
    ]
  },
  { value: 'remote', label: 'Remote', description: 'No fixed place' }
]
