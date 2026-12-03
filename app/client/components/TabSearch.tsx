// ⌘K (Ctrl+K elsewhere): search the workspace. Typing finds data first: shared records in every
// collection this person sees and the vault's notes (GET /api/search), in Tamari Desktop also the
// files, then open tabs in any space by their name or their space's name, and the actions the app
// passes in (Tamari Desktop: Switch workspace, the agent). With nothing typed it lists the tabs and
// actions, so it still works as a switcher. Enter opens what is highlighted.
import { IconDatabase, IconFileText, IconFolder, IconLayoutGrid, IconLoader2, IconSearch, type Icon as TablerIcon } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { NoteResult, RecordResult, SearchResults } from '../../lib/search'
import type { Space, Tab } from '../../lib/types'
import { opensHere, type FileEntry } from '../lib/files'
import { api } from '../lib/http'
import { viewIcon } from '../lib/icons'
import { useApplets } from '../lib/queries'
import { navigate, recordPath, tabPath } from '../lib/router'
import { highlightParts, searchQuery, useWorkspaceSearch } from '../lib/search'
import { inSidebarOrder, spaceLabel } from '../lib/subspaces'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog'
import { Skeleton } from '../ui/skeleton'
import { cn } from '../ui/utils'
import { useDesktop } from './AgentChat'
import { SpaceIcon } from './Sidebar'

type Item = { key: string; space: Space; spaceName: string; tab: Tab; title: string; icon: string | undefined }
export type PaletteAction = { key: string; title: string; icon: TablerIcon; run: () => void }

// Every query word has to appear in the tab's title or its space's name.
export function matchesQuery(query: string, ...fields: string[]): boolean {
  const haystack = fields.join(' ').toLowerCase()
  return query.toLowerCase().split(/\s+/).every(word => haystack.includes(word))
}

// Lower ranks list first: the tab named exactly that, then tabs whose own name matches,
// then tabs that match only through their space's name. Null: no match.
export function rankMatch(query: string, title: string, spaceName: string): number | null {
  const q = query.trim().toLowerCase()
  if (!matchesQuery(q, title, spaceName)) return null
  if (title.toLowerCase() === q) return 0
  return matchesQuery(q, title) ? 1 : 2
}

// How many rows a group shows once something is typed. Records and notes are cut by the server.
const FILES_SHOWN = 4
const TABS_SHOWN = 8

export type PaletteResult<T, A> =
  | { kind: 'tab'; key: string; item: T }
  | { kind: 'action'; key: string; action: A }
  | { kind: 'record'; key: string; record: RecordResult }
  | { kind: 'note'; key: string; note: NoteResult }
  | { kind: 'file'; key: string; file: FileEntry }
export type PaletteGroup<T, A> = { id: 'switcher' | 'exact' | 'records' | 'notes' | 'files' | 'tabs' | 'actions'; label: string | null; results: PaletteResult<T, A>[] }

/**
 * What the palette lists, in order. Nothing typed: the actions and every tab, as a switcher.
 * Something typed: data first (records, notes, files), then tabs and actions. One exception: a
 * tab named exactly what was typed stays on top, so typing a tab's name and pressing Enter goes
 * there whatever the data holds, and before the data has answered.
 */
export function paletteGroups<T extends { key: string; title: string; spaceName: string }, A extends { key: string; title: string }>(input: {
  query: string
  items: T[]
  actions: A[]
  data: SearchResults | null
  files: FileEntry[]
}): PaletteGroup<T, A>[] {
  const { query, items, actions, data, files } = input
  const tab = (item: T): PaletteResult<T, A> => ({ kind: 'tab', key: `tab-${item.key}`, item })
  const action = (a: A): PaletteResult<T, A> => ({ kind: 'action', key: `action-${a.key}`, action: a })
  if (query.trim() === '') {
    const results = [...actions.map(action), ...items.map(tab)]
    return results.length ? [{ id: 'switcher', label: null, results }] : []
  }
  // Sort is stable, so equal ranks keep sidebar and tab-strip order.
  const ranked = items
    .map(item => ({ item, rank: rankMatch(query, item.title, item.spaceName) }))
    .filter((r): r is { item: T; rank: number } => r.rank !== null)
    .sort((a, b) => a.rank - b.rank)
  const matchingFiles = files
    .filter(file => (file.kind === 'folder' || opensHere(file)) && matchesQuery(query.trim(), file.title))
    .sort((a, b) => b.modified.localeCompare(a.modified))
  const groups: PaletteGroup<T, A>[] = [
    { id: 'exact', label: null, results: ranked.filter(r => r.rank === 0).map(r => tab(r.item)) },
    { id: 'records', label: 'Records', results: (data?.records ?? []).map(record => ({ kind: 'record', key: `record-${record.collection}/${record.key}`, record })) },
    { id: 'notes', label: 'Notes', results: (data?.notes ?? []).map(note => ({ kind: 'note', key: `note-${note.path}`, note })) },
    { id: 'files', label: 'Files', results: matchingFiles.slice(0, FILES_SHOWN).map(file => ({ kind: 'file', key: `file-${file.path}`, file })) },
    { id: 'tabs', label: 'Tabs', results: ranked.filter(r => r.rank > 0).slice(0, TABS_SHOWN).map(r => tab(r.item)) },
    { id: 'actions', label: 'Actions', results: actions.filter(a => matchesQuery(query.trim(), a.title)).map(action) }
  ]
  return groups.filter(group => group.results.length > 0)
}

const readable = (name: string) => {
  const words = name.replace(/[_-]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// The Vault space's main view (workspaces/vault): it opens the note named in `?note=`.
const VAULT_VIEW = 'view:vault/vault'
const filesKey = ['desktop-files'] as const

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, i) =>
        part.match ? (
          <mark key={i} className="bg-transparent font-medium text-foreground">
            {part.text}
          </mark>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        )
      )}
    </>
  )
}

export function TabSearch({ spaces, tabs, actions = [] }: { spaces: Space[]; tabs: Tab[]; actions?: PaletteAction[] }) {
  const applets = useApplets()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // The highlighted row, by its key. Null: the first row.
  const [selected, setSelected] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const search = useWorkspaceSearch(query, open)
  // Tamari Desktop's files folder: listed once when the palette opens, matched here by title.
  const desktop = useDesktop().data
  const files = useQuery({ queryKey: filesKey, queryFn: () => api<FileEntry[]>('/api/desktop/files'), enabled: open && desktop?.files === true })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(o => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Spaces in sidebar order, tabs in strip order; tabs of spaces this person can't see are left out.
  const items = useMemo(() => {
    const all: Item[] = []
    for (const space of inSidebarOrder(spaces)) {
      for (const tab of tabs.filter(t => t.spaceId === space.id).sort((a, b) => a.position - b.position)) {
        const applet = tab.ref === 'widgets' ? undefined : applets.get(`view:${tab.ref.slice(5)}`)
        const title = tab.ref === 'widgets' ? 'Widgets' : (applet?.title ?? tab.ref.slice(5))
        all.push({ key: tab.id, space, spaceName: spaceLabel(spaces, space), tab, title, icon: applet?.icon })
      }
    }
    return all
  }, [spaces, tabs, applets])

  // Notes open in the Vault space; without one in the sidebar there is nowhere to open them.
  const vault = useMemo(() => spaces.find(s => s.folder === 'vault' && !s.parentId), [spaces])
  const groups = useMemo(
    () => paletteGroups({ query, items, actions, data: search.data && { records: search.data.records, notes: vault ? search.data.notes : [] }, files: files.data ?? [] }),
    [query, items, actions, search.data, vault, files.data]
  )
  const results = useMemo(() => groups.flatMap(group => group.results), [groups])
  const found = selected === null ? -1 : results.findIndex(r => r.key === selected)
  const active = results.length === 0 ? -1 : Math.max(found, 0)
  const activeKey = results[active]?.key ?? null

  // Rows that load in never change what Enter opens: the highlighted row stays highlighted as
  // long as it is still listed, wherever the new rows put it.
  const shown = useRef<string | null>(null)
  useEffect(() => {
    setSelected(key => key ?? shown.current)
  }, [search.data, files.data])
  useEffect(() => {
    shown.current = activeKey
  }, [activeKey])

  useEffect(() => {
    listRef.current?.querySelector('[data-active=true]')?.scrollIntoView({ block: 'nearest' })
  }, [activeKey])

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setQuery('')
      setSelected(null)
    }
  }

  const choose = (result: PaletteResult<Item, PaletteAction> | undefined) => {
    if (!result) return
    onOpenChange(false)
    if (result.kind === 'action') result.action.run()
    else if (result.kind === 'tab') navigate(tabPath(result.item.space.slug, result.item.tab.ref))
    else if (result.kind === 'record') navigate(recordPath(result.record.collection, result.record.key))
    else if (result.kind === 'file') navigate(`/files/${result.file.path.split('/').map(encodeURIComponent).join('/')}`)
    else if (vault) {
      navigate(`${tabPath(vault.slug, VAULT_VIEW)}?note=${encodeURIComponent(result.note.path)}`)
      // The Vault view may already be open: it reads the address again on this.
      window.dispatchEvent(new PopStateEvent('popstate'))
    }
  }

  const typed = query.trim()
  const searching = searchQuery(query) !== ''
  // The first answer for this palette is still on its way: nothing older to show in its place.
  const firstLoad = search.loading && search.data === null
  const stale = search.loading && search.data !== null
  const spaceOf = (id: string | null) => (id ? spaces.find(s => s.id === id) : undefined)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[20%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center gap-2 border-b px-3">
          <IconSearch size={16} stroke={1.75} className="shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={event => {
              setQuery(event.target.value)
              setSelected(null)
            }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                if (results.length === 0) return
                const step = event.key === 'ArrowDown' ? 1 : -1
                setSelected(results[(active + step + results.length) % results.length]!.key)
              } else if (event.key === 'Enter') {
                event.preventDefault()
                choose(results[active])
              }
            }}
            placeholder="Search records, notes and tabs…"
            aria-label="Search records, notes and tabs"
            role="combobox"
            aria-expanded="true"
            aria-controls="tab-search-results"
            aria-activedescendant={activeKey ? `tab-search-${activeKey}` : undefined}
            className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {stale && <IconLoader2 size={16} stroke={1.75} aria-label="Searching" className="shrink-0 animate-spin text-muted-foreground" />}
        </div>
        <div ref={listRef} id="tab-search-results" role="listbox" aria-label="Results" aria-busy={search.loading} className="max-h-96 overflow-y-auto p-1 text-sm">
          {search.error && (
            <div role="alert" className="flex items-center gap-3 px-2 py-2">
              <p className="min-w-0 flex-1 text-destructive">Couldn't search records and notes: {search.error}</p>
              <Button variant="outline" size="sm" onClick={search.retry}>
                Try again
              </Button>
            </div>
          )}
          {results.length === 0 && !firstLoad && !search.error && (
            <div className="flex flex-col gap-1 px-3 py-6 text-center text-muted-foreground">
              {typed === '' ? (
                <p>No tabs are open yet. Type to search records and notes.</p>
              ) : (
                <>
                  <p>Nothing found for “{typed}”.</p>
                  <p className="text-xs">{searching ? 'Try another word, or fewer words.' : 'Type one more letter to search records and notes.'}</p>
                </>
              )}
            </div>
          )}
          {groups.map(group => {
            const isData = group.id === 'records' || group.id === 'notes'
            return (
              <Fragment key={group.id}>
                {/* The first load's placeholder sits where the data will: after an exact tab, before the rest. */}
                {firstLoad && group.id !== 'exact' && group === groups.find(g => g.id !== 'exact') && <Loading />}
                <div role="group" aria-label={group.label ?? undefined} className={cn(isData && stale && 'opacity-60')}>
                  {group.label && <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{group.label}</p>}
                  {group.results.map(result => {
                    const isActive = result.key === activeKey
                    const item = result.kind === 'tab' ? result.item : null
                    const space = result.kind === 'record' ? spaceOf(result.record.spaceId) : item?.space
                    const Icon =
                      result.kind === 'action'
                        ? result.action.icon
                        : result.kind === 'record'
                          ? IconDatabase
                          : result.kind === 'note'
                            ? IconFileText
                            : result.kind === 'file'
                              ? result.file.kind === 'folder'
                                ? IconFolder
                                : IconFileText
                              : item!.tab.ref === 'widgets'
                                ? IconLayoutGrid
                                : viewIcon(item!.icon)
                    const title =
                      result.kind === 'action' ? result.action.title : result.kind === 'record' ? result.record.title : result.kind === 'note' ? result.note.title : result.kind === 'file' ? result.file.title : item!.title
                    // What matched, or where it is: under the title, for data only.
                    const detail = result.kind === 'record' ? result.record.snippet : result.kind === 'note' ? result.note.path : result.kind === 'file' ? result.file.path : ''
                    const place = result.kind === 'record' ? readable(result.record.collection) : ''
                    return (
                      <div
                        key={result.key}
                        id={`tab-search-${result.key}`}
                        role="option"
                        aria-selected={isActive}
                        data-active={isActive}
                        onMouseMove={() => setSelected(result.key)}
                        onClick={() => choose(result)}
                        className={cn('flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5', isActive ? 'bg-accent text-foreground' : 'text-muted-foreground')}
                      >
                        <Icon size={16} stroke={1.75} className="shrink-0" />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate">{result.kind === 'tab' || result.kind === 'action' ? title : <Marked text={title} query={typed} />}</span>
                          {detail && detail !== title && (
                            <span className="truncate text-xs text-muted-foreground">
                              <Marked text={detail} query={typed} />
                            </span>
                          )}
                        </span>
                        {(place || space) && (
                          <span className="flex max-w-[45%] shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                            {place && <span className="truncate">{place}</span>}
                            {place && space && <span aria-hidden>·</span>}
                            {space && <SpaceIcon space={space} />}
                            {space && <span className="truncate">{item ? item.spaceName : spaceLabel(spaces, space)}</span>}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </Fragment>
            )
          })}
          {firstLoad && !groups.some(g => g.id !== 'exact') && <Loading />}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// Rows of the size the records will have, while the first answer is on its way.
function Loading() {
  return (
    <div role="status" aria-label="Searching records and notes" className="flex flex-col">
      <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">Records</p>
      {[0, 1, 2].map(i => (
        <div key={i} className="flex h-9 items-center gap-2 px-2">
          <Skeleton className="size-4 shrink-0" />
          <Skeleton className={cn('h-4', i === 1 ? 'w-1/3' : 'w-1/2')} />
        </div>
      ))}
    </div>
  )
}
