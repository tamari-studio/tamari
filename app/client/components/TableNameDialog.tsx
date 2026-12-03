// Asks for a table's name: for a new table (SpaceScreen's + menu) and to rename one (TableView).
import { useEffect, useState, type ReactNode } from 'react'
import { NAME_MAX } from '../../lib/tables'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: ReactNode
  // The button's label, and what it says while the save runs.
  action: string
  busy: string
  initial?: string
  // Rejects with a message for the person; the dialog stays open and shows it.
  onSubmit: (name: string) => Promise<unknown>
}

export function TableNameDialog({ open, onOpenChange, title, description, action, busy, initial = '', onSubmit }: Props) {
  const [name, setName] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setName(initial)
    setError(null)
    setSaving(false)
  }, [open, initial])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={event => {
            event.preventDefault()
            if (!name.trim() || saving) return
            setSaving(true)
            setError(null)
            onSubmit(name.trim()).then(
              () => onOpenChange(false),
              (err: unknown) => {
                setSaving(false)
                setError(err instanceof Error ? err.message : String(err))
              }
            )
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted-foreground">Name</span>
            <Input value={name} onChange={event => setName(event.target.value)} maxLength={NAME_MAX} placeholder="Suppliers" required autoFocus aria-invalid={error ? true : undefined} />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || saving}>
              {saving ? busy : action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
