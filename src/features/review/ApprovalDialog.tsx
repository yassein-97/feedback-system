import { ReviewCheckbox } from './components/ReviewCheckbox.tsx'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Check } from 'lucide-react'
import { errorMessage } from '../../shared/api/client.ts'
import { Dialog } from '../../shared/ui/Dialog.tsx'
import { Notice } from '../../shared/ui/index.ts'

export function ApprovalDialog({ project, author, optionalOpen, onApprove, onClose }: {
  project: string; author: string; optionalOpen: number
  onApprove: (acknowledgeOpen: boolean, key: string) => Promise<void>; onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const writing = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (writing.current) return
    const acknowledgeOpen = new FormData(event.currentTarget).has('acknowledge')
    writing.current = true
    setBusy(true)
    setError('')
    try {
      await onApprove(acknowledgeOpen, key)
      onClose()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  return <Dialog title="Approve Page" onClose={onClose} busy={busy}>
    <p className="dialog-description">Approve <strong>{project}</strong> for this review round.</p>
    <form className="form-stack" onSubmit={submit}>
      <p>Approving as <strong>{author}</strong></p>
      {optionalOpen > 0 && <ReviewCheckbox name="acknowledge" required disabled={busy} onChange={() => setKey(crypto.randomUUID())}>
        I acknowledge {optionalOpen} open {optionalOpen === 1 ? 'comment' : 'comments'} that {optionalOpen === 1 ? 'does' : 'do'} not block approval.
      </ReviewCheckbox>}
      {error && <Notice message={error} />}
      <footer className="dialog-actions">
        <button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button button-primary" disabled={busy}><Check size={16} aria-hidden="true" />
          {busy ? 'Approving…' : 'Confirm approval'}
        </button>
      </footer>
    </form>
  </Dialog>
}
