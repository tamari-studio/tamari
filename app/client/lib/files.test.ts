import { expect, test } from 'bun:test'
import { ancestors, folderItems, inline, modifiedAt, showBlock, splitBlocks, type FileEntry } from './files'

const e = (path: string, kind: FileEntry['kind'], modified = '2026-12-01 10:00'): FileEntry => ({ path, title: path.split('/').at(-1)!.replace(/\.\w+$/, ''), kind, modified })

test('a folder page: folders with counts, newest change and stacked documents, then files', () => {
  const entries = [
    e('Work', 'folder'),
    e('Work/old.md', 'md', '2026-11-01 09:00'),
    e('Work/new.xml', 'doc', '2026-12-02 14:09'),
    e('Work/Deep', 'folder'),
    e('Work/Deep/deeper.md', 'md', '2026-12-03 08:00'),
    e('Work/plan.excalidraw', 'board'),
    e('Welcome.xml', 'doc')
  ]
  const top = folderItems(entries, '')
  expect(top.files.map(f => f.path)).toEqual(['Welcome.xml'])
  expect(top.folders).toHaveLength(1)
  const work = top.folders[0]!
  expect(work.count).toBe(4)
  expect(work.updated).toBe('2026-12-03 08:00')
  // Its own documents first (newest first), then deeper ones; boards aren't stacked.
  expect(work.docs.map(d => d.path)).toEqual(['Work/new.xml', 'Work/old.md', 'Work/Deep/deeper.md'])
  expect(folderItems(entries, 'Work').folders.map(f => f.entry.path)).toEqual(['Work/Deep'])
})

test('breadcrumb and dates', () => {
  expect(ancestors('a/b/c.md')).toEqual(['a', 'a/b'])
  expect(ancestors('c.md')).toEqual([])
  expect(modifiedAt('2026-12-02 14:09')).not.toBe('')
  expect(modifiedAt('nonsense')).toBe('')
})

test('blocks show by kind', () => {
  expect(showBlock('## Plan\n')).toEqual({ kind: 'heading', level: 2, text: 'Plan' })
  expect(showBlock('- [x] done it\n')).toEqual({ kind: 'item', marker: 'todo', done: true, text: 'done it' })
  expect(showBlock('1. first\n')).toMatchObject({ kind: 'item', marker: 'ordered', text: 'first' })
  expect(showBlock('> [!NOTE]\n> a callout\n')).toEqual({ kind: 'quote', text: 'a callout' })
  expect(showBlock('```ts\nconst a = 1\n```\n')).toEqual({ kind: 'code', text: 'const a = 1' })
  expect(showBlock('---\n')).toEqual({ kind: 'divider' })
  expect(showBlock('| A | B |\n| --- | --- |\n| 1 | 2 |\n')).toEqual({ kind: 'table', rows: [['A', 'B'], ['1', '2']] })
  expect(showBlock('Just text')).toEqual({ kind: 'text', text: 'Just text' })
})

test('a preview splits at blank lines but keeps code whole', () => {
  expect(splitBlocks('# T\n\npara\n\n```\na\n\nb\n```\n')).toEqual(['# T', 'para', '```\na\n\nb\n```'])
})

test('inline Markdown', () => {
  expect(inline('a **b** *c* `d` [[Note|e]] [f](x) ~~g~~<br>h_i_j')).toEqual([
    { kind: 'text', text: 'a ' },
    { kind: 'bold', text: 'b' },
    { kind: 'text', text: ' ' },
    { kind: 'italic', text: 'c' },
    { kind: 'text', text: ' ' },
    { kind: 'code', text: 'd' },
    { kind: 'text', text: ' ' },
    { kind: 'link', text: 'e' },
    { kind: 'text', text: ' ' },
    { kind: 'link', text: 'f' },
    { kind: 'text', text: ' ' },
    { kind: 'strike', text: 'g' },
    { kind: 'break', text: '' },
    { kind: 'text', text: 'h_i_j' }
  ])
})
