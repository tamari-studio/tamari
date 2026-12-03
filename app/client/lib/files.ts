// The Files page of Tamari Desktop (components/FilesPage.tsx): the person's files folder, read and
// edited through Quiet's engine in desktop/chat/files.ts. These are its wire types and the pure
// parts: which cards a folder shows, and how a block's Markdown is shown.

export type FileKind = 'folder' | 'doc' | 'md' | 'board' | 'table'
export type FileEntry = { path: string; title: string; kind: FileKind; modified: string }
export type Block = { ref: string; kind: string; md: string; editable: boolean }
export type FileDoc = { path: string; title: string; rev: string; blocks: Block[] }

/** Documents Tamari opens; boards and databases are edited in Quiet. */
export const opensHere = (e: FileEntry): boolean => e.kind === 'doc' || e.kind === 'md'

/** Quiet's `2026-12-02 14:09` (local time) as a date; WebKit won't parse it with the space. */
export const modifiedAt = (s: string): string => {
  const d = new Date(s.replace(' ', 'T'))
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

export type FolderCard = { entry: FileEntry; count: number; updated: string; docs: FileEntry[] }

/** What a folder's page shows: its folders (each with its item count, its newest change and up to three documents to stack), then its own files. */
export function folderItems(entries: FileEntry[], folder: string): { folders: FolderCard[]; files: FileEntry[] } {
  const children = entries.filter(e => parentOf(e.path) === folder)
  const newestFirst = (a: FileEntry, b: FileEntry) => b.modified.localeCompare(a.modified)
  const folders = children
    .filter(e => e.kind === 'folder')
    .map(entry => {
      const inside = entries.filter(e => e.path.startsWith(`${entry.path}/`))
      const docs = inside.filter(opensHere).sort((a, b) => Number(parentOf(a.path) !== entry.path) - Number(parentOf(b.path) !== entry.path) || newestFirst(a, b))
      return {
        entry,
        count: inside.filter(e => parentOf(e.path) === entry.path).length,
        updated: [entry, ...inside].map(e => e.modified).sort().at(-1)!,
        docs: docs.slice(0, 3)
      }
    })
    .sort((a, b) => a.entry.title.localeCompare(b.entry.title))
  const files = children.filter(e => e.kind !== 'folder').sort((a, b) => a.title.localeCompare(b.title))
  return { folders, files }
}

/** The folders above `path`, for the breadcrumb: `a/b/c` → `a`, `a/b`. */
export const ancestors = (path: string): string[] => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))

export type Shown =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'item'; marker: 'bullet' | 'ordered' | 'todo'; done: boolean; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'divider' }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'text'; text: string }

/** One block's Markdown, as the page shows it. A list block may hold several items; they show as one. */
export function showBlock(md: string): Shown {
  const text = md.replace(/\n+$/, '')
  const heading = text.match(/^(#{1,9}) (.*)$/s)
  if (heading) return { kind: 'heading', level: heading[1]!.length, text: heading[2]! }
  if (/^(-{3,}|\*{3,})$/.test(text)) return { kind: 'divider' }
  const fence = text.match(/^```[^\n]*\n([\s\S]*?)\n?```$/)
  if (fence) return { kind: 'code', text: fence[1]! }
  const todo = text.match(/^- \[( |x|X)\] ([\s\S]*)$/)
  if (todo) return { kind: 'item', marker: 'todo', done: todo[1] !== ' ', text: todo[2]! }
  const bullet = text.match(/^[-*+] ([\s\S]*)$/)
  if (bullet) return { kind: 'item', marker: 'bullet', done: false, text: bullet[1]! }
  const ordered = text.match(/^\d+[.)] ([\s\S]*)$/)
  if (ordered) return { kind: 'item', marker: 'ordered', done: false, text: ordered[1]! }
  if (text.startsWith('>')) {
    const body = text.replace(/^> ?/gm, '').replace(/^\[!\w+\]\n?/, '')
    return { kind: 'quote', text: body }
  }
  if (/^\|.*\|$/m.test(text) && /^\|[\s:|-]+\|$/m.test(text)) {
    const rows = text
      .split('\n')
      .filter(line => line.startsWith('|') && !/^\|[\s:|-]+\|$/.test(line))
      .map(line => line.slice(1, -1).split('|').map(cell => cell.trim()))
    return { kind: 'table', rows }
  }
  return { kind: 'text', text }
}

/** A document's Markdown in blocks, for a preview: split at blank lines, code kept whole. */
export function splitBlocks(md: string): string[] {
  const out: string[] = []
  let current: string[] = []
  let inCode = false
  for (const line of md.split('\n')) {
    if (line.startsWith('```')) inCode = !inCode
    if (!inCode && line.trim() === '') {
      if (current.length) out.push(current.join('\n'))
      current = []
    } else current.push(line)
  }
  if (current.length) out.push(current.join('\n'))
  return out
}

export type Span = { kind: 'text' | 'bold' | 'italic' | 'code' | 'link' | 'strike' | 'break'; text: string }

// No lookbehind (Safari before 16.4 can't parse it): an italic's preceding character is matched as m[12] and given back as text.
const INLINE = /(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(`([^`]+)`)|(\[\[([^\]]+)\]\])|(\[([^\]]+)\]\([^)]*\))|(<br\s*\/?>)|(^|[^\w*])(?:\*([^*\s][^*]*)\*|_([^_\s][^_]*)_)(?!\w)/g

/** Inline Markdown as spans: bold, italic, strikethrough, code, links and line breaks. Anything else stays text. */
export function inline(text: string): Span[] {
  const out: Span[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push({ kind: 'text', text: text.slice(last, m.index) })
    if (m[1]) out.push({ kind: 'bold', text: m[2]! })
    else if (m[3]) out.push({ kind: 'strike', text: m[4]! })
    else if (m[5]) out.push({ kind: 'code', text: m[6]! })
    else if (m[7]) out.push({ kind: 'link', text: m[8]!.split('|').at(-1)! })
    else if (m[9]) out.push({ kind: 'link', text: m[10]! })
    else if (m[11]) out.push({ kind: 'break', text: '' })
    else {
      if (m[12]) out.push({ kind: 'text', text: m[12] })
      out.push({ kind: 'italic', text: (m[13] ?? m[14])! })
    }
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}
