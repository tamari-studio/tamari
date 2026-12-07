// Templates to add as one of the company's spaces (server/samples.ts): the starter templates and
// the community spaces, in two labelled groups. A card opens the template's details: what it does,
// its views, and the name and address the copy gets. The welcome step shows it to the
// first owner; admins and owners find it later in the sidebar ("Browse templates") and in Settings
// (Organisation → Spaces, "From a template"). Added templates show a badge and can be added again
// under another name.
//
// Community spaces run code other people wrote, so the first one asks for a yes for the whole
// workspace (the server keeps it and checks it). A maker per community space comes later: the
// detail view is where it goes.
import { IconArrowLeft, IconLayoutDashboard } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { APP_NAME } from '../../lib/brand'
import type { Catalog, SampleSource, SampleSpace, SamplesList } from '../../lib/types'
import { api, HttpError } from '../lib/http'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'
import { Skeleton } from '../ui/skeleton'
import { Switch } from '../ui/switch'

export const SAMPLES_KEY = ['samples'] as const

export function useSamples(enabled = true) {
  return useQuery({ queryKey: SAMPLES_KEY, queryFn: () => api<SamplesList>('/api/samples'), enabled })
}

// When the build this install serves was made (/api/config); never a cached answer.
const builtAt = () =>
  fetch('/api/config', { cache: 'no-store' })
    .then(r => r.json() as Promise<{ builtAt: string }>)
    .then(
      c => c.builtAt,
      () => null
    )

// The added space is in a new build, which a restarted server serves, with a new page: wait for it
// (60 s at most). Whether it came.
async function newBuild(before: string | null): Promise<boolean> {
  for (let i = 0; i < 120; i++) {
    const now = await builtAt()
    if (now && now !== before) return true
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  return false
}

// The space folders this person sees; never a cached answer.
const folders = () => api<Catalog>('/api/catalog').then(c => c.spaces.map(s => s.folder))

// The address the server makes from a name (cli/template.ts, slugify); the server has the last word.
const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '')

const GROUPS: { source: SampleSource; title: string; about: string }[] = [
  { source: 'starter', title: 'Starters', about: `Made by ${APP_NAME}, with example rows you can remove later.` },
  { source: 'community', title: 'Community', about: 'Made by other people. They run their own code in your workspace.' }
]

function Picture({ sample }: { sample: SampleSpace }) {
  return sample.image ? (
    <img src={`/api/samples/${sample.source}/${sample.type}/image`} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-md border bg-muted object-cover" />
  ) : (
    <span className="flex aspect-[4/3] w-full items-center justify-center rounded-md border bg-muted text-muted-foreground">
      <IconLayoutDashboard size={28} stroke={1.5} />
    </span>
  )
}

const named = (files: string[]) => files.map(f => f.replace(/-/g, ' ')).join(', ')

// `onDone`: after adding, or on skip. `skip`: the label of the way out, when there is one.
export function SamplePicker({ onDone, skip }: { onDone?: () => void; skip?: string }) {
  const samples = useSamples()
  const [open, setOpen] = useState<SampleSpace | null>(null)

  if (samples.isPending) {
    return (
      <div className="grid gap-2 sm:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map(i => (
          <Skeleton key={i} className="h-40 w-full" />
        ))}
      </div>
    )
  }
  if (samples.isError) {
    return (
      <div className="flex flex-col items-start gap-2 text-sm">
        <p className="text-destructive">Couldn't load the templates. {samples.error.message}</p>
        <Button variant="outline" size="sm" onClick={() => void samples.refetch()}>
          Try again
        </Button>
      </div>
    )
  }
  if (open) return <SampleDetail sample={open} communityAllowed={samples.data.communityAllowed} onBack={() => setOpen(null)} onDone={onDone} />

  return (
    <div className="grid gap-4 text-sm">
      <div className="flex max-h-[60vh] flex-col gap-6 overflow-y-auto">
        {GROUPS.map(group => {
          const list = samples.data.spaces.filter(s => s.source === group.source)
          if (!list.length) return null
          return (
            <section key={group.source} className="flex flex-col gap-2" aria-label={group.title}>
              <div className="flex flex-col gap-0.5">
                <h3 className="font-medium">{group.title}</h3>
                <p className="text-xs text-muted-foreground">{group.about}</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {list.map(s => (
                  <button
                    key={s.type}
                    type="button"
                    onClick={() => setOpen(s)}
                    className="flex flex-col gap-2 rounded-lg border bg-background p-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
                  >
                    <Picture sample={s} />
                    <span className="flex flex-col gap-0.5 px-1 pb-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{s.space}</span>
                        {s.blueprint && <Badge variant="outline">Blueprint</Badge>}
                        {s.added && <Badge variant="secondary">Added</Badge>}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">{s.job}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )
        })}
      </div>
      {skip && onDone && (
        <div className="flex justify-end">
          <Button type="button" variant="ghost" onClick={onDone}>
            {skip}
          </Button>
        </div>
      )}
    </div>
  )
}

function SampleDetail({ sample, communityAllowed, onBack, onDone }: { sample: SampleSpace; communityAllowed: boolean; onBack: () => void; onDone?: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(sample.added ? `${sample.space} 2` : sample.space)
  const [address, setAddress] = useState<string | null>(null)
  const [allow, setAllow] = useState(false)
  const community = sample.source === 'community'
  // Typed as is (a dash or space mid-word stays), made an address for the hint and the request.
  const slug = slugify(address ?? name)
  const needsYes = community && !communityAllowed
  const add = useMutation({
    mutationFn: async () => {
      const before = await builtAt()
      const had = await folders()
      let folder: string | null = null
      try {
        folder = (await api<{ added: string }>('/api/samples', { method: 'POST', body: { source: sample.source, type: sample.type, name: name.trim(), address: slug, allowCommunity: allow } })).added
      } catch (error) {
        // Tamari Desktop restarts its server on the new build, which can drop this request on the
        // way (app/dev.ts): then the new build and the catalog tell whether the space came.
        if (error instanceof HttpError) throw error
      }
      if (!(await newBuild(before))) throw new Error(`${APP_NAME} hasn't rebuilt yet. Reload the page in a minute to see the new space.`)
      folder ??= (await folders()).find(f => !had.includes(f)) ?? null
      if (!folder) throw new Error(`${name.trim()} didn't build, so it wasn't added.`)
      return folder
    },
    // The page this tab has can't open the new space's code: load the new one.
    onSuccess: folder => {
      onDone?.()
      location.assign(`/${folder}`)
    },
    onError: () => qc.invalidateQueries({ queryKey: SAMPLES_KEY })
  })
  const ready = name.trim() && slug && (!needsYes || allow) && !add.isPending

  return (
    <form
      className="grid gap-4 text-sm"
      onSubmit={event => {
        event.preventDefault()
        if (ready) add.mutate()
      }}
    >
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={onBack} disabled={add.isPending}>
          <IconArrowLeft stroke={1.75} />
          All templates
        </Button>
      </div>
      <div className="grid max-h-[60vh] gap-4 overflow-y-auto sm:grid-cols-2">
        <Picture sample={sample} />
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">{sample.space}</span>
              <Badge variant={community ? 'outline' : 'secondary'}>{community ? 'Community' : 'Starter'}</Badge>
              {sample.blueprint && <Badge variant="outline">Blueprint</Badge>}
              {sample.added && <Badge variant="secondary">Added</Badge>}
            </span>
            <p className="text-muted-foreground">{sample.job}</p>
          </div>
          {sample.views.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Views</dt>
              <dd className="capitalize">{named(sample.views)}</dd>
            </dl>
          )}
          {sample.blueprint && <p className="text-xs text-muted-foreground">A blueprint: it adds a placeholder page and a SPACE.md that your coding agent builds the space from.</p>}
          {community && (
            <p className="text-xs text-muted-foreground">
              Made by someone outside your company. Its code runs in your workspace the way your own spaces' code does.
            </p>
          )}
        </div>
      </div>
      <div className="grid gap-3 border-t pt-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">Name</span>
          <Input value={name} onChange={e => setName(e.target.value)} maxLength={80} disabled={add.isPending} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">Address</span>
          <Input value={address ?? slug} onChange={e => setAddress(e.target.value)} maxLength={40} disabled={add.isPending} aria-describedby="sample-address" />
          <span id="sample-address" className="text-xs text-muted-foreground">
            Opens at /{slug || '…'}. If that is taken, it gets a number.
          </span>
        </label>
      </div>
      {needsYes && (
        <label className="flex items-start gap-3">
          <Switch checked={allow} onCheckedChange={setAllow} disabled={add.isPending} className="mt-0.5" />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">Allow community spaces in this workspace</span>
            <span className="text-xs text-muted-foreground">Asked once. Admins can then add any community space.</span>
          </span>
        </label>
      )}
      {add.isError && (
        <p role="alert" className="text-destructive">
          {add.error.message}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {add.isPending && <p className="text-xs text-muted-foreground sm:mr-auto">Adding and building it. This takes up to a minute.</p>}
        <Button type="submit" disabled={!ready}>
          {add.isPending ? 'Adding…' : 'Add space'}
        </Button>
      </div>
    </form>
  )
}

// The picker on its own, from the sidebar's "Browse templates" and Settings.
export function SamplesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Templates</DialogTitle>
          <DialogDescription>Start a space from a template. It becomes your company's own space, to change as you like.</DialogDescription>
        </DialogHeader>
        {open && <SamplePicker onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

/** Whether this person gets "Browse templates": admins and owners, where the app can add spaces. */
export function useBrowseTemplates(admin: boolean): boolean {
  return useSamples(admin).data?.available === true && admin
}
