import { useEffect, useRef, useState } from 'react'
import { Check, Globe2, Link2, RotateCw, ShieldOff } from 'lucide-react'
import type { Project } from '../../../shared/review.ts'
import { errorMessage, request } from '../../shared/api/client.ts'
import { Notice } from '../../shared/ui/index.ts'
import { Dialog } from '../../shared/ui/Dialog.tsx'
import { Button } from '../../shared/ui/Button.tsx'
import { ShareLinkField } from './ShareLinkField.tsx'
import { SignoffAccessForm } from './SignoffAccessForm.tsx'

type ShareInfo = { expiresAt: string | null; passwordProtected: boolean }
const shareHelp = 'share-help rounded-panel bg-surface-raised px-3 py-[11px] text-[13px]'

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
  const linkChanged = useRef(false)
  const portfolio = scope === 'portfolio'
  const apiPath = (portfolio ? '/portfolios/' : '/projects/') + project.id
  const active = share === undefined ? project.activeShare : Boolean(share)
  const link = active && token ? window.location.origin + (portfolio ? '/project/' : '/review/') + project.id + '#' + token : ''
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  useEffect(() => {
    const controller = new AbortController()
    // The initial read can finish after staff generates or revokes a link.
    request<{ share: ShareInfo | null }>(apiPath + '/share', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted && !linkChanged.current) setShare(data.share) })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)) })
    return () => controller.abort()
  }, [apiPath])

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

  function reportCopy(success: boolean) {
    setCopied(success)
    setError(success ? '' : 'Select the link and copy it from the field.')
  }

  return <Dialog title="Share review" busy={busy} onClose={onClose}>
    <p className="dialog-description">{portfolio
      ? <>Clients can comment on and approve active pages in {project.name} using this review link.</>
      : <>Clients can comment on and approve {project.name} using this review link.</>}</p>
    {local && <p className={shareHelp + ' share-local mb-3 flex items-start gap-2 text-ink'}><Globe2 className="mt-px" size={17} aria-hidden="true" />
      This workspace is running locally. Use your deployed workspace to share with clients.
    </p>}
    {link && <ShareLinkField label="Client review link" value={link} copied={copied} primary disabled={busy} onCopy={reportCopy} />}
    {copied && <p className="share-success mt-2 flex items-center gap-1.5 text-[12px] font-[650] text-success" role="status"><Check size={15} aria-hidden="true" />Client link copied.</p>}
    {!link && active && <p className={shareHelp + ' text-muted'}>
      Reuse the link you already shared, or generate a replacement to copy a new one.
    </p>}
    {!active && <p className={shareHelp + ' text-muted'}>This review has no active client link.</p>}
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
        {active && <Button variant="danger" onClick={() => change(true)} disabled={busy}>
          <ShieldOff size={16} aria-hidden="true" />Revoke link
        </Button>}
        <Button type="submit" variant={active ? 'default' : 'primary'} disabled={busy}>
          {active ? <RotateCw size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
          {active ? 'Generate replacement' : 'Generate link'}
        </Button>
      </footer>
    </form>
    {!portfolio && <SignoffAccessForm path={apiPath + '/approvers'} busy={busy} onBusy={setBusy} onError={setError} />}
  </Dialog>
}
