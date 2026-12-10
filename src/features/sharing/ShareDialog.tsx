import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Globe2, Link2, RotateCw, ShieldOff } from 'lucide-react'
import type { Project } from '../../../shared/review.ts'
import { errorMessage, request } from '../../api.ts'
import { Notice } from '../../ui.tsx'
import { Dialog } from '../../Dialog.tsx'
import './sharing.css'

type ShareInfo = { expiresAt: string | null; passwordProtected: boolean }
type SignoffAccess = { emails: string[]; required: number; revision: number; identityAvailable: boolean }

export function ShareDialog({ project, token, onUpdate, onClose, scope = 'page' }: {
  project: Pick<Project, 'id' | 'name' | 'activeShare'>; token?: string
  onUpdate: (token?: string) => void; onClose: () => void; scope?: 'page' | 'portfolio'
}) {
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [share, setShare] = useState<ShareInfo | null>()
  const [expiresInDays, setExpiresInDays] = useState('30')
  const [password, setPassword] = useState('')
  const [signoffAccess, setSignoffAccess] = useState<SignoffAccess>()
  const [emails, setEmails] = useState('')
  const [saved, setSaved] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const linkChanged = useRef(false)
  const portfolio = scope === 'portfolio'
  const apiPath = (portfolio ? '/portfolios/' : '/projects/') + project.id
  const active = share === undefined ? project.activeShare : Boolean(share)
  const link = active && token ? window.location.origin + (portfolio ? '/project/' : '/review/') + project.id + '#' + token : ''
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  useEffect(() => {
    const controller = new AbortController()
    request<{ share: ShareInfo | null }>(apiPath + '/share', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted && !linkChanged.current) setShare(data.share) })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)) })
    if (!portfolio) {
      request<SignoffAccess>(apiPath + '/approvers', { signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted) return
          setSignoffAccess(data)
          setEmails(data.emails.join('\n'))
        })
        .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)) })
    }
    return () => controller.abort()
  }, [apiPath, portfolio])

  async function change(revoke = false) {
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      if (revoke) {
        await request(apiPath + '/share', { method: 'DELETE' })
        linkChanged.current = true
        setShare(null)
        onUpdate()
      } else {
        const result = await request<{ token: string; share: ShareInfo }>(apiPath + '/share', {
          method: 'POST', body: { expiresInDays: Number(expiresInDays), password },
        })
        linkChanged.current = true
        setShare(result.share)
        setPassword('')
        onUpdate(result.token)
      }
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function saveSignoffAccess() {
    if (!signoffAccess) return
    setBusy(true)
    setSaved(false)
    setError('')
    try {
      const addresses = [...new Set(emails.split(/[\n,]/).map((email) => email.trim().toLowerCase()).filter(Boolean))]
      const result = await request<SignoffAccess>(apiPath + '/approvers', {
        method: 'PATCH',
        body: {
          emails: addresses, required: Math.min(signoffAccess.required, Math.max(1, addresses.length)), revision: signoffAccess.revision,
        },
      })
      setSignoffAccess(result)
      setEmails(result.emails.join('\n'))
      setSaved(true)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    setError('')
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      field.current?.focus()
      field.current?.select()
      setError('Select the link and copy it from the field.')
    }
  }

  return <Dialog title="Share review" busy={busy} onClose={onClose}>
    <p className="dialog-description">{portfolio
      ? <>Clients can comment on and approve active pages in {project.name} using this review link.</>
      : <>Clients can comment on and approve {project.name} using this review link.</>}</p>
    {local && <p className="share-help share-local"><Globe2 size={17} aria-hidden="true" />
      This workspace is running locally. Use your deployed workspace to share with clients.
    </p>}
    {link && <div className="share-link"><label>Client review link
      <input ref={field} readOnly value={link} onFocus={(event) => event.currentTarget.select()} /></label>
      <button className="button button-primary" onClick={copy} disabled={busy}>
        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>}
    {copied && <p className="share-success" role="status"><Check size={15} aria-hidden="true" />Client link copied.</p>}
    {!link && active && <p className="share-help">
      Reuse the link you already shared, or generate a replacement to copy a new one.
    </p>}
    {!active && <p className="share-help">This review has no active client link.</p>}
    {active && <p className="field-help">Revoking or replacing this link ends access through the current link immediately.</p>}
    {share?.expiresAt && <p className="field-help">
      Link expires {new Date(share.expiresAt).toLocaleString()}{share.passwordProtected ? ' · Password required' : ''}
    </p>}
    {error && <Notice message={error} />}
    <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void change() }}>
      <label>New link lifetime in days
        <input type="number" min={1} max={365} required value={expiresInDays} disabled={busy}
          onChange={(event) => setExpiresInDays(event.target.value)} />
      </label>
      <label>Review password (optional)
        <input type="password" minLength={12} maxLength={128} autoComplete="new-password" value={password}
          disabled={busy} onChange={(event) => setPassword(event.target.value)} />
      </label>
      <footer className="dialog-actions">
        {active && <button type="button" className="button button-danger" onClick={() => change(true)} disabled={busy}>
          <ShieldOff size={16} aria-hidden="true" />Revoke link
        </button>}
        <button className={'button ' + (active ? '' : 'button-primary')} disabled={busy}>
          {active ? <RotateCw size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
          {active ? 'Generate replacement' : 'Generate link'}
        </button>
      </footer>
    </form>
    {signoffAccess && <form className="form-stack share-policy" onSubmit={(event) => { event.preventDefault(); void saveSignoffAccess() }}>
      <h3>Viewport sign-off access</h3>
      <p className="field-help">{signoffAccess.identityAvailable
        ? 'Reviewers can sign off on individual viewport sizes using a listed Gmail or Google Workspace account.'
        : 'Google sign-in enables optional sign-offs for individual viewport sizes.'}</p>
      <label>Sign-off emails, one per line
        <textarea rows={3} value={emails} disabled={busy} onChange={(event) => { setEmails(event.target.value); setSaved(false) }} />
      </label>
      {saved && <p className="share-success" role="status">Viewport sign-off access saved.</p>}
      <button className="button" disabled={busy}>Save sign-off access</button>
    </form>}
  </Dialog>
}
