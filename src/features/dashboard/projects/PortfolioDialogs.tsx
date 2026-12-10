import { useState } from 'react'
import type { FormEvent } from 'react'
import { limits } from '../../../../shared/review.ts'
import type { Portfolio } from '../../../../shared/portfolio.ts'
import { Dialog } from '../../../shared/ui/Dialog.tsx'
import { errorMessage, request } from '../../../shared/api/client.ts'
import { Notice } from '../../../shared/ui/index.ts'

export function PageActionDialog({ title, description, action, destructive, onClose, onSubmit }: {
  title: string; description: string; action: string;
  destructive?: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    if (!reason) { setError('Enter a reason.'); return }
    setBusy(true); setError('')
    try { await onSubmit(reason); onClose() } catch (issue) { setError(errorMessage(issue)) }
    finally { setBusy(false) }
  }
  return <Dialog title={title} onClose={onClose} busy={busy}>
    <p className="dialog-description">{description}</p>
    <form className="form-stack" onSubmit={submit}>
      <label>Reason<textarea name="reason" required maxLength={300} disabled={busy} /></label>
      {error && <Notice message={error} />}
      <footer className="dialog-actions"><button className="button" type="button" disabled={busy} onClick={onClose}>Close</button>
        <button className={'button ' + (destructive ? 'button-destructive' : 'button-primary')} disabled={busy}>
          {busy ? 'Saving…' : action}
        </button></footer>
    </form>
  </Dialog>
}

export function PortfolioSettingsDialog({ portfolio, onClose, onSave }: {
  portfolio: Portfolio; onClose: () => void; onSave: (portfolio: Portfolio) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try {
      const result = await request<{ portfolio: Portfolio }>('/portfolios/' + portfolio.id, {
        method: 'PATCH', body: { name: fields.get('name'), clientName: fields.get('clientName') },
      })
      onSave(result.portfolio); onClose()
    } catch (issue) { setError(errorMessage(issue)) }
    finally { setBusy(false) }
  }
  return <Dialog title="Project settings" onClose={onClose} busy={busy}>
    <form className="form-stack portfolio-settings" onSubmit={submit}>
      <label>Project name<input name="name" required maxLength={limits.project} defaultValue={portfolio.name} disabled={busy} /></label>
      <label>Client name <input name="clientName" maxLength={limits.project} defaultValue={portfolio.clientName ?? ''} disabled={busy} /></label>
      {error && <Notice message={error} />}
      <footer className="dialog-actions"><button className="button" type="button" disabled={busy} onClick={onClose}>Close</button>
        <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save project'}</button></footer>
    </form>
  </Dialog>
}
