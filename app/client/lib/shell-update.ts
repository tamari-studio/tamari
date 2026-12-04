// The sidebar's "Update to vX.Y.Z" (components/Sidebar.tsx, UpdateRow) while `tamari update` runs:
// the server restarts on the way, so a failed check is part of it, not an error.
import type { ShellUpdate } from '../../lib/types'

export type UpdateProgress = 'waiting' | 'done' | 'failed'

/** Where an update started from `from` stands, given the last check (null: the server didn't answer). */
export function updateProgress(from: string | null, status: ShellUpdate | null): UpdateProgress {
  if (!status || status.running) return 'waiting'
  if (status.current !== from) return 'done'
  return status.failed ? 'failed' : 'waiting'
}
