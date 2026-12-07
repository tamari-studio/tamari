// Sample spaces: the starter templates (template/spaces/) and the community spaces (community/) an
// owner or admin adds to the company from the app: in the welcome step, from "Browse templates" in
// the sidebar, or in Settings. The same addTemplate() as `tamari template add`.
//
// Two ways to add, by install:
//   - spaces in a git volume (the Compose install, space-files.ts): inside one runChange, so the
//     space builds and lands in one commit, or is put back.
//   - spaces in a folder that rebuilds on change (Tamari Desktop and `bun run dev`, app/dev.ts):
//     copied in place; when the build fails, the copy is removed and spaces.json written back.
//
// Community spaces are code other people wrote, so the first one needs an explicit yes, kept as
// `allowCommunitySpaces: true` in the org's spaces.json and checked here, not only in the page.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addTemplate, copiedFiles, freeName, listTemplates, SHELL_PAGES, slugify, spacesIn, type Template } from '../../cli/template'
import { SPACE_DIR_NAMES } from '../lib/legacy'
import { APP_ROOT } from '../lib/roots'
import type { SampleSource, SampleSpace } from '../lib/types'
import { requestBuild, type BuildStatus, waitForBuild as defaultWait } from './build-status'
import { InputError } from './connectors'
import { hasSpacesVolume, readSpacesFile, runChange, SPACES_DIR, type Author } from './space-files'

export const TEMPLATES_DIR = join(APP_ROOT, 'template')
// From the app's root, not cli/template.ts's COMMUNITY: the server runs as a bundle elsewhere.
export const COMMUNITY_DIR = join(APP_ROOT, 'community')

// `install`: installs a space's own packages in its .tamari folder; null when it worked, else what went wrong.
export type SamplesOptions = {
  dir?: string
  templates?: string
  community?: string
  waitForBuild?: typeof defaultWait
  askForBuild?: () => void
  install?: (spaceDir: string) => Promise<string | null>
}

/** The picked space: which template, and what to call the copy. */
export type SamplePick = { source: SampleSource; type: string; name: string; folder: string; allowCommunity: boolean }

export type AddResult = { status: 'saved'; folder: string } | { status: 'put back'; errors: string }

const sources = ({ templates = TEMPLATES_DIR, community = COMMUNITY_DIR }: SamplesOptions): { source: SampleSource; dir: string; community: boolean }[] => [
  { source: 'starter', dir: templates, community: false },
  { source: 'community', dir: community, community: true }
]

/** The views a space shows, by name, without helpers (`_x.tsx`). */
function views(space: string): string[] {
  const dir = SPACE_DIR_NAMES.map(name => join(space, name, 'views')).find(existsSync)
  if (!dir) return []
  return readdirSync(dir)
    .filter(file => file.endsWith('.tsx') && !file.startsWith('_') && !file.endsWith('.test.tsx'))
    .map(file => file.slice(0, -4))
    .sort()
}

/** Whether the org said yes to community spaces once (spaces.json). */
export function communityAllowed(dir = SPACES_DIR): boolean {
  const file = join(dir, 'spaces.json')
  return existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as { allowCommunitySpaces?: unknown }).allowCommunitySpaces === true
}

/** Every starter and community space, and whether this install has it already (a space folder of its name is there). */
export function sampleSpaces(options: SamplesOptions = {}): SampleSpace[] {
  const dir = options.dir ?? SPACES_DIR
  const have = new Set(readSpacesFile(dir).map(s => s.folder))
  return sources(options).flatMap(({ source, dir: from, community }) =>
    listTemplates(from, community).map(t => {
      const space = join(spacesIn(from, community), t.type)
      return {
        source,
        type: t.type,
        title: t.title,
        space: t.space,
        job: t.job,
        image: Boolean(t.image),
        added: have.has(t.type) || existsSync(join(dir, t.type)),
        blueprint: Boolean(t.blueprint),
        views: views(space)
      }
    })
  )
}

/** A folder for the copy: its address if that is free, else the address with -2, -3… */
function freeFolder(address: string, dir: string, others: Iterable<string>): string {
  const listed = readSpacesFile(dir) as { folder: string; slug?: string; previousSlugs?: string[] }[]
  const taken = new Set([...listed.flatMap(s => [s.folder, s.slug ?? s.folder, ...(s.previousSlugs ?? [])]), ...SHELL_PAGES, ...others])
  for (const entry of existsSync(dir) ? readdirSync(dir) : []) taken.add(entry)
  return freeName(address, taken)
}

/**
 * The pick from the page, checked: a known template, a name, an address that works, and a yes for
 * community code. `taken`: ids and addresses of spaces only the database has (spaces without code).
 */
export function parsePick(body: unknown, offered: readonly SampleSpace[], { dir = SPACES_DIR, taken = [] }: { dir?: string; taken?: Iterable<string> } = {}): SamplePick {
  const { source, type, name, address, allowCommunity } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const sample = offered.find(s => s.source === source && s.type === type)
  if (!sample) throw new InputError("That template isn't on the list any more. Reload and pick again.")
  const label = typeof name === 'string' ? name.trim() : ''
  if (!label || label.length > 80) throw new InputError('Give the space a name of 1 to 80 characters.')
  const slug = slugify(typeof address === 'string' && address.trim() ? address : label)
  if (!slug) throw new InputError('The address needs at least one letter or digit.')
  const allow = allowCommunity === true
  if (sample.source === 'community' && !allow && !communityAllowed(dir)) {
    throw new InputError('Community spaces run code other people wrote. Allow community spaces for this workspace first.')
  }
  return { source: sample.source, type: sample.type, name: label, folder: freeFolder(slug, dir, taken), allowCommunity: allow }
}

// shortcut: one add at a time within this server process; Desktop and `bun run dev` run one server
// per spaces folder. A git volume uses runChange's file lock instead.
let queue: Promise<unknown> = Promise.resolve()
const oneAtATime = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn)
  queue = next.catch(() => {})
  return next
}

/**
 * Adds the picked template as one of the company's spaces, called `pick.name` at `/<folder>`.
 * shortcut: ids and slugs are checked against spaces.json only, not against rows of spaces deleted
 * earlier (create_space checks those); fine until a company deletes a sample space and adds it again
 * at the same address.
 */
export function addSample(pick: SamplePick, author: Author, options: SamplesOptions = {}): Promise<AddResult> {
  const { dir = SPACES_DIR, waitForBuild = defaultWait, askForBuild = requestBuild, install = bunInstall } = options
  const from = sources(options).find(s => s.source === pick.source)!
  const template = listTemplates(from.dir, from.community).find(t => t.type === pick.type)!
  const target = { kind: 'org' as const, root: dir, spacesDir: dir, file: join(dir, 'spaces.json') }
  const apply = () => {
    addTemplate(template.type, target, { templates: from.dir, community: from.community, as: pick.folder, name: pick.name })
    if (pick.source === 'community' && pick.allowCommunity) allowCommunity(dir)
  }
  if (hasSpacesVolume(dir)) {
    return runChange({
      dir,
      summary: `Add the ${pick.name} space (${from.community ? 'community space' : 'template'} ${template.type})`,
      author,
      touched: () => ['spaces.json', ...copiedFiles(template, from.dir, from.community).map(rel => `${pick.folder}/${rel}`)],
      apply,
      waitForBuild,
      askForBuild
    }).then(result => (result.status === 'put back' ? result : { status: 'saved' as const, folder: pick.folder }))
  }
  return oneAtATime(() => addInPlace(dir, pick.folder, apply, install, waitForBuild, askForBuild))
}

const NO_BUILD = 'No build finished within 2 minutes, so the space was taken out again. Try again.'

/** The space's own packages, as scripts/install-spaces.ts installs every space's when Desktop starts. */
async function bunInstall(spaceDir: string): Promise<string | null> {
  const proc = Bun.spawn(['bun', 'install'], { cwd: spaceDir, stdout: 'ignore', stderr: 'pipe' })
  if ((await proc.exited) === 0) return null
  return `Its packages couldn't be installed: ${(await new Response(proc.stderr).text()).trim().split('\n').pop()}`
}

/**
 * Copies, installs the space's own packages (the Compose build does that itself), waits for the
 * build, and on a failure takes the copy out and writes spaces.json back.
 */
async function addInPlace(
  dir: string,
  folder: string,
  apply: () => void,
  install: (spaceDir: string) => Promise<string | null>,
  waitForBuild: (after: number) => Promise<BuildStatus | null>,
  askForBuild: () => void
): Promise<AddResult> {
  const file = join(dir, 'spaces.json')
  const before = readFileSync(file, 'utf8')
  const undo = () => {
    rmSync(join(dir, folder), { recursive: true, force: true })
    writeFileSync(file, before)
  }
  try {
    apply()
  } catch (err) {
    undo()
    throw err
  }
  const space = SPACE_DIR_NAMES.map(name => join(dir, folder, name)).find(existsSync)
  const failed = space && existsSync(join(space, 'package.json')) ? await install(space) : null
  if (failed) {
    undo()
    return { status: 'put back', errors: failed }
  }
  const requestedAt = Date.now()
  askForBuild()
  const build = await waitForBuild(requestedAt)
  if (build?.ok) return { status: 'saved', folder }
  // The server still serves the build from before the copy. Answer now: the build of the restored
  // folder restarts this server (app/dev.ts), which would drop the answer if it came after.
  undo()
  askForBuild()
  return { status: 'put back', errors: build ? build.errors || 'The build failed.' : NO_BUILD }
}

function allowCommunity(dir: string): void {
  const file = join(dir, 'spaces.json')
  const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  writeFileSync(file, `${JSON.stringify({ ...json, allowCommunitySpaces: true }, null, 2)}\n`)
}

/** The spaces a new install starts with, so it isn't bare: the three most general templates. */
export const STARTERS = ['agency', 'gtm', 'product']

/** Adds the starters to a new spaces volume (cli/selfhost.ts, before its first commit and build). Returns their folders. */
export function addStarters(dir: string, templates = TEMPLATES_DIR): string[] {
  const target = { kind: 'org' as const, root: dir, spacesDir: dir, file: join(dir, 'spaces.json') }
  return STARTERS.map(type => addTemplate(type, target, { templates }).folder)
}

/** A template's picture: its path and type, or null when it has none. */
export function sampleImage(source: SampleSource, type: string, options: SamplesOptions = {}): { path: string; contentType: string } | null {
  const from = sources(options).find(s => s.source === source)
  if (!from) return null
  const t: Template | undefined = listTemplates(from.dir, from.community).find(t => t.type === type)
  if (!t?.image) return null
  return { path: join(spacesIn(from.dir, from.community), t.type, t.image), contentType: t.image.endsWith('.webp') ? 'image/webp' : 'image/png' }
}
