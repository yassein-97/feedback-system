import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { errorMessage, request } from '../../shared/api/client.ts'
import { Button } from '../../shared/ui/Button.tsx'

type SignoffAccess = { emails: string[]; required: number; revision: number; identityAvailable: boolean }

export function SignoffAccessForm({ path, busy, onBusy, onError }: {
  path: string; busy: boolean; onBusy: (busy: boolean) => void; onError: (error: string) => void
}) {
  const [access, setAccess] = useState<SignoffAccess>()
  const [emails, setEmails] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request<SignoffAccess>(path, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return
      setAccess(data)
      setEmails(data.emails.join('\n'))
    }).catch((cause) => { if (!controller.signal.aborted) onError(errorMessage(cause)) })
    return () => controller.abort()
  }, [path, onError])

  if (!access) return null

  async function save(event: FormEvent<HTMLFormElement>, policy: SignoffAccess) {
    event.preventDefault()
    onBusy(true)
    setSaved(false)
    onError('')
    try {
      const addresses = [...new Set(emails.split(/[\n,]/).map((email) => email.trim().toLowerCase()).filter(Boolean))]
      // The policy revision prevents overwriting edits saved by another staff session.
      const result = await request<SignoffAccess>(path, {
        method: 'PATCH',
        body: { emails: addresses, required: Math.min(policy.required, Math.max(1, addresses.length)), revision: policy.revision },
      })
      setAccess(result)
      setEmails(result.emails.join('\n'))
      setSaved(true)
    } catch (cause) {
      onError(errorMessage(cause))
    } finally {
      onBusy(false)
    }
  }

  return <form className="form-stack share-policy mt-4 border-t border-line pt-4" onSubmit={(event) => { void save(event, access) }}>
    <h3 className="text-[15px]">Viewport sign-off access</h3>
    <p className="field-help">{access.identityAvailable
      ? 'Reviewers can sign off on individual viewport sizes using a listed Gmail or Google Workspace account.'
      : 'Google sign-in enables optional sign-offs for individual viewport sizes.'}</p>
    <label>Sign-off emails, one per line
      <textarea className="min-h-[70px]" rows={3} value={emails} disabled={busy}
        onChange={(event) => { setEmails(event.target.value); setSaved(false) }} />
    </label>
    {saved && <p className="share-success mt-2 text-[12px] font-[650] text-success" role="status">Viewport sign-off access saved.</p>}
    <Button type="submit" disabled={busy}>Save sign-off access</Button>
  </form>
}
