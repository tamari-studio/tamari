import { describe, expect, test } from 'bun:test'
import { applyTurn, parseSse, previewText, shownTurns, toolBrief, type Turn } from './agent-chat'

const turn = (id: string, role: Turn['role'], kind: string, extra: Partial<Turn> = {}): Turn => ({ id, role, origin: { kind }, parts: [], ...extra })

describe('agent chat', () => {
  test('server-sent events: complete ones out, the cut-off rest kept, pings skipped', () => {
    const { events, rest } = parseSse('data: {"a":1}\n\n: ping\n\nevent: end\ndata: {}\n\ndata: {"b"')
    expect(events).toEqual([
      { event: 'message', data: '{"a":1}' },
      { event: 'end', data: '{}' }
    ])
    expect(rest).toBe('data: {"b"')
  })

  test('a turn replaces the one with its id, or comes last', () => {
    const a = turn('a', 'user', 'user-input')
    const b = turn('b', 'assistant', 'replay')
    const b2 = { ...b, parts: [{ type: 'text', text: 'done' }] }
    expect(applyTurn(applyTurn([a], b), b2)).toEqual([a, b2])
  })

  test('only messages and answers are shown', () => {
    const turns = [
      turn('u', 'user', 'user-input'),
      turn('r', 'user', 'tool-return'),
      turn('s', 'assistant', 'synthetic'),
      turn('sub', 'assistant', 'replay', { parentTaskId: 't' }),
      turn('a', 'assistant', 'replay')
    ]
    expect(shownTurns(turns).map(t => t.id)).toEqual(['u', 'a'])
  })

  test('preview text is the top-level stream only', () => {
    const blocks = [
      { index: 0, kind: 'reasoning', text: 'hmm' },
      { index: 1, kind: 'text', text: 'Hello' }
    ]
    expect(previewText({ messageId: 'm', parentToolUseId: null, blocks })).toBe('Hello')
    expect(previewText({ messageId: 'm', parentToolUseId: 'tool', blocks })).toBe('')
    expect(previewText(null)).toBe('')
  })

  test('a tool call is summed up by its command, file or pattern', () => {
    expect(toolBrief({ toolCallId: '1', name: 'Bash', state: 'success', input: { command: 'ls -la\necho hi' } })).toBe('ls -la')
    expect(toolBrief({ toolCallId: '2', name: 'Read', state: 'running', input: { file_path: '/x/y.ts' } })).toBe('/x/y.ts')
    expect(toolBrief({ toolCallId: '3', name: 'X', state: 'running', input: null })).toBe('')
  })
})
