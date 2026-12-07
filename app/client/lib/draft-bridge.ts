// What a draft's sandboxed frame may ask the shell to do (components/DraftFrame.tsx,
// docs/draft-sandbox.md). Every message is the member's unreviewed code talking, so it is read
// field by field here and anything else is dropped. The frame never names who it is: `draft` is
// what the shell knows about the frame the message came from.
export type FrameRequest =
  | { type: 'ready' }
  | { type: 'shown' }
  | { type: 'failed'; message: string }
  | { type: 'focusTab'; tab: string; params?: Record<string, unknown> }
  | { type: 'sendChatMessage'; message: string }
  // A server function of the draft's own folder: `path` goes after /api/rpc/.
  | { type: 'rpc'; id: number; path: string; body: string }
  // An rpc the shell won't make; the frame's call fails with `message`.
  | { type: 'refused'; id: number; message: string }

export const OWN_FOLDER_ONLY = "A draft calls only its own space's server functions."
export const AUTHOR_ONLY = "Server functions don't run while you look at someone else's draft."

const MAX_BODY = 1024 * 1024
const MAX_TEXT = 20_000
const SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9_.$-]+$/

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max

// A plain object that survives JSON, which is how tab params are stored.
function plain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return false
  try {
    return JSON.stringify(value).length <= MAX_TEXT
  } catch {
    return false
  }
}

/**
 * The request in a message from a draft's frame, or null when it isn't one the shell acts on.
 * `own` is whether the person looking is the draft's author: in someone else's draft the shell
 * does nothing on the viewer's behalf, so the code can only draw.
 */
export function readFrameRequest(data: unknown, draft: { folder: string; own: boolean }): FrameRequest | null {
  if (typeof data !== 'object' || data === null) return null
  const m = data as Record<string, unknown>
  switch (m.type) {
    case 'ready':
    case 'shown':
      return { type: m.type }
    case 'failed':
      return { type: 'failed', message: typeof m.message === 'string' ? m.message.slice(0, 500) : '' }
    case 'focusTab':
      if (!draft.own || !text(m.tab, 200) || (m.params !== undefined && !plain(m.params))) return null
      return { type: 'focusTab', tab: m.tab, ...(m.params === undefined ? {} : { params: m.params }) }
    case 'sendChatMessage':
      return draft.own && text(m.message, MAX_TEXT) ? { type: 'sendChatMessage', message: m.message } : null
    case 'rpc': {
      if (typeof m.id !== 'number' || !Number.isSafeInteger(m.id)) return null
      if (!draft.own) return { type: 'refused', id: m.id, message: AUTHOR_ONLY }
      if (m.folder !== draft.folder) return { type: 'refused', id: m.id, message: OWN_FOLDER_ONLY }
      const segments = typeof m.module === 'string' ? [...m.module.split('/'), m.fn] : []
      if (segments.length < 2 || !segments.every(s => typeof s === 'string' && SEGMENT.test(s)) || !text(m.body, MAX_BODY)) return null
      return { type: 'rpc', id: m.id, path: [draft.folder, ...(segments as string[])].map(encodeURIComponent).join('/'), body: m.body }
    }
    default:
      return null
  }
}
