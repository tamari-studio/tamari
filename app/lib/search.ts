// The ⌘K search over the workspace's data (GET /api/search): what the server sends, and the
// limits both sides keep to.

/** Fewer characters than this search nothing: one letter matches half the workspace. */
export const SEARCH_MIN_CHARS = 2
export const SEARCH_MAX_CHARS = 200
/** Results per group: the most a caller may ask for, and what the palette asks for. */
export const SEARCH_MAX_LIMIT = 20
export const SEARCH_DEFAULT_LIMIT = 6

export type RecordResult = {
  collection: string
  key: string
  spaceId: string | null
  updatedAt: string
  /** The record's name as a person would say it, or its key. */
  title: string
  /** The value that matched, as "field: …text…", when it isn't the title. */
  snippet: string
}

export type NoteResult = { path: string; title: string }

export type SearchResults = { records: RecordResult[]; notes: NoteResult[] }

/** The words of a query, lowercase: what to look for and what to highlight. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean)
}
