// Runs inside a draft's sandboxed frame (lib/draft-frame.ts, docs/draft-sandbox.md), bundled with
// the draft's view or widget. In a draft's bundle it stands in for applet-runtime.ts and rpc.ts
// (build/plugins.ts): there is no session here and no network, so everything the code may do
// outside drawing is a message to the shell, which decides (client/lib/draft-bridge.ts).
import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react'
import { parse, stringify } from 'devalue'
import { Component, type ComponentType, type ReactNode, useEffect, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from '../ui/button'

type Params = Record<string, unknown>
// The shell's first message (DraftFrame.tsx), kept by the frame's loader.
type Load = { css: string; stylesheets: string[]; root: Root; widget: boolean; params: Params }
type Root = { className: string; style: string }

// The frame's own origin is opaque; its address still names the app, the only window to talk to.
const SHELL = new URL(location.href).origin
const send = (message: Record<string, unknown>) => window.parent.postMessage(message, SHELL)

const calls = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
let lastCall = 0

export function rpc(folder: string, moduleKey: string, name: string) {
  return (...args: unknown[]): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++lastCall
      calls.set(id, { resolve, reject })
      send({ type: 'rpc', id, folder, module: moduleKey, fn: name, body: stringify(args) })
    })
}

function settle(message: { id?: unknown; ok?: unknown; text?: unknown }): void {
  const call = calls.get(message.id as number)
  if (!call) return
  calls.delete(message.id as number)
  const text = String(message.text ?? '')
  if (message.ok) return call.resolve(parse(text))
  let error = text
  try {
    error = (JSON.parse(text) as { error?: string }).error ?? text
  } catch {
    // Plain-text error from the RPC handler.
  }
  call.reject(new Error(error || 'The server function failed.'))
}

export function runtimeFor(folder: string) {
  return {
    // shortcut: media under /api/files needs the session cookie, which a sandboxed frame doesn't
    // send, so a draft's fileUrl images stay empty until the space is approved.
    fileUrl(path: string): string {
      const clean = String(path).replace(/^\/+/, '')
      return `/api/files/${encodeURIComponent(folder)}/${clean.split('/').map(encodeURIComponent).join('/')}`
    },
    apiFetch(): Promise<Response> {
      return Promise.reject(new Error("apiFetch doesn't work in a draft: it calls the app as you. It works once an admin has approved the space."))
    },
    focusTab(tab: string, params?: Params): void {
      send({ type: 'focusTab', tab, params })
    },
    // The shell answers a focusTab it can't follow with a message of its own.
    canOpen: (): boolean => true,
    sendChatMessage(message: string): void {
      send({ type: 'sendChatMessage', message: String(message) })
    }
  }
}

class Boundary extends Component<{ children: ReactNode; compact: boolean }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    const { compact } = this.props
    return (
      <div className={compact ? 'flex h-full flex-col gap-1.5 overflow-hidden p-3 text-xs' : 'mx-auto flex max-w-lg flex-col items-start gap-2 p-8 text-sm'}>
        <div className="flex items-center gap-1.5 font-medium text-destructive">
          <IconAlertTriangle size={compact ? 12 : 16} stroke={1.75} />
          This draft stopped working
        </div>
        <p className="break-words whitespace-pre-wrap text-muted-foreground">{this.state.error.message}</p>
        <Button variant="outline" size={compact ? 'xs' : 'sm'} onClick={() => this.setState({ error: null })}>
          <IconRefresh stroke={1.75} />
          Try again
        </Button>
      </div>
    )
  }
}

function applyRoot(root: Root): void {
  document.documentElement.className = root.className
  // After the shell's theme variables, so they can't undo it.
  document.documentElement.style.cssText = `${root.style};height:100%`
}

function stylesheet(href: string): Promise<void> {
  return new Promise(resolve => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    // A stylesheet that fails shouldn't keep the view from rendering.
    link.onload = link.onerror = () => resolve()
    document.head.appendChild(link)
  })
}

/** Called once by a draft bundle's entry (build.ts) with the view or widget it holds. */
export function mount(Applet: ComponentType<{ params: Params }>): void {
  const load = (window as unknown as { __tamariDraft: Load }).__tamariDraft
  let params = load.params
  const changed = new Set<() => void>()
  window.addEventListener('message', event => {
    if (event.source !== window.parent || typeof event.data !== 'object' || event.data === null) return
    const message = event.data as { type?: unknown; params?: Params; root?: Root; id?: unknown; ok?: unknown; text?: unknown }
    if (message.type === 'rpc-result') settle(message)
    if (message.type === 'root' && message.root) applyRoot(message.root)
    if (message.type === 'params' && message.params) {
      params = message.params
      changed.forEach(notify => notify())
    }
  })

  applyRoot(load.root)
  // The tile or the pane behind the frame shows through, as it does behind any other view.
  document.body.style.cssText = `margin:0;height:100%;background:transparent${load.widget ? ';overflow:hidden' : ''}`
  const root = document.getElementById('root')!
  root.style.height = '100%'
  const own = document.createElement('style')
  own.textContent = load.css
  document.head.appendChild(own)

  function Shown() {
    const current = useSyncExternalStore(
      notify => {
        changed.add(notify)
        return () => changed.delete(notify)
      },
      () => params
    )
    return <Applet params={current} />
  }
  function Mounted() {
    // Also when the first render fails: then the boundary's words are what there is to show.
    useEffect(() => send({ type: 'shown' }), [])
    return (
      <Boundary compact={load.widget}>
        <Shown />
      </Boundary>
    )
  }
  void Promise.all(load.stylesheets.map(stylesheet)).then(() => createRoot(root).render(<Mounted />))
}
