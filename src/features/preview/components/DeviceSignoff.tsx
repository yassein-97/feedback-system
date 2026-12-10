import { useRef, useState } from 'react'
import { errorMessage, request } from '../../../shared/api/client.ts'
import { Notice } from '../../../shared/ui/index.ts'
import type { ViewportDimensions } from '../../../../shared/review-context.ts'

export function DeviceSignoff({ dimensions, pageId, versionId, token, onRecorded }: {
  dimensions: ViewportDimensions; pageId: string; versionId: string; token: string; onRecorded: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const key = useRef('')

  async function signOff() {
    if (busy || saved) return
    key.current ||= crypto.randomUUID()
    setBusy(true)
    setError('')
    try {
      await request('/reviews/' + pageId + '/device-signoffs', { method: 'POST', token,
        body: { versionId, ...dimensions, idempotencyKey: key.current } })
      setSaved(true)
      onRecorded()
    } catch (error) { setError(errorMessage(error)) } finally { setBusy(false) }
  }

  return <>
    {saved ? <span role="status">Viewport sign-off recorded.</span>
      : <button type="button" className="button button-small" disabled={busy} onClick={signOff}>
        {busy ? 'Recording sign-off…' : 'Sign off viewport'}
      </button>}
    {error && <Notice message={error} />}
  </>
}
