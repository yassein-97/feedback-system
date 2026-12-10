import { useEffect, useRef, useState } from 'react'
import { BadgeCheck } from 'lucide-react'
import { errorMessage, request } from '../../shared/api/client.ts'
import { Dialog } from '../../shared/ui/Dialog.tsx'
import { Notice } from '../../shared/ui/index.ts'

type GoogleSignIn = {
  initialize: (config: {
    client_id: string; nonce: string; use_fedcm_for_button: boolean
    callback: (response: { credential?: string }) => void
  }) => void
  renderButton: (parent: HTMLElement, options: { theme: 'outline'; size: 'large'; text: 'continue_with' }) => void
}

const googleWindow = window as Window & { google?: { accounts?: { id?: GoogleSignIn } } }
let scriptLoad: Promise<GoogleSignIn> | undefined

function loadGoogle() {
  const current = googleWindow.google?.accounts?.id
  if (current) return Promise.resolve(current)
  scriptLoad ??= new Promise<GoogleSignIn>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    const failed = () => {
      window.clearTimeout(timer)
      script.remove()
      reject(new Error('Google sign-in could not load. Try again or return to the review.'))
    }
    const timer = window.setTimeout(failed, 12_000)
    script.onload = () => {
      const api = googleWindow.google?.accounts?.id
      if (!api) return failed()
      window.clearTimeout(timer)
      resolve(api)
    }
    script.onerror = failed
    document.head.append(script)
  }).catch((error: unknown) => { scriptLoad = undefined; throw error })
  return scriptLoad
}

export function GoogleIdentityDialog({ path, token, clientId, name, onChange, onClose }: {
  path: string; token: string; clientId: string; name?: string
  onChange: (credential?: string) => Promise<void>; onClose: () => void
}) {
  const button = useRef<HTMLDivElement>(null)
  const change = useRef(onChange)
  const close = useRef(onClose)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { change.current = onChange; close.current = onClose }, [onChange, onClose])

  useEffect(() => {
    const container = button.current
    if (name || !container) return
    const controller = new AbortController()
    Promise.all([
      loadGoogle(),
      request<{ nonce: string }>(path + '/challenge', { method: 'POST', token, signal: controller.signal }),
    ]).then(([google, { nonce }]) => {
      if (controller.signal.aborted) return
      google.initialize({
        client_id: clientId, nonce, use_fedcm_for_button: true,
        callback: async ({ credential }) => {
          if (!credential || controller.signal.aborted) return
          setBusy(true)
          setError('')
          try {
            await change.current(credential)
            if (!controller.signal.aborted) close.current()
          } catch (error) {
            if (!controller.signal.aborted) setError(errorMessage(error))
          } finally {
            if (!controller.signal.aborted) setBusy(false)
          }
        },
      })
      google.renderButton(container, { theme: 'outline', size: 'large', text: 'continue_with' })
      setReady(true)
    }).catch((error) => {
      if (!controller.signal.aborted) setError(errorMessage(error))
    })
    return () => {
      controller.abort()
      container.replaceChildren()
    }
  }, [attempt, clientId, name, path, token])

  async function disconnect() {
    setBusy(true)
    setError('')
    try {
      await onChange()
      onClose()
    } catch (error) {
      setError(errorMessage(error))
      setBusy(false)
    }
  }

  return <Dialog title="Client identity" busy={busy} onClose={onClose}>
    {name ? <p className="dialog-description identity-connected inline-flex items-center gap-1"><BadgeCheck size={18} aria-hidden="true" />
      <span>Posting as <strong>{name}</strong> using your Google profile.</span>
    </p> : <>
      <p className="dialog-description">Use your Google profile name on comments and replies.</p>
      <div ref={button} hidden={Boolean(error) || busy} />
      {!ready && !error && <p role="status">Loading Google sign-in…</p>}
      {busy && <p role="status">Verifying your Google profile…</p>}
    </>}
    {error && <Notice message={error} />}
    <footer className="dialog-actions">
      {name ? <button className="button" disabled={busy} onClick={disconnect}>Disconnect Google</button>
        : <button className="button" disabled={busy} onClick={onClose}>Back to review</button>}
      {!name && error && <button className="button button-primary" onClick={() => {
        setReady(false)
        setError('')
        setAttempt((value) => value + 1)
      }}>Try again</button>}
    </footer>
  </Dialog>
}
