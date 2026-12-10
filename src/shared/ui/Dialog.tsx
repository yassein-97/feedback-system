import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { errorMessage } from '../api/client.ts'
import { Notice } from './Notice.tsx'
import { Button } from './Button.tsx'

export function Dialog({ title, children, onClose, busy }: {
  title: string; children: ReactNode; onClose: () => void; busy: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return <dialog ref={ref} aria-labelledby={titleId} onCancel={(event) => {
    event.preventDefault()
    if (!busy) onClose()
  }}>
    <header className="dialog-header"><h2 id={titleId}>{title}</h2>
      <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}>
        <X size={20} aria-hidden="true" />
      </button>
    </header>
    {children}
  </dialog>
}

export function DeleteDialog({ title, description, action, onClose, onDelete }: {
  title: string; description: string; action: string; onClose: () => void; onDelete: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      await onDelete()
      onClose()
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return <Dialog title={title} onClose={onClose} busy={busy}>
    <p className="dialog-description">{description}</p>
    {error && <Notice message={error} />}
    <footer className="dialog-actions">
      <Button onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant="destructive" onClick={confirm} disabled={busy}>
        {busy ? 'Deleting…' : action}
      </Button>
    </footer>
  </Dialog>
}
