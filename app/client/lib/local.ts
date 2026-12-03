// Local mode in the browser (server/local.ts): the app runs without a database, for the person at
// this machine. Nobody signs in: Tamari Desktop opens the window with a token in the address
// (`?local_token=`), kept here and sent with every request in place of a session.
//
// `asOwner` is true while the page runs that way. It turns false when a database connects and the
// page has signed in (main.tsx), and it is false from the start in any normal install.
import { useSyncExternalStore } from 'react'
import type { LocalStatus } from '../../lib/types'

export const LOCAL_TOKEN_KEY = 'tamari:local-token'
const PARAM = 'local_token'

export type LocalState = {
  /** The server's database, or null when this is not a local-mode server at all. */
  status: LocalStatus | null
  /** The page runs as the local owner: no session, no Supabase. */
  asOwner: boolean
}

let state: LocalState = { status: null, asOwner: false }
const listeners = new Set<() => void>()

export function setLocal(next: Partial<LocalState>): void {
  const merged = { ...state, ...next }
  if (merged.asOwner === state.asOwner && JSON.stringify(merged.status) === JSON.stringify(state.status)) return
  state = merged
  for (const listener of listeners) listener()
}

export const getLocal = (): LocalState => state

export function useLocal(): LocalState {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state
  )
}

/**
 * The token from the address the desktop app opened, kept for the next load, or the kept one. The
 * second value is the address without it (null when there was none), so it never stays in the
 * address bar or the history.
 */
export function takeLocalToken(href: string, storage: Pick<Storage, 'getItem' | 'setItem'>): { token: string | null; cleaned: string | null } {
  const url = new URL(href)
  const given = url.searchParams.get(PARAM)
  if (given === null) {
    try {
      return { token: storage.getItem(LOCAL_TOKEN_KEY), cleaned: null }
    } catch {
      return { token: null, cleaned: null }
    }
  }
  url.searchParams.delete(PARAM)
  try {
    storage.setItem(LOCAL_TOKEN_KEY, given)
  } catch {
    // Storage blocked: the token lasts until the page reloads.
  }
  return { token: given || null, cleaned: url.pathname + url.search + url.hash }
}
