// A space's widgets. There is no edit mode and no layout to manage: the grid
// packs the widgets itself (see lib/widget-grid.ts) and people change it in
// place. Grab a widget anywhere and it follows the pointer while the others
// make room; let go and it settles in the nearest place (or on a space in the
// sidebar, to send it there). Drag the corner to resize, live. Remove it and
// undo from the toast. The last tile opens a gallery of live widgets from
// every space.
import { IconGripVertical, IconPlus, IconX } from '@tabler/icons-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { CatalogApplet, Space, Workspace } from '../../lib/types'
import { folderName as nameOfFolder } from '../lib/labels'
import { useApplets, useCatalog, useMoveWidget, useSaveLayout } from '../lib/queries'
import { homeFolder, spaceLabel } from '../lib/subspaces'
import { toast } from '../lib/toast'
import { GAP, MAX_SPAN, MIN_SPAN, columnsFor, moveNear, pack, readTiles, resizeTile, stepTile, toPlacements, type Tile } from '../lib/widget-grid'
import { Button, buttonVariants } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { cn } from '../ui/utils'
import { Applet } from './Applet'

const PADDING = 32
// A gallery preview is a widget at its starting size, 2×2.
const PREVIEW = 168
// The pointer travels this far before a press becomes a drag, so a click stays a click.
const SLOP = 5
// A press on one of these is the widget's own business, not the start of a drag.
const OWN = 'a, button, input, textarea, select, label, summary, [role=button], [role=separator], [contenteditable=true]'
const ADD: Tile = { ref: '+', w: MIN_SPAN, h: MIN_SPAN }

// Shown when you point at a widget or reach its handle with Tab; always there on a touch screen.
const REVEAL = 'opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100'

// Follows one press until the pointer is let go (`done`, with false when the browser took the gesture away).
function follow(move: (event: globalThis.PointerEvent) => void, done: (event: globalThis.PointerEvent, ok: boolean) => void) {
  const end = (event: globalThis.PointerEvent) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    document.documentElement.removeAttribute('data-following')
    done(event, event.type === 'pointerup')
  }
  // A draft widget's frame (DraftFrame.tsx) would take the pointer while it passes over it.
  document.documentElement.setAttribute('data-following', '')
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
}

export function WidgetsGrid({ space, workspace }: { space: Space; workspace: Workspace }) {
  const applets = useApplets()
  const catalog = useCatalog()
  const saveLayout = useSaveLayout()
  const moveWidget = useMoveWidget()
  // The list as it looks right now, while a widget is held or a save is on its way to the server.
  const [local, setLocal] = useState<Tile[] | null>(null)
  // The widget in the hand: where its top left corner is, in pixels from the grid's (which is at
  // left/top on the screen), and whether it is over another space in the sidebar (`away`), where
  // letting go sends it there.
  const [held, setHeld] = useState<{ ref: string; x: number; y: number; left: number; top: number; grip: string; away: boolean } | null>(null)
  const [sizing, setSizing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width - PADDING))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const columns = columnsFor(width)
  const cell = (width - GAP * (columns - 1)) / columns
  const step = cell + GAP
  const tiles = local ?? readTiles(workspace.layouts.find(l => l.spaceId === space.id)?.widgets ?? [])
  // What a press that is still going on reads: the grid as of the last render.
  const now = useRef({ tiles, columns, step })
  now.current = { tiles, columns, step }
  const titleOf = (ref: string) => applets.get(`widget:${ref}`)?.title ?? ref
  const folderName = (folder: string) => nameOfFolder(folder, workspace, catalog.data)

  const save = (next: Tile[]) => {
    setLocal(next)
    saveLayout.mutate({ spaceId: space.id, widgets: toPlacements(next) }, { onSettled: () => setLocal(null) })
  }

  const ownFolder = homeFolder(workspace.spaces, space)
  const available = new Map<string, CatalogApplet[]>()
  for (const applet of catalog.data?.applets ?? []) {
    if (applet.kind !== 'widget' || tiles.some(t => t.ref === applet.ref)) continue
    available.set(applet.folder, [...(available.get(applet.folder) ?? []), applet])
  }
  const folders = [...available.keys()].sort((a, b) => (a === ownFolder ? -1 : b === ownFolder ? 1 : folderName(a).localeCompare(folderName(b))))

  // The grid is the whole team's, so a removal says so and can be undone on the spot.
  const remove = (ref: string) => {
    const before = tiles
    save(tiles.filter(t => t.ref !== ref))
    toast(`Removed ${titleOf(ref)} from ${space.name}, for everyone.`, 'info', { label: 'Undo', run: () => save(before) })
  }

  // Moving. A mouse grabs a widget anywhere that isn't a control of its own; a finger uses the
  // handle, so a swipe over the widgets still scrolls the page.
  const onGrab = (event: PointerEvent<HTMLElement>, ref: string, handle: boolean) => {
    if (event.button !== 0) return
    if (!handle && (event.pointerType === 'touch' || (event.target as Element).closest(OWN))) return
    // No text selection while the widget is dragged.
    event.preventDefault()
    const tile = event.currentTarget.closest('[data-tile]')!.getBoundingClientRect()
    const from = { x: event.clientX, y: event.clientY }
    const grip = { x: from.x - tile.left, y: from.y - tile.top }
    const order = (list: Tile[]) => list.map(t => t.ref).join()
    const before = order(now.current.tiles)
    const scroller = rootRef.current!.parentElement!
    let lifted = false
    let target: Element | null = null
    follow(
      at => {
        if (!lifted && Math.hypot(at.clientX - from.x, at.clientY - from.y) < SLOP) return
        lifted = true
        const grid = gridRef.current!.getBoundingClientRect()
        const x = at.clientX - grid.left - grip.x
        const y = at.clientY - grid.top - grip.y
        // A space in the sidebar lights up under the pointer (Sidebar.tsx styles `data-widget-over`).
        const over = document.elementFromPoint(at.clientX, at.clientY)?.closest('[data-widget-drop]') ?? null
        const away = !!over && over.getAttribute('data-widget-drop') !== space.id
        setHeld({ ref, x, y, left: grid.left, top: grid.top, grip: `${grip.x}px ${grip.y}px`, away })
        const { tiles, columns, step } = now.current
        if (!away) setLocal(moveNear(tiles, ref, { x: Math.round(x / step), y: Math.round(y / step) }, columns))
        if (over !== target) {
          target?.removeAttribute('data-widget-over')
          over?.setAttribute('data-widget-over', '')
          target = over
        }
        // shortcut: the page scrolls only while the pointer moves near its edge, a timer if long grids need it held still.
        const view = scroller.getBoundingClientRect()
        if (at.clientY > view.bottom - 48) scroller.scrollBy(0, 16)
        else if (at.clientY < view.top + 48) scroller.scrollBy(0, -16)
      },
      (_at, ok) => {
        target?.removeAttribute('data-widget-over')
        setHeld(null)
        if (!lifted) return
        // The click that ends a drag isn't a click on what the widget was dropped over.
        const swallow = (click: MouseEvent) => {
          click.stopPropagation()
          click.preventDefault()
        }
        window.addEventListener('click', swallow, { capture: true, once: true })
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }))
        const to = workspace.spaces.find(s => s.id === target?.getAttribute('data-widget-drop'))
        if (ok && to && to.id !== space.id) {
          setLocal(null)
          moveWidget.mutate({ fromSpaceId: space.id, toSpaceId: to.id, ref })
          toast(`Moved ${titleOf(ref)} to ${spaceLabel(workspace.spaces, to)}`, 'success')
        } else if (ok && order(now.current.tiles) !== before) save(now.current.tiles)
        else setLocal(null)
      }
    )
  }

  // Keyboard, on the handle: arrow keys move the widget one place, Shift and arrow keys resize it.
  const onHandleKey = (event: KeyboardEvent, tile: Tile) => {
    const [dx, dy] = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key] ?? []
    if (dx === undefined) return
    event.preventDefault()
    const next = event.shiftKey ? resizeTile(tiles, tile.ref, Math.min(columns, tile.w) + dx, tile.h + dy) : stepTile(tiles, tile.ref, dx + dy < 0 ? -1 : 1)
    if (next !== tiles) save(next)
  }

  // Resizing: the corner. The widget grows and shrinks under the pointer, a cell at a time, and the
  // others make room as it does. Counted from where the press began, so the widget may move to a
  // roomier spot mid-drag without its size jumping.
  const onResize = (event: PointerEvent<HTMLElement>, tile: Tile) => {
    event.preventDefault()
    const from = { x: event.clientX, y: event.clientY, w: Math.min(columns, tile.w), h: tile.h }
    setSizing(tile.ref)
    follow(
      at => {
        const { tiles, columns, step } = now.current
        const span = (cells: number, max: number) => Math.max(MIN_SPAN, Math.min(max, cells))
        const w = span(from.w + Math.round((at.clientX - from.x) / step), columns)
        const h = span(from.h + Math.round((at.clientY - from.y) / step), MAX_SPAN)
        const current = tiles.find(t => t.ref === tile.ref)
        if (current && (Math.min(columns, current.w) !== w || current.h !== h)) setLocal(resizeTile(tiles, tile.ref, w, h))
      },
      (_at, ok) => {
        setSizing(null)
        const after = now.current.tiles.find(t => t.ref === tile.ref)
        if (ok && after && (after.w !== tile.w || after.h !== tile.h)) save(now.current.tiles)
        else setLocal(null)
      }
    )
  }

  const px = (cells: number) => cells * cell + (cells - 1) * GAP
  const shown = available.size > 0 ? [...tiles, ADD] : tiles
  const spots = pack(shown, columns)
  const rows = spots.reduce((max, s) => Math.max(max, s.y + s.h), 0)
  const landing = held && !held.away && spots[shown.findIndex(t => t.ref === held.ref)]

  const renderTile = (tile: Tile, i: number) => {
    const { ref } = tile
    const spot = spots[i]
    const inHand = held?.ref === ref ? held : null
    const place = {
      width: px(spot.w),
      height: px(spot.h),
      transform: inHand ? `translate(${inHand.x}px, ${inHand.y}px)` : `translate(${spot.x * step}px, ${spot.y * step}px)`,
      // In the hand it is laid out against the screen, from the grid's corner, so it stays in sight
      // over the sidebar instead of being cut off at the edge of the tab.
      ...(inHand && { position: 'fixed' as const, left: inHand.left, top: inHand.top })
    }
    // Everything but the widget in the hand glides to its place.
    const glide = 'absolute top-0 left-0 transition-[transform,width,height] duration-200 ease-out motion-reduce:transition-none'
    if (tile === ADD)
      return (
        <button
          key={ref}
          type="button"
          onClick={() => setAdding(true)}
          aria-label="Add a widget"
          title="Add a widget"
          style={place}
          className={cn(glide, 'flex items-center justify-center rounded-xl border border-dashed text-muted-foreground outline-none hover:border-ring hover:bg-background hover:text-foreground focus-visible:border-ring focus-visible:text-foreground')}
        >
          <IconPlus size={20} stroke={1.5} />
        </button>
      )
    const title = titleOf(ref)
    return (
      <div
        key={ref}
        data-tile={ref}
        onPointerDown={event => onGrab(event, ref, false)}
        style={place}
        className={cn(glide, 'group cursor-grab select-none', inHand && 'pointer-events-none z-30 transition-[width,height]', sizing === ref && 'z-20')}
      >
        <div
          // Over a space in the sidebar it shrinks around the pointer, so the space it goes to stays in view.
          style={inHand ? { transformOrigin: inHand.grip } : undefined}
          className={cn(
            'absolute inset-0 isolate overflow-hidden rounded-xl bg-background shadow-sm transition-[scale,opacity,box-shadow] duration-200 motion-reduce:transition-none',
            inHand && (inHand.away ? 'scale-[0.3] opacity-80 shadow-xl' : 'scale-[1.03] shadow-xl'),
            sizing === ref && 'ring-2 ring-ring'
          )}
        >
          {applets.get(`widget:${ref}`) ? (
            <Applet kind="widget" refId={ref} name={title} spaceId={space.id} compact />
          ) : (
            <p className="p-3 text-xs text-muted-foreground">{ref} isn't in this build.</p>
          )}
        </div>
        <div className={cn('absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 rounded-lg bg-background/90 p-0.5 shadow-sm ring-1 ring-border', REVEAL, inHand && 'opacity-0')}>
          <div
            role="button"
            tabIndex={0}
            aria-label={`Move ${title}. Arrow keys move it, Shift and arrow keys resize it.`}
            title="Drag to move, onto a space in the sidebar to send it there"
            onPointerDown={event => onGrab(event, ref, true)}
            onKeyDown={event => onHandleKey(event, tile)}
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon-xs' }), 'cursor-grab touch-none')}
          >
            <IconGripVertical stroke={1.75} />
          </div>
          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${title} for everyone`} title="Remove for everyone" onClick={() => remove(ref)}>
            <IconX stroke={1.75} />
          </Button>
        </div>
        <div
          role="separator"
          aria-label={`Resize ${title}`}
          title="Drag to resize"
          onPointerDown={event => onResize(event, tile)}
          className={cn('absolute right-0 bottom-0 z-10 size-6 cursor-se-resize touch-none', REVEAL, sizing === ref && 'opacity-100', inHand && 'opacity-0')}
        >
          <span className="absolute right-1.5 bottom-1.5 size-2.5 rounded-br-sm border-r-2 border-b-2 border-muted-foreground/70" />
        </div>
      </div>
    )
  }

  const gallery = (
    <Dialog open={adding} onOpenChange={setAdding}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Add a widget</DialogTitle>
          <DialogDescription>These are live. Pick one and it joins {space.name}'s widgets, for everyone.</DialogDescription>
        </DialogHeader>
        {folders.map(folder => (
          <section key={folder} className="flex flex-col gap-2">
            <h3 className="text-xs text-muted-foreground">{folder === ownFolder ? `${folderName(folder)} (this space)` : folderName(folder)}</h3>
            <div className="flex flex-wrap gap-3">
              {available.get(folder)!.map(widget => (
                <button
                  key={widget.ref}
                  type="button"
                  onClick={() => {
                    save([...tiles, { ref: widget.ref, w: MIN_SPAN, h: MIN_SPAN }])
                    if (available.size === 1 && available.get(folder)!.length === 1) setAdding(false)
                  }}
                  style={{ width: PREVIEW }}
                  className="group flex flex-col gap-1.5 rounded-xl text-left outline-none"
                >
                  <div
                    inert
                    style={{ height: PREVIEW }}
                    className="relative isolate overflow-hidden rounded-xl bg-background shadow-sm ring-1 ring-border transition-shadow group-hover:shadow-md group-hover:ring-ring group-focus-visible:ring-2 group-focus-visible:ring-ring"
                  >
                    <Applet kind="widget" refId={widget.ref} name={widget.title} spaceId={space.id} compact />
                  </div>
                  <span className="flex items-center gap-1 truncate text-sm">
                    <IconPlus size={14} stroke={1.75} className="shrink-0 text-muted-foreground" />
                    {widget.title}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  )

  let body
  if (tiles.length === 0) {
    body = (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
        <p className="font-medium text-foreground">No widgets here yet</p>
        <p className="max-w-sm">
          {available.size > 0 ? 'A widget is a small live card: a count, a list, a chart. Pick from every space.' : 'A widget is a small live card: a count, a list, a chart. No space in this workspace has one yet.'}
        </p>
        {available.size > 0 && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <IconPlus stroke={1.75} />
            Add a widget
          </Button>
        )}
      </div>
    )
  } else if (width > 0) {
    body = (
      <div className={cn('p-4', held && '**:cursor-grabbing')}>
        <div ref={gridRef} className="relative" style={{ height: px(rows) }}>
          {/* Where the widget in the hand lands if it is let go now. */}
          {landing && (
            <div
              aria-hidden
              style={{ width: px(landing.w), height: px(landing.h), transform: `translate(${landing.x * step}px, ${landing.y * step}px)` }}
              className="absolute top-0 left-0 rounded-xl bg-ring/10 ring-1 ring-ring/40 transition-[transform,width,height] duration-200 ease-out motion-reduce:transition-none"
            />
          )}
          {/* Always in the same order in the page, whatever the order on screen: a widget that is moved keeps its element, so it glides and its content isn't started over. */}
          {shown.map((tile, i) => ({ tile, i })).sort((a, b) => a.tile.ref.localeCompare(b.tile.ref)).map(({ tile, i }) => renderTile(tile, i))}
        </div>
      </div>
    )
  }

  return (
    <div ref={rootRef} className="h-full min-h-full">
      {body}
      {gallery}
    </div>
  )
}
