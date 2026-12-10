import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Copy, Link2 } from 'lucide-react'
import type { Portfolio } from '../../../shared/portfolio.ts'
import { errorMessage, request } from '../../api.ts'
import { Dialog } from '../../Dialog.tsx'
import { Notice } from '../../ui.tsx'
import './sharing.css'

type ClientLink = { id: string; portfolioIds: string[]; expiresAt: string; passwordProtected: boolean }
const endpoint = '/client-projects'

export function ClientProjectsDialog({ portfolios, onClose }: { portfolios: Portfolio[]; onClose: () => void }) {
  const [links, setLinks] = useState<ClientLink[]>([])
  const [linksLoaded, setLinksLoaded] = useState(false)
  const [generated, setGenerated] = useState<{ id: string; url: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const linkField = useRef<HTMLInputElement>(null)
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

  async function copy() {
    if (!generated) return
    try {
      await navigator.clipboard.writeText(generated.url)
      setStatus('Client link copied.')
    } catch {
      linkField.current?.focus()
      linkField.current?.select()
    }
  }

  return <Dialog title="Share multiple projects" busy={busy} onClose={onClose}>
    <p className="dialog-description">Select the projects clients can review and approve through one link.</p>
    {generated && <div className="share-link"><label>Client projects link
      <input ref={linkField} value={generated.url} readOnly onFocus={(event) => event.currentTarget.select()} /></label>
      <button type="button" className="button" onClick={copy}><Copy size={16} aria-hidden="true" />Copy link</button></div>}
    {status && <p className="share-success" role="status">{status}</p>}
    {error && <Notice message={error} />}
    {active.length >= 2 && <form className="form-stack share-policy" onSubmit={generate}>
      <fieldset className="client-share-projects" disabled={busy}>
        <legend>Projects</legend>
        {active.map(({ id, name, clientName }) => <label key={id}>
          <input type="checkbox" name="project" value={id} />
          <span>{name}{clientName && <small>{clientName}</small>}</span>
        </label>)}
      </fieldset>
      <label>Link lifetime in days<input name="days" type="number" min={1} max={365} defaultValue={30} required disabled={busy} /></label>
      <label>Review password (optional)<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} disabled={busy} /></label>
      <button className="button button-primary" disabled={busy || !linksLoaded}><Link2 size={16} aria-hidden="true" />Generate link</button>
    </form>}
    {links.length > 0 && <section className="share-policy" aria-label="Active client project links">
      <h3>Active links</h3>
      <ul className="client-share-links">{links.map(({ id, portfolioIds, expiresAt, passwordProtected }) => <li key={id}>
        <span>{portfolioIds.map((project) => projectNames.get(project)).filter(Boolean).join(', ') || 'No active projects'}
          <small>Expires {new Date(expiresAt).toLocaleDateString()}{passwordProtected && ' · Password required'}</small></span>
        <button className="button button-small button-danger" type="button" disabled={busy} onClick={() => revoke(id)}>Revoke link</button>
      </li>)}</ul>
    </section>}
  </Dialog>
}
