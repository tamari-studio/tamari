// Tamari Desktop's agent chat: a panel beside the app where the owner talks to Claude Code, which
// works in the open workspace's folder (desktop/chat). Chats are kept in that folder. Only inside
// Tamari Desktop: elsewhere /api/desktop answers 404 and nothing of this shows.
import { IconLoader2, IconPlayerStopFilled, IconPlus, IconSend2, IconTool, IconX, IconAlertTriangle, IconCheck } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/http'
import { applyTurn, followChat, previewText, shownTurns, toolBrief, type ChatEvent, type ChatSummary, type ChatView, type Part, type Preview, type ToolCall, type Turn } from '../lib/agent-chat'
import { Button } from '../ui/button'
import { Skeleton } from '../ui/skeleton'
import { Textarea } from '../ui/textarea'
import { cn } from '../ui/utils'

const desktopKey = ['desktop-info'] as const

/** Whether this app runs inside Tamari Desktop (the agent chat and Switch workspace are there). */
export function useDesktop() {
  return useQuery({
    queryKey: desktopKey,
    queryFn: () => api<{ folder: string; org: string; files?: boolean }>('/api/desktop/info'),
    // Fixed for this server's life: ask once (a hosted install answers 404, once).
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false
  })
}

// The panel's open state lives in App.tsx; the sidebar and the phone menu ask for it with this.
const TOGGLE_EVENT = 'tamari:agent-chat'

/** Opens the agent chat panel, or closes it when it is open. */
export function toggleAgentChat(): void {
  window.dispatchEvent(new Event(TOGGLE_EVENT))
}

/** Calls `toggle` whenever something asks for the panel. */
export function useAgentChatToggle(toggle: () => void): void {
  useEffect(() => {
    window.addEventListener(TOGGLE_EVENT, toggle)
    return () => window.removeEventListener(TOGGLE_EVENT, toggle)
  }, [toggle])
}

/** Shows the desktop app's workspace picker. */
export function switchWorkspace(): Promise<unknown> {
  return api('/api/desktop/switch', { method: 'POST' })
}

const newId = () => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

export function AgentChat({ onClose, draft, onDraftUsed }: { onClose: () => void; draft?: string; onDraftUsed: () => void }) {
  const queryClient = useQueryClient()
  const chats = useQuery({ queryKey: ['desktop-chats'], queryFn: () => api<ChatSummary[]>('/api/desktop/chats') })
  const [chatId, setChatId] = useState<string | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const follow = useRef<AbortController | null>(null)
  const bottom = useRef<HTMLDivElement>(null)

  // A message handed over by a space (sendChatMessage): into the box, for the owner to send.
  useEffect(() => {
    if (!draft) return
    setText(draft)
    onDraftUsed()
  }, [draft, onDraftUsed])

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [turns, preview])
  useEffect(() => () => follow.current?.abort(), [])

  async function track(id: string) {
    follow.current?.abort()
    const controller = new AbortController()
    follow.current = controller
    setRunning(true)
    const onEvent = (e: ChatEvent) => {
      if (e.kind === 'preview') setPreview((e as { preview: Preview }).preview)
      if (e.kind === 'turn') {
        const turn = (e as { turn: Turn }).turn
        setTurns(all => applyTurn(all, turn))
        setPreview(p => (p && turn.meta?.apiMessageId === p.messageId ? null : p))
      }
    }
    // The app's server restarts when a space changes, and the agent changing a space does that: the
    // run goes on in the launcher, so wait for the server, read what happened meanwhile, follow again.
    for (let waited = 0; !controller.signal.aborted; ) {
      try {
        await followChat(id, onEvent, controller.signal)
        break
      } catch (err) {
        if (controller.signal.aborted) return
        setPreview(null)
        await new Promise(done => setTimeout(done, 1000))
        const view = await api<ChatView>(`/api/desktop/chats/${id}`).catch(() => null)
        if (view) {
          setTurns(view.turns)
          if (!view.running) break
        } else if (++waited > 90) {
          setProblem(err instanceof Error ? err.message : String(err))
          break
        }
      }
    }
    if (follow.current !== controller) return
    setRunning(false)
    setPreview(null)
    void queryClient.invalidateQueries({ queryKey: ['desktop-chats'] })
    // The file has the whole run, including what happened while nobody followed.
    void api<ChatView>(`/api/desktop/chats/${id}`)
      .then(view => setTurns(view.turns))
      .catch(() => {})
  }

  async function open(id: string | null) {
    follow.current?.abort()
    setChatId(id)
    setTurns([])
    setPreview(null)
    setProblem(null)
    setRunning(false)
    if (!id) return
    setLoading(true)
    try {
      const view = await api<ChatView>(`/api/desktop/chats/${id}`)
      setTurns(view.turns)
      if (view.running) void track(id)
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function send() {
    const message = text.trim()
    if (!message || running) return
    const id = chatId ?? newId()
    setProblem(null)
    try {
      await api(`/api/desktop/chats/${id}/send`, { method: 'POST', body: { text: message } })
      setText('')
      setChatId(id)
      setTurns(all => [...all, { id: `local-${Date.now()}`, role: 'user', origin: { kind: 'user-input' }, parts: [{ type: 'text', text: message }] }])
      void queryClient.invalidateQueries({ queryKey: ['desktop-chats'] })
      void track(id)
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    }
  }

  const shown = shownTurns(turns).filter((t, i, all) => !t.id.startsWith('local-') || !all.some(o => o.role === 'user' && !o.id.startsWith('local-') && textOf(o) === textOf(t)))
  const live = previewText(preview)

  return (
    <aside className="flex w-96 shrink-0 flex-col border-l bg-background max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full" aria-label="Agent">
      <div className="flex h-12 items-center gap-2 border-b px-3">
        <select
          value={chatId ?? ''}
          onChange={e => void open(e.target.value || null)}
          aria-label="Chat"
          className="h-8 min-w-0 flex-1 truncate rounded-md bg-transparent text-sm font-medium outline-none"
        >
          <option value="">New chat</option>
          {(chats.data ?? []).map(c => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <Button variant="ghost" size="icon-sm" onClick={() => void open(null)} aria-label="New chat" title="New chat">
          <IconPlus stroke={1.75} />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close the agent" title="Close">
          <IconX stroke={1.75} />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 text-sm">
        {loading && (
          <div className="flex flex-col gap-3">
            <Skeleton className="ml-auto h-8 w-2/3" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}
        {!loading && shown.length === 0 && !running && (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
            <p className="font-medium">Ask the agent</p>
            <p className="text-muted-foreground">Claude Code works in this workspace's folder: it can read and change its spaces and files. The chat is kept in that folder, on this computer.</p>
          </div>
        )}
        <div className="flex flex-col gap-4">
          {shown.map(t => (
            <TurnRow key={t.id} turn={t} />
          ))}
          {live && <p className="whitespace-pre-wrap break-words">{live}</p>}
          {running && !live && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <IconLoader2 size={14} stroke={1.75} className="animate-spin" /> Working…
            </p>
          )}
        </div>
        <div ref={bottom} />
      </div>

      {problem && (
        <p role="alert" className="flex items-start gap-2 border-t px-3 py-2 text-destructive">
          <IconAlertTriangle size={14} stroke={1.75} className="mt-0.5 shrink-0" />
          <span className="text-sm">{problem}</span>
        </p>
      )}
      <form
        className="flex flex-col gap-2 border-t p-3"
        onSubmit={e => {
          e.preventDefault()
          void send()
        }}
      >
        <Textarea
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
          placeholder="Ask the agent to build or change something…"
          aria-label="Message"
          className="max-h-48"
        />
        <div className="flex justify-end">
          {running ? (
            <Button type="button" variant="outline" size="sm" onClick={() => chatId && void api(`/api/desktop/chats/${chatId}/stop`, { method: 'POST' })}>
              <IconPlayerStopFilled stroke={1.75} /> Stop
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={!text.trim()}>
              <IconSend2 stroke={1.75} /> Send
            </Button>
          )}
        </div>
      </form>
    </aside>
  )
}

const textOf = (turn: Turn): string =>
  turn.parts
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map(p => p.text)
    .join('\n')

function TurnRow({ turn }: { turn: Turn }) {
  if (turn.role === 'user') return <p className="ml-8 self-end whitespace-pre-wrap break-words rounded-lg bg-accent px-3 py-2">{textOf(turn)}</p>
  return (
    <div className="flex flex-col gap-2">
      {turn.parts.map((part, i) => (
        <PartRow key={i} part={part} />
      ))}
    </div>
  )
}

function PartRow({ part }: { part: Part }) {
  if (part.type === 'text') return <p className="whitespace-pre-wrap break-words">{(part as { text: string }).text}</p>
  if (part.type !== 'tool-call') return null
  const call = (part as { call: ToolCall }).call
  const failed = call.state === 'error' || call.state === 'approval-denied'
  const done = call.state === 'success'
  const output = call.errorText ?? (typeof call.output === 'string' ? call.output : call.output === undefined ? '' : JSON.stringify(call.output, null, 2))
  return (
    <details className="group text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-2">
        {failed ? (
          <IconAlertTriangle size={14} stroke={1.75} className="shrink-0 text-destructive" />
        ) : done ? (
          <IconCheck size={14} stroke={1.75} className="shrink-0" />
        ) : call.state === 'running' || call.state === 'pending' ? (
          <IconLoader2 size={14} stroke={1.75} className="shrink-0 animate-spin" />
        ) : (
          <IconTool size={14} stroke={1.75} className="shrink-0" />
        )}
        <span className="font-medium text-foreground">{call.name}</span>
        <span className="min-w-0 flex-1 truncate">{toolBrief(call)}</span>
      </summary>
      {output && <pre className={cn('mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-mono text-xs', failed && 'text-destructive')}>{output.slice(0, 4000)}</pre>}
    </details>
  )
}
