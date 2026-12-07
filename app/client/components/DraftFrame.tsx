// A draft's view or widget (docs/draft-sandbox.md): code a member wrote that nobody has reviewed.
// It runs in a sandboxed frame with an origin of its own, so it has no session, cookie or storage
// of the person looking, and reaches the shell only through the messages lib/draft-bridge.ts lets
// through. Its code comes from the API as that person and goes in as a message: the frame can't
// ask for anything itself.
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FRAME_PATH, FRAME_SANDBOX } from '../../lib/draft-frame'
import { readFrameRequest } from '../lib/draft-bridge'
import { api } from '../lib/http'
import { useManifest } from '../lib/queries'
import { accessToken, getBridge } from '../runtime/session'
import { Skeleton } from '../ui/skeleton'
import { cn } from '../ui/utils'

// A frame that hasn't drawn by now won't: its document was refused, or its code never finished.
const START_MS = 20_000

type Props = {
  kind: 'view' | 'widget'
  refId: string
  name: string
  // Whether the person looking is the draft's author. For anyone else the frame only draws.
  own: boolean
  params: Record<string, unknown>
  compact?: boolean
  problem: (message: string, retry: () => void) => ReactNode
}

const rootOf = () => ({ className: document.documentElement.className, style: document.documentElement.style.cssText })

export function DraftFrame({ kind, refId, name, own, params, compact, problem }: Props) {
  const folder = refId.split('/')[0] ?? ''
  const [tries, setTries] = useState(0)
  // A new build has new code (the manifest is read again after one), so the frame starts over.
  const attempt = `${useManifest().data?.builtAt}/${tries}`
  const bundle = useQuery({
    queryKey: ['draft-applet', kind, refId, attempt],
    queryFn: () => api<{ code: string; css: string }>(`/api/draft-applets/${kind}/${refId.split('/').map(encodeURIComponent).join('/')}`),
    staleTime: Infinity,
    retry: false
  })
  const frame = useRef<HTMLIFrameElement>(null)
  const [state, setState] = useState<'starting' | 'ready' | 'shown' | { failed: string }>('starting')
  const latest = useRef({ own, params })
  latest.current = { own, params }

  useEffect(() => {
    setState('starting')
    const post = (message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(message, '*')
    const onMessage = (event: MessageEvent) => {
      // Only this frame, and only while its origin is the sandbox's opaque one.
      if (!frame.current || event.source !== frame.current.contentWindow || event.origin !== 'null') return
      const request = readFrameRequest(event.data, { folder, own: latest.current.own })
      if (!request) return
      if (request.type === 'ready') setState(now => (now === 'starting' ? 'ready' : now))
      if (request.type === 'shown') setState('shown')
      // Before it has drawn only: afterwards the frame shows its own errors.
      if (request.type === 'failed') setState(now => (now === 'shown' ? now : { failed: request.message || "The draft's code didn't run." }))
      if (request.type === 'focusTab') getBridge()?.focusTab(folder, request.tab, request.params)
      if (request.type === 'sendChatMessage') getBridge()?.sendChatMessage(folder, request.message)
      if (request.type === 'refused') post({ type: 'rpc-result', id: request.id, ok: false, text: request.message })
      if (request.type === 'rpc') {
        void (async () => {
          const token = await accessToken()
          const res = await fetch(`/api/rpc/${request.path}`, { method: 'POST', headers: { 'Content-Type': 'text/plain', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: request.body })
          return { ok: res.ok, text: await res.text() }
        })()
          .catch((err: unknown) => ({ ok: false, text: err instanceof Error ? err.message : String(err) }))
          .then(result => post({ type: 'rpc-result', id: request.id, ...result }))
      }
    }
    window.addEventListener('message', onMessage)
    const late = window.setTimeout(() => setState(now => (now === 'shown' ? now : { failed: "The draft didn't start. Reload the page; if that doesn't help, its code may never finish loading." })), START_MS)
    // The theme (lib/theme.ts) lives on <html>: the frame's <html> follows it.
    const theme = new MutationObserver(() => post({ type: 'root', root: rootOf() }))
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => {
      window.removeEventListener('message', onMessage)
      window.clearTimeout(late)
      theme.disconnect()
    }
  }, [folder, attempt])

  // The one message with the code, once the frame's loader listens and the code is here.
  const code = bundle.data
  const loaded = useRef('')
  useEffect(() => {
    if (state !== 'ready' || !code || loaded.current === attempt) return
    loaded.current = attempt
    frame.current?.contentWindow?.postMessage(
      {
        type: 'load',
        ...code,
        stylesheets: [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map(link => link.href),
        root: rootOf(),
        widget: kind === 'widget',
        params: latest.current.params
      },
      '*'
    )
  }, [state, code, attempt, kind])

  useEffect(() => {
    if (state === 'shown') frame.current?.contentWindow?.postMessage({ type: 'params', params }, '*')
  }, [state, params])

  const retry = () => setTries(n => n + 1)
  if (bundle.isError) return problem(bundle.error.message, retry)
  if (typeof state === 'object') return problem(state.failed, retry)
  return (
    <div className="relative size-full">
      {state !== 'shown' && (compact ? <Skeleton className="absolute inset-0 rounded-none" /> : <div className="absolute inset-0 p-8"><Skeleton className="h-40 w-full" /></div>)}
      <iframe
        key={attempt}
        ref={frame}
        src={FRAME_PATH}
        sandbox={FRAME_SANDBOX}
        title={name}
        // While a widget is dragged or resized (WidgetsGrid) the pointer must stay the shell's.
        className={cn('block size-full border-0 in-data-following:pointer-events-none', state !== 'shown' && 'invisible')}
      />
    </div>
  )
}
