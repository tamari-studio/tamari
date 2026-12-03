// A space's widgets are an ordered list of sizes. The grid packs them itself
// (see pack), with as many columns as the screen has room for, so a
// widget is never refused a spot, never overlaps and never sits off screen.
// People only choose the order and each widget's size.
import type { WidgetPlacement } from '../../lib/types'

// The `grid` tag on saved sizes: cells of the fine grid. A placement without
// it was saved on the older grid whose cells were twice the size.
export const FINE = 14
export const MIN_SPAN = 2
export const MAX_SPAN = 14
export const GAP = 8
// The cell width columns are counted from; cells then stretch to fill the row.
const CELL = 80

export type Tile = { ref: string; w: number; h: number }

const isInt = (n: unknown, min: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min
const clamp = (n: number) => Math.max(MIN_SPAN, Math.min(MAX_SPAN, Math.round(n)))

// An even number of columns, so 2-wide widgets fill a row with no strip left over.
export function columnsFor(width: number): number {
  return Math.max(MIN_SPAN, 2 * Math.floor((width + GAP) / (CELL + GAP) / 2))
}

// Saved placements as tiles in reading order. Layouts saved while widgets had
// fixed spots carry x/y: those keep their order (rows, then columns); widgets
// without a spot follow in list order.
export function readTiles(placed: WidgetPlacement[]): Tile[] {
  const rows = placed.map(p => {
    const scale = p.grid === FINE ? 1 : 2
    const span = (n: unknown) => (isInt(n, 1) ? clamp(n * scale) : MIN_SPAN)
    const spot = isInt(p.x, 0) && isInt(p.y, 0)
    return { tile: { ref: p.ref, w: span(p.w), h: span(p.h) }, y: spot ? p.y! * scale : Infinity, x: spot ? p.x! * scale : 0 }
  })
  return rows.sort((a, b) => (a.y === b.y ? a.x - b.x : a.y < b.y ? -1 : 1)).map(r => r.tile)
}

// `ref` moved to where `over` is: before it when coming from later in the list, after it when from earlier.
export function moveTile(tiles: Tile[], ref: string, over: string): Tile[] {
  const from = tiles.findIndex(t => t.ref === ref)
  const to = tiles.findIndex(t => t.ref === over)
  if (from < 0 || to < 0 || from === to) return tiles
  const next = tiles.filter(t => t.ref !== ref)
  next.splice(to, 0, tiles[from])
  return next
}

// One step earlier (-1) or later (1) in the list, for the keyboard.
export function stepTile(tiles: Tile[], ref: string, by: -1 | 1): Tile[] {
  const over = tiles[tiles.findIndex(t => t.ref === ref) + by]
  return over ? moveTile(tiles, ref, over.ref) : tiles
}

export function resizeTile(tiles: Tile[], ref: string, w: number, h: number): Tile[] {
  return tiles.map(t => (t.ref === ref ? { ref, w: clamp(w), h: clamp(h) } : t))
}

export function toPlacements(tiles: Tile[]): WidgetPlacement[] {
  return tiles.map(({ ref, w, h }) => ({ ref, w, h, grid: FINE }))
}

export type Spot = { x: number; y: number; w: number; h: number }

// Where each tile sits: in list order, each takes the first free spot from the top left, so the
// grid has no holes a later tile could fill. A tile wider than the grid is shown at the grid's width.
export function pack(tiles: Tile[], columns: number): Spot[] {
  const taken = new Set<string>()
  return tiles.map(t => {
    const w = Math.min(t.w, columns)
    for (let y = 0; ; y++) {
      for (let x = 0; x + w <= columns; x++) {
        let free = true
        for (let dy = 0; free && dy < t.h; dy++) for (let dx = 0; free && dx < w; dx++) free = !taken.has(`${x + dx},${y + dy}`)
        if (!free) continue
        for (let dy = 0; dy < t.h; dy++) for (let dx = 0; dx < w; dx++) taken.add(`${x + dx},${y + dy}`)
        return { x, y, w, h: t.h }
      }
    }
  })
}

// The order that puts `ref` nearest to the cell it is held over (its top left corner). The order
// it already has wins a tie, so a widget doesn't flicker between two equally good places.
export function moveNear(tiles: Tile[], ref: string, at: { x: number; y: number }, columns: number): Tile[] {
  const moving = tiles.find(t => t.ref === ref)
  if (!moving) return tiles
  const rest = tiles.filter(t => t.ref !== ref)
  const off = (order: Tile[], i: number) => {
    const spot = pack(order, columns)[i]
    return (spot.x - at.x) ** 2 + (spot.y - at.y) ** 2
  }
  let best = tiles
  let least = off(tiles, tiles.indexOf(moving))
  for (let i = 0; i <= rest.length; i++) {
    const order = [...rest.slice(0, i), moving, ...rest.slice(i)]
    const d = off(order, i)
    if (d < least) [best, least] = [order, d]
  }
  return best
}
