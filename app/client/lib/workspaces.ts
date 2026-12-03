// Tamari Desktop's workspaces, as its switcher lists them (desktop/src-tauri/src/main.rs, publish).

export type WorkspaceRow = {
  path: string
  org: string
  name: string
  /** current: in the window. warm: running, so it opens at once. starting: on its way. cold: not running. */
  status: 'current' | 'warm' | 'starting' | 'cold'
  step?: string | null
  error?: string | null
}

export const rowKey = (row: { path: string; org: string }): string => `${row.path}#${row.org}`

/** The list with the row at `from` moved to `to`. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = [...list]
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}

/** The place in the list ⌥⇧1–8 opens (0–7), or null for any other key. */
export function shortcutIndex(event: { altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; code: string }): number | null {
  const digit = event.code.match(/^Digit([1-8])$/)?.[1]
  return digit && event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey ? Number(digit) - 1 : null
}

/** The rows whose name or folder has every word of the query. */
export function matching(rows: WorkspaceRow[], query: string): WorkspaceRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter(row => words.every(word => `${row.name} ${row.path}`.toLowerCase().includes(word)))
}
