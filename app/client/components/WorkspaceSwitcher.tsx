// Tamari Desktop's workspace switcher, in the sidebar's header: the open workspace's name, and a list
// of the others. The desktop app keeps opened workspaces running, so one that shows a dot opens at
// once; another starts in the background while this one stays on screen, then takes the window.
// The list, its order and what runs belong to the desktop app (desktop/src-tauri/src/main.rs): this
// reads them and asks through /api/desktop/workspaces.
import { Popover } from '@base-ui/react/popover'
import { IconCheck, IconLoader2, IconPlus, IconSelector, IconX } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/http'
import { toast } from '../lib/toast'
import { matching, moved, rowKey, shortcutIndex, type WorkspaceRow } from '../lib/workspaces'
import { ScopedPortal } from '../ui/scoped-portal'
import { cn } from '../ui/utils'
import { switchWorkspace, useDesktop } from './AgentChat'

const key = ['desktop-workspaces'] as const
type List = { workspaces: WorkspaceRow[] }

const ask = (body: unknown) => api('/api/desktop/workspaces', { method: 'POST', body })
const problem = (err: unknown) => toast(err instanceof Error ? err.message : String(err), 'error')

/** The desktop app's workspaces (none outside Tamari Desktop). `watch` keeps the list fresh while it is on screen. */
export function useWorkspaces(watch = false): WorkspaceRow[] {
  const desktop = useDesktop().isSuccess
  return (
    useQuery({
      queryKey: key,
      queryFn: () => api<List>('/api/desktop/workspaces'),
      enabled: desktop,
      // A workspace that is starting changes by the second; otherwise only the open list needs it.
      refetchInterval: query => (watch || query.state.data?.workspaces.some(w => w.status === 'starting') ? 1000 : false)
    }).data?.workspaces ?? []
  )
}

let lastAt = 0
/** When the owner asked: epoch ms (every workspace's page shares that clock), rising with each ask. */
export const askedAt = (now = Date.now()): number => (lastAt = Math.max(now, lastAt + 1))

/** Opens a workspace: at once when it is running, else when it has started. The newest ask wins. */
export function openWorkspace(row: WorkspaceRow): void {
  if (row.status === 'current') return
  if (row.status !== 'warm') toast(`Starting ${row.name}. It opens when it is ready.`, 'success')
  ask({ open: { path: row.path, org: row.org }, at: askedAt() }).catch(problem)
}

const Key = ({ children }: { children: string }) => <kbd className="rounded-sm border px-1 font-sans text-xs">{children}</kbd>

export function WorkspaceSwitcher({ name, className }: { name: string; className?: string }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [dragging, setDragging] = useState<number | null>(null)
  const all = useWorkspaces(open)
  const rows = matching(all, query)
  const active = Math.min(selected, rows.length - 1)
  const listRef = useRef<HTMLDivElement>(null)

  // This workspace's sidebar is on screen: the desktop app times a switch up to here.
  useEffect(() => {
    void ask({ shown: true, at: Date.now() }).catch(() => {})
  }, [])

  // ⌥⇧1–8 open the first eight. By the key's place, not its character: with ⌥⇧ a digit types a symbol.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const index = shortcutIndex(event)
      if (index === null) return
      event.preventDefault()
      const row = queryClient.getQueryData<List>(key)?.workspaces[index]
      if (row && !event.repeat) openWorkspace(row)
    }
    // Capture: before a text box takes the symbol.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [queryClient])

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) void queryClient.invalidateQueries({ queryKey: key })
    else {
      setQuery('')
      setSelected(0)
    }
  }
  const choose = (row: WorkspaceRow | undefined) => {
    if (!row) return
    openWorkspace(row)
    // A starting workspace keeps the list open, so its progress shows.
    if (row.status === 'current' || row.status === 'warm') onOpenChange(false)
    else void queryClient.invalidateQueries({ queryKey: key })
  }
  const drop = (to: number) => {
    if (dragging === null || dragging === to) return
    const next = moved(all, dragging, to)
    // Shown at once; the desktop app saves it and the next read confirms it.
    queryClient.setQueryData<List>(key, { workspaces: next })
    ask({ order: next.map(w => ({ path: w.path, org: w.org })) }).catch(problem)
  }
  const forget = (row: WorkspaceRow) => {
    queryClient.setQueryData<List>(key, { workspaces: all.filter(w => w !== row) })
    ask({ forget: { path: row.path, org: row.org } }).catch(problem)
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        aria-label={`${name}: switch workspace`}
        className={cn('flex h-7 min-w-0 items-center gap-2 rounded-md pr-1 pl-1 text-left text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent', className)}
      >
        <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-sm border bg-background text-xs text-muted-foreground uppercase">
          {name.trim().charAt(0)}
        </span>
        <span className="truncate">{name}</span>
        <IconSelector size={14} stroke={1.75} className="shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <ScopedPortal portal={Popover.Portal}>
        <Popover.Positioner side="bottom" align="start" sideOffset={4} className="isolate z-50 outline-none">
          <Popover.Popup className="flex w-64 flex-col rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md outline-none">
            {/* The heading is the filter: typing narrows the list, the arrows and Enter pick from it. */}
            <input
              autoFocus
              value={query}
              onChange={event => {
                setQuery(event.target.value)
                setSelected(0)
              }}
              onKeyDown={event => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  setSelected((active + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(rows.length, 1))
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  choose(rows[active])
                }
              }}
              placeholder="Workspaces"
              aria-label="Find a workspace"
              role="combobox"
              aria-expanded="true"
              aria-controls="workspace-list"
              aria-activedescendant={rows[active] ? `workspace-${active}` : undefined}
              className="h-8 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
            />
            <div ref={listRef} id="workspace-list" role="listbox" aria-label="Workspaces" className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
              {rows.length === 0 && <p className="px-2 py-4 text-muted-foreground">{all.length ? 'No workspace matches.' : 'No workspaces yet. Add one below.'}</p>}
              {rows.map((row, index) => (
                <div
                  key={rowKey(row)}
                  id={`workspace-${index}`}
                  role="option"
                  aria-selected={index === active}
                  // A filtered list has other positions than the saved one, so it doesn't reorder.
                  draggable={!query}
                  onDragStart={event => {
                    event.dataTransfer.effectAllowed = 'move'
                    // WebKit starts a drag only when it carries data.
                    event.dataTransfer.setData('text/plain', row.name)
                    setDragging(index)
                  }}
                  onDragOver={event => {
                    if (dragging === null) return
                    event.preventDefault()
                    setSelected(index)
                  }}
                  onDrop={event => {
                    event.preventDefault()
                    drop(index)
                  }}
                  onDragEnd={() => setDragging(null)}
                  onMouseMove={() => setSelected(index)}
                  onClick={() => choose(row)}
                  title={row.path}
                  className={cn(
                    'group/row flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5',
                    index === active && 'bg-accent',
                    dragging === index && 'opacity-50'
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn('truncate', row.status === 'current' && 'font-medium')}>{row.status === 'current' ? name : row.name}</span>
                    {row.status === 'starting' && <span className="truncate text-xs text-muted-foreground">{row.step || 'Starting…'}</span>}
                    {row.error && row.status === 'cold' && <span className="line-clamp-3 text-xs text-destructive">{row.error}</span>}
                  </span>
                  {row.status !== 'current' && (
                    <button
                      type="button"
                      aria-label={`Remove ${row.name} from the list`}
                      title="Remove from the list (its folder and data stay)"
                      onClick={event => {
                        event.stopPropagation()
                        forget(row)
                      }}
                      className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100"
                    >
                      <IconX size={12} stroke={1.75} />
                    </button>
                  )}
                  {row.status === 'current' && <IconCheck size={16} stroke={1.75} className="shrink-0" aria-label="Open now" />}
                  {row.status === 'warm' && <span role="img" aria-label="Running: opens at once" title="Running: opens at once" className="mx-1 size-2 shrink-0 rounded-full bg-primary" />}
                  {row.status === 'starting' && <IconLoader2 size={14} stroke={1.75} className="shrink-0 animate-spin text-muted-foreground" aria-label="Starting" />}
                </div>
              ))}
            </div>
            <p className="px-2 pt-2 pb-2 text-xs leading-5 text-muted-foreground">
              Drag to reorder. A dot opens at once.
              <br />
              <Key>⌥</Key> <Key>⇧</Key> <Key>1–8</Key> open the first eight.
            </p>
            <button
              type="button"
              onClick={() => {
                onOpenChange(false)
                switchWorkspace().catch(problem)
              }}
              className="flex h-8 items-center justify-center gap-2 rounded-md border bg-background font-medium shadow-xs hover:bg-accent"
            >
              <IconPlus size={16} stroke={1.75} />
              Add workspace
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </ScopedPortal>
    </Popover.Root>
  )
}
