// The rebuild loop of `bun run dev` (app/dev.ts) and of the Compose install's app (cli/selfhost.ts):
// a change under app/, packages/, workspaces/ or spaces.json rebuilds, and a build that passes
// restarts the server. Each caller brings its own build and restart.
import { existsSync, statSync, watch } from 'node:fs'
import { join } from 'node:path'

// Build output, deps and machine-local state. Paths are relative to the watched folder:
// app/.generated is the build's own output, and workspaces/.git the spaces' history.
export const IGNORED = /(^|\/)(node_modules|\.build|\.cache|\.git|\.scratchpad)(\/|$)|^\.generated(\/|$)|\.(db|db-wal|db-shm|log|jsonl)$/

type Loop = {
  build: () => Promise<boolean>
  restart: () => unknown
  log?: (line: string) => void
  delayMs?: number
}

/** The change handler. Changes during a build queue exactly one more build; a failed build doesn't restart. */
export function rebuildOnChange({ build, restart, log = console.log, delayMs = 200 }: Loop): (event: string, file: string | null) => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let building = false
  let again = false
  return (_event, file) => {
    if (!file || IGNORED.test(file)) return
    clearTimeout(timer)
    timer = setTimeout(async () => {
      if (building) {
        again = true
        return
      }
      building = true
      do {
        again = false
        log(`tamari: ${file} changed, rebuilding…`)
        if (await build()) await restart()
      } while (again)
      building = false
    }, delayMs)
  }
}

/**
 * Drops events for files whose content didn't change. macOS reports a file whose extended attributes
 * changed (reading it can do that) as changed, so a build that reads a space's images would start
 * the next build, forever: Tamari Desktop's spaces sit behind a link and saw exactly that. A file
 * counts as changed when its mtime differs from the last one seen, or is newer than the watch.
 * A missing file (deleted, renamed) always counts.
 */
export function contentChanges(onChange: (event: string, file: string | null) => void, mtimeOf: (file: string) => number | null, since = Date.now()) {
  const seen = new Map<string, number>()
  return (event: string, file: string | null) => {
    if (file) {
      const mtime = mtimeOf(file)
      if (mtime !== null) {
        const last = seen.get(file)
        seen.set(file, mtime)
        if (last === undefined ? mtime < since : mtime === last) return
      }
    }
    onChange(event, file)
  }
}

const mtimeIn = (dir: string) => (file: string): number | null => {
  try {
    return statSync(join(dir, file)).mtimeMs
  } catch {
    return null
  }
}

export function watchSources(root: string, onChange: (event: string, file: string | null) => void): void {
  watch(join(root, 'app'), { recursive: true }, contentChanges(onChange, mtimeIn(join(root, 'app'))))
  for (const dir of ['workspaces', 'packages']) {
    // A spaces volume that failed to fill has no spaces.json yet; workspaces/ still catches it later.
    if (existsSync(join(root, dir))) watch(join(root, dir), { recursive: true }, contentChanges(onChange, mtimeIn(join(root, dir))))
  }
  // A file: its events name the file itself.
  if (existsSync(join(root, 'spaces.json'))) watch(join(root, 'spaces.json'), contentChanges(onChange, () => mtimeIn(root)('spaces.json')))
}
