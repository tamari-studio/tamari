// Tamari Desktop's Files page: the folder the person picked for this workspace (`<home>/files`),
// read and edited through Quiet's engine (desktop/chat/files.ts, relayed by /api/desktop/files).
// A folder shows its folders as folder cards with their newest documents stacked inside, then its
// own documents as pages. A document opens as its blocks: click one to edit its Markdown, and
// leaving the box saves that block. The agent changes boards, databases and richly formatted blocks.
import { IconChalkboard, IconChevronRight, IconLoader2, IconTable } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, useRef, useState, type ReactNode } from 'react'
import { ancestors, folderItems, inline, modifiedAt, opensHere, showBlock, splitBlocks, type FileDoc, type FileEntry, type FolderCard } from '../lib/files'
import { HttpError, api } from '../lib/http'
import { formatLastActive } from '../lib/relative-time'
import { navigate } from '../lib/router'
import { toast } from '../lib/toast'
import { Button } from '../ui/button'
import { Skeleton } from '../ui/skeleton'
import { Textarea } from '../ui/textarea'
import { cn } from '../ui/utils'

const filesKey = ['desktop-files'] as const
const href = (path: string) => `/files/${path.split('/').map(encodeURIComponent).join('/')}`

export function FilesPage({ path }: { path: string }) {
  const entries = useQuery({ queryKey: filesKey, queryFn: () => api<FileEntry[]>('/api/desktop/files') })
  const entry = entries.data?.find(e => e.path === path)
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6 max-md:p-4">
      <nav aria-label="Folders" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {[...(path ? ['', ...ancestors(path)] : [])].map(p => (
          <Fragment key={p}>
            <button className="rounded-md px-1 hover:text-foreground" onClick={() => navigate(href(p))}>
              {p ? p.split('/').at(-1) : 'Files'}
            </button>
            <IconChevronRight size={14} stroke={1.75} />
          </Fragment>
        ))}
        {path && <span className="px-1 text-foreground">{entry?.title ?? path.split('/').at(-1)}</span>}
      </nav>
      {entries.isPending && <Skeleton className="h-64 w-full" />}
      {entries.isError && <Problem message={entries.error.message} onRetry={() => void entries.refetch()} />}
      {entries.data && path && !entry && <Problem message={`There's nothing called ${path} in your files. It may have been moved or deleted.`} onRetry={() => navigate('/files')} retry="Back to Files" />}
      {entries.data && (!path || entry?.kind === 'folder') && <FolderView entries={entries.data} folder={path} />}
      {entry && opensHere(entry) && <DocView key={entry.path} entry={entry} />}
      {entry && !opensHere(entry) && entry.kind !== 'folder' && (
        <Problem message={`${entry.title} is a ${entry.kind === 'board' ? 'board' : 'database'}. Ask the agent to change it.`} />
      )}
    </div>
  )
}

function Problem({ message, onRetry, retry = 'Try again' }: { message: string; onRetry?: () => void; retry?: string }) {
  return (
    <div className="flex flex-col items-start gap-3 text-sm">
      <p>{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {retry}
        </Button>
      )}
    </div>
  )
}

function FolderView({ entries, folder }: { entries: FileEntry[]; folder: string }) {
  const { folders, files } = folderItems(entries, folder)
  const stacked = [...folders.flatMap(f => f.docs), ...files.filter(opensHere)].map(d => d.path)
  const previews = useQuery({
    queryKey: [...filesKey, 'previews', stacked],
    queryFn: () => api<Record<string, string>>('/api/desktop/files/previews', { method: 'POST', body: { paths: stacked.slice(0, 60) } }),
    enabled: stacked.length > 0
  })
  const preview = (path: string) => previews.data?.[path]
  const title = folder ? folder.split('/').at(-1)! : 'Files'
  return (
    <>
      <h1 className="font-display text-2xl font-medium tracking-[-0.02em]">{title}</h1>
      {folders.length === 0 && files.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing here yet. Ask the agent to write a document, or add files to this folder on your Mac.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] sm:gap-x-6 sm:gap-y-8">
          {folders.map(f => (
            <li key={f.entry.path}>
              <FolderTile card={f} preview={preview} />
            </li>
          ))}
          {files.map(f => (
            <li key={f.path}>
              <FileTile entry={f} md={preview(f.path)} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** A folder, as in moi: a back with a tab, its newest pages standing in it, and a frosted front. */
function FolderTile({ card, preview }: { card: FolderCard; preview: (path: string) => string | undefined }) {
  const pages = card.docs.slice(0, 3).reverse()
  return (
    <button className="group flex w-full flex-col gap-3 text-left outline-none" onClick={() => navigate(href(card.entry.path))}>
      <div className="relative aspect-[5/4] w-full transition-transform group-hover:-translate-y-0.5 group-focus-visible:ring-3 group-focus-visible:ring-ring/50 motion-reduce:transition-none">
        <svg aria-hidden viewBox="0 0 100 80" preserveAspectRatio="none" className="absolute inset-0 h-full w-full text-foreground/[0.07]">
          <path fill="currentColor" d="M7 0H33C36.5 0 38.6 1.4 40.4 4L43 7.8C44.4 9.9 46.3 11 49 11H93C96.9 11 100 14.1 100 18V73C100 76.9 96.9 80 93 80H7C3.1 80 0 76.9 0 73V7C0 3.1 3.1 0 7 0Z" />
        </svg>
        {pages.map((doc, i) => (
          <div
            key={doc.path}
            className="absolute inset-x-[9%] top-[20%] bottom-[8%] overflow-hidden rounded-lg bg-background shadow-xs ring-1 ring-foreground/5"
            style={{ transform: `translateY(${(pages.length - 1 - i) * -4}%) rotate(${(pages.length - 1 - i) * (i % 2 ? 1.5 : -1.5)}deg)` }}
          >
            {i === pages.length - 1 && <PagePreview title={doc.title} md={preview(doc.path)} />}
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 h-[52%] rounded-[7%/9%] bg-muted/70 ring-1 ring-foreground/5 backdrop-blur-md" />
      </div>
      <div className="flex flex-col gap-0.5 px-1">
        <p className="truncate text-sm font-medium">{card.entry.title}</p>
        <p className="truncate text-xs text-muted-foreground">
          {card.count} {card.count === 1 ? 'item' : 'items'} · Updated {formatLastActive(modifiedAt(card.updated)).toLowerCase()}
        </p>
      </div>
    </button>
  )
}

function FileTile({ entry, md }: { entry: FileEntry; md: string | undefined }) {
  const Icon = entry.kind === 'board' ? IconChalkboard : IconTable
  return (
    <button className="group flex w-full flex-col gap-3 text-left outline-none" onClick={() => navigate(href(entry.path))}>
      <div className="relative aspect-[5/4] w-full overflow-hidden rounded-xl bg-background shadow-xs ring-1 ring-foreground/5 transition-transform group-hover:-translate-y-0.5 group-focus-visible:ring-3 group-focus-visible:ring-ring/50 motion-reduce:transition-none">
        {opensHere(entry) ? <PagePreview title={entry.title} md={md} /> : <Icon size={32} stroke={1.5} className="absolute inset-0 m-auto text-muted-foreground" />}
      </div>
      <div className="flex flex-col gap-0.5 px-1">
        <p className="truncate text-sm font-medium">{entry.title}</p>
        <p className="truncate text-xs text-muted-foreground">Updated {formatLastActive(modifiedAt(entry.modified)).toLowerCase()}</p>
      </div>
    </button>
  )
}

/** The top of a document at half size, fading out, as Quiet stacks its pages. */
function PagePreview({ title, md }: { title: string; md: string | undefined }) {
  const blocks = md === undefined ? [] : splitBlocks(md).slice(0, 8)
  const startsWithTitle = blocks[0] && showBlock(blocks[0]).kind === 'heading'
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden [mask-image:linear-gradient(to_bottom,black_55%,transparent)]">
      <div className="flex w-[200%] origin-top-left scale-50 flex-col gap-2 p-6">
        {!startsWithTitle && <p className="text-2xl font-medium">{title}</p>}
        {md === undefined ? <Skeleton className="h-24 w-full" /> : blocks.map((b, i) => <BlockShown key={i} md={b} />)}
      </div>
    </div>
  )
}

function Inline({ text }: { text: string }): ReactNode {
  return inline(text).map((s, i) => {
    if (s.kind === 'bold') return <strong key={i} className="font-medium">{s.text}</strong>
    if (s.kind === 'italic') return <em key={i}>{s.text}</em>
    if (s.kind === 'strike') return <s key={i}>{s.text}</s>
    if (s.kind === 'code') return <code key={i} className="rounded bg-muted px-1 font-mono text-[0.9em]">{s.text}</code>
    if (s.kind === 'link') return <span key={i} className="text-primary underline underline-offset-2">{s.text}</span>
    if (s.kind === 'break') return <br key={i} />
    return <Fragment key={i}>{s.text}</Fragment>
  })
}

const HEADING = ['text-2xl', 'text-xl', 'text-lg', 'text-base', 'text-sm', 'text-sm', 'text-sm', 'text-sm', 'text-sm']

/** One block of Markdown, shown. */
function BlockShown({ md }: { md: string }) {
  const b = showBlock(md)
  if (b.kind === 'heading') return <p className={cn('font-medium', HEADING[b.level - 1], b.level === 1 && 'font-display tracking-[-0.02em]')}><Inline text={b.text} /></p>
  if (b.kind === 'divider') return <hr className="my-2 border-border" />
  if (b.kind === 'code') return <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed">{b.text}</pre>
  if (b.kind === 'quote') return <div className="rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap"><Inline text={b.text} /></div>
  if (b.kind === 'table')
    return (
      <table className="w-full border-collapse text-sm">
        <tbody>
          {b.rows.map((row, r) => (
            <tr key={r} className={cn('border-b border-border', r === 0 && 'font-medium')}>
              {row.map((cell, c) => (
                <td key={c} className="px-2 py-1 align-top"><Inline text={cell} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )
  if (b.kind === 'item')
    return (
      <div className="flex gap-2 text-sm">
        <span aria-hidden className="text-muted-foreground">{b.marker === 'todo' ? (b.done ? '☑' : '☐') : b.marker === 'ordered' ? '1.' : '•'}</span>
        <span className={cn('whitespace-pre-wrap', b.done && 'text-muted-foreground line-through')}><Inline text={b.text} /></span>
      </div>
    )
  return <p className="text-sm leading-relaxed whitespace-pre-wrap"><Inline text={b.text} /></p>
}

/** A document's blocks. Click an editable one to change its Markdown; leaving the box saves it. */
function DocView({ entry }: { entry: FileEntry }) {
  const queryClient = useQueryClient()
  const key = [...filesKey, 'doc', entry.path]
  const doc = useQuery({ queryKey: key, queryFn: () => api<FileDoc>(`/api/desktop/files/doc?path=${encodeURIComponent(entry.path)}`) })
  // `original` is the block's Markdown when the box opened: after a reload the edit goes to the block
  // that still has it, never to whatever block now sits at the same place.
  const [editing, setEditing] = useState<{ index: number; original: string; md: string } | null>(null)
  const [busy, setBusy] = useState<'opening' | 'saving' | null>(null)
  const cancelled = useRef(false)

  async function open(index: number) {
    const block = doc.data?.blocks[index]
    if (!block || busy) return
    setBusy('opening')
    try {
      const { editable } = await api<{ editable: boolean }>(`/api/desktop/files/editable?path=${encodeURIComponent(doc.data!.path)}&ref=${encodeURIComponent(block.ref)}`)
      if (!editable) return toast("This part has formatting Tamari can't keep (colours, alignment, a caption or blocks inside it). Ask the agent to change it.", 'error')
      cancelled.current = false
      setEditing({ index, original: block.md, md: block.md.replace(/\n$/, '') })
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    if (!editing || !doc.data || busy || cancelled.current) return
    const block = doc.data.blocks[editing.index]
    if (!block || block.md !== editing.original) {
      return toast('The part you were editing was changed or moved by someone else. Copy your text from the box, then press Escape.', 'error')
    }
    if (block.md.replace(/\n$/, '') === editing.md) return setEditing(null)
    setBusy('saving')
    try {
      await api('/api/desktop/files/save', { method: 'POST', body: { path: doc.data.path, rev: doc.data.rev, changes: [{ ref: block.ref, md: editing.md }] } })
      setEditing(null)
      await queryClient.invalidateQueries({ queryKey: filesKey })
    } catch (err) {
      // Changed since this page read it (the agent, or another app): read it again and keep the text in the box.
      if (err instanceof HttpError && err.status === 409) {
        toast('This document changed while you were editing. It has been reloaded; your text is still in the box, so check it and leave the box again to save.', 'error')
        const fresh = (await doc.refetch()).data
        const index = fresh?.blocks.findIndex(b => b.md === editing.original) ?? -1
        if (index >= 0) setEditing({ ...editing, index })
      } else toast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(null)
    }
  }
  const saving = busy === 'saving'

  if (doc.isPending) return <Skeleton className="h-96 w-full max-w-2xl" />
  if (doc.isError) return <Problem message={doc.error.message} onRetry={() => void doc.refetch()} />
  return (
    <article className="flex w-full max-w-2xl flex-col gap-3 self-center">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Updated {formatLastActive(modifiedAt(entry.modified)).toLowerCase()}</span>
        {saving && (
          <span className="flex items-center gap-1">
            <IconLoader2 size={12} stroke={1.75} className="animate-spin motion-reduce:animate-none" /> Saving
          </span>
        )}
      </div>
      {doc.data.blocks[0] && showBlock(doc.data.blocks[0].md).kind !== 'heading' && (
        <h1 className="font-display text-2xl font-medium tracking-[-0.02em]">{doc.data.title}</h1>
      )}
      {doc.data.blocks.length === 0 && <p className="text-sm text-muted-foreground">This document is empty. Ask the agent to write in it.</p>}
      {doc.data.blocks.map((block, index) =>
        editing?.index === index ? (
          <Textarea
            key={block.ref}
            autoFocus
            aria-label="Block, in Markdown"
            value={editing.md}
            disabled={saving}
            onFocus={e => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
            onChange={e => setEditing({ ...editing, md: e.target.value })}
            onBlur={() => void save()}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                cancelled.current = true
                setEditing(null)
              }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.blur()
            }}
            className="min-h-0 font-mono text-sm"
          />
        ) : block.editable ? (
          <div
            key={block.ref}
            role="button"
            tabIndex={0}
            aria-label="Edit this block"
            aria-busy={busy === 'opening'}
            className={cn('-mx-2 cursor-text rounded-lg px-2 py-0.5 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50', busy === 'opening' && 'cursor-progress')}
            onClick={() => void open(index)}
            onKeyDown={e => e.key === 'Enter' && void open(index)}
          >
            <BlockShown md={block.md} />
          </div>
        ) : (
          <div key={block.ref} title="Ask the agent to change this part" className="opacity-80">
            <BlockShown md={block.md} />
          </div>
        )
      )}
    </article>
  )
}
