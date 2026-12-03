// What a page that lives in a database shows while the workspace runs without one (local mode,
// lib/local.ts): what it is for, why it is off, and the next step. When a database is on its way
// (Tamari Desktop starts or reaches one in the background) it says so, and the page opens by
// itself once it is there.
import { IconDatabaseOff, IconLoader2 } from '@tabler/icons-react'
import { useLocal } from '../lib/local'
import { navigate, useRoute } from '../lib/router'
import { Button } from '../ui/button'
import { useDesktop } from './AgentChat'

export function NeedsDatabase({ title, what }: { title: string; what: string }) {
  const { status } = useLocal()
  const desktop = useDesktop().isSuccess
  const onConnectors = useRoute().page === 'connectors'
  const starting = status?.database === 'starting'
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 max-md:p-4">
      <h1 className="font-display text-2xl font-medium tracking-[-0.02em]">{title}</h1>
      <div className="flex flex-col items-center gap-3 rounded-xl border bg-background p-8 text-center text-sm" role="status" aria-live="polite">
        {starting ? (
          <IconLoader2 size={24} stroke={1.5} className="animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden />
        ) : (
          <IconDatabaseOff size={24} stroke={1.5} className="text-muted-foreground" aria-hidden />
        )}
        <div className="flex max-w-md flex-col gap-1">
          <p className="font-medium">{starting ? 'The database is starting' : `${title} needs a database`}</p>
          <p className="text-muted-foreground">
            {what}{' '}
            {starting
              ? `${status?.step ? `${status.step}. ` : ''}This page opens when it is ready.`
              : 'This workspace runs on this computer without one, so your spaces, tabs and files work and this page is off.'}
          </p>
          {status?.database === 'failed' && status.message && <p className="text-destructive">{status.message}</p>}
        </div>
        {!starting && desktop && !onConnectors && (
          <Button variant="outline" size="sm" onClick={() => navigate('/connectors')}>
            Connect a database
          </Button>
        )}
        {!starting && !desktop && (
          <p className="max-w-md text-xs text-muted-foreground">
            To use it, set up Supabase as the README describes and start the app without <span className="font-mono">TAMARI_LOCAL</span>.
          </p>
        )}
      </div>
    </div>
  )
}
