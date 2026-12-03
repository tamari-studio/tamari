import { expect, test } from 'bun:test'
import { deletionDialog } from './space-deletion'

const nothing = { subspaces: 0, tabs: 0, widgets: 0, records: 0, collections: [] }

test('an empty space says so, and that no data is lost', () => {
  const dialog = deletionDialog('Test', nothing)
  expect(dialog).toMatchObject({ blocked: false, title: 'Delete Test?', action: 'Delete space' })
  expect(dialog.description).toStartWith('It has no tabs, widgets or subspaces. Its Space access rule goes too.')
  expect(dialog.description).toContain('no data is lost')
  expect(dialog.description).toContain("can't be undone")
})

test('what goes with the space is counted before anything is deleted', () => {
  expect(deletionDialog('Test', { ...nothing, tabs: 3, widgets: 1, subspaces: 2 }).description).toStartWith(
    'Deleted with it: 3 tabs, 1 widget on its dashboard and 2 subspaces. '
  )
  expect(deletionDialog('Test', { ...nothing, tabs: 1 }).description).toStartWith('Deleted with it: 1 tab. ')
})

test('a space that holds records is not offered for deletion: how many, and where', () => {
  const dialog = deletionDialog('Test', { ...nothing, tabs: 2, records: 12, collections: [{ name: 'tasks', records: 10 }, { name: 'notes', records: 2 }] })
  expect(dialog).toMatchObject({ blocked: true, title: 'Test still holds shared data', action: 'Open the Data page' })
  expect(dialog.description).toStartWith('Views saved 12 records on it, in tasks (10) and notes (2). ')
  expect(dialog.description).toContain('nothing is deleted')
  const many = deletionDialog('Test', {
    ...nothing,
    subspaces: 1,
    records: 5,
    collections: ['a', 'b', 'c', 'd', 'e'].map(name => ({ name, records: 1 }))
  })
  expect(many.description).toStartWith('Views saved 5 records on it or its subspaces, in a (1), b (1), c (1) and 2 more collections. ')
  expect(deletionDialog('Test', { ...nothing, records: 1, collections: [] }).description).toStartWith('Views saved 1 record on it. ')
})
