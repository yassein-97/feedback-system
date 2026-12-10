import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { limits } from '../../../shared/review.ts'
import { errorMessage } from '../../shared/api/client.ts'
import { Dialog } from '../../shared/ui/Dialog.tsx'
import { Notice } from '../../shared/ui/index.ts'

const actions = {
  revoke: { title: 'Revoke approval', description: 'Record why the approval should be revoked.', field: 'Reason' },
  'post-launch': { title: 'Request a post-launch change', description: 'Your request starts a separate draft. The published version and its approval stay in the review history.', field: 'Requested change' },
  correction: { title: 'Submit a correction', description: 'The correction will appear in the current round and reference the original comment.', field: 'Correction' },
} as const

export type ActionKind = keyof typeof actions

export function ReviewActionDialog({ action, onConfirm, onClose }: {
  action: ActionKind; onConfirm: (text: string, key: string) => Promise<void>; onClose: () => void
}) {
  const config = actions[action]
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const writing = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (writing.current) return
    const data = new FormData(event.currentTarget)
    const text = data.get('reason')?.toString().trim() ?? ''
    if (!text) { setError('Enter ' + config.field.toLowerCase() + ' to continue.'); return }
    writing.current = true
    setBusy(true)
    setError('')
    try {
      await onConfirm(text, key)
      onClose()
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  return <Dialog title={config.title} onClose={onClose} busy={busy}>
    <p className="dialog-description">{config.description}</p>
    <form className="form-stack" onSubmit={submit}>
      <label>{config.field}
        <textarea name="reason" required rows={4} maxLength={action === 'revoke' ? 500 : limits.message} disabled={busy}
          onChange={() => setKey(crypto.randomUUID())} />
      </label>
      {error && <Notice message={error} />}
      <footer className="dialog-actions">
        <button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Submitting…' : config.title}</button>
      </footer>
    </form>
  </Dialog>
}
