// The words of the dialog for deleting a space made in the app (Settings → Organisation): what goes
// with it, or why it can't go yet. The server decides (miso.delete_space); this only says it first.
import type { SpaceDeletion } from '../../lib/types'

export type DeletionDialog = {
  // Blocked: the space or a subspace of it still holds shared records, and the delete would be refused.
  blocked: boolean
  title: string
  description: string
  action: string
}

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const list = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)

// At most this many collections are named; the rest are counted.
const NAMED = 3

export function deletionDialog(name: string, deletion: SpaceDeletion): DeletionDialog {
  if (deletion.records > 0) {
    const named = deletion.collections.slice(0, NAMED).map(c => `${c.name} (${c.records})`)
    const more = deletion.collections.length - named.length
    const where = named.length ? `, in ${list([...named, ...(more > 0 ? [some(more, 'more collection')] : [])])}` : ''
    return {
      blocked: true,
      title: `${name} still holds shared data`,
      description:
        `Views saved ${some(deletion.records, 'record')} on it${deletion.subspaces ? ' or its subspaces' : ''}${where}. ` +
        'A record needs its space, so nothing is deleted while they are there. ' +
        'Delete or move the records in the view that saved them (the Data page lists every collection), then delete the space.',
      action: 'Open the Data page'
    }
  }
  const parts = [
    ...(deletion.tabs ? [some(deletion.tabs, 'tab')] : []),
    ...(deletion.widgets ? [`${some(deletion.widgets, 'widget')} on its dashboard`] : []),
    ...(deletion.subspaces ? [some(deletion.subspaces, 'subspace')] : [])
  ]
  return {
    blocked: false,
    title: `Delete ${name}?`,
    description:
      `${parts.length ? `Deleted with it: ${list(parts)}.` : 'It has no tabs, widgets or subspaces.'} ` +
      'Its Space access rule goes too. It holds no shared data, so no data is lost. ' +
      "It leaves everyone's sidebar at once, and this can't be undone.",
    action: 'Delete space'
  }
}
