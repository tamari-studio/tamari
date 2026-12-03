// An org repo runs this shell from `.tamari/` (`.miso/` in a repo made before the rename; both work):
//
//   .tamari/tamari.yaml  org config and the shell version pin (tracked; `miso.yaml` in the older layout)
//   .tamari/spaces/      the org's spaces: spaces.json and one folder per space (tracked)
//   .tamari/migrations/  the org's own database migrations (tracked)
//   .tamari/shell/       the installed shell, a clone of a Tamari release tag (gitignored)
//   .tamari/vercel/      the folder CI deploys to Vercel: that tag plus the org's spaces as real
//                        files (gitignored; `tamari vercel prepare`, runtime: vercel only)
//
// A folder can also hold several orgs, one per `.tamari/<org>/` with the same layout inside
// (`.tamari/<org>/tamari.yaml`, `.tamari/<org>/spaces/`, ...). Only Tamari Desktop opens those
// (desktop/launcher.ts, the `org` arguments below); the `tamari` command works on the single-org layout.
import { existsSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CONFIG_YAML_NAMES, LEGACY_SPACE_DIR, SPACE_DIR } from '../app/lib/legacy'

export type Runtime = 'local' | 'vercel' | 'docker'

export type OrgConfig = {
  name: string
  title: string
  shell: string
  version: string
  port: number
  supabase: string
  // `local`: a LaunchAgent on this Mac. `vercel`: CI builds the pinned shell with the org's spaces
  // and deploys it. `docker`: a host builds the Dockerfile in the repo (Dokploy, `docker build`).
  // For vercel and docker nothing runs on this Mac and install/update only move the pin. A twin has
  // one runtime; the line is left out of tamari.yaml for `local`.
  runtime: Runtime
  // Overrides of the shell's vercel.json that `tamari vercel prepare` applies (runtime: vercel).
  // Left out when tamari.yaml has no `hosting:`.
  hosting?: Hosting
}

export type Hosting = {
  /** The Vercel region the API functions run in (`regions` in vercel.json), near the database. */
  region?: string
  /** Origins pages may embed in a frame: a `frame-src` directive in the Content-Security-Policy. */
  frameSrc?: string[]
  /** Paths sent to a space's public functions, before the shell's own rewrites (old links that must keep working). */
  rewrites?: { source: string; destination: string }[]
}

// Vercel's compute regions (https://vercel.com/docs/regions, read 2026-11-30). A fixed list, so a
// typo fails here and not in a deploy.
export const VERCEL_REGIONS = [
  'arn1', 'bom1', 'cdg1', 'cle1', 'cpt1', 'dub1', 'dxb1', 'fra1', 'gru1', 'hkg1',
  'hnd1', 'iad1', 'icn1', 'kix1', 'lhr1', 'pdx1', 'sfo1', 'sin1', 'syd1', 'yul1'
]

// An https origin, optionally with a `*.` subdomain wildcard and a path: what a CSP source may be,
// minus anything that could end the directive or add a keyword (spaces, `;`, `,`, quotes).
const FRAME_SOURCE = /^https:\/\/(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?(\/[A-Za-z0-9._~%\/-]*)?$/

// A Vercel path pattern, kept to what an old link needs: path segments of letters, digits and
// `-._~`, `:name` parameters, and `*`, `+`, `?` after a parameter. No scheme, host, query, `..` or
// regex groups. A destination has no modifiers and must lead to a space's public functions.
const REWRITE_SOURCE = /^(\/(?:[A-Za-z0-9._~-]+|:[A-Za-z][A-Za-z0-9_]*[*+?]?))+$/
const REWRITE_DESTINATION = /^\/api\/public(\/(?:[A-Za-z0-9._~-]+|:[A-Za-z][A-Za-z0-9_]*))+$/

function parseRewrites(value: unknown): { source: string; destination: string }[] {
  const shape = 'a list of 1 to 20 { source, destination } paths, such as { source: /api/t/o/:token, destination: /api/public/<space>/open/:token }'
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) throw new Error(`tamari.yaml: \`hosting.rewrites\` must be ${shape}`)
  return value.map((entry, i) => {
    const at = `tamari.yaml: \`hosting.rewrites\` entry ${i + 1}`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${at} must be { source, destination }`)
    const { source, destination, ...rest } = entry as Record<string, unknown>
    if (Object.keys(rest).length) throw new Error(`${at} has no ${Object.keys(rest).map(k => `\`${k}\``).join(', ')} (it knows source and destination)`)
    if (typeof source !== 'string' || source.length > 200 || source.split('/').some(part => part === '..' || part === '.') || !REWRITE_SOURCE.test(source)) {
      throw new Error(`${at}: source ${JSON.stringify(source)} must be a path such as /api/t/o/:token (letters, digits, -._~ and :params; no scheme, host or query)`)
    }
    if (typeof destination !== 'string' || destination.length > 200 || destination.split('/').some(part => part === '..' || part === '.') || !REWRITE_DESTINATION.test(destination)) {
      throw new Error(`${at}: destination ${JSON.stringify(destination)} must be a path under /api/public/, such as /api/public/<space>/open/:token`)
    }
    const params = (path: string) => [...path.matchAll(/:([A-Za-z][A-Za-z0-9_]*)/g)].map(m => m[1])
    const missing = params(destination).filter(p => !params(source).includes(p))
    if (missing.length) throw new Error(`${at}: destination uses :${missing.join(', :')}, which the source doesn't have`)
    return { source, destination }
  })
}

export function parseHosting(value: unknown, runtime: Runtime = 'vercel'): Hosting | undefined {
  if (value === undefined || value === null) return undefined
  if (runtime !== 'vercel') throw new Error('tamari.yaml: `hosting` applies to `runtime: vercel` only (`tamari vercel prepare` writes it into vercel.json)')
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('tamari.yaml: `hosting` must be a mapping (region:, frameSrc:, rewrites:)')
  const raw = value as Record<string, unknown>
  const unknown = Object.keys(raw).filter(key => key !== 'region' && key !== 'frameSrc' && key !== 'rewrites')
  if (unknown.length) throw new Error(`tamari.yaml: \`hosting\` has no ${unknown.map(k => `\`${k}\``).join(', ')} (it knows region, frameSrc and rewrites)`)
  const hosting: Hosting = {}
  if (raw.region !== undefined) {
    if (typeof raw.region !== 'string' || !VERCEL_REGIONS.includes(raw.region)) {
      throw new Error(`tamari.yaml: \`hosting.region\` must be one Vercel region id (${VERCEL_REGIONS.join(', ')})`)
    }
    hosting.region = raw.region
  }
  if (raw.frameSrc !== undefined) {
    if (!Array.isArray(raw.frameSrc) || raw.frameSrc.length === 0 || raw.frameSrc.length > 20) {
      throw new Error('tamari.yaml: `hosting.frameSrc` must be a list of 1 to 20 https origins, such as [https://docs.example.com]')
    }
    for (const source of raw.frameSrc) {
      if (typeof source !== 'string' || !FRAME_SOURCE.test(source)) {
        throw new Error(`tamari.yaml: \`hosting.frameSrc\` entry ${JSON.stringify(source)} is not an https origin such as https://docs.example.com`)
      }
    }
    hosting.frameSrc = [...new Set(raw.frameSrc as string[])]
  }
  if (raw.rewrites !== undefined) hosting.rewrites = parseRewrites(raw.rewrites)
  return hosting
}

export type Org = { root: string; config: OrgConfig }

/** Where `tamari init` writes the config. */
export const CONFIG = join(SPACE_DIR, 'tamari.yaml')

/** The org folders, new name first. */
const HOMES = [SPACE_DIR, LEGACY_SPACE_DIR]

/**
 * The folder an org repo keeps its Tamari files in, and its config file, for the repo at `root`:
 * `.tamari/tamari.yaml`, else `.miso/miso.yaml` (a repo from before the rename; either file name
 * works in either folder). With none of them, where `tamari init` would write.
 */
export function orgHome(root: string, org = ''): { dir: string; config: string } {
  if (org) {
    const dir = join(SPACE_DIR, checkOrgName(org))
    const name = CONFIG_YAML_NAMES.find(n => existsSync(join(root, dir, n))) ?? CONFIG_YAML_NAMES[0]!
    return { dir, config: join(dir, name) }
  }
  for (const dir of HOMES) {
    for (const name of CONFIG_YAML_NAMES) {
      if (existsSync(join(root, dir, name))) return { dir, config: join(dir, name) }
    }
  }
  return { dir: SPACE_DIR, config: CONFIG }
}

/** True when `root` already has a config file, in either layout (or in `.tamari/<org>/` for a named org). */
export const hasConfig = (root: string, org = ''): boolean => existsSync(join(root, orgHome(root, org).config))

// Folders in .tamari/ that belong to the single-org layout, never an org's name.
const NOT_ORGS = new Set(['spaces', 'shell', 'shell.next', 'shell.prev', 'vercel', 'migrations', 'packages', 'chats', 'files', 'node_modules'])
const ORG_NAME = /^[a-z0-9][a-z0-9-]*$/

/** An org name from outside (the desktop app passes it): the rule of `name:` in tamari.yaml. */
export function checkOrgName(org: string): string {
  if (!ORG_NAME.test(org) || NOT_ORGS.has(org)) throw new Error(`${JSON.stringify(org)} is not an org name (lowercase letters, digits and dashes)`)
  return org
}

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/**
 * The orgs in a folder: '' for the single-org layout (`.tamari/` or `.miso/` with a config or
 * spaces), then each `.tamari/<org>/` that has a tamari.yaml or a spaces/ folder, by name. A folder
 * with neither is one new single-org folder: [''].
 */
export function listOrgs(root: string): string[] {
  const home = join(root, SPACE_DIR)
  const named = isDir(home)
    ? readdirSync(home)
        .filter(name => ORG_NAME.test(name) && !NOT_ORGS.has(name))
        .filter(name => isDir(join(home, name, 'spaces')) || CONFIG_YAML_NAMES.some(n => existsSync(join(home, name, n))))
        .sort()
    : []
  const single = hasConfig(root) || HOMES.some(dir => isDir(join(root, dir, 'spaces')))
  return single || !named.length ? ['', ...named] : named
}

export const GITIGNORE = ['shell/', 'shell.next/', 'shell.prev/', 'vercel/', 'node_modules/', '.build/', '.cache/', ''].join('\n')

/** The nearest folder at or above `from` that holds `.tamari/tamari.yaml` (or the older `.miso/miso.yaml`), or null. */
export function findOrgRoot(from: string): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    if (hasConfig(dir)) return dir
    if (dirname(dir) === dir) return null
  }
}

export function parseConfig(text: string): OrgConfig {
  const raw = (Bun.YAML.parse(text) ?? {}) as Record<string, unknown>
  const str = (key: string, fallback?: string): string => {
    const value = raw[key] ?? fallback
    if (typeof value !== 'string' || !value.trim()) throw new Error(`tamari.yaml: \`${key}\` must be a non-empty string`)
    return value.trim()
  }
  const name = str('name')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error('tamari.yaml: `name` must be lowercase letters, digits and dashes')
  const port = raw.port
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('tamari.yaml: `port` must be a number from 1024 to 65535')
  }
  const supabase = typeof raw.supabase === 'string' ? raw.supabase.trim() : ''
  if (supabase && !/^[a-z]{20}$/.test(supabase)) throw new Error('tamari.yaml: `supabase` must be a project ref (20 lowercase letters) or empty')
  const runtime = raw.runtime ?? 'local'
  if (runtime !== 'local' && runtime !== 'vercel' && runtime !== 'docker') throw new Error('tamari.yaml: `runtime` must be `local`, `vercel` or `docker`')
  const hosting = parseHosting(raw.hosting, runtime)
  return {
    name,
    title: str('title', name),
    shell: str('shell', 'tamari-studio/tamari'),
    version: str('version'),
    port,
    supabase,
    runtime,
    ...(hosting ? { hosting } : {})
  }
}

export function loadOrg(from: string): Org {
  const root = findOrgRoot(from)
  if (!root) throw new Error(`No ${CONFIG} in ${from} or above. Run \`tamari init\` in the org repo first.`)
  return { root, config: parseConfig(readFileSync(join(root, orgHome(root).config), 'utf8')) }
}

/** The config text with its `version:` line set to `version`, comments and order kept. */
export function withVersion(text: string, version: string): string {
  if (!/^version:.*$/m.test(text)) throw new Error('tamari.yaml has no `version:` line')
  return text.replace(/^version:.*$/m, `version: ${version}`)
}

export function writeVersion(root: string, version: string): void {
  const file = join(root, orgHome(root).config)
  writeFileSync(file, withVersion(readFileSync(file, 'utf8'), version))
}

export function configText(c: OrgConfig): string {
  return [
    `name: ${c.name}            # LaunchAgent com.tamari.<name>`,
    `title: ${c.title}`,
    `shell: ${c.shell}`,
    `version: ${c.version}      # the shell tag; \`tamari update\` moves it`,
    `port: ${c.port}`,
    `supabase: ${c.supabase}    # hosted project ref; keys go in <org>/.env (env repo)`,
    ...(c.runtime === 'vercel' ? ['runtime: vercel       # CI deploys the pinned shell to Vercel (docs/org-repos.md)'] : []),
    ...(c.runtime === 'docker' ? ['runtime: docker       # a host builds the Dockerfile in this repo (docs/org-repos.md)'] : []),
    ''
  ].join('\n')
}

// The section `tamari init`, `install` and `update` add to the org repo's AGENTS.md, so an agent that
// builds a space there gets the shell's design rules. It points at the installed shell's copy, which
// follows the pin, instead of copying rules that would go stale.
export const DESIGN_HEADING = '## Designing Tamari spaces'
// What older shells wrote. A repo that has it already has the section.
const LEGACY_DESIGN_HEADING = '## Designing miso spaces'

/** The section's text for an org whose Tamari folder is `home` (`.tamari`, or `.miso` in an older repo). */
export function designSection(home: string, config: string): string {
  return `${DESIGN_HEADING}

The spaces in \`${home}/spaces/\` run in the Tamari shell. Before you write or change a view, widget or
\`${home}/ui/\` file there, read \`${home}/shell/docs/space-design.md\` (the design rules of the pinned
shell; run \`tamari install\` if \`${home}/shell/\` is missing, or read that file in
tamari-studio/tamari at the tag in \`${config}\`). The rules that always apply:

- Tailwind with the app's theme tokens (\`bg-background\`, \`text-muted-foreground\`, \`bg-primary\`).
  No custom CSS and no \`dark:\` overrides in your own code.
- Start from the kit, \`${home}/ui/kit.tsx\` in a space (\`Page\`, \`Button\`, \`Field\`, \`Empty\`, \`Problem\`,
  \`Tile\`). \`tamari template add\` brings it; copy it from \`${home}/shell/template/spaces/agency/\` otherwise.
- Icons from \`@tabler/icons-react\` only.
- A widget fills its tile (\`h-full w-full\`, no outer card styling), people resize it, and it never
  scrolls: show less when the box is small.
- Design every state: loading, empty (with the next step) and error (with a way to recover).
`
}

export const DESIGN_SECTION = designSection(SPACE_DIR, CONFIG)

/**
 * Adds the design section once to the repo's AGENTS.md, or to CLAUDE.md when only that exists. With
 * neither, it makes AGENTS.md and links CLAUDE.md to it, so Claude and Codex both read it. True when
 * it wrote.
 */
export function addDesignRules(root: string): boolean {
  const agents = join(root, 'AGENTS.md')
  const claude = join(root, 'CLAUDE.md')
  const file = existsSync(agents) || !existsSync(claude) ? agents : claude
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (text.includes(DESIGN_HEADING) || text.includes(LEGACY_DESIGN_HEADING)) return false
  const { dir, config } = orgHome(root)
  const section = designSection(dir, config)
  writeFileSync(file, text ? `${text.replace(/\n*$/, '')}\n\n${section}` : `# Agents\n\n${section}`)
  if (!text && !existsSync(claude)) symlinkSync('AGENTS.md', claude)
  return true
}
