// Runs a filter query over plain rows in the browser. ReUI's filters only build the query tree;
// in a real space you would turn the tree into a query on the server instead.
import type { FilterNode, FilterQuery, FilterRule } from '../ui/reui/filters/filters-types'

type Row = Record<string, unknown>

const text = (v: unknown) => String(v ?? '').toLocaleLowerCase()
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v])
const isEmpty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0)

function ruleMatches(rule: FilterRule, row: Row): boolean {
  const cell = rule.path.reduce<unknown>((at, key) => (at as Row | undefined)?.[key], row)
  const want = rule.value
  const [lo, hi] = list(want).map(Number)
  const n = Number(cell)
  const cells = list(cell).map(String)
  const wants = list(want).map(String)
  let hit: boolean
  switch (rule.operator) {
    case 'contains': hit = text(cell).includes(text(want)); break
    case 'not_contains': hit = !text(cell).includes(text(want)); break
    case 'starts_with': hit = text(cell).startsWith(text(want)); break
    case 'ends_with': hit = text(cell).endsWith(text(want)); break
    case 'is': case 'eq': hit = typeof cell === 'number' ? n === Number(want) : text(cell) === text(want); break
    case 'is_not': case 'neq': hit = typeof cell === 'number' ? n !== Number(want) : text(cell) !== text(want); break
    case 'is_any_of': case 'has_any_of': hit = cells.some(c => wants.includes(c)); break
    case 'is_none_of': case 'has_none_of': hit = !cells.some(c => wants.includes(c)); break
    case 'has_all_of': hit = wants.every(w => cells.includes(w)); break
    case 'gt': hit = n > Number(want); break
    case 'gte': hit = n >= Number(want); break
    case 'lt': hit = n < Number(want); break
    case 'lte': hit = n <= Number(want); break
    case 'between': hit = n >= lo! && n <= hi!; break
    case 'not_between': hit = n < lo! || n > hi!; break
    case 'empty': hit = isEmpty(cell); break
    case 'not_empty': hit = !isEmpty(cell); break
    default: return true // an unfinished rule or an operator this file does not know filters nothing
  }
  return rule.negated ? !hit : hit
}

function nodeMatches(node: FilterNode, row: Row): boolean {
  if (node.type === 'rule') return ruleMatches(node, row)
  if (node.rules.length === 0) return true
  return node.combinator === 'or' ? node.rules.some(r => nodeMatches(r, row)) : node.rules.every(r => nodeMatches(r, row))
}

export function matchRows<T extends Row>(rows: T[], query: FilterQuery): T[] {
  return rows.filter(row => nodeMatches(query, row))
}
