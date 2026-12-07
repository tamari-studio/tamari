// Settings → Personal → Connect your AI: the address a member pastes into their own AI tool, their
// connection tokens (made here, shown once, deleted here), and the steps per tool. The server side
// is app/server/mcp.ts; a token lets the tool read as this member. It can make a proposal to change
// a vault note, which a person reviews, and a token made with "May change data" also adds and
// changes shared records as this member. "Copy setup prompt" makes a token and a
// prompt to paste into a coding agent in one click; the banner (ConnectAgentBanner) leads here.
import { IconCheck, IconCopy, IconTerminal2, IconTrash } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { APP_NAME, mcpServerName } from '../../lib/brand'
import { api } from '../lib/http'
import { useMe } from '../lib/queries'
import { toast } from '../lib/toast'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'
import { Skeleton } from '../ui/skeleton'
import { Switch } from '../ui/switch'
import { cn } from '../ui/utils'
import { useConfirm } from './ConfirmDialog'

type AiToken = { id: string; name: string; createdAt: string; lastUsedAt: string | null; editsSpaces: boolean; editsData: boolean }
type AiTokenList = { available: boolean; editsAvailable?: boolean; dataAvailable?: boolean; tokens: AiToken[] }

// What a token may change, for its row and for the note under a new token.
const changes = (token: { editsSpaces: boolean; editsData: boolean }) => [token.editsSpaces ? 'spaces' : '', token.editsData ? 'data' : ''].filter(Boolean).join(' and ')

const KEY = ['ai-tokens'] as const
const connected = (list?: AiTokenList) => !list?.available || list.tokens.some(t => t.lastUsedAt)
// `watch`: asked again every 15 s and on focus until a token is used (the banner), so connecting shows
// without a reload. `tokenId`: until that token is used (the setup dialog), whatever the others did.
export const useAiTokens = (watch = false, tokenId?: string) =>
  useQuery({
    queryKey: KEY,
    queryFn: () => api<AiTokenList>('/api/ai-tokens'),
    ...(watch
      ? {
          refetchOnWindowFocus: 'always' as const,
          refetchInterval: (q: { state: { data?: AiTokenList } }) =>
            (tokenId ? q.state.data?.tokens.some(t => t.id === tokenId && t.lastUsedAt) : connected(q.state.data)) ? false : 15_000
        }
      : {})
  })
// The section's address, for the banner and links: /settings#connect-ai.
export const CONNECT_AI_ID = 'connect-ai'

const addCommand = (address: string, token: string) => `claude mcp add --transport http ${mcpServerName()} ${address} --header "Authorization: Bearer ${token}"`

/** What the person pastes into their coding agent: what this is, how to add the server, the check, and the offer to build. */
export function setupPrompt(address: string, token: string): string {
  const name = mcpServerName()
  return [
    `${APP_NAME} is my company's workspace app: spaces with views, widgets and shared records, which you can read and build over MCP.`,
    '',
    `1. Add its MCP server. If you are Claude Code, run this command:`,
    '',
    addCommand(address, token),
    '',
    `If you are another agent (Codex, Cursor, …), add an MCP server named ${name} to your own MCP settings instead: HTTP transport, address ${address}, header "Authorization: Bearer ${token}".`,
    `2. If the ${name} tools haven't loaded, ask me to restart you or run /mcp, and go on when I say it's done.`,
    `3. Call the ${name} whoami tool. Tell me who I'm connected as, my role and the spaces I can see, then say "MCP is set up successfully".`,
    `4. Offer to build my first space: ask what I want to keep track of, then build it with the ${name} create_space tool. If you don't have that tool, tell me this ${APP_NAME} can't change spaces over MCP and show me what you can read instead.`
  ].join('\n')
}
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function copy(text: string, what: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast(`${what} copied.`),
    () => toast(`Couldn't copy. Select the text and copy it yourself.`, 'error')
  )
}

function Copyable({ text, what, label }: { text: string; what: string; label: string }) {
  return (
    <div className="flex items-start gap-2">
      {/* The setup prompt is long: it scrolls in its box, so the dialog fits a phone. */}
      <code aria-label={label} className="max-h-[40vh] min-w-0 flex-1 overflow-y-auto rounded-md border bg-muted/50 px-2.5 py-1.5 font-mono text-xs break-all whitespace-pre-wrap select-all">
        {text}
      </code>
      <Button type="button" variant="outline" size="icon-sm" aria-label={`Copy ${what.toLowerCase()}`} title="Copy" onClick={() => copy(text, what)}>
        <IconCopy stroke={1.75} />
      </Button>
    </div>
  )
}

function Step({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">{children}</div>
    </div>
  )
}

// The token and prompt from "Copy setup prompt": shown in this dialog only, never again once it closes.
function SetupDialog({ token, address, used, onClose }: { token: string; address: string; used: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'claude' | 'other'>('claude')
  const prompt = setupPrompt(address, token)
  // Copied on open, as the button promised; the Copy buttons are there if the browser refused.
  const copied = useRef(false)
  useEffect(() => {
    if (!copied.current) copy(prompt, 'Prompt')
    copied.current = true
  }, [prompt])
  return (
    // Closing loses the token for good, so only its buttons close it.
    <Dialog open onOpenChange={open => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Paste this into your coding agent</DialogTitle>
          <DialogDescription>It holds a new token, which you won't see again once you close this.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-1 border-b" role="tablist" aria-label="Coding agent">
          {(
            [
              ['claude', 'Claude Code'],
              ['other', 'Other agents']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                '-mb-px rounded-t-md border-b-2 px-3 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                tab === id ? 'border-foreground font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'claude' ? (
          <div className="flex flex-col gap-1.5">
            <Copyable text={prompt} what="Prompt" label="Prompt for Claude Code" />
            <p className="text-xs text-muted-foreground">
              Paste it into Claude Code. It adds {APP_NAME}, checks the connection once you restart it or run /mcp, and offers to build your first space.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-muted-foreground">Any agent that speaks MCP over HTTP and lets you set a header, such as Codex: give it this address and token.</p>
            <div className="flex flex-col gap-1.5">
              <span className="text-muted-foreground">Address</span>
              <Copyable text={address} what="Address" label="MCP address" />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-muted-foreground">Token</span>
              <Copyable text={token} what="Token" label="Your new token" />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-muted-foreground">Header, for agents that take one</span>
              <Copyable text={`Authorization: Bearer ${token}`} what="Header" label="Authorization header with your token" />
            </div>
          </div>
        )}
        <DialogFooter className="sm:items-center">
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground sm:mr-auto">
            {used ? (
              <>
                <IconCheck size={14} stroke={1.75} className="shrink-0 text-success" />
                Connected: your agent has used this token.
              </>
            ) : (
              'Waiting for your agent to connect. This updates by itself.'
            )}
          </p>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ConnectAi() {
  const qc = useQueryClient()
  // The token and prompt of "Copy setup prompt", while its dialog is open.
  const [setup, setSetup] = useState<{ id: string; token: string } | null>(null)
  const list = useAiTokens(true, setup?.id)
  const used = list.data?.tokens.find(t => t.lastUsedAt)
  // Opened from the banner (/settings#connect-ai): bring the section into view.
  useEffect(() => {
    if (window.location.hash === `#${CONNECT_AI_ID}`) document.getElementById(CONNECT_AI_ID)?.scrollIntoView({ block: 'start' })
  }, [])
  const [name, setName] = useState('')
  // "May change spaces": every member. A member's tool changes only their own drafts; an admin's or
  // owner's changes any space (server/mcp-space-tools.ts checks the role again on every change).
  const tier = useMe().data?.tier
  const canEdit = tier != null
  const admin = tier === 'admin' || tier === 'owner'
  const [edits, setEdits] = useState(false)
  // "May change data": every member, off unless switched on. The tool then writes shared records as
  // them, where they could in the app (server/mcp-record-tools.ts).
  const [data, setData] = useState(false)
  // The token just made: shown until the person leaves the page, and never again.
  const [made, setMade] = useState<{ name: string; token: string; editsSpaces: boolean; editsData: boolean } | null>(null)
  const [confirm, confirmDialog] = useConfirm()
  const create = useMutation({
    mutationFn: (tokenName: string) => api<AiToken & { token: string }>('/api/ai-tokens', { method: 'POST', body: { name: tokenName, editsSpaces: canEdit && edits, editsData: canEdit && data } }),
    onSuccess: token => {
      setMade({ name: token.name, token: token.token, editsSpaces: token.editsSpaces, editsData: token.editsData })
      setName('')
      setEdits(false)
      setData(false)
      void qc.invalidateQueries({ queryKey: KEY })
    },
    onError: error => toast(error.message, 'error')
  })
  // One click: a token that may change spaces (every member may make one), then the prompt dialog.
  // It may not change data: that switch is only ever turned on by hand.
  const makeSetup = useMutation({
    mutationFn: () =>
      api<AiToken & { token: string }>('/api/ai-tokens', {
        method: 'POST',
        body: { name: `Coding agent, ${day(new Date().toISOString())}`, editsSpaces: canEdit && list.data?.editsAvailable !== false }
      }),
    onSuccess: token => {
      setSetup({ id: token.id, token: token.token })
      void qc.invalidateQueries({ queryKey: KEY })
    },
    onError: error => toast(error.message, 'error')
  })
  const remove = useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`/api/ai-tokens/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast('Token deleted. Tools that used it are disconnected.'),
    onError: error => toast(error.message, 'error'),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY })
  })

  const address = `${window.location.origin}/api/mcp`
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)
  const shownToken = made?.token ?? '<your token>'
  const trimmed = name.trim()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (trimmed && !create.isPending) create.mutate(trimmed)
  }

  return (
    <section id={CONNECT_AI_ID} className="flex scroll-mt-6 flex-col gap-4 rounded-xl border bg-background p-5 shadow-xs">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">Connect your AI</h2>
        <p className="text-sm text-muted-foreground">
          Let your own AI tool read this workspace as you: the spaces you see, shared records and vault notes. It sees what you see. It
          can propose a change to a vault note in your name, as a pull request that developers review on GitHub. It changes nothing else
          unless you make its token with a switch below on.
        </p>
      </div>

      {list.data?.available && (
        <div className={cn('flex flex-col items-start gap-2 rounded-md border p-3', !used && 'border-primary/40 bg-primary/5')}>
          {used ? (
            <p className="flex items-start gap-1.5 text-sm">
              <IconCheck size={16} stroke={1.75} className="mt-0.5 shrink-0 text-success" />
              <span>
                <span className="font-medium">Your coding agent is connected.</span>{' '}
                <span className="text-muted-foreground">
Ask it to build a space, or set up another agent. Each token below says when it was last used.
                </span>
              </span>
            </p>
          ) : (
            <p className="text-sm">
              <span className="font-medium">Set up your coding agent in one paste.</span>{' '}
              <span className="text-muted-foreground">
                This makes a token for it and copies a prompt that connects it, checks the connection and offers to build your first space.
              </span>
            </p>
          )}
          <Button size="sm" variant={used ? 'outline' : 'default'} onClick={() => makeSetup.mutate()} disabled={makeSetup.isPending}>
            <IconTerminal2 stroke={1.75} />
            {makeSetup.isPending ? 'Making a token…' : used ? 'Set up another agent' : 'Copy setup prompt'}
          </Button>
        </div>
      )}
      {setup && (
        <SetupDialog
          token={setup.token}
          address={address}
          used={!!list.data?.tokens.some(t => t.id === setup.id && t.lastUsedAt)}
          onClose={() => setSetup(null)}
        />
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">Address</span>
        <Copyable text={address} what="Address" label="Address to paste into your AI tool" />
        {local && <p className="text-xs text-muted-foreground">This address is on this computer, so only tools that run on this computer reach it.</p>}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm text-muted-foreground">Your tokens</span>
        {list.isPending ? (
          <Skeleton className="h-9 w-full" />
        ) : list.isError ? (
          <p className="text-sm text-destructive">Couldn't load your tokens. Reload the page to try again.</p>
        ) : !list.data.available ? (
          <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
            Connecting an AI isn't set up on this workspace yet. Whoever runs it needs to apply the latest database migration.
          </p>
        ) : (
          <>
            {list.data.tokens.length === 0 && <p className="text-sm text-muted-foreground">No tokens yet. Make one for each tool you connect.</p>}
            {list.data.tokens.map(token => (
              <div key={token.id} className="flex items-center gap-3 text-sm">
                {/* On a phone the dates go under the name, so the name keeps its room. */}
                <div className="flex min-w-0 flex-1 flex-col gap-x-3 sm:flex-row sm:items-center">
                  <span className="min-w-0 truncate font-medium sm:flex-1">{token.name}</span>
                  <span className="text-xs text-muted-foreground sm:shrink-0">
                    {changes(token) ? `May change ${changes(token)} · ` : ''}Made {day(token.createdAt)} · {token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : 'never used'}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${token.name}`}
                  title="Delete token"
                  onClick={() =>
                    confirm({
                      title: `Delete ${token.name}?`,
                      description: 'The tool that uses this token is disconnected at once. You can make a new token at any time.',
                      action: 'Delete token',
                      destructive: true,
                      run: () => {
                        remove.mutate(token.id)
                        if (made?.name === token.name) setMade(null)
                      }
                    })
                  }
                >
                  <IconTrash stroke={1.75} className="text-destructive" />
                </Button>
              </div>
            ))}
            <form onSubmit={submit} className="flex items-center gap-2">
              <Input value={name} onChange={event => setName(event.target.value)} maxLength={60} placeholder="Name, for example Claude Code on my laptop" aria-label="Name of the new token" className="flex-1" />
              <Button type="submit" size="sm" disabled={!trimmed || create.isPending}>
                {create.isPending ? 'Making…' : 'Make token'}
              </Button>
            </form>
            {canEdit && list.data.editsAvailable !== false && (
              <label className="flex items-start gap-3 text-sm">
                <Switch checked={edits} onCheckedChange={setEdits} className="mt-0.5" />
                <span className="flex flex-col gap-0.5">
                  <span>May change spaces</span>
                  <span className="text-xs text-muted-foreground">
                    {admin
                      ? 'The tool can create spaces and change their code, tabs and widgets.'
                      : 'The tool can make draft spaces that only you see, and change their code, tabs and widgets.'}{' '}
                    Only on a self-hosted {APP_NAME}. Set when the token is made.
                  </span>
                </span>
              </label>
            )}
            {canEdit && list.data.dataAvailable !== false && (
              <label className="flex items-start gap-3 text-sm">
                <Switch checked={data} onCheckedChange={setData} className="mt-0.5" />
                <span className="flex flex-col gap-0.5">
                  <span>May change data</span>
                  <span className="text-xs text-muted-foreground">
                    The tool can add and change shared records in the spaces you see. Each change is saved in your name and the team sees it at
                    once. Set when the token is made.
                  </span>
                </span>
              </label>
            )}
            {made && (
              <div className="flex flex-col gap-1.5 rounded-md border border-primary/40 bg-primary/5 p-3">
                <p className="text-sm font-medium">Copy the token for {made.name} now. You won't see it again.</p>
                <Copyable text={made.token} what="Token" label="Your new token" />
                <p className="text-xs text-muted-foreground">
                  Treat it like a password: anyone who has it can read what you can read here{changes(made) ? `, and change ${changes(made)}` : ''}.
                </p>
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex flex-col gap-4 border-t pt-4">
        <Step title="Claude Code">
          <p>Run this in a terminal, with your token in place:</p>
          <Copyable
            text={addCommand(address, shownToken)}
            what="Command"
            label="Command for Claude Code"
          />
          <p>Then type /mcp in Claude Code to check that {mcpServerName()} is connected.</p>
        </Step>
        <Step title="Claude (web, desktop and phone)">
          <p>
            Not yet for most people. Claude adds a connector by sending you to a sign-in page, and {APP_NAME} works with a token for now. Claude
            also connects from the internet, so {APP_NAME} must be online at an https address first.
          </p>
          <p>
            Some organisations can add a fixed request header when their owner adds a custom connector. Don't put your token there: everyone in
            the organisation would then read as you.
          </p>
        </Step>
        <Step title="ChatGPT">
          <p>Not yet. ChatGPT only connects to tools that offer a sign-in page, and {APP_NAME} works with a token for now.</p>
        </Step>
        <Step title="Other tools">
          <p>
            Any tool that speaks the Model Context Protocol over HTTP and lets you set a header works: give it the address and the header{' '}
            <code className="font-mono text-xs">Authorization: Bearer {shownToken}</code>.
          </p>
        </Step>
      </div>
      {confirmDialog}
    </section>
  )
}
