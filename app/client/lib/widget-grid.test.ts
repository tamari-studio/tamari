import { expect, test } from 'bun:test'
import { columnsFor, moveNear, moveTile, pack, readTiles, resizeTile, stepTile, toPlacements, type Tile } from './widget-grid'

const refs = (tiles: Tile[]) => tiles.map(t => t.ref).join('')
const abc: Tile[] = ['a', 'b', 'c'].map(ref => ({ ref, w: 2, h: 2 }))

test('columns follow the width, always even, never fewer than 2', () => {
  expect(columnsFor(0)).toBe(2)
  expect(columnsFor(358)).toBe(4)
  expect(columnsFor(1250)).toBe(14)
  expect(columnsFor(1340)).toBe(14)
  expect(columnsFor(1800)).toBe(20)
})

test('a new widget is 2×2 and widgets without a spot keep list order', () => {
  expect(readTiles([{ ref: 'b' }, { ref: 'a' }])).toEqual([
    { ref: 'b', w: 2, h: 2 },
    { ref: 'a', w: 2, h: 2 }
  ])
})

test('a layout saved with fixed spots reads in rows, then columns, then the unplaced', () => {
  const tiles = readTiles([{ ref: 'new' }, { ref: 'low', x: 0, y: 4, w: 4, h: 3, grid: 14 }, { ref: 'right', x: 6, y: 0, grid: 14 }, { ref: 'left', x: 0, y: 0, grid: 14 }])
  expect(tiles.map(t => t.ref)).toEqual(['left', 'right', 'low', 'new'])
  expect(tiles[2]).toEqual({ ref: 'low', w: 4, h: 3 })
})

test('sizes from the older, coarser grid count double; sizes stay within 2 to 14', () => {
  expect(readTiles([{ ref: 'a', x: 1, y: 0, w: 2, h: 1 }])).toEqual([{ ref: 'a', w: 4, h: 2 }])
  expect(readTiles([{ ref: 'a', w: 1, h: 99, grid: 14 }])).toEqual([{ ref: 'a', w: 2, h: 14 }])
})

test('a dragged widget takes the place of the one it is over', () => {
  expect(refs(moveTile(abc, 'a', 'c'))).toBe('bca')
  expect(refs(moveTile(abc, 'c', 'a'))).toBe('cab')
  expect(refs(moveTile(abc, 'a', 'b'))).toBe('bac')
  expect(moveTile(abc, 'a', 'a')).toBe(abc)
  expect(moveTile(abc, 'a', 'gone')).toBe(abc)
})

test('the keyboard steps a widget one place and stops at the ends', () => {
  expect(refs(stepTile(abc, 'b', 1))).toBe('acb')
  expect(refs(stepTile(abc, 'b', -1))).toBe('bac')
  expect(stepTile(abc, 'a', -1)).toBe(abc)
  expect(stepTile(abc, 'c', 1)).toBe(abc)
})

test('resizing changes one widget, within 2 to 14', () => {
  expect(resizeTile(abc, 'b', 5, 1)).toEqual([abc[0], { ref: 'b', w: 5, h: 2 }, abc[2]])
  expect(resizeTile(abc, 'b', 40, 3)[1]).toEqual({ ref: 'b', w: 14, h: 3 })
})

test('what is saved: order and size, tagged with the fine grid, no spots', () => {
  expect(toPlacements([{ ref: 'a', w: 4, h: 2 }])).toEqual([{ ref: 'a', w: 4, h: 2, grid: 14 }])
})

test('tiles pack from the top left with no holes, and a wide one is cut to the grid', () => {
  const spots = pack(
    [
      { ref: 'a', w: 4, h: 2 },
      { ref: 'b', w: 4, h: 4 },
      { ref: 'c', w: 2, h: 2 },
      { ref: 'd', w: 2, h: 2 },
      { ref: 'e', w: 9, h: 2 }
    ],
    6
  )
  expect(spots.map(s => [s.x, s.y, s.w])).toEqual([
    [0, 0, 4],
    [0, 2, 4],
    [4, 0, 2],
    [4, 2, 2],
    [0, 6, 6]
  ])
})

test('a held widget takes the order that puts it nearest to where it is held', () => {
  // Six columns: a b c on one row.
  expect(refs(moveNear(abc, 'a', { x: 4, y: 0 }, 6))).toBe('bca')
  expect(refs(moveNear(abc, 'a', { x: 2, y: 0 }, 6))).toBe('bac')
  expect(refs(moveNear(abc, 'c', { x: 0, y: 0 }, 6))).toBe('cab')
  // Held below the row: the nearest place is still on it, under the pointer's column.
  expect(refs(moveNear(abc, 'a', { x: 4, y: 9 }, 6))).toBe('bca')
})

test('a held widget stays put while its own place is still the nearest', () => {
  expect(moveNear(abc, 'b', { x: 2, y: 0 }, 6)).toBe(abc)
  expect(moveNear(abc, 'b', { x: 2, y: 1 }, 6)).toBe(abc)
  expect(moveNear(abc, 'gone', { x: 0, y: 0 }, 6)).toBe(abc)
})
