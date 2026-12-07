// Connectors: the keys spaces need to reach outside services. A shared one is set
// up once for the whole workspace and reaches every space, including spaces added
// later, until a space is turned off for it. A personal one
// (20261130000100_connector_scope) reaches only the spaces of the member who connected
// it. Google and Airtable connect by signing in when the server has their client
// (app/server/connectors-oauth.ts); the others take pasted values.
import {
  IconAlertTriangle,
  IconBraces,
  IconBrandAirtable,
  IconBrandGmail,
  IconBrandGoogleDrive,
  IconBrandSupabase,
  IconCalendar,
  IconCircleCheck,
  IconDatabase,
  IconExternalLink,
  IconLock,
  IconPlug,
  IconSearch,
  IconTicket,
  type Icon
} from '@tabler/icons-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  CONNECTOR_KINDS,
  connectorStatus,
  fieldLabel,
  isConnectorEnabledForSpace,
  nextDisabledSpaceIds,
  providedEnvNames,
  reachLabel,
  secretKeysFor
} from '../../lib/connectors'
import type { Connector, ConnectorConfig, ConnectorKind, ConnectorScope, Space } from '../../lib/types'
import { hasAtLeast } from '../../vendor/dto-core/tier'
import { useQuery } from '@tanstack/react-query'
import { useDesktop } from '../components/AgentChat'
import { api } from '../lib/http'
import { useLocal } from '../lib/local'
import { useConnectors, useCreateConnector, useDeleteConnector, useMe, useSignInKinds, useStartConnect, useUpdateConnector, useWorkspace } from '../lib/queries'
import { topLevel } from '../lib/subspaces'
import { toast } from '../lib/toast'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '../ui/alert-dialog'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'
import { Skeleton } from '../ui/skeleton'
import { Switch } from '../ui/switch'
import { cn } from '../ui/utils'
import { APP_NAME } from '../../lib/brand'

const KIND_ICONS: Record<ConnectorKind, Icon> = {
  supabase: IconBrandSupabase,
  airtable: IconBrandAirtable,
  'airtable-oauth': IconBrandAirtable,
  'google-calendar': IconCalendar,
  tito: IconTicket,
  gmail: IconBrandGmail,
  'google-drive': IconBrandGoogleDrive,
  custom: IconBraces
}

// Offered in the gallery, the sign-in ones first. Custom sits behind its own link. A sign-in kind
// shows only when the server has its provider's client; Gmail then falls back to pasted values.
const GALLERY_KINDS: ConnectorKind[] = ['airtable-oauth', 'gmail', 'google-calendar', 'google-drive', 'tito', 'airtable', 'supabase']

// What the Connectors page says when the provider sends the browser back (?connector=error&reason=…,
// the reason codes app/server/connectors-oauth.ts redirects with).
const SIGN_IN_ERRORS: Record<string, string> = {
  denied: 'The sign-in was cancelled, so nothing is connected.',
  provider_error: 'The service refused the sign-in. Try again in a moment.',
  bad_state: 'The sign-in took too long or came from another page. Start it again from here.',
  bad_request: 'The sign-in came back incomplete. Start it again from here.',
  exchange_failed: "The service didn't accept the sign-in. Try again in a moment.",
  missing_scopes: 'Some permissions were unticked. Connect again and leave every box ticked.',
  no_refresh_token: "The service didn't grant lasting access. Connect again.",
  no_account: `${APP_NAME} couldn't read which account you signed in with. Try again.`,
  email_mismatch: `Sign in with the account you use for ${APP_NAME}.`,
  store_failed: `The sign-in worked, but ${APP_NAME} couldn't save it. Try again in a moment.`,
  not_configured: "Signing in to this service isn't set up yet. Ask an owner to finish the setup."
}

// Reads ?connector=… once, says what happened, and takes it out of the address bar.
function useSignInResult() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const result = params.get('connector')
    if (!result) return
    const kind = params.get('kind')
    const label = kind && kind in CONNECTOR_KINDS ? CONNECTOR_KINDS[kind as ConnectorKind].label : 'The service'
    if (result === 'connected') toast(`${label} is connected.`, 'success')
    else toast(`${label} isn't connected. ${SIGN_IN_ERRORS[params.get('reason') ?? ''] ?? 'Try again.'}`, 'error')
    for (const key of ['connector', 'kind', 'reason']) params.delete(key)
    const rest = params.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`)
  }, [])
}

// Search shows up once there is enough to search through.
const SEARCH_FROM = 7

const secretNote = () =>
  `Saved values are kept encrypted and never shown again, not even to admins. ${APP_NAME} can't test a value for you: if a space still shows an error afterwards, the value is probably wrong.`

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
}

// Keeps the last open value on screen while its dialog animates shut.
function useLast<T>(value: T | null): T | null {
  const last = useRef(value)
  if (value !== null) last.current = value
  return last.current
}

export function ConnectorsPage() {
  const connectors = useConnectors()
  const workspace = useWorkspace()
  // A subspace runs its views as its parent, so it has no connector settings of its own.
  const spaces = topLevel(workspace.data?.spaces ?? [])
  const [query, setQuery] = useState('')
  const [connecting, setConnecting] = useState<ConnectorKind | null>(null)
  const [managingId, setManagingId] = useState<string | null>(null)
  // Everyone sees the connectors; only admins and owners change them (the API refuses anyone else).
  const me = useMe()
  const canEdit = hasAtLeast(me.data?.tier ?? null, me.data?.status ?? null, 'admin')
  const signInKinds = useSignInKinds()
  // A failed ask counts as "none": everything still connects by pasting values.
  const signsIn = (kind: ConnectorKind) => signInKinds.data?.has(kind) ?? false
  useSignInResult()

  const all = connectors.data ?? []
  const connectedKinds = new Set(all.map(c => c.kind))
  // A sign-in connector can be connected again, for another account or just for you, and so can a
  // pasted mailbox (each gets its own names). A second pasted connector of another kind would only
  // fight the first over the same name, so it isn't offered.
  const available = GALLERY_KINDS.filter(kind =>
    signsIn(kind) ? true : CONNECTOR_KINDS[kind].secretKeys.length > 0 && (kind === 'gmail' || !connectedKinds.has(kind))
  )
  // Anyone can connect a service just for themself by signing in; pasted values are admins' only.
  const canConnect = (kind: ConnectorKind) => canEdit || signsIn(kind)
  const loading = connectors.isPending || signInKinds.isPending
  const needle = query.trim().toLowerCase()
  const matches = (...texts: string[]) => !needle || texts.some(text => text.toLowerCase().includes(needle))
  const shownConnected = all.filter(c => matches(c.name, CONNECTOR_KINDS[c.kind].label))
  const shownAvailable = available.filter(kind => matches(CONNECTOR_KINDS[kind].label, CONNECTOR_KINDS[kind].description))
  const managing = all.find(c => c.id === managingId) ?? null
  // Tamari Desktop: the open workspace's own database, changed here by its admins and owners.
  const hasDatabase = useDesktop().isSuccess && canEdit
  const showDatabase = hasDatabase && matches('Workspace database', 'Supabase')

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 max-md:p-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-medium tracking-[-0.02em]">Connectors</h1>
        <p className="text-sm text-muted-foreground">
          Connect the outside services your spaces work with, such as Airtable, Gmail or Tito. A shared connection is set up
          once for the whole workspace: every space can then use it. A connection just for you, such as your own mailbox or
          calendar, only reaches your spaces, and nobody else sees it.
        </p>
        {me.data && !canEdit && (
          <p className="text-sm text-muted-foreground">
            {signInKinds.data?.size
              ? 'You can connect a service you sign in to just for you. Admins and owners connect services for everyone.'
              : 'You can see what is connected. Admins and owners connect and change services.'}
          </p>
        )}
      </header>

      {loading && (
        <div className="grid gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Loading connectors">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      )}
      {connectors.isError && (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load connectors: {connectors.error.message}
        </p>
      )}

      {connectors.data && !loading && (
        <>
          {all.length + available.length >= SEARCH_FROM && (
            <div className="relative">
              <IconSearch size={16} stroke={1.75} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                aria-label="Search connectors"
                placeholder="Search connectors"
                className="pl-8"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </div>
          )}

          <section aria-labelledby="connectors-connected" className="flex flex-col gap-3">
            <h2 id="connectors-connected" className="text-sm font-medium">
              In this workspace
            </h2>
            {all.length === 0 && !hasDatabase ? (
              <div className="flex flex-col items-center gap-2 rounded-xl bg-background p-8 text-center text-sm text-muted-foreground shadow-xs">
                <IconPlug size={24} stroke={1.5} aria-hidden />
                <p>
                  {canEdit
                    ? 'Nothing is connected yet. Pick a service below to connect it.'
                    : signInKinds.data?.size
                      ? 'Nothing is connected yet. Pick a service below to connect it just for you.'
                      : 'Nothing is connected yet. An admin or owner can connect a service here.'}
                </p>
              </div>
            ) : shownConnected.length === 0 && !showDatabase ? (
              <p className="text-sm text-muted-foreground">No connected service matches "{query.trim()}".</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {showDatabase && <WorkspaceDatabase />}
                {shownConnected.map(connector => {
                  const status = connectorStatus(connector)
                  const mine = connector.scope === 'personal'
                  const editable = canEdit || mine
                  return (
                    <ConnectorCard
                      key={connector.id}
                      kind={connector.kind}
                      title={connector.name}
                      badge={<StatusBadge state={status.state} label={status.label} />}
                      note={`${mine ? 'Just you, in' : 'Available in'}: ${reachLabel(connector, spaces.map(s => s.id)).toLowerCase()}`}
                      personal={mine}
                      action={
                        <Button variant="outline" size="sm" aria-label={`${editable ? 'Manage' : 'View'} ${connector.name}`} onClick={() => setManagingId(connector.id)}>
                          {editable ? 'Manage' : 'View'}
                        </Button>
                      }
                    />
                  )
                })}
              </ul>
            )}
          </section>

          {shownAvailable.length > 0 && (
            <section aria-labelledby="connectors-available" className="flex flex-col gap-3">
              <h2 id="connectors-available" className="text-sm font-medium">
                Available to connect
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2">
                {shownAvailable.map(kind => (
                  <ConnectorCard
                    key={kind}
                    kind={kind}
                    title={CONNECTOR_KINDS[kind].label}
                    note={
                      signsIn(kind)
                        ? `Sign in with ${CONNECTOR_KINDS[kind].signIn!.provider}`
                        : kind === 'gmail' && connectedKinds.has(kind)
                          ? 'Connect another mailbox.'
                          : undefined
                    }
                    action={
                      canConnect(kind) && (
                        <Button size="sm" aria-label={`Connect ${CONNECTOR_KINDS[kind].label}`} onClick={() => setConnecting(kind)}>
                          Connect
                        </Button>
                      )
                    }
                  />
                ))}
              </ul>
            </section>
          )}

          {canEdit && (
            <p className="text-sm text-muted-foreground">
              Need a service that isn't listed?{' '}
              <button type="button" className="rounded-sm underline underline-offset-3 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => setConnecting('custom')}>
                Add a custom connector
              </button>
              .
            </p>
          )}
        </>
      )}

      <ConnectDialog kind={connecting && !signsIn(connecting) ? connecting : null} onClose={() => setConnecting(null)} />
      <SignInDialog kind={connecting && signsIn(connecting) ? connecting : null} canShare={canEdit} onClose={() => setConnecting(null)} />
      <ManageDialog connector={managing} spaces={spaces} canEdit={canEdit} signsIn={managing ? signsIn(managing.kind) : false} onClose={() => setManagingId(null)} />
    </div>
  )
}

function StatusBadge({ state, label }: { state: 'connected' | 'attention' | 'inactive'; label: string }) {
  if (state === 'connected') {
    return (
      <Badge className="bg-success/10 text-success">
        <IconCircleCheck aria-hidden />
        {label}
      </Badge>
    )
  }
  if (state === 'attention') {
    return (
      <Badge variant="destructive">
        <IconAlertTriangle aria-hidden />
        {label}
      </Badge>
    )
  }
  return <Badge variant="secondary">{label}</Badge>
}

function KindIcon({ kind }: { kind: ConnectorKind }) {
  const KindSvg = KIND_ICONS[kind]
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-foreground" aria-hidden>
      <KindSvg size={20} stroke={1.5} />
    </span>
  )
}

type ConnectorCardProps = { kind: ConnectorKind; title: string; badge?: ReactNode; note?: string; personal?: boolean; action: ReactNode }

function ConnectorCard({ kind, title, badge, note, personal, action }: ConnectorCardProps) {
  const info = CONNECTOR_KINDS[kind]
  return (
    <li className="flex flex-col gap-3 rounded-xl bg-background p-4 shadow-xs">
      <div className="flex items-start gap-3">
        <KindIcon kind={kind} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="truncate text-sm font-medium">{title}</h3>
          {(title !== info.label || personal) && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              {title !== info.label && info.label}
              {personal && (
                <span className="inline-flex items-center gap-1">
                  {title !== info.label && <span aria-hidden>·</span>}
                  <IconLock size={12} stroke={1.75} aria-hidden />
                  Just you
                </span>
              )}
            </p>
          )}
        </div>
        {badge}
      </div>
      <p className="text-sm text-muted-foreground">{info.description}</p>
      <div className="mt-auto flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{note}</span>
        {action}
      </div>
    </li>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: (ids: { id: string; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId()
  const hintId = `${id}-hint`
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <label htmlFor={id} className="text-muted-foreground">
        {label}
      </label>
      {children({ id, 'aria-describedby': hint ? hintId : undefined })}
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

function KindHelp({ kind }: { kind: ConnectorKind }) {
  const info = CONNECTOR_KINDS[kind]
  if (!info.help) return null
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-accent p-3 text-sm">
      <p className="font-medium">Where to find {info.secretKeys.length + (info.needsUrl ? 1 : 0) > 1 ? 'these' : 'it'}</p>
      <p className="text-muted-foreground">{info.help}</p>
      {info.helpUrl && (
        <a href={info.helpUrl} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1 underline underline-offset-3">
          Open {info.label}
          <IconExternalLink size={14} stroke={1.75} aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
    </div>
  )
}

// The settings one connector stores, for the connect and the manage forms. Values typed
// here live only in this component: they are sent once and gone when the dialog closes.
function useConnectorForm(kind: ConnectorKind, existing: Connector | null, signsIn = false) {
  const [name, setName] = useState(existing?.name ?? '')
  const [url, setUrl] = useState(existing?.config.url ?? '')
  const [envKeys, setEnvKeys] = useState((existing?.config.envKeys ?? []).join(', '))
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const config: ConnectorConfig = {
    ...(CONNECTOR_KINDS[kind].needsUrl ? { url } : {}),
    ...(kind === 'custom' ? { envKeys: envKeys.split(/[\s,]+/).filter(Boolean) } : {})
  }
  // A sign-in connector's values come from the sign-in, never from a form.
  const keys = signsIn ? [] : secretKeysFor(kind, config)
  // Only the fields on screen: a value typed for a renamed key would be refused.
  const filled = Object.fromEntries(Object.entries(secrets).filter(([k, v]) => keys.includes(k) && v.trim() !== ''))

  const fields = (
    <>
      {(existing || kind === 'gmail' || kind === 'custom') && (
        <Field
          label={kind === 'gmail' ? 'Mailbox name' : 'Name'}
          hint={
            kind === 'gmail' && !existing?.config.connectedAccount
              ? 'The part of the address before the @, for example "partners". Spaces find the mailbox by this name, so changing it later can break them.'
              : undefined
          }
        >
          {ids => <Input {...ids} value={name} required onChange={e => setName(e.target.value)} />}
        </Field>
      )}
      {CONNECTOR_KINDS[kind].needsUrl && (
        <Field label="Project URL">
          {ids => <Input {...ids} type="url" value={url} placeholder="https://….supabase.co" required onChange={e => setUrl(e.target.value)} />}
        </Field>
      )}
      {kind === 'custom' && (
        <Field label="Value names" hint="The names the space's code asks for, in capitals, separated by commas. A field for each value appears below.">
          {ids => <Input {...ids} value={envKeys} placeholder="BRELLA_TOKEN, HUBSPOT_KEY" required onChange={e => setEnvKeys(e.target.value)} />}
        </Field>
      )}
      {keys.map(key => {
        const stored = existing?.setKeys.includes(key) ?? false
        return (
          <Field key={key} label={fieldLabel(kind, key)} hint={stored ? 'A value is saved. Leave this empty to keep it, or paste a new one to replace it.' : undefined}>
            {ids => (
              <Input
                {...ids}
                type="password"
                autoComplete="off"
                value={secrets[key] ?? ''}
                required={!existing}
                placeholder={stored ? 'Saved' : 'Paste it here'}
                onChange={e => setSecrets(s => ({ ...s, [key]: e.target.value }))}
              />
            )}
          </Field>
        )
      })}
    </>
  )
  return { name, config, filled, fields }
}

type DesktopEnv = { file: string; url: string; publishable: boolean; secret: boolean }

/**
 * Tamari Desktop only: the Supabase project the open workspace itself runs on, saved into its .env
 * (desktop/env-file.ts). Not a connector row: spaces don't read it, and it applies on a restart.
 */
export function WorkspaceDatabase() {
  const env = useQuery({ queryKey: ['desktop-env'], queryFn: () => api<DesktopEnv>('/api/desktop/env'), retry: false })
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [publishableKey, setPublishable] = useState('')
  const [secretKey, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const saved = env.data
  // No database at all (lib/local.ts), as every new workspace starts: not a local one in Docker that is down.
  const local = useLocal()
  const none = local.asOwner && local.status?.home === 'local'
  useEffect(() => setUrl(saved?.url ?? ''), [saved?.url, open])
  // Keys apply when the workspace starts: save, then start it again on the new database.
  const apply = async (body: unknown, done: string) => {
    setBusy(true)
    try {
      await api('/api/desktop/env', { method: 'POST', body })
      toast(done)
      await api('/api/desktop/reopen', { method: 'POST' })
    } catch (error) {
      toast((error as Error).message, 'error')
      setBusy(false)
    }
  }
  const host = saved?.url ? saved.url.replace(/^https?:\/\//, '') : ''
  // A saved key is never sent back: the field stays empty and keeps it.
  const keyHint = (set: boolean | undefined) => (set ? 'Saved. Leave empty to keep it.' : undefined)
  // KindIcon's tile, with a database in it: the lightning mark is the Supabase connector's.
  const icon = (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-foreground" aria-hidden>
      <IconDatabase size={20} stroke={1.5} />
    </span>
  )
  return (
    <li className="flex flex-col gap-3 rounded-xl bg-background p-4 shadow-xs">
      <div className="flex items-start gap-3">
        {icon}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="truncate text-sm font-medium">Workspace database</h3>
          <p className="text-xs text-muted-foreground">Supabase</p>
        </div>
        {saved && <StatusBadge state={host ? 'connected' : 'inactive'} label={host ? 'Connected' : none ? 'None' : 'Local'} />}
      </div>
      <p className="text-sm text-muted-foreground">Where this workspace keeps its members, tabs and shared data.</p>
      <div className="mt-auto flex items-center justify-between gap-2">
        <span className="truncate text-xs text-muted-foreground">{env.isError ? "Couldn't read its settings" : env.isPending ? '' : host || (none ? 'No database: tabs and layouts are kept on this Mac' : 'A local database in Docker')}</span>
        <Button variant="outline" size="sm" aria-label="Manage the workspace database" disabled={!saved} onClick={() => setOpen(true)}>
          Manage
        </Button>
      </div>
      <Dialog open={open} onOpenChange={next => !busy && setOpen(next)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              {icon}
              Workspace database
            </DialogTitle>
            <DialogDescription>
              Connect a hosted Supabase project to this workspace. Without one, it runs {none ? 'with no database, on this Mac' : 'a local database in Docker'}.
              Saving restarts the workspace.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={event => {
              event.preventDefault()
              if (!busy) void apply({ url: url.trim(), publishableKey: publishableKey.trim(), secretKey: secretKey.trim() }, 'Database saved. Restarting the workspace…')
            }}
          >
            <Field label="Project address">{ids => <Input {...ids} value={url} onChange={e => setUrl(e.target.value)} placeholder="https://<ref>.supabase.co" />}</Field>
            <Field label="Publishable key">
              {ids => <Input {...ids} value={publishableKey} onChange={e => setPublishable(e.target.value)} placeholder={keyHint(saved?.publishable) ?? 'sb_publishable_…'} />}
            </Field>
            <Field label="Secret key" hint="Tamari's migrations must already be on the project (tamari migrate).">
              {ids => <Input {...ids} type="password" autoComplete="off" value={secretKey} onChange={e => setSecret(e.target.value)} placeholder={keyHint(saved?.secret) ?? 'sb_secret_…'} />}
            </Field>
            <p className="text-xs text-muted-foreground">The keys are saved on this Mac, in {saved?.file ?? "the workspace's .env"}.</p>
            <DialogFooter>
              {saved?.url && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => void apply({ clear: true }, 'Disconnected. Restarting the workspace…')}>
                  Disconnect
                </Button>
              )}
              <Button type="submit" disabled={busy || !url.trim()}>
                {busy ? 'Restarting…' : 'Save and restart'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </li>
  )
}

function ConnectDialog({ kind, onClose }: { kind: ConnectorKind | null; onClose: () => void }) {
  const shown = useLast(kind)
  return (
    <Dialog open={kind !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">{shown && <ConnectForm kind={shown} onClose={onClose} />}</DialogContent>
    </Dialog>
  )
}

function ConnectForm({ kind, onClose }: { kind: ConnectorKind; onClose: () => void }) {
  const create = useCreateConnector()
  const form = useConnectorForm(kind, null)
  const [error, setError] = useState<string | null>(null)
  const info = CONNECTOR_KINDS[kind]

  const submit = async () => {
    setError(null)
    const name = form.name.trim() || info.label
    try {
      await create.mutateAsync({ kind, name, config: form.config, secrets: form.filled })
      toast(`${name} is connected. Every space can use it now.`, 'success')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-3">
          <KindIcon kind={kind} />
          {kind === 'custom' ? 'Add a custom connector' : `Connect ${info.label}`}
        </DialogTitle>
        <DialogDescription>{info.description} It is on in every space until you turn a space off.</DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-3"
        onSubmit={event => {
          event.preventDefault()
          void submit()
        }}
      >
        <KindHelp kind={kind} />
        {form.fields}
        <p className="text-xs text-muted-foreground">{secretNote()}</p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            Not connected: {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? 'Connecting…' : 'Connect'}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

type SignInDialogProps = { kind: ConnectorKind | null; canShare: boolean; onClose: () => void }

function SignInDialog({ kind, canShare, onClose }: SignInDialogProps) {
  const shown = useLast(kind)
  return (
    <Dialog open={kind !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        {shown && <SignInForm key={shown} kind={shown} canShare={canShare} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

type SignInFormProps = { kind: ConnectorKind; canShare: boolean; onClose: () => void }

function SignInForm({ kind, canShare, onClose }: SignInFormProps) {
  const info = CONNECTOR_KINDS[kind]
  const provider = info.signIn?.provider ?? info.label
  const personalOnly = info.signIn?.personalOnly ?? false
  const [scope, setScope] = useState<ConnectorScope>(canShare && !personalOnly ? (info.signIn?.defaultScope ?? 'personal') : 'personal')
  const { start, pending, error } = useSignIn()

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-3">
          <KindIcon kind={kind} />
          Connect {info.label}
        </DialogTitle>
        <DialogDescription>{info.description}</DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-3"
        onSubmit={event => {
          event.preventDefault()
          void start(kind, scope)
        }}
      >
        {/* Always just for you: its description says so. */}
        {personalOnly ? null : (
          <fieldset className="flex flex-col gap-2">
            <legend className="pb-2 text-sm font-medium">Who can use it</legend>
            <ScopeOption
              name={`scope-${kind}`}
              value="personal"
              checked={scope === 'personal'}
              onChange={setScope}
              title="Just me"
              text="Only your spaces use it. Nobody else sees it, admins included."
            />
            <ScopeOption
              name={`scope-${kind}`}
              value="shared"
              checked={scope === 'shared'}
              disabled={!canShare}
              onChange={setScope}
              title="Everyone in the workspace"
              text={
                canShare
                  ? `Every member's spaces use it, with the ${provider} account you sign in with. For a team service, sign in with a team account rather than your own.`
                  : 'Only admins and owners can connect a service for everyone.'
              }
            />
          </fieldset>
        )}
        <p className="text-xs text-muted-foreground">
          You sign in at {provider} next and then come back here. {APP_NAME} keeps the access encrypted and never shows it.
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            Not connected: {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? 'Opening…' : `Continue to ${provider}`}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

// Asks the server for the provider's consent page and goes there; the provider sends the browser back.
function useSignIn() {
  const startConnect = useStartConnect()
  const [error, setError] = useState<string | null>(null)
  const start = async (kind: ConnectorKind, scope: ConnectorScope) => {
    setError(null)
    try {
      const { url } = await startConnect.mutateAsync({ kind, scope })
      window.location.assign(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  // Stays pending while the browser leaves for the provider.
  return { start, pending: startConnect.isPending || startConnect.isSuccess, error }
}

type ScopeOptionProps = {
  name: string
  value: ConnectorScope
  checked: boolean
  disabled?: boolean
  onChange: (value: ConnectorScope) => void
  title: string
  text: string
}

function ScopeOption({ name, value, checked, disabled, onChange, title, text }: ScopeOptionProps) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50',
        checked && 'border-foreground/40 bg-accent',
        disabled && 'cursor-not-allowed opacity-60'
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
        className="mt-0.5 size-4 accent-foreground outline-none"
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground">{text}</span>
      </span>
    </label>
  )
}

type ManageProps = { spaces: Space[]; canEdit: boolean; signsIn: boolean; onClose: () => void }

function ManageDialog({ connector, ...props }: ManageProps & { connector: Connector | null }) {
  const shown = useLast(connector)
  return (
    <Dialog open={connector !== null} onOpenChange={open => !open && props.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        {shown && <ManagePanel connector={shown} {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function ManagePanel({ connector, spaces, canEdit: isAdmin, signsIn, onClose }: ManageProps & { connector: Connector }) {
  // A personal connector is only ever listed for its owner (row level security), who manages it.
  const personal = connector.scope === 'personal'
  const canEdit = isAdmin || personal
  const signIn = signsIn ? CONNECTOR_KINDS[connector.kind].signIn : undefined
  const reconnect = useSignIn()
  const update = useUpdateConnector()
  const remove = useDeleteConnector()
  const form = useConnectorForm(connector.kind, connector, signsIn)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const info = CONNECTOR_KINDS[connector.kind]
  const status = connectorStatus(connector)
  // A signed-in connector never reaches env (personal ones never; a mailbox only when pasted with
  // its own client).
  const pastedMailbox = connector.kind !== 'gmail' || connector.setKeys.includes('GMAIL_OAUTH_CLIENT_ID')
  const envNames = personal || !pastedMailbox ? [] : providedEnvNames(connector)
  const missing = status.missing.map(key => fieldLabel(connector.kind, key)).join(', ')

  const save = async () => {
    setError(null)
    try {
      await update.mutateAsync({ id: connector.id, patch: { name: form.name, config: form.config, secrets: form.filled } })
      toast(`${form.name.trim() || connector.name} is saved.`, 'success')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-3 pr-8">
          <KindIcon kind={connector.kind} />
          <span className="min-w-0 truncate">{connector.name}</span>
          <StatusBadge state={status.state} label={status.label} />
        </DialogTitle>
        <DialogDescription>{info.description}</DialogDescription>
      </DialogHeader>

      {status.state === 'attention' && (
        <p role="status" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {signIn ? (
            <>
              {missing ? `Missing: ${missing}. ` : 'The sign-in has run out or was withdrawn. '}
              {canEdit ? `Sign in with ${signIn.provider} again below.` : 'Ask an admin or owner to sign in again.'}
            </>
          ) : (
            <>
              Missing: {missing}. {canEdit ? 'Add it under Settings below.' : 'Ask an admin or owner to add it.'}
            </>
          )}
        </p>
      )}

      {signIn && canEdit && (
        <div className="flex flex-col gap-2 rounded-lg bg-accent p-3 text-sm">
          <p className="text-muted-foreground">
            {connector.config.connectedAccount ? `Signed in as ${connector.config.connectedAccount}. ` : ''}
            Sign in again to renew the access{personal ? '' : ' for everyone'}.
          </p>
          {reconnect.error && (
            <p role="alert" className="text-destructive">
              Not connected: {reconnect.error}
            </p>
          )}
          <Button type="button" size="sm" variant="outline" className="w-fit" disabled={reconnect.pending} onClick={() => void reconnect.start(connector.kind, connector.scope)}>
            {reconnect.pending ? 'Opening…' : `Sign in with ${signIn.provider} again`}
          </Button>
        </div>
      )}

      <section aria-labelledby="connector-spaces" className="flex flex-col gap-2">
        <h3 id="connector-spaces" className="text-sm font-medium">
          Where it can be used
        </h3>
        <p className="text-xs text-muted-foreground">
          {personal
            ? "On in every space you open, new ones included. Turn it off for a space that shouldn't use it."
            : canEdit
              ? "On in every space, new ones included. Turn it off for a space that shouldn't use it."
              : 'On in every space, new ones included, unless an admin or owner turned a space off.'}
        </p>
        <ul className="flex flex-col">
          {spaces.map(space => {
            const enabled = isConnectorEnabledForSpace(connector, space.id)
            return (
              <li key={space.id}>
                {canEdit ? (
                  <label className="flex h-8 items-center justify-between gap-2 rounded-md px-1 text-sm hover:bg-accent">
                    <span className="truncate">{space.name}</span>
                    <Switch
                      checked={enabled}
                      onCheckedChange={next =>
                        update.mutate({ id: connector.id, patch: { disabledSpaceIds: nextDisabledSpaceIds(connector, space.id, next) } })
                      }
                    />
                  </label>
                ) : (
                  <div className="flex h-8 items-center justify-between gap-2 px-1 text-sm">
                    <span className="truncate">{space.name}</span>
                    <span className="text-xs text-muted-foreground">{enabled ? 'On' : 'Off'}</span>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      {personal && (
        <section aria-labelledby="connector-grants" className="flex flex-col gap-2">
          <h3 id="connector-grants" className="text-sm font-medium">
            Use it when you're not there
          </h3>
          <p className="text-xs text-muted-foreground">
            A space you turn on here can use this connection for work that runs without you, such as sending mail you approved
            on a schedule. Turn it off to take that back.
          </p>
          <ul className="flex flex-col">
            {spaces.map(space => {
              const granted = connector.grantedSpaceIds.includes(space.id)
              return (
                <li key={space.id}>
                  <label className="flex h-8 items-center justify-between gap-2 rounded-md px-1 text-sm hover:bg-accent">
                    <span className="truncate">{space.name}</span>
                    <Switch
                      checked={granted}
                      aria-label={`Let ${space.name} use it when you're not there`}
                      onCheckedChange={next =>
                        update.mutate({
                          id: connector.id,
                          patch: { grantedSpaceIds: next ? [...connector.grantedSpaceIds, space.id] : connector.grantedSpaceIds.filter(id => id !== space.id) }
                        })
                      }
                    />
                  </label>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        Connected on {formatDay(connector.createdAt)}
        {formatDay(connector.updatedAt) !== formatDay(connector.createdAt) && `, last changed on ${formatDay(connector.updatedAt)}`}.
      </p>

      {envNames.length === 0 && CONNECTOR_KINDS[connector.kind].signIn && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">For developers</summary>
          <p className="pt-2">
            A space's server code gets a fresh access token with <code className="font-mono">connectorToken('{connector.kind}')</code> from{' '}
            <code className="font-mono">@tamari/caller</code>. The sign-in itself never reaches space code.
          </p>
        </details>
      )}

      {envNames.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">For developers</summary>
          <p className="pt-2">
            Space code reads {envNames.length === 1 ? 'this value' : 'these values'} as{' '}
            {envNames.map((envName, i) => (
              <span key={envName}>
                {i > 0 && ', '}
                <code className="font-mono">{envName}</code>
              </span>
            ))}
            . A value the hosting already sets under the same name wins over the connector.
          </p>
        </details>
      )}

      {canEdit && (
        <form
          aria-labelledby="connector-settings"
          className="flex flex-col gap-3 border-t pt-4"
          onSubmit={event => {
            event.preventDefault()
            void save()
          }}
        >
          <h3 id="connector-settings" className="text-sm font-medium">
            Settings
          </h3>
          {form.fields}
          {!signsIn && secretKeysFor(connector.kind, form.config).length > 0 && <p className="text-xs text-muted-foreground">{secretNote()}</p>}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              Not saved: {error}
            </p>
          )}
          <DialogFooter className="sm:justify-between">
            <Button type="button" variant="destructive" onClick={() => setConfirming(true)}>
              Disconnect
            </Button>
            <Button type="submit" disabled={update.isPending}>
              Save changes
            </Button>
          </DialogFooter>
        </form>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {connector.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {personal ? 'Your spaces stop' : 'Every space stops'} being able to use it, and the saved values are deleted.
              This can't be undone: to use it again you connect it from scratch.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                remove.mutate(connector.id, { onSuccess: () => toast(`${connector.name} is disconnected.`, 'success') })
                setConfirming(false)
                onClose()
              }}
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
