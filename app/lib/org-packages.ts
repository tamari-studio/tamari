// Org packages: code an org's spaces share, kept in the org repo as `.tamari/packages/<dir>/` (or
// `.tamari/packages/@scope/<dir>/`; `.miso/` in a repo from before the rename), each with a package.json that names it `@scope/name`.
// `tamari vercel prepare` copies them into the shell clone as org-packages/@scope/name, laid out by
// name like node_modules. From there:
//
//   • the build (resolveOrgPackage in app/build/plugins.ts) resolves `@scope/name` and
//     `@scope/name/<subpath>`, through the package's `exports`, for imports from spaces and from
//     other org packages;
//   • scripts/install-spaces.ts links each into node_modules, unless the shell already has a
//     package of that name there, so editors, tests and the typecheck find them too.
//
// Name clashes with the shell:
//
//   • SHELL_OWNED (the shell's packages/): the shell's copy always wins. prepare leaves the org's
//     copy out and says so. The shell's server code is built against its own copy.
//   • Any other name, such as `@tamari/dto-core` (or its old name `@miso/dto-core`), of which app/vendor/dto-core holds a shell subset:
//     the org's package wins for spaces and org packages. The shell's own code (app/, packages/)
//     keeps its own copy, so an org package can never change how the shell itself works.
//
// No imports beyond node: `tamari` runs this from a bare clone with no packages installed.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

/** The folder in the shell (clone) root that holds the org's packages, by name. */
export const ORG_PACKAGES = 'org-packages'

/** Packages only the shell provides (packages/ in the shell). An org package of the same name is ignored. */
export const SHELL_OWNED = ['@tamari/store', '@tamari/caller', '@miso/store', '@miso/caller']

const NAME = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/

/** Whether `name` is a scoped npm package name an org package may have. */
export function isOrgPackageName(name: unknown): name is string {
  return typeof name === 'string' && NAME.test(name)
}

export type Manifest = { name?: unknown; exports?: unknown; main?: unknown }

export function readManifest(dir: string): Manifest | null {
  const file = join(dir, 'package.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Manifest
  } catch {
    throw new Error(`${file} is not valid JSON`)
  }
}

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * The packages in a packages folder: `<dir>/package.json`, or `@scope/<dir>/package.json` one level
 * down, links followed. Throws on a package.json without a scoped name and on two packages with one
 * name. Folders without a package.json, files and node_modules are skipped.
 */
export function findOrgPackages(dir: string): { name: string; dir: string }[] {
  const found: { name: string; dir: string }[] = []
  const take = (path: string) => {
    const manifest = readManifest(path)
    if (!manifest) return false
    if (!isOrgPackageName(manifest.name)) {
      throw new Error(`${join(path, 'package.json')}: an org package needs a scoped name such as "@acme/core" (lowercase), not ${JSON.stringify(manifest.name)}`)
    }
    const twin = found.find(p => p.name === manifest.name)
    if (twin) throw new Error(`Two org packages are named ${manifest.name}: ${twin.dir} and ${path}`)
    found.push({ name: manifest.name, dir: path })
    return true
  }
  if (!isDir(dir)) return found
  for (const entry of readdirSync(dir).sort()) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const path = join(dir, entry)
    if (!isDir(path)) continue
    if (take(path) || !entry.startsWith('@')) continue
    for (const inner of readdirSync(path).sort()) {
      if (inner === 'node_modules' || inner.startsWith('.')) continue
      if (isDir(join(path, inner))) take(join(path, inner))
    }
  }
  return found
}

/** The org packages in a shell root (`org-packages/@scope/name`), shell-owned names left out. */
export function orgPackageNames(root: string): string[] {
  const dir = join(root, ORG_PACKAGES)
  if (!isDir(dir)) return []
  const names: string[] = []
  for (const scope of readdirSync(dir).sort()) {
    if (!scope.startsWith('@') || !isDir(join(dir, scope))) continue
    for (const name of readdirSync(join(dir, scope)).sort()) {
      const full = `${scope}/${name}`
      if (isOrgPackageName(full) && !SHELL_OWNED.includes(full) && existsSync(join(dir, scope, name, 'package.json'))) names.push(full)
    }
  }
  return names
}

/** The package name of a bare specifier (`@a/b/c` → `@a/b`), or null for anything unscoped. */
export function packageOf(specifier: string): string | null {
  const m = specifier.match(/^(@[^/]+\/[^/]+)(?:\/|$)/)
  return m ? m[1]! : null
}

/**
 * Links each org package into `root`/node_modules (as a bun workspace would), unless the shell has
 * its own package of that name there: the shell's code is checked against its own copy, and the
 * build gives spaces the org's copy either way.
 */
export function linkOrgPackages(root: string): { linked: string[]; kept: string[] } {
  const linked: string[] = []
  const kept: string[] = []
  for (const name of orgPackageNames(root)) {
    const link = join(root, 'node_modules', name)
    const target = join(root, ORG_PACKAGES, name)
    let existing: string | null = null
    try {
      existing = lstatSync(link).isSymbolicLink() ? resolve(dirname(link), readlinkSync(link)) : link
    } catch {
      // Not there yet.
    }
    if (existing && existing !== target) {
      kept.push(name)
      continue
    }
    if (existing) rmSync(link, { force: true })
    mkdirSync(dirname(link), { recursive: true })
    symlinkSync(relative(dirname(link), target), link, 'dir')
    linked.push(name)
  }
  return { linked, kept }
}
