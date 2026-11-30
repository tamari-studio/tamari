// Where a space keeps its code: `.tamari/`, or `.miso/` in a repo that was made before the rename.
// `.tamari/` wins when both exist. A space with neither gets `.tamari/` (that is where new files go).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { SPACE_DIR, SPACE_DIR_NAMES } from './legacy'

/** The directory name a space folder holds its code in. `folderPath` is `<root>/workspaces/<folder>`. */
export function spaceDirName(folderPath: string): string {
  for (const name of SPACE_DIR_NAMES) if (existsSync(join(folderPath, name))) return name
  return SPACE_DIR
}

/** The space's code directory: `<folderPath>/.tamari`, or `<folderPath>/.miso` when only that exists. */
export function spaceDirPath(folderPath: string): string {
  return join(folderPath, spaceDirName(folderPath))
}

/** Splits a path relative to a space folder (`.miso/views/a.tsx`) into the dir name and the rest. */
export function splitSpacePath(relToFolder: string): { dir: string; rel: string } | null {
  const [dir, ...rest] = relToFolder.split('/')
  return dir && SPACE_DIR_NAMES.includes(dir) && rest.length > 0 ? { dir, rel: rest.join('/') } : null
}
