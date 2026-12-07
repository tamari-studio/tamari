// Viewer: open a Word, Excel or PowerPoint file and read it in place. The file is read in this tab
// and never uploaded or stored. docx-preview draws Word pages, SheetJS reads sheets into a table,
// PPTXjs draws slides. Checks on the file itself are in _viewer.ts, the sheet model in _sheet.ts.
import { useCallback, useEffect, useRef, useState } from 'react'
import { renderAsync } from 'docx-preview'
import { PptxViewer } from '@meshesha/pptxjs'
import {
  IconChevronLeft,
  IconChevronRight,
  IconFileText,
  IconLayoutList,
  IconMaximize,
  IconPresentation,
  IconUpload
} from '@tabler/icons-react'

import { Button, cx, Page, Problem } from '../ui/kit'
import { readWorkbook, type Grid } from './_sheet'
import { failure, kindOf, refuse, sniff, SUPPORTED } from './_viewer'

export const config = {
  title: 'Viewer',
  icon: 'file'
} as const

type Opened =
  { kind: 'docx' | 'pptx'; id: number; name: string; bytes: Uint8Array } | { kind: 'xlsx'; id: number; name: string; grids: Grid[] }

const ACCEPT = '.docx,.xlsx,.xlsm,.pptx'

export default function Viewer() {
  const [opened, setOpened] = useState<Opened | null>(null)
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const nextId = useRef(0)

  async function open(file: File) {
    setProblem(null)
    const refused = refuse(file.name, file.size)
    if (refused) return fail(refused)
    setReading(true)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const bad = sniff(file.name, bytes)
      if (bad) return fail(bad)
      const kind = kindOf(file.name)!
      const id = ++nextId.current
      setOpened(kind === 'xlsx' ? { kind, id, name: file.name, grids: readWorkbook(bytes) } : { kind, id, name: file.name, bytes })
    } catch (err) {
      fail(failure(file.name, err))
    } finally {
      setReading(false)
    }
  }

  // Stable, so a renderer's effect doesn't run again when this view re-renders.
  const fail = useCallback((message: string) => {
    setOpened(null)
    setProblem(message)
  }, [])

  const pick = () => fileRef.current?.click()

  return (
    // The whole page takes a drop, so a file dropped on an open document replaces it.
    <div
      className="h-full"
      onDragOver={e => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={e => {
        e.preventDefault()
        setDragging(false)
        const file = e.dataTransfer.files?.[0]
        if (file) void open(file)
      }}
    >
      <Page
        title="Viewer"
        count={opened?.name}
        actions={
          opened && (
            <Button onClick={pick}>
              <IconUpload className="size-4" stroke={1.75} />
              Open another file
            </Button>
          )
        }
      >
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={e => {
            const file = e.target.files?.[0]
            if (file) void open(file)
            e.target.value = ''
          }}
        />

        {!opened && (
          <section
            className={cx(
              'flex flex-col items-center gap-3 rounded-xl px-6 py-10 text-center ring-1 ring-border',
              dragging ? 'bg-accent text-accent-foreground' : 'bg-card text-card-foreground'
            )}
          >
            <IconFileText className="size-8 text-muted-foreground" stroke={1.5} />
            <div className="flex flex-col gap-1">
              <p className="text-base">Drop a file here to read it</p>
              <p className="text-sm text-muted-foreground">{SUPPORTED}. The file stays in your browser.</p>
            </div>
            <Button variant="primary" onClick={pick} disabled={reading}>
              <IconUpload className="size-4" stroke={1.75} />
              {reading ? 'Opening…' : 'Open a file'}
            </Button>
            <Problem message={problem} />
          </section>
        )}

        {opened?.kind === 'docx' && <DocxView key={opened.id} {...opened} onError={fail} />}
        {opened?.kind === 'pptx' && <PptxView key={opened.id} {...opened} onError={fail} />}
        {opened?.kind === 'xlsx' && <SheetView key={opened.id} grids={opened.grids} />}
      </Page>
    </div>
  )
}

type RendererProps = {
  name: string
  bytes: Uint8Array
  onError: (message: string) => void
}

function Loading() {
  return (
    <div className="flex flex-col gap-3" aria-label="Loading">
      <div className="h-6 w-1/3 animate-pulse rounded-md bg-muted" />
      <div className="h-96 animate-pulse rounded-md bg-muted" />
    </div>
  )
}

function DocxView({ name, bytes, onError }: RendererProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const el = ref.current!
    let live = true
    renderAsync(bytes, el, el, {
      useBase64URL: true, // fonts and images as data: URLs; the app's CSP blocks fonts from blob:
      renderAltChunks: false, // embedded HTML parts from an unknown file are not shown
      renderComments: false,
      renderChanges: false,
      breakPages: true,
      ignoreLastRenderedPageBreak: false
    }).then(
      () => live && setReady(true),
      err => live && onError(failure(name, err))
    )
    return () => {
      live = false
      el.replaceChildren()
    }
  }, [bytes, name, onError])

  return (
    <div className="flex flex-col gap-3">
      {ready && <p className="text-xs text-muted-foreground">Preview: the layout can differ from Word</p>}
      {!ready && <Loading />}
      {/* The wrapper as wide as the page, so a page wider than the box can be scrolled to its left edge. */}
      <div ref={ref} className="overflow-x-auto rounded-lg [&>.docx-wrapper]:w-max [&>.docx-wrapper]:min-w-full" />
    </div>
  )
}

function PptxView({ name, bytes, onError }: RendererProps) {
  const ref = useRef<HTMLDivElement>(null)
  const viewer = useRef<PptxViewer | null>(null)
  const [ready, setReady] = useState(false)
  const [slideshow, setSlideshow] = useState(false)
  const [slide, setSlide] = useState({ index: 0, count: 0 })

  useEffect(() => {
    const v = new PptxViewer(ref.current!, {
      mode: 'list',
      scale: 'fit',
      showProgress: false,
      slideshow: { nav: false, transition: 'none' }
    })
    viewer.current = v
    let live = true
    const stop = v.on('slidechange', ({ index }) => setSlide(s => ({ ...s, index })))
    v.load(bytes).then(
      () => {
        if (!live) return
        setSlide({ index: 0, count: v.slideCount })
        setReady(true)
      },
      err => live && onError(failure(name, err))
    )
    return () => {
      live = false
      stop()
      v.destroy()
      viewer.current = null
    }
  }, [bytes, name, onError])

  function mode(show: boolean) {
    setSlideshow(show)
    viewer.current?.setMode(show ? 'slideshow' : 'list')
    if (show) viewer.current?.goTo(0)
    viewer.current?.element.focus() // arrow keys reach the viewer only while it has focus
  }

  return (
    <div className="flex flex-col gap-3">
      {ready && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={slideshow ? 'ghost' : 'outline'} aria-pressed={!slideshow} onClick={() => mode(false)}>
            <IconLayoutList className="size-4" stroke={1.75} />
            All slides
          </Button>
          <Button variant={slideshow ? 'outline' : 'ghost'} aria-pressed={slideshow} onClick={() => mode(true)}>
            <IconPresentation className="size-4" stroke={1.75} />
            Slideshow
          </Button>
          {slideshow && (
            <div className="ml-auto flex items-center gap-2">
              <Button variant="ghost" aria-label="Previous slide" onClick={() => viewer.current?.prev()}>
                <IconChevronLeft className="size-4" stroke={1.75} />
              </Button>
              <span className="text-sm text-muted-foreground tabular-nums">
                {slide.index + 1} / {slide.count}
              </span>
              <Button variant="ghost" aria-label="Next slide" onClick={() => viewer.current?.next()}>
                <IconChevronRight className="size-4" stroke={1.75} />
              </Button>
              <Button
                variant="ghost"
                aria-label="Full screen"
                onClick={() =>
                  viewer.current
                    ?.toggleFullscreen()
                    .then(() => viewer.current?.element.focus())
                    // A browser may refuse full screen (a webview, a policy); the slideshow stays as it is.
                    .catch(() => {})
                }
              >
                <IconMaximize className="size-4" stroke={1.75} />
              </Button>
            </div>
          )}
        </div>
      )}
      {!ready && <Loading />}
      <div ref={ref} />
    </div>
  )
}

function SheetView({ grids }: { grids: Grid[] }) {
  const [at, setAt] = useState(0)
  const grid = grids[at]!
  const cut = grid.rows.length < grid.totalRows || grid.columns.length < grid.totalCols

  return (
    <div className="flex flex-col gap-3">
      {grids.length > 1 && (
        <div className="flex flex-wrap gap-1" role="tablist">
          {grids.map((g, i) => (
            <Button key={g.name} role="tab" aria-selected={i === at} variant={i === at ? 'outline' : 'ghost'} onClick={() => setAt(i)}>
              {g.name}
            </Button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {cut
          ? `Showing the first ${grid.rows.length.toLocaleString()} of ${grid.totalRows.toLocaleString()} rows and ${grid.columns.length} of ${grid.totalCols} columns. `
          : ''}
        Preview: fonts and borders aren't shown
      </p>
      {grid.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">This sheet is empty.</p>
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-lg ring-1 ring-border">
          <table className="border-separate border-spacing-0 text-sm tabular-nums">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 border-r border-b border-border bg-muted" />
                {grid.columns.map((col, i) => (
                  <th
                    key={col}
                    className="sticky top-0 z-10 border-r border-b border-border bg-muted px-2 py-1 text-xs font-medium text-muted-foreground"
                    style={grid.widths[i] ? { minWidth: grid.widths[i] } : undefined}
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row, r) => (
                <tr key={r}>
                  <th className="sticky left-0 z-10 border-r border-b border-border bg-muted px-2 py-1 text-right text-xs font-medium text-muted-foreground">
                    {grid.firstRow + r + 1}
                  </th>
                  {row.map((cell, c) =>
                    cell === null ? null : (
                      <td
                        key={c}
                        colSpan={cell.colSpan}
                        rowSpan={cell.rowSpan}
                        className="border-r border-b border-border px-2 py-1 whitespace-pre"
                        // A fill comes from the file; its text is dark as in Excel, whatever the theme.
                        style={cell.fill ? { backgroundColor: cell.fill, color: '#000' } : undefined}
                      >
                        {cell.text}
                      </td>
                    )
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
