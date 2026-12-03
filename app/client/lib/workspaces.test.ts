import { describe, expect, test } from 'bun:test'
import { matching, moved, rowKey, shortcutIndex, type WorkspaceRow } from './workspaces'

const row = (name: string, path = `/w/${name}`): WorkspaceRow => ({ path, org: '', name, status: 'cold' })

describe('workspace switcher', () => {
  test('a drag moves one row and keeps the others in order', () => {
    expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moved(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    const list = ['a', 'b']
    expect(moved(list, 1, 1)).toBe(list)
    expect(moved(list, 0, 5)).toBe(list)
    expect(moved(list, -1, 0)).toBe(list)
  })

  test('typing filters by name or folder, every word', () => {
    const rows = [row('acmeos'), row('Company Brain', '/home/x/acme'), row('notes')]
    expect(matching(rows, '').length).toBe(3)
    expect(matching(rows, 'ACME').map(r => r.name)).toEqual(['acmeos', 'Company Brain'])
    expect(matching(rows, 'brain acme').map(r => r.name)).toEqual(['Company Brain'])
    expect(matching(rows, 'zzz')).toEqual([])
  })

  test('⌥⇧1–8 are read by the key, whatever symbol it types', () => {
    const press = (code: string, mods: Partial<{ altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }> = {}) =>
      shortcutIndex({ altKey: true, shiftKey: true, metaKey: false, ctrlKey: false, code, ...mods })
    expect(press('Digit1')).toBe(0)
    expect(press('Digit8')).toBe(7)
    expect(press('Digit9')).toBeNull()
    expect(press('Digit0')).toBeNull()
    expect(press('KeyA')).toBeNull()
    expect(press('Digit1', { shiftKey: false })).toBeNull()
    expect(press('Digit1', { metaKey: true })).toBeNull()
  })

  test('the same folder with another org is another workspace', () => {
    expect(rowKey({ path: '/w', org: 'a' })).not.toBe(rowKey({ path: '/w', org: 'b' }))
  })
})
