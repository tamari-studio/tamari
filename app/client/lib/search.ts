// The client side of the ⌘K search over the workspace's data (GET /api/search, server/search.ts):
// one request per pause in typing, and never an answer to an older question.
import { useEffect, useRef, useState } from 'react'
import { SEARCH_DEFAULT_LIMIT, SEARCH_MAX_CHARS, SEARCH_MIN_CHARS, searchWords, type SearchResults } from '../../lib/search'
import { api } from './http'

export type SearchState<T> = {
  // The newest answer, kept on screen while the next one loads. Null: nothing asked yet.
  data: T | null
  // The query `data` answers.
  answered: string
  loading: boolean
  error: string | null
}

export const IDLE: SearchState<never> = { data: null, answered: '', loading: false, error: null }

/** A query as it is sent: one space between words, at most SEARCH_MAX_CHARS. Empty: too short to search. */
export function searchQuery(typed: string): string {
  const query = typed.replace(/\s+/g, ' ').trim().slice(0, SEARCH_MAX_CHARS).trim()
  return query.length < SEARCH_MIN_CHARS ? '' : query
}

/**
 * Runs `run` for the last query set, `delayMs` after typing stops: a burst of keystrokes is one
 * request. A newer query cancels the request before it (its signal aborts) and its answer is
 * dropped even if it still arrives. Answers are remembered, so going back to a query (deleting a
 * letter) shows at once.
 */
export function createSearcher<T>(run: (query: string, signal: AbortSignal) => Promise<T>, emit: (state: SearchState<T>) => void, delayMs = 160) {
  const answers = new Map<string, T>()
  let state: SearchState<T> = IDLE
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined
  let wanted = ''

  const set = (next: SearchState<T>) => emit((state = next))
  const cancel = () => {
    clearTimeout(timer)
    request?.abort()
    request = undefined
  }
  const start = (query: string) => {
    const mine = (request = new AbortController())
    run(query, mine.signal).then(
      data => {
        if (request !== mine) return
        if (answers.size >= 50) answers.clear()
        answers.set(query, data)
        set({ data, answered: query, loading: false, error: null })
      },
      err => {
        if (request !== mine) return
        set({ ...state, loading: false, error: err instanceof Error ? err.message : String(err) })
      }
    )
  }

  return {
    /** What the person has typed so far. */
    search(typed: string): void {
      const query = searchQuery(typed)
      if (query === wanted) return
      wanted = query
      cancel()
      if (!query) return set(IDLE)
      const known = answers.get(query)
      if (known !== undefined) return set({ data: known, answered: query, loading: false, error: null })
      set({ ...state, loading: true, error: null })
      timer = setTimeout(() => start(query), delayMs)
    },
    /** Ask again now, after an error. */
    retry(): void {
      if (!wanted) return
      cancel()
      set({ ...state, loading: true, error: null })
      start(wanted)
    },
    stop(): void {
      cancel()
      wanted = ''
      state = IDLE
    }
  }
}

/** The workspace's records and notes for what is typed, while `enabled` (the palette is open). */
export function useWorkspaceSearch(typed: string, enabled: boolean): SearchState<SearchResults> & { retry(): void } {
  const [state, setState] = useState<SearchState<SearchResults>>(IDLE)
  const searcher = useRef<ReturnType<typeof createSearcher<SearchResults>> | null>(null)
  useEffect(() => {
    if (!enabled) return
    const made = createSearcher<SearchResults>(
      (query, signal) => api<SearchResults>(`/api/search?q=${encodeURIComponent(query)}&limit=${SEARCH_DEFAULT_LIMIT}`, { signal }),
      setState
    )
    searcher.current = made
    return () => {
      made.stop()
      searcher.current = null
      setState(IDLE)
    }
  }, [enabled])
  useEffect(() => {
    searcher.current?.search(typed)
  }, [typed, enabled])
  return { ...state, retry: () => searcher.current?.retry() }
}

/** `text` in pieces, those that are a word of the query marked, to show what matched. */
export function highlightParts(text: string, query: string): { text: string; match: boolean }[] {
  const words = searchWords(query).filter(word => /[\p{L}\p{N}]/u.test(word))
  if (words.length === 0 || text === '') return [{ text, match: false }]
  const lower = text.toLowerCase()
  // toLowerCase can change a string's length ("İ"): then positions don't line up, so mark nothing.
  if (lower.length !== text.length) return [{ text, match: false }]
  const parts: { text: string; match: boolean }[] = []
  let at = 0
  while (at < text.length) {
    let next = -1
    let length = 0
    for (const word of words) {
      const found = lower.indexOf(word, at)
      if (found >= 0 && (next < 0 || found < next || (found === next && word.length > length))) {
        next = found
        length = word.length
      }
    }
    if (next < 0) break
    if (next > at) parts.push({ text: text.slice(at, next), match: false })
    parts.push({ text: text.slice(next, next + length), match: true })
    at = next + length
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false })
  return parts
}
