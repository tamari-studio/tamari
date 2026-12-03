// The agent chat of Tamari Desktop (components/AgentChat.tsx): its wire types, the server-sent
// events parser and the reducer. The server side is desktop/chat (not part of the hosted shell),
// relayed through /api/desktop (server/desktop.ts); these types are the subset the panel shows.
import { accessToken } from '../runtime/session'

export type ToolCall = { toolCallId: string; name: string; state: string; input: unknown; output?: unknown; errorText?: string }
export type Part = { type: 'text'; text: string } | { type: 'tool-call'; call: ToolCall } | { type: string }
export type Turn = {
  id: string
  role: 'user' | 'assistant'
  origin: { kind: string }
  parentTaskId?: string
  parts: Part[]
  meta?: { apiMessageId?: string }
}
export type Preview = { messageId: string; parentToolUseId: string | null; blocks: { index: number; kind: string; text: string }[] }
export type ChatEvent = { kind: 'turn'; turn: Turn } | { kind: 'preview'; preview: Preview } | { kind: string }
export type ChatSummary = { id: string; title: string; updatedAt: string; running: boolean }
export type ChatView = { id: string; title: string; turns: Turn[]; running: boolean }

/** The turns a person reads: their messages and the agent's answers, not tool returns, subagent work or system turns. */
export const shownTurns = (turns: Turn[]): Turn[] =>
  turns.filter(t => !t.parentTaskId && (t.origin.kind === 'user-input' || (t.role === 'assistant' && t.origin.kind !== 'synthetic')))

/** One event into the transcript: a turn replaces the one with its id, or comes last. */
export function applyTurn(turns: Turn[], turn: Turn): Turn[] {
  const at = turns.findIndex(t => t.id === turn.id)
  return at < 0 ? [...turns, turn] : turns.map((t, i) => (i === at ? turn : t))
}

/** The live text of an answer still being written, or '' (only the top-level stream; subagents stay quiet). */
export const previewText = (preview: Preview | null): string =>
  preview && !preview.parentToolUseId ? preview.blocks.filter(b => b.kind === 'text').map(b => b.text).join('\n\n') : ''

/** Splits a server-sent events buffer into complete events' data and what's left over. */
export function parseSse(buffer: string): { events: { event: string; data: string }[]; rest: string } {
  const chunks = buffer.split('\n\n')
  const rest = chunks.pop() ?? ''
  const events = chunks.flatMap(chunk => {
    let event = 'message'
    const data: string[] = []
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event: ')) event = line.slice(7)
      else if (line.startsWith('data: ')) data.push(line.slice(6))
    }
    return data.length ? [{ event, data: data.join('\n') }] : []
  })
  return { events, rest }
}

/** A short line about what a tool call does, from its input: the command, the file, the pattern. */
export function toolBrief(call: ToolCall): string {
  const input = (call.input ?? {}) as Record<string, unknown>
  for (const key of ['description', 'command', 'file_path', 'path', 'pattern', 'url', 'query', 'prompt']) {
    if (typeof input[key] === 'string' && input[key]) return (input[key] as string).split('\n')[0]!.slice(0, 160)
  }
  return ''
}

/** Follows a chat's run until it ends, calling `onEvent` for each event. Resolves when it ends or `signal` aborts. */
export async function followChat(id: string, onEvent: (e: ChatEvent) => void, signal: AbortSignal): Promise<void> {
  const token = await accessToken()
  const res = await fetch(`/api/desktop/chats/${id}/events`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal })
  if (!res.ok || !res.body) throw new Error(`Couldn't follow the agent (${res.status}).`)
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    const parsed = parseSse(buffer + value)
    buffer = parsed.rest
    for (const e of parsed.events) {
      if (e.event === 'end') return
      onEvent(JSON.parse(e.data) as ChatEvent)
    }
  }
}
