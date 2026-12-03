// Sample records for the grid: invented contacts at invented companies, every address at
// example.com. Replace CONTACTS with your own rows (from a server function in a real space).
export type Contact = {
  id: string
  name: string
  email: string
  company: string
  role: string
  city: string
  stage: 'Lead' | 'Talking' | 'Proposal' | 'Customer'
  value: number
}

const ROWS: [string, string, string, string, Contact['stage'], number][] = [
  ['Alma Berg', 'Northwind Studio', 'Founder', 'Copenhagen', 'Customer', 24000],
  ['Jonas Holm', 'Bluefin Labs', 'CTO', 'Aarhus', 'Proposal', 18000],
  ['Priya Nair', 'Lumen Foods', 'Head of marketing', 'London', 'Talking', 9500],
  ['Mateo Ruiz', 'Cobalt Freight', 'Operations lead', 'Madrid', 'Lead', 4000],
  ['Sofie Lund', 'Harbor Health', 'Product manager', 'Malmö', 'Customer', 31000],
  ['Kenji Sato', 'Paper Crane', 'Designer', 'Tokyo', 'Talking', 7200],
  ['Lea Fischer', 'Brightline Energy', 'CEO', 'Berlin', 'Proposal', 52000],
  ['Omar Haddad', 'Atlas Robotics', 'Engineer', 'Amsterdam', 'Lead', 3000],
  ['Nora Eriksen', 'Fjord Analytics', 'Data lead', 'Oslo', 'Customer', 15500],
  ['Tom Becker', 'Greenroom Events', 'Producer', 'Hamburg', 'Talking', 6800],
  ['Ines Costa', 'Sol Mobility', 'Partnerships', 'Lisbon', 'Proposal', 21000],
  ['Ravi Patel', 'Quill Legal', 'Partner', 'Toronto', 'Lead', 12000],
  ['Emma Novak', 'Pine and Oak', 'Owner', 'Prague', 'Customer', 8900],
  ['Lucas Moreau', 'Atelier Neuf', 'Creative director', 'Paris', 'Talking', 14000],
  ['Hanna Virtanen', 'Arctic Cloud', 'COO', 'Helsinki', 'Proposal', 27500]
]

export const CONTACTS: Contact[] = ROWS.map(([name, company, role, city, stage, value], i) => ({
  id: String(i + 1),
  name,
  email: `${name.split(' ')[0]!.toLowerCase()}@example.com`,
  company,
  role,
  city,
  stage,
  value
}))

const money = new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
export const formatMoney = (value: number) => money.format(value)
