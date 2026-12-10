import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link2 } from 'lucide-react'
import type { Portfolio } from '../../../shared/portfolio.ts'
import { errorMessage, request } from '../../shared/api/client.ts'
import { Dialog } from '../../shared/ui/Dialog.tsx'
import { Notice } from '../../shared/ui/index.ts'
import { Button } from '../../shared/ui/Button.tsx'
import { ShareLinkField } from './ShareLinkField.tsx'

type ClientLink = { id: string; portfolioIds: string[]; expiresAt: string; passwordProtected: boolean }
const endpoint = '/client-projects'

export function ClientProjectsDialog({ portfolios, onClose }: { portfolios: Portfolio[]; onClose: () => void }) {
  const [links, setLinks] = useState<ClientLink[]>([])
  const [linksLoaded, setLinksLoaded] = useState(false)
  const [generated, setGenerated] = useState<{ id: string; url: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const active = portfolios.filter(({ cancelledAt }) => !cancelledAt)
  const projectNames = new Map(portfolios.map(({ id, name }) => [id, name]))

  useEffect(() => {
    const controller = new AbortController()
    request<{ shares: ClientLink[] }>(endpoint + '/shares', { signal: controller.signal })
      .then(({ shares }) => { if (!controller.signal.aborted) setLinks(shares) })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)) })
      .finally(() => { if (!controller.signal.aborted) setLinksLoaded(true) })
    return () => controller.abort()
  }, [])

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const portfolioIds = fields.getAll('project').map(String)
    if (portfolioIds.length < 2) { setError('Select at least two projects.'); return }
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const { id, token, share } = await request<{ id: string; token: string; share: Omit<ClientLink, 'id' | 'portfolioIds'> }>(endpoint + '/share', {
        method: 'POST', body: { portfolioIds, expiresInDays: Number(fields.get('days')), password: fields.get('password') },
      })
      setLinks((current) => [{ id, portfolioIds, ...share }, ...current])
      setGenerated({ id, url: window.location.origin + '/client-projects#' + token })
      setStatus('Client link ready to copy.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  async function revoke(id: string) {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await request(endpoint + '/shares/' + id, { method: 'DELETE' })
      setLinks((current) => current.filter((link) => link.id !== id))
      setGenerated((current) => current?.id === id ? undefined : current)
      setStatus('Client link revoked.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  return <Dialog title="Share multiple projects" busy={busy} onClose={onClose}>
    <p className="dialog-description">Select the projects clients can review and approve through one link.</p>
    {generated && <ShareLinkField label="Client projects link" value={generated.url}
      onCopy={(success) => { if (success) setStatus('Client link copied.') }} />}
    {status && <p className="share-success mt-2 text-[12px] font-[650] text-success" role="status">{status}</p>}
    {error && <Notice message={error} />}
    {active.length >= 2 && <form className="form-stack share-policy mt-4 border-t border-line pt-4" onSubmit={generate}>
      <fieldset className="client-share-projects min-w-0 max-h-[190px] overflow-auto rounded-control border border-line px-3 py-1" disabled={busy}>
        <legend>Projects</legend>
        {active.map(({ id, name, clientName }) => <label className="flex items-center gap-2 py-1.5" key={id}>
          <input className="min-h-0 w-auto" type="checkbox" name="project" value={id} />
          <span>{name}{clientName && <small className="block text-muted">{clientName}</small>}</span>
        </label>)}
      </fieldset>
      <label>Link lifetime in days<input name="days" type="number" min={1} max={365} defaultValue={30} required disabled={busy} /></label>
      <label>Review password (optional)<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} disabled={busy} /></label>
      <Button type="submit" variant="primary" disabled={busy || !linksLoaded}><Link2 size={16} aria-hidden="true" />Generate link</Button>
    </form>}
    {links.length > 0 && <section className="share-policy mt-4 border-t border-line pt-4" aria-label="Active client project links">
      <h3 className="text-[15px]">Active links</h3>
      <ul className="client-share-links m-0 mt-2 p-0">{links.map(({ id, portfolioIds, expiresAt, passwordProtected }) => <li className="flex items-center justify-between gap-2 border-t border-line py-1.5" key={id}>
        <span>{portfolioIds.map((project) => projectNames.get(project)).filter(Boolean).join(', ') || 'No active projects'}
          <small className="block text-muted">Expires {new Date(expiresAt).toLocaleDateString()}{passwordProtected && ' · Password required'}</small></span>
        <Button className="shrink-0" variant="danger" compact disabled={busy} onClick={() => revoke(id)}>Revoke link</Button>
      </li>)}</ul>
    </section>}
  </Dialog>
}
